import type { MediaItem, R2QuotaStatus } from '../../shared/catalog';

const DB_NAME = 'lumina_offline_vault_v1';
const DB_VERSION = 1;
const META_STORE = 'meta';
const CHUNK_STORE = 'chunks';
const CHUNK_SIZE = 4 * 1024 * 1024; // 4 MB chunks matching Worker block size

export interface OfflineVideoMeta {
  slug: string;
  title: string;
  subtitle: string;
  category: string;
  poster: string;
  durationLabel: string;
  quality: string;
  mimeType: string;
  totalBytes: number;
  chunkCount: number;
  sourceKind: 'r2' | 'drive';
  downloadedAt: number;
}

export interface OfflineDownloadProgress {
  slug: string;
  loadedBytes: number;
  totalBytes: number;
  percent: number;
}

export interface QuotaBlockedError extends Error {
  code: 'QUOTA_EXCEEDED';
  quota?: R2QuotaStatus;
}

let cachedDbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (cachedDbPromise) return cachedDbPromise;
  cachedDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'slug' });
      }
      if (!db.objectStoreNames.contains(CHUNK_STORE)) {
        db.createObjectStore(CHUNK_STORE);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => { cachedDbPromise = null; };
      db.onversionchange = () => {
        db.close();
        cachedDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      cachedDbPromise = null;
      reject(req.error || new Error('Failed to open offline storage'));
    };
  });
  return cachedDbPromise;
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Offline storage transaction failed'));
    tx.onabort = () => reject(tx.error || new Error('Offline storage transaction aborted'));
  });
}

export async function listOfflineVideos(): Promise<OfflineVideoMeta[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(META_STORE, 'readonly');
    const req = tx.objectStore(META_STORE).getAll();
    req.onsuccess = () => {
      const list = (req.result as OfflineVideoMeta[]) || [];
      list.sort((a, b) => b.downloadedAt - a.downloadedAt);
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getOfflineMeta(slug: string): Promise<OfflineVideoMeta | null> {
  if (typeof indexedDB === 'undefined') return null;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(META_STORE, 'readonly');
    const req = tx.objectStore(META_STORE).get(slug);
    req.onsuccess = () => resolve((req.result as OfflineVideoMeta) || null);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteOfflineVideo(slug: string): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  const db = await openDb();
  const meta = await new Promise<OfflineVideoMeta | null>((resolve, reject) => {
    const tx = db.transaction(META_STORE, 'readonly');
    const req = tx.objectStore(META_STORE).get(slug);
    req.onsuccess = () => resolve((req.result as OfflineVideoMeta) || null);
    req.onerror = () => reject(req.error);
  });
  const tx = db.transaction([META_STORE, CHUNK_STORE], 'readwrite');
  tx.objectStore(META_STORE).delete(slug);
  const chunkStore = tx.objectStore(CHUNK_STORE);
  const count = meta?.chunkCount || 0;
  for (let i = 0; i < count; i++) {
    chunkStore.delete(`${slug}:${i}`);
  }
  await txDone(tx);
}

async function cleanupPartialChunks(db: IDBDatabase, slug: string, chunkCount: number): Promise<void> {
  try {
    const tx = db.transaction([META_STORE, CHUNK_STORE], 'readwrite');
    tx.objectStore(META_STORE).delete(slug);
    const chunkStore = tx.objectStore(CHUNK_STORE);
    for (let i = 0; i < chunkCount; i++) {
      chunkStore.delete(`${slug}:${i}`);
    }
    await txDone(tx);
  } catch {
    // Ignore cleanup failures
  }
}

export async function getOfflineVideoBlobUrl(slug: string): Promise<string | null> {
  const meta = await getOfflineMeta(slug);
  if (!meta || meta.chunkCount <= 0) return null;
  const db = await openDb();
  const blobs: Blob[] = [];
  for (let i = 0; i < meta.chunkCount; i++) {
    const blob = await new Promise<Blob | undefined>((resolve, reject) => {
      const tx = db.transaction(CHUNK_STORE, 'readonly');
      const req = tx.objectStore(CHUNK_STORE).get(`${slug}:${i}`);
      req.onsuccess = () => resolve(req.result as Blob | undefined);
      req.onerror = () => reject(req.error);
    });
    if (!blob) return null;
    blobs.push(blob);
  }
  const combined = new Blob(blobs, { type: meta.mimeType || 'video/mp4' });
  return URL.createObjectURL(combined);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(1)} MB`;
}

export async function downloadOfflineVideo(opts: {
  item: MediaItem;
  sourceKind: 'r2' | 'drive';
  streamBaseUrl?: string;
  signal?: AbortSignal;
  onProgress?: (p: OfflineDownloadProgress) => void;
}): Promise<OfflineVideoMeta> {
  const { item, sourceKind, streamBaseUrl = '', signal, onProgress } = opts;
  const base = streamBaseUrl.trim().replace(/\/+$/, '');
  const endpoint = `${base}/api/download/${encodeURIComponent(item.slug)}`;

  const db = await openDb();
  let offset = 0;
  let chunkIndex = 0;
  let totalBytes = 0;
  let mimeType = 'video/mp4';

  try {
    let chunkRetries = 0;
    while (true) {
      if (signal?.aborted) {
        throw new DOMException('Download cancelled', 'AbortError');
      }

      const endReq = offset + CHUNK_SIZE - 1;
      let res: Response;
      try {
        res = await fetch(endpoint, {
          method: 'GET',
          headers: { Range: `bytes=${offset}-${endReq}` },
          cache: 'no-store',
          signal,
        });
      } catch (netErr) {
        if (signal?.aborted) throw netErr;
        chunkRetries += 1;
        if (chunkRetries <= 4) {
          await new Promise((r) => setTimeout(r, chunkRetries * 1200));
          continue;
        }
        throw netErr;
      }

      if ((res.status === 502 || res.status === 503 || res.status === 504) && chunkRetries < 4) {
        chunkRetries += 1;
        await new Promise((r) => setTimeout(r, chunkRetries * 1400));
        continue;
      }

      if (res.status === 429) {
        const q = (await res.json().catch(() => ({}))) as R2QuotaStatus;
        const err = new Error(
          q.message || 'Monthly request limit reached. Try after reset.'
        ) as QuotaBlockedError;
        err.code = 'QUOTA_EXCEEDED';
        err.quota = q;
        throw err;
      }

      if (res.status === 403) {
        throw new Error('Downloads are only allowed for R2, Drive and Telegram videos.');
      }

      if (!res.ok && res.status !== 206) {
        throw new Error(`Download failed (HTTP ${res.status}).`);
      }
      chunkRetries = 0;

      const ct = res.headers.get('content-type');
      if (ct && !ct.includes('json')) {
        mimeType = ct.split(';')[0].trim() || mimeType;
      }

      const cr = res.headers.get('content-range') || '';
      const totalMatch = cr.match(/\/(\d+)/);
      if (totalMatch?.[1]) {
        totalBytes = Number(totalMatch[1]);
      }

      let buf: ArrayBuffer;
      try {
        buf = await res.arrayBuffer();
        const expectedLen = Number(res.headers.get('content-length') || 0);
        if (Number.isFinite(expectedLen) && expectedLen > 0 && buf.byteLength !== expectedLen) {
          throw new Error(`Incomplete chunk (${buf.byteLength}/${expectedLen})`);
        }
      } catch (readErr) {
        if (signal?.aborted) throw readErr;
        chunkRetries += 1;
        if (chunkRetries <= 4) {
          await new Promise((r) => setTimeout(r, chunkRetries * 1200));
          continue;
        }
        throw readErr;
      }
      chunkRetries = 0;
      if (buf.byteLength === 0) break;

      const chunkBlob = new Blob([buf], { type: mimeType });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(CHUNK_STORE, 'readwrite');
        tx.objectStore(CHUNK_STORE).put(chunkBlob, `${item.slug}:${chunkIndex}`);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });

      offset += buf.byteLength;
      chunkIndex += 1;

      if (totalBytes <= 0 && res.status === 200) {
        totalBytes = offset;
      }

      const pct = totalBytes > 0 ? Math.min(99, Math.round((offset / totalBytes) * 100)) : 50;
      onProgress?.({
        slug: item.slug,
        loadedBytes: offset,
        totalBytes: totalBytes || offset,
        percent: pct,
      });

      if (totalBytes > 0 && offset >= totalBytes) {
        break;
      }
      if (res.status === 200) {
        break;
      }
    }

    const meta: OfflineVideoMeta = {
      slug: item.slug,
      title: item.title,
      subtitle: item.subtitle,
      category: item.category,
      poster: item.poster,
      durationLabel: item.durationLabel,
      quality: item.quality,
      mimeType,
      totalBytes: totalBytes || offset,
      chunkCount: chunkIndex,
      sourceKind,
      downloadedAt: Date.now(),
    };

    const metaTx = db.transaction(META_STORE, 'readwrite');
    metaTx.objectStore(META_STORE).put(meta);
    await txDone(metaTx);

    onProgress?.({
      slug: item.slug,
      loadedBytes: meta.totalBytes,
      totalBytes: meta.totalBytes,
      percent: 100,
    });

    return meta;
  } catch (err) {
    await cleanupPartialChunks(db, item.slug, chunkIndex + 1);
    throw err;
  }
}
