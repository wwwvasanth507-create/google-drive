export interface StudioEnv {
  PC_NODE_URL?: string;
  PC_NODE_KEY?: string;
  R2_SYNC_URL?: string;
  ADMIN_SYNC_KEY?: string;
  SESSION_SECRET?: string;
  ALLOW_GITHUB_STORAGE?: string;
  GITHUB_TOKEN?: string;
  STUDIO_PASSCODE?: string;
  GITHUB_OWNER?: string;
  GITHUB_REPO?: string;
  GITHUB_BRANCH?: string;
  SITE_URL?: string;
  ASSETS?: Fetcher;
}

interface MediaChapter {
  label: string;
  timeSeconds: number;
  description: string;
  tint: string;
}

interface MediaItem {
  slug: string;
  title: string;
  subtitle: string;
  description: string;
  category: string;
  badge: string;
  year: string;
  durationLabel: string;
  quality: string;
  sizeLabel: string;
  formatNote?: string;
  poster: string;
  banner: string;
  directUrl: string;
  streamType?: 'mp4' | 'hls';
  seriesId?: string;
  seriesTitle?: string;
  season?: number;
  episode?: number;
  featured?: boolean;
  heroBadge?: string;
  hidden?: boolean;
  tags: string[];
  chapters: MediaChapter[];
}

interface SiteConfig {
  siteUrl?: string;
  brandName?: string;
  tagline?: string;
  logoUrl?: string;
  announcementText?: string;
  announcementEnabled?: boolean;
  announcementColor?: 'blue' | 'amber' | 'rose' | 'green';
  defaultTheme?: 'light' | 'dark';
  autoPlayNextDefault?: boolean;
  resumePlaybackEnabled?: boolean;
  showHeroSection?: boolean;
  exploreHeading?: string;
  searchPlaceholder?: string;
  footerText?: string;
  categoryOrder?: string[];
  hiddenCategories?: string[];
  maintenanceMode?: boolean;
  maintenanceMessage?: string;
  liveSyncSeconds?: number;
  forceInstallApp?: boolean;
  r2QuotaEnabled?: boolean;
  r2MonthlyLimit?: number;
  r2QuotaMessage?: string;
}

interface CatalogDatabase {
  version: string;
  streamBaseUrl?: string;
  heroTitle?: string;
  heroSlugs?: string[];
  siteConfig?: SiteConfig;
  items: MediaItem[];
}

interface TgMediaPart {
  msgId: number;
  size: number;
}

interface TgHlsSegment {
  name: string;
  msgId: number;
  size: number;
  duration: number;
}

interface VaultMediaSource {
  r2Key?: string;
  r2Url?: string;
  youtubeId?: string;
  sourceId?: string;
  tgChannel?: string;
  tgMsgId?: number;
  tgParts?: TgMediaPart[];
  tgHlsSegments?: TgHlsSegment[];
  mimeType: string;
  ext: string;
}

type VaultDatabase = Record<string, VaultMediaSource>;

const DEFAULT_OWNER = 'wwwvasanth507-create';
const DEFAULT_REPO = 'google-drive';
const DEFAULT_BRANCH = 'main';
const DEFAULT_SITE_URL = 'https://vk.720725115113.workers.dev';
const DEFAULT_STUDIO_URL = 'https://lumina.www-vasanth2025.workers.dev';
const SESSION_COOKIE = 'lumina_studio_session';
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36';
const YT_ANDROID_UA = 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip';

function getRepoConfig(env: StudioEnv) {
  const siteUrl = (env.SITE_URL || DEFAULT_SITE_URL).trim().replace(/\/+$/, '');
  const pcNodeUrl = (env.PC_NODE_URL || '').trim().replace(/\/+$/, '');
  const pcNodeKey = (env.PC_NODE_KEY || '').trim();
  const r2SyncUrl = (env.R2_SYNC_URL || siteUrl).trim().replace(/\/+$/, '');
  const adminSyncKey = (env.ADMIN_SYNC_KEY || pcNodeKey).trim();
  const token = (env.GITHUB_TOKEN || '').trim();
  const passcode = (env.STUDIO_PASSCODE || '').trim();
  const allowGithub = env.ALLOW_GITHUB_STORAGE === '1';
  const sessionSalt = (env.SESSION_SECRET || pcNodeKey || token).trim();
  return {
    owner: (env.GITHUB_OWNER || DEFAULT_OWNER).trim(),
    repo: (env.GITHUB_REPO || DEFAULT_REPO).trim(),
    branch: (env.GITHUB_BRANCH || DEFAULT_BRANCH).trim(),
    token,
    passcode,
    siteUrl,
    studioUrl: DEFAULT_STUDIO_URL,
    pcNodeUrl,
    pcNodeKey,
    r2SyncUrl,
    adminSyncKey,
    allowGithub,
    storageMode: pcNodeUrl || !allowGithub ? ('pc-db' as const) : ('github' as const),
    sessionSalt,
  };
}

function json(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function constantTimeEquals(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const maxLen = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (ab[i] || 0) ^ (bb[i] || 0);
  }
  return diff === 0;
}

const loginFailures = new Map<string, { count: number; resetAt: number }>();

function checkLoginRateLimit(ip: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const entry = loginFailures.get(ip);
  if (!entry || now >= entry.resetAt) return { allowed: true, retryAfterSec: 0 };
  if (entry.count >= 8) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function recordLoginFailure(ip: string): void {
  const now = Date.now();
  if (loginFailures.size > 500) {
    const oldest = loginFailures.keys().next().value;
    if (oldest !== undefined) loginFailures.delete(oldest);
  }
  const entry = loginFailures.get(ip);
  if (!entry || now >= entry.resetAt) {
    loginFailures.set(ip, { count: 1, resetAt: now + 5 * 60 * 1000 });
  } else {
    entry.count += 1;
  }
}

function isSafeExternalHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
    if (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) return false;
    const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4) {
      const a = Number(ipv4[1]);
      const b = Number(ipv4[2]);
      if (
        a === 0 ||
        a === 10 ||
        a === 127 ||
        (a === 169 && b === 254) ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        a >= 224
      ) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

async function signSessionToken(passcode: string, secretSalt: string, expMs: number): Promise<string> {
  const payload = String(expMs);
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(`${passcode}:${secretSalt}:lumina-studio-v1`),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  const sigHex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${payload}.${sigHex}`;
}

async function verifySessionToken(
  token: string,
  passcode: string,
  secretSalt: string
): Promise<boolean> {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const expMs = Number(parts[0]);
  if (!Number.isFinite(expMs) || Date.now() > expMs) return false;
  const expected = await signSessionToken(passcode, secretSalt, expMs);
  return constantTimeEquals(token, expected);
}

function getCookie(request: Request, name: string): string | null {
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

async function isAuthorized(request: Request, env: StudioEnv): Promise<boolean> {
  const cfg = getRepoConfig(env);
  if (!cfg.passcode || !cfg.sessionSalt) return false;

  const auth = request.headers.get('Authorization') || '';
  if (auth.startsWith('Bearer ')) {
    const candidate = auth.slice(7).trim();
    if (constantTimeEquals(candidate, cfg.passcode)) return true;
  }

  const cookieVal = getCookie(request, SESSION_COOKIE);
  if (!cookieVal) return false;
  return verifySessionToken(cookieVal, cfg.passcode, cfg.sessionSalt);
}

function githubHeaders(token: string, accept = 'application/vnd.github+json'): HeadersInit {
  return {
    Authorization: `Bearer ${token}`,
    Accept: accept,
    'User-Agent': 'LUMINA-Cloud-Studio/2.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

async function ghFetchJson<T>(url: string, token: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      ...githubHeaders(token),
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers || {}),
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`GitHub API ${res.status}: ${errText.slice(0, 240)}`);
  }
  return (await res.json()) as T;
}

async function ghReadRawFile(
  owner: string,
  repo: string,
  branch: string,
  filePath: string,
  token: string
): Promise<string> {
  const url = `https://api.github.com/repos/${owner}/${repo}/contents/${filePath}?ref=${encodeURIComponent(
    branch
  )}`;
  const res = await fetch(url, {
    headers: {
      ...githubHeaders(token, 'application/vnd.github.raw+json'),
      'Cache-Control': 'no-cache',
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Failed reading ${filePath} (${res.status}): ${errText.slice(0, 180)}`);
  }
  return await res.text();
}

const CATALOG_PAGE_SIZE = 50;
const MONOLITHIC_SYNC_LIMIT = 5000;
const shardSnapshots = new WeakMap<object, Map<string, string>>();

function normalizeCategoryKey(category: string): string {
  const clean = String(category || 'uncategorized')
    .trim()
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return clean || 'uncategorized';
}

function vaultShardBucket(slug: string): string {
  const s = String(slug || '');
  let hash = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return ((hash >>> 0) & 0xff).toString(16).padStart(2, '0');
}

function normalizeSlugSafe(slug: string): string {
  return String(slug || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');
}

function vaultShardPath(slug: string): string {
  const safe = normalizeSlugSafe(slug);
  if (!safe) throw new Error(`Invalid media slug for vault shard: ${slug}`);
  return `src/worker/vault-shards/${vaultShardBucket(safe)}/${safe}.json`;
}

function searchBucketKey(title: string): string {
  const first = String(title || '').trim().toLowerCase().charAt(0);
  if (/^[a-z0-9]$/.test(first)) return first;
  return '_';
}

function buildStudioShardsMap(
  catalog: CatalogDatabase,
  vault: VaultDatabase
): Map<string, string> {
  const files = new Map<string, string>();
  const visibleItems = (catalog.items || []).filter((i) => i && i.slug && !i.hidden);
  const byCategory = new Map<string, { label: string; items: MediaItem[] }>();
  const searchBuckets = new Map<string, Array<Record<string, unknown>>>();

  for (const item of visibleItems) {
    const label = String(item.category || 'Uncategorized').trim() || 'Uncategorized';
    const key = normalizeCategoryKey(label);
    const existing = byCategory.get(key) || { label, items: [] };
    existing.items.push(item);
    byCategory.set(key, existing);

    const bKey = searchBucketKey(item.title);
    const list = searchBuckets.get(bKey) || [];
    list.push({
      slug: item.slug,
      title: item.title,
      category: item.category,
      year: item.year,
      poster: item.poster,
      quality: item.quality,
      badge: item.badge,
      sizeLabel: item.sizeLabel,
      durationLabel: item.durationLabel,
      subtitle: item.subtitle,
      tags: Array.isArray(item.tags) ? item.tags.slice(0, 6) : [],
      ...(item.seriesId ? { seriesId: item.seriesId } : {}),
      ...(item.seriesTitle ? { seriesTitle: item.seriesTitle } : {}),
      ...(typeof item.season === 'number' ? { season: item.season } : {}),
      ...(typeof item.episode === 'number' ? { episode: item.episode } : {}),
    });
    searchBuckets.set(bKey, list);
  }

  const totalPagesAll = Math.max(1, Math.ceil(visibleItems.length / CATALOG_PAGE_SIZE));
  const categoriesMeta: Record<string, { label: string; key: string; totalItems: number; totalPages: number }> = {};

  for (let p = 1; p <= totalPagesAll; p++) {
    const slice = visibleItems.slice((p - 1) * CATALOG_PAGE_SIZE, p * CATALOG_PAGE_SIZE);
    files.set(
      `public/data/pages/all/page-${String(p).padStart(4, '0')}.json`,
      JSON.stringify({
        version: catalog.version,
        scope: 'all',
        label: 'All',
        page: p,
        pageSize: CATALOG_PAGE_SIZE,
        totalItems: visibleItems.length,
        totalPages: totalPagesAll,
        hasMore: p < totalPagesAll,
        items: slice,
      })
    );
  }

  for (const [key, group] of byCategory.entries()) {
    const totalPages = Math.max(1, Math.ceil(group.items.length / CATALOG_PAGE_SIZE));
    categoriesMeta[key] = {
      label: group.label,
      key,
      totalItems: group.items.length,
      totalPages,
    };
    for (let p = 1; p <= totalPages; p++) {
      const slice = group.items.slice((p - 1) * CATALOG_PAGE_SIZE, p * CATALOG_PAGE_SIZE);
      files.set(
        `public/data/pages/${key}/page-${String(p).padStart(4, '0')}.json`,
        JSON.stringify({
          version: catalog.version,
          scope: key,
          label: group.label,
          page: p,
          pageSize: CATALOG_PAGE_SIZE,
          totalItems: group.items.length,
          totalPages,
          hasMore: p < totalPages,
          items: slice,
        })
      );
    }
  }

  for (const [bKey, entries] of searchBuckets.entries()) {
    files.set(`public/data/search/${bKey}.json`, JSON.stringify(entries));
  }

  files.set(
    'public/data/meta.json',
    JSON.stringify({
      version: catalog.version,
      pageSize: CATALOG_PAGE_SIZE,
      totalItems: visibleItems.length,
      totalPagesAll,
      categories: categoriesMeta,
      updatedAt: new Date().toISOString(),
      streamBaseUrl: catalog.streamBaseUrl,
      heroTitle: catalog.heroTitle,
      heroSlugs: catalog.heroSlugs,
      siteConfig: catalog.siteConfig,
    })
  );

  for (const [slug, source] of Object.entries(vault || {})) {
    if (!slug || !source) continue;
    files.set(vaultShardPath(slug), JSON.stringify(source));
  }

  return files;
}

interface PendingPcPayload {
  catalog: CatalogDatabase;
  vault: VaultDatabase;
  prevShards?: Map<string, string>;
  nextShards: Map<string, string>;
}

const pendingPcWrites = new WeakMap<object, PendingPcPayload>();

async function mirrorShardsToR2(
  r2SyncUrl: string,
  adminSyncKey: string,
  prevShards: Map<string, string> | undefined,
  nextShards: Map<string, string>
): Promise<void> {
  if (!r2SyncUrl || !adminSyncKey) return;
  const ops: Array<{ path: string; content?: string; delete?: boolean }> = [];
  for (const [p, content] of nextShards.entries()) {
    if (!prevShards || prevShards.get(p) !== content) {
      ops.push({ path: p, content });
    }
  }
  if (prevShards) {
    for (const prevPath of prevShards.keys()) {
      if (!nextShards.has(prevPath)) {
        ops.push({ path: prevPath, delete: true });
      }
    }
  }
  const chunkSize = 40;
  for (let i = 0; i < ops.length; i += chunkSize) {
    const batch = ops.slice(i, i + chunkSize);
    await fetch(`${r2SyncUrl}/api/admin/r2-meta/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Lumina-Admin-Key': adminSyncKey,
      },
      body: JSON.stringify({ files: batch }),
      signal: AbortSignal.timeout(15000),
    }).catch(() => {});
  }
}

async function readRepoDatabase(env: StudioEnv): Promise<{
  catalog: CatalogDatabase;
  vault: VaultDatabase;
  headSha: string;
  commitMessage: string;
  commitDate: string;
}> {
  const cfg = getRepoConfig(env);

  // Default: Home PC Database (ZERO GitHub commits, GitHub stays code-only!)
  if (cfg.storageMode === 'pc-db') {
    if (!cfg.pcNodeUrl || !cfg.pcNodeKey) {
      throw new Error(
        'Home PC Database is not configured yet. Set PC_NODE_URL and PC_NODE_KEY on lumina-studio (GitHub commits are disabled).'
      );
    }
    let res: Response;
    try {
      res = await fetch(`${cfg.pcNodeUrl}/export`, {
        method: 'GET',
        headers: {
          'X-Lumina-PC-Key': cfg.pcNodeKey,
          'Cache-Control': 'no-cache',
        },
        signal: AbortSignal.timeout(10000),
      });
    } catch {
      throw new Error(
        'Home PC Database is offline or unreachable. Turn on your PC + cloudflared tunnel to save changes (GitHub commits are disabled).'
      );
    }
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '');
      throw new Error(`Home PC Database error (${res.status}): ${errTxt.slice(0, 180)}`);
    }
    const payload = (await res.json()) as {
      catalog?: CatalogDatabase;
      vault?: VaultDatabase;
      headSha?: string;
      commitMessage?: string;
      commitDate?: string;
    };
    const catalog = payload.catalog || { version: '1.0.0', items: [] };
    const vault = payload.vault || {};
    if (!Array.isArray(catalog.items)) catalog.items = [];
    shardSnapshots.set(catalog, buildStudioShardsMap(catalog, vault));
    return {
      catalog,
      vault,
      headSha: payload.headSha || `pc-${catalog.version || '1.0.0'}`,
      commitMessage: payload.commitMessage || 'Home PC SQLite DB',
      commitDate: payload.commitDate || new Date().toISOString(),
    };
  }

  // Legacy opt-in GitHub mode (only when ALLOW_GITHUB_STORAGE=1 AND PC_NODE_URL is unset)
  const { owner, repo, branch, token } = cfg;
  if (!token) throw new Error('GITHUB_TOKEN is not configured');

  const [catalogRaw, vaultRaw, commitInfo] = await Promise.all([
    ghReadRawFile(owner, repo, branch, 'public/data/catalog.json', token),
    ghReadRawFile(owner, repo, branch, 'src/worker/vault.json', token),
    ghFetchJson<{
      sha: string;
      commit?: { message?: string; committer?: { date?: string } };
    }>(`https://api.github.com/repos/${owner}/${repo}/commits/${encodeURIComponent(branch)}`, token),
  ]);

  const catalog = JSON.parse(catalogRaw) as CatalogDatabase;
  const vault = JSON.parse(vaultRaw) as VaultDatabase;
  if (!Array.isArray(catalog.items)) catalog.items = [];
  shardSnapshots.set(catalog, buildStudioShardsMap(catalog, vault));

  return {
    catalog,
    vault,
    headSha: commitInfo.sha,
    commitMessage: commitInfo.commit?.message || '',
    commitDate: commitInfo.commit?.committer?.date || '',
  };
}

interface GitFileWrite {
  path: string;
  content: string;
  encoding: 'utf-8' | 'base64';
  delete?: boolean;
}

async function commitAtomicFiles(
  env: StudioEnv,
  files: GitFileWrite[],
  message: string
): Promise<{ sha: string }> {
  const cfg = getRepoConfig(env);

  // Default: Save directly to Home PC SQLite DB + best-effort R2 shard mirror (NO GitHub commits!)
  if (cfg.storageMode === 'pc-db') {
    if (!cfg.pcNodeUrl || !cfg.pcNodeKey) {
      throw new Error(
        'Home PC Database is not configured. Set PC_NODE_URL and PC_NODE_KEY on lumina-studio.'
      );
    }

    // 1. Upload any poster images directly to Home PC disk (lumina-data/posters/)
    const posterFiles = files.filter((f) => !f.delete && f.encoding === 'base64' && f.path.startsWith('public/posters/'));
    for (const pf of posterFiles) {
      const filename = pf.path.slice('public/posters/'.length);
      const upRes = await fetch(`${cfg.pcNodeUrl}/posters/${encodeURIComponent(filename)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Lumina-PC-Key': cfg.pcNodeKey,
        },
        body: JSON.stringify({ base64: pf.content }),
        signal: AbortSignal.timeout(15000),
      });
      if (!upRes.ok) {
        const errTxt = await upRes.text().catch(() => '');
        throw new Error(`Failed saving poster to PC (${upRes.status}): ${errTxt.slice(0, 140)}`);
      }
    }

    // 2. Push catalog, vault, meta, and changelog entry atomically into Home PC SQLite DB
    const pending = pendingPcWrites.get(files);
    if (!pending) {
      throw new Error('Missing PC database payload snapshot for commit.');
    }
    const { catalog, vault, prevShards, nextShards } = pending;
    const pushRes = await fetch(`${cfg.pcNodeUrl}/sync/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Lumina-PC-Key': cfg.pcNodeKey,
      },
      body: JSON.stringify({
        replaceAll: true,
        allowEmpty: true,
        message,
        meta: {
          version: catalog.version,
          streamBaseUrl: catalog.streamBaseUrl,
          heroTitle: catalog.heroTitle,
          heroSlugs: catalog.heroSlugs,
          siteConfig: catalog.siteConfig,
        },
        items: catalog.items || [],
        vault: vault || {},
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!pushRes.ok) {
      const errTxt = await pushRes.text().catch(() => '');
      throw new Error(`Home PC Database save failed (${pushRes.status}): ${errTxt.slice(0, 200)}`);
    }
    const result = (await pushRes.json().catch(() => ({}))) as { sha?: string };

    // 3. Best-effort sync of changed shards to Cloudflare R2 (24/7 failover if PC loses power — NO GitHub!)
    await mirrorShardsToR2(cfg.r2SyncUrl, cfg.adminSyncKey, prevShards, nextShards);

    return { sha: result.sha || `pc-${catalog.version}` };
  }

  const { owner, repo, branch, token } = cfg;
  if (!token) throw new Error('GITHUB_TOKEN is not configured');
  const base = `https://api.github.com/repos/${owner}/${repo}`;

  const refData = await ghFetchJson<{ object: { sha: string } }>(
    `${base}/git/ref/heads/${encodeURIComponent(branch)}`,
    token
  );
  const headSha = refData.object.sha;

  const commitData = await ghFetchJson<{ tree: { sha: string } }>(
    `${base}/git/commits/${headSha}`,
    token
  );
  const baseTreeSha = commitData.tree.sha;

  // Guard against GitHub API 422 GitRPC::BadObjectState when deleting a shard path
  // that does not exist yet in the repository's base tree.
  let effectiveFiles = files;
  if (files.some((f) => f.delete)) {
    try {
      const existingTree = await ghFetchJson<{
        tree?: Array<{ path?: string; type?: string }>;
      }>(`${base}/git/trees/${baseTreeSha}?recursive=1`, token);
      const existingPaths = new Set(
        (existingTree.tree || [])
          .filter((entry) => entry.type === 'blob' && typeof entry.path === 'string')
          .map((entry) => entry.path as string)
      );
      effectiveFiles = files.filter((f) => !f.delete || existingPaths.has(f.path));
    } catch {
      // If tree inspection fails, skip optional shard deletes instead of failing the whole commit
      effectiveFiles = files.filter((f) => !f.delete);
    }
  }

  const blobs: Array<{ path: string; mode: string; type: string; sha: string | null }> = [];
  const BLOB_CHUNK_SIZE = 10;
  for (let i = 0; i < effectiveFiles.length; i += BLOB_CHUNK_SIZE) {
    const chunk = effectiveFiles.slice(i, i + BLOB_CHUNK_SIZE);
    const created = await Promise.all(
      chunk.map(async (file) => {
        if (file.delete) {
          return {
            path: file.path,
            mode: '100644',
            type: 'blob',
            sha: null as string | null,
          };
        }
        const blob = await ghFetchJson<{ sha: string }>(`${base}/git/blobs`, token, {
          method: 'POST',
          body: JSON.stringify({ content: file.content, encoding: file.encoding }),
        });
        return {
          path: file.path,
          mode: '100644',
          type: 'blob',
          sha: blob.sha as string | null,
        };
      })
    );
    blobs.push(...created);
  }

  const treeData = await ghFetchJson<{ sha: string }>(`${base}/git/trees`, token, {
    method: 'POST',
    body: JSON.stringify({
      base_tree: baseTreeSha,
      tree: blobs,
    }),
  });

  const newCommit = await ghFetchJson<{ sha: string }>(`${base}/git/commits`, token, {
    method: 'POST',
    body: JSON.stringify({
      message: `${message} [skip ci]`,
      tree: treeData.sha,
      parents: [headSha],
    }),
  });

  await ghFetchJson(`${base}/git/refs/heads/${encodeURIComponent(branch)}`, token, {
    method: 'PATCH',
    body: JSON.stringify({ sha: newCommit.sha, force: false }),
  });

  return { sha: newCommit.sha };
}

function slugify(text: string): string {
  return (
    String(text || '')
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || `media-${Date.now()}`
  );
}

function bumpCatalogVersion(prevVersion?: string): string {
  const now = new Date();
  const prefix = `${now.getUTCFullYear()}.${String(now.getUTCMonth() + 1).padStart(
    2,
    '0'
  )}.${String(now.getUTCDate()).padStart(2, '0')}`;
  const parts = String(prevVersion || '').split('.');
  const prevPrefix = parts.slice(0, 3).join('.');
  const prevSeq = Number(parts[3] || 0);
  const nextSeq = prevPrefix === prefix && Number.isFinite(prevSeq) ? prevSeq + 1 : 1;
  return `${prefix}.${nextSeq}`;
}

function formatDuration(totalSeconds: number): string {
  const secs = Math.max(0, Math.round(Number(totalSeconds) || 0));
  if (!secs) return 'HD Stream';
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return s > 0 && m < 15 ? `${m}m ${s}s` : `${m}m`;
  return `${s}s`;
}

function formatSize(bytes: number): string {
  const b = Number(bytes) || 0;
  if (b <= 0) return 'HD Stream';
  if (b < 1024 * 1024) return `${Math.max(1, Math.round(b / 1024))} KB`;
  const mb = b / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(1)} MB`;
}

function extractYouTubeId(raw: string): string | null {
  const s = String(raw || '').trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
  const m = s.match(
    /(?:youtube\.com\/watch\?(?:.*&)?v=|youtu\.be\/|youtube\.com\/shorts\/|youtube\.com\/live\/|youtube\.com\/embed\/)([a-zA-Z0-9_-]{11})/i
  );
  return m?.[1] || null;
}

function extractDriveId(raw: string): string | null {
  const s = String(raw || '').trim();
  const m = s.match(/(?:\/file\/d\/|\/d\/|[?&]id=)([a-zA-Z0-9_-]{15,120})/);
  if (m?.[1]) return m[1];
  if (/^[a-zA-Z0-9_-]{20,120}$/.test(s) && !s.includes('http') && !s.includes('.')) return s;
  return null;
}

function detectSourceKind(raw: string): 'youtube' | 'drive' | 'r2' | 'r2-key' {
  const s = String(raw || '').trim();
  if (extractYouTubeId(s) && (s.includes('youtu') || /^[a-zA-Z0-9_-]{11}$/.test(s))) {
    return 'youtube';
  }
  if (/\.(mp4|mkv|webm|mov|m3u8)$/i.test(s) && !/^https?:\/\//i.test(s)) {
    return 'r2-key';
  }
  if (extractDriveId(s)) return 'drive';
  if (/^https?:\/\//i.test(s)) return 'r2';
  return 'r2-key';
}

function normalizeExternalPosterUrl(rawInput: string): string {
  const clean = String(rawInput || '').trim();
  if (!clean) return '';
  if (clean.includes('drive.google.com')) {
    const driveId = extractDriveId(clean);
    if (driveId) return `https://lh3.googleusercontent.com/d/${driveId}=w1000`;
  }
  return clean;
}

async function fetchYouTubeMeta(videoId: string) {
  let title = '';
  let author = 'LUMINA Cinema';
  let description = '';
  let durationSec = 0;
  let keywords: string[] = [];
  let sizeLabel = 'HD Stream';
  const year = String(new Date().getUTCFullYear());
  let thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

  try {
    const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': YT_ANDROID_UA },
      body: JSON.stringify({
        videoId,
        context: {
          client: {
            clientName: 'ANDROID',
            clientVersion: '20.10.38',
            androidSdkVersion: 34,
            osName: 'Android',
            osVersion: '14',
          },
        },
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        videoDetails?: {
          title?: string;
          author?: string;
          lengthSeconds?: string;
          keywords?: string[];
          shortDescription?: string;
        };
        streamingData?: { formats?: Array<{ url?: string }> };
      };
      const vd = data.videoDetails || {};
      title = vd.title || '';
      author = vd.author || author;
      durationSec = Number(vd.lengthSeconds || 0);
      keywords = Array.isArray(vd.keywords) ? vd.keywords.slice(0, 6) : [];
      const rawDesc = String(vd.shortDescription || '')
        .replace(/https?:\/\/\S+/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
      description = rawDesc ? rawDesc.slice(0, 200) + (rawDesc.length > 200 ? '...' : '') : '';
      const muxed = (data.streamingData?.formats || []).find((f) => Boolean(f.url));
      if (muxed?.url) {
        const r = await fetch(muxed.url, {
          headers: { 'User-Agent': YT_ANDROID_UA, Range: 'bytes=0-1' },
          signal: AbortSignal.timeout(4000),
        });
        const cr = r.headers.get('content-range') || '';
        await r.body?.cancel().catch(() => {});
        const m = cr.match(/\/(\d+)/);
        if (m?.[1]) sizeLabel = formatSize(Number(m[1]));
      }
    }
  } catch {
    // Fallback cleanly
  }

  try {
    const maxThumb = `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`;
    const head = await fetch(maxThumb, { method: 'HEAD', signal: AbortSignal.timeout(4000) });
    if (head.ok) thumbnailUrl = maxThumb;
  } catch {
    // Keep hqdefault
  }

  return {
    title: title || `Video ${videoId}`,
    author,
    description: description || `${title || 'Video'} in LUMINA Cinema.`,
    durationLabel: formatDuration(durationSec),
    durationSec,
    sizeLabel,
    quality: 'HD Stream',
    year,
    tags: keywords.length > 0 ? keywords : ['Music Video', 'HD', year],
    thumbnailUrl,
  };
}

async function probeDriveMeta(sourceId: string) {
  const url = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
    sourceId
  )}&export=download&confirm=t`;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': BROWSER_UA, Range: 'bytes=0-32767' },
      redirect: 'follow',
      signal: AbortSignal.timeout(10000),
    });
    const cr = res.headers.get('content-range') || '';
    const m = cr.match(/\/(\d+)/);
    const total = m?.[1] ? Number(m[1]) : Number(res.headers.get('content-length') || 0);
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    const buf = new Uint8Array(await res.arrayBuffer());
    const text = new TextDecoder('latin1').decode(buf);
    const isMkv =
      (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) ||
      ct.includes('matroska') ||
      text.includes('matroska');
    const hasHevc = text.includes('V_MPEGH/ISO/HEVC');
    return isMkv
      ? {
          mimeType: 'video/x-matroska',
          ext: 'mkv',
          sizeLabel: formatSize(total),
          quality: hasHevc ? '1080p HEVC' : 'HD MKV',
          formatNote: hasHevc
            ? 'MKV HEVC • Best in Chrome / Edge'
            : 'MKV • Best in Chrome / Edge',
        }
      : {
          mimeType: ct.startsWith('video/') ? ct : 'video/mp4',
          ext: 'mp4',
          sizeLabel: formatSize(total),
          quality: '1080p MP4',
        };
  } catch {
    return { mimeType: 'video/mp4', ext: 'mp4', sizeLabel: 'HD Stream', quality: '1080p MP4' };
  }
}

async function probeR2Meta(r2Url: string) {
  if (!isSafeExternalHttpUrl(r2Url)) {
    return { mimeType: 'video/mp4', ext: 'mp4', sizeLabel: 'Invalid URL', quality: '1080p R2' };
  }
  try {
    const res = await fetch(r2Url, { method: 'HEAD', signal: AbortSignal.timeout(7000) });
    const ct = (res.headers.get('content-type') || 'video/mp4').toLowerCase();
    const len = Number(res.headers.get('content-length') || 0);
    await res.body?.cancel().catch(() => {});
    const isMkv = r2Url.toLowerCase().endsWith('.mkv') || ct.includes('matroska');
    return {
      mimeType: isMkv ? 'video/x-matroska' : 'video/mp4',
      ext: isMkv ? 'mkv' : 'mp4',
      sizeLabel: formatSize(len),
      quality: isMkv ? 'HD MKV' : '1080p R2',
    };
  } catch {
    return { mimeType: 'video/mp4', ext: 'mp4', sizeLabel: 'R2 Stream', quality: '1080p R2' };
  }
}

async function buildExtractedPayload(body: Record<string, unknown>, prevVersion?: string) {
  const mode = body.mode === 'series' ? 'series' : 'single';
  const externalPosterOnly = body.posterStorage !== 'repo';
  const links = String(body.links || '')
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (links.length === 0) throw new Error('Please paste at least one video link or R2 key.');

  const category = String(body.category || (mode === 'series' ? 'Anime Series' : 'Movies'));
  const year = String(body.year || new Date().getUTCFullYear());
  const customPoster = normalizeExternalPosterUrl(String(body.poster || ''));
  const customBanner = normalizeExternalPosterUrl(String(body.banner || ''));
  const customTitle = String(body.title || '').trim();
  const customSubtitle = String(body.subtitle || '').trim();
  const customDescription = String(body.description || '').trim();
  const customBadge = String(body.badge || '').trim();
  const customHeroBadge = String(body.heroBadge || '').trim();
  const customQuality = String(body.quality || '').trim();
  const customDuration = String(body.durationLabel || '').trim();
  const customSize = String(body.sizeLabel || '').trim();
  const customFormatNote = String(body.formatNote || '').trim();
  const markFeatured = Boolean(body.featured);
  const markHidden = Boolean(body.hidden);
  const customTags = String(body.tags || '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  const customChapters: MediaChapter[] | null = Array.isArray(body.chapters)
    ? body.chapters
        .filter((c) => c && typeof c === 'object' && String((c as MediaChapter).label || '').trim())
        .map((c) => {
          const ch = c as Partial<MediaChapter>;
          return {
            label: String(ch.label || '').trim(),
            timeSeconds: Math.max(0, Number(ch.timeSeconds) || 0),
            description: String(ch.description || '').trim(),
            tint: String(ch.tint || '#1a73e8').trim() || '#1a73e8',
          };
        })
    : null;
  const directR2 = Boolean(body.directR2);

  const items: MediaItem[] = [];
  const vaultEntries: VaultDatabase = {};
  let previewThumbUrl = '';
  let suggestedPosterFile = '';

  if (mode === 'single') {
    const link = links[0];
    const kind = detectSourceKind(link);
    let meta: {
      title?: string;
      author?: string;
      description?: string;
      durationLabel?: string;
      sizeLabel?: string;
      quality?: string;
      year?: string;
      tags?: string[];
      thumbnailUrl?: string;
      mimeType?: string;
      ext?: string;
      formatNote?: string;
    } = {};

    if (kind === 'youtube') {
      meta = await fetchYouTubeMeta(extractYouTubeId(link)!);
      previewThumbUrl = customPoster || meta.thumbnailUrl || '';
    } else if (kind === 'drive') {
      meta = await probeDriveMeta(extractDriveId(link)!);
      previewThumbUrl = customPoster;
    } else if (kind === 'r2') {
      meta = await probeR2Meta(link);
      previewThumbUrl = customPoster;
    } else {
      const isMkv = link.toLowerCase().endsWith('.mkv');
      meta = {
        mimeType: isMkv ? 'video/x-matroska' : 'video/mp4',
        ext: isMkv ? 'mkv' : 'mp4',
        sizeLabel: 'R2 Bucket',
        quality: '1080p R2',
      };
      previewThumbUrl = customPoster;
    }

    const title = customTitle || meta.title || 'New Title';
    const slug = slugify(String(body.slug || title));
    suggestedPosterFile = `${slug}.jpg`;
    const posterPath = customPoster.startsWith('/posters/')
      ? customPoster
      : externalPosterOnly && previewThumbUrl
      ? previewThumbUrl
      : `/posters/${suggestedPosterFile}`;
    const bannerPath = customBanner || posterPath;

    items.push({
      slug,
      title,
      subtitle:
        customSubtitle || (kind === 'youtube' ? `${meta.author || 'LUMINA'} • Official Feature` : `${year} • HD Stream`),
      description: customDescription || meta.description || `${title} in LUMINA Cinema.`,
      category,
      badge: customBadge || (kind === 'youtube' ? 'HD VIDEO' : 'HD STREAM'),
      year: meta.year || year,
      durationLabel: customDuration || meta.durationLabel || 'HD Stream',
      quality: customQuality || meta.quality || 'HD Stream',
      sizeLabel: customSize || meta.sizeLabel || 'HD Stream',
      ...(customFormatNote || meta.formatNote ? { formatNote: customFormatNote || meta.formatNote } : {}),
      ...(markFeatured ? { featured: true } : {}),
      ...(customHeroBadge ? { heroBadge: customHeroBadge } : {}),
      ...(markHidden ? { hidden: true } : {}),
      poster: posterPath,
      banner: bannerPath,
      directUrl: directR2 && kind === 'r2' ? link : '',
      tags: customTags.length > 0 ? customTags : meta.tags || [category, year],
      chapters:
        customChapters && customChapters.length > 0
          ? customChapters
          : [
              { label: 'Opening', timeSeconds: 0, description: 'Opening sequence', tint: '#c28e36' },
              { label: 'Highlight', timeSeconds: 60, description: 'Core showcase', tint: '#14b8a6' },
            ],
    });

    vaultEntries[slug] =
      kind === 'youtube'
        ? { r2Key: `${slug}.mp4`, r2Url: '', youtubeId: extractYouTubeId(link)!, sourceId: '', mimeType: 'video/mp4', ext: 'mp4' }
        : kind === 'drive'
        ? {
            r2Key: `${slug}.${meta.ext || 'mp4'}`,
            r2Url: '',
            sourceId: extractDriveId(link)!,
            mimeType: meta.mimeType || 'video/mp4',
            ext: meta.ext || 'mp4',
          }
        : kind === 'r2'
        ? {
            r2Key: `${slug}.${meta.ext || 'mp4'}`,
            r2Url: link,
            sourceId: '',
            mimeType: meta.mimeType || 'video/mp4',
            ext: meta.ext || 'mp4',
          }
        : {
            r2Key: link,
            r2Url: '',
            sourceId: '',
            mimeType: meta.mimeType || 'video/mp4',
            ext: meta.ext || 'mp4',
          };
  } else {
    const seriesTitle = customTitle || 'New Series';
    const seriesId = slugify(seriesTitle);
    const season = Math.max(1, Number(body.season || 1));
    const startEp = Math.max(1, Number(body.startEp || 1));
    suggestedPosterFile = `${seriesId}-poster.jpg`;
    previewThumbUrl = customPoster;

    for (let i = 0; i < links.length; i++) {
      const link = links[i];
      const epNum = startEp + i;
      const epPad = String(epNum).padStart(2, '0');
      const slug = `${seriesId}-s${season}-e${epPad}`;
      const kind = detectSourceKind(link);
      const meta =
        kind === 'youtube'
          ? await fetchYouTubeMeta(extractYouTubeId(link)!)
          : kind === 'drive'
          ? await probeDriveMeta(extractDriveId(link)!)
          : kind === 'r2'
          ? await probeR2Meta(link)
          : {
              mimeType: link.endsWith('.mkv') ? 'video/x-matroska' : 'video/mp4',
              ext: link.endsWith('.mkv') ? 'mkv' : 'mp4',
              sizeLabel: 'R2 Stream',
              quality: 'HD Stream',
            };
      if (!previewThumbUrl && 'thumbnailUrl' in meta && meta.thumbnailUrl) {
        previewThumbUrl = meta.thumbnailUrl;
      }
      const resolvedSeriesPoster = customPoster.startsWith('/posters/')
        ? customPoster
        : externalPosterOnly && previewThumbUrl
        ? previewThumbUrl
        : `/posters/${suggestedPosterFile}`;
      const resolvedSeriesBanner = customBanner || resolvedSeriesPoster;

      const metaFormatNote =
        'formatNote' in meta && typeof meta.formatNote === 'string' ? meta.formatNote : undefined;
      const resolvedFormatNote = customFormatNote || metaFormatNote;
      const metaExt = 'ext' in meta && typeof meta.ext === 'string' ? meta.ext : 'mp4';
      const metaMime = 'mimeType' in meta && typeof meta.mimeType === 'string' ? meta.mimeType : 'video/mp4';

      items.push({
        slug,
        title: `${seriesTitle} S${season} Ep ${epPad}`,
        subtitle: `Season ${season} Episode ${epPad} • ${customSubtitle || 'HD Series'}`,
        description: customDescription || `${seriesTitle} Season ${season} Episode ${epNum}.`,
        category,
        badge: customBadge || `S${season} • E${epPad}`,
        year,
        durationLabel: customDuration || ('durationLabel' in meta && meta.durationLabel ? meta.durationLabel : '24m'),
        quality: customQuality || meta.quality || 'HD Stream',
        sizeLabel: customSize || meta.sizeLabel || 'HD Stream',
        ...(resolvedFormatNote ? { formatNote: resolvedFormatNote } : {}),
        ...(markFeatured ? { featured: true } : {}),
        ...(customHeroBadge ? { heroBadge: customHeroBadge } : {}),
        ...(markHidden ? { hidden: true } : {}),
        poster: resolvedSeriesPoster,
        banner: resolvedSeriesBanner,
        directUrl: directR2 && kind === 'r2' ? link : '',
        tags: customTags.length > 0 ? customTags : [seriesTitle, category, `Season ${season}`],
        chapters:
          customChapters && customChapters.length > 0
            ? customChapters
            : [
                { label: 'Opening & Recap', timeSeconds: 0, description: 'Opening', tint: '#c28e36' },
                { label: 'Main Story', timeSeconds: 480, description: 'Main plot', tint: '#14b8a6' },
              ],
        seriesId,
        seriesTitle,
        season,
        episode: epNum,
      });

      vaultEntries[slug] =
        kind === 'youtube'
          ? { r2Key: `${slug}.mp4`, r2Url: '', youtubeId: extractYouTubeId(link)!, sourceId: '', mimeType: 'video/mp4', ext: 'mp4' }
          : kind === 'drive'
          ? { r2Key: `${slug}.${metaExt}`, r2Url: '', sourceId: extractDriveId(link)!, mimeType: metaMime, ext: metaExt }
          : kind === 'r2'
          ? { r2Key: `${slug}.${metaExt}`, r2Url: link, sourceId: '', mimeType: metaMime, ext: metaExt }
          : { r2Key: link, r2Url: '', sourceId: '', mimeType: metaMime, ext: metaExt };
    }
  }

  return {
    nextVersion: bumpCatalogVersion(prevVersion),
    externalPosterOnly,
    items,
    vaultEntries,
    previewThumbUrl,
    suggestedPosterFile,
  };
}

function buildCatalogAndVaultWrites(
  catalog: CatalogDatabase,
  vault: VaultDatabase,
  extraFiles: GitFileWrite[] = []
): GitFileWrite[] {
  const writes: GitFileWrite[] = [];

  // Keep legacy monolithic JSON synced while <= 5,000 items for backwards APK compatibility.
  // Above 5,000 items, Studio runs 100% pure sharded mode so commits stay tiny and instant.
  if ((catalog.items || []).length <= MONOLITHIC_SYNC_LIMIT) {
    writes.push(
      { path: 'public/data/catalog.json', content: `${JSON.stringify(catalog, null, 2)}\n`, encoding: 'utf-8' },
      { path: 'src/worker/vault.json', content: `${JSON.stringify(vault, null, 2)}\n`, encoding: 'utf-8' }
    );
  }

  const prevShards = shardSnapshots.get(catalog);
  const nextShards = buildStudioShardsMap(catalog, vault);

  // Only commit changed/added shard files (O(1) diff commits!)
  for (const [path, content] of nextShards.entries()) {
    if (!prevShards || prevShards.get(path) !== content) {
      writes.push({ path, content, encoding: 'utf-8' });
    }
  }
  if (prevShards) {
    for (const prevPath of prevShards.keys()) {
      if (!nextShards.has(prevPath)) {
        writes.push({ path: prevPath, content: '', encoding: 'utf-8', delete: true });
      }
    }
  }

  writes.push(...extraFiles);
  pendingPcWrites.set(writes, { catalog, vault, prevShards, nextShards });
  return writes;
}

function sanitizeFilename(name: string): string {
  return String(name || 'poster.jpg')
    .replace(/[^a-zA-Z0-9_.-]/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 96);
}

function computeDiagnostics(catalog: CatalogDatabase, vault: VaultDatabase) {
  const items = catalog.items || [];
  const slugCounts = new Map<string, number>();
  const categoryStats: Record<string, number> = {};
  const sourceStats = { youtube: 0, drive: 0, r2: 0, telegram: 0, hls: 0, direct: 0 };
  const seriesMap = new Map<
    string,
    {
      seriesId: string;
      seriesTitle: string;
      category: string;
      poster: string;
      banner: string;
      year: string;
      episodeCount: number;
      seasons: Set<number>;
      hiddenCount: number;
    }
  >();
  const showIdSet = new Set<string>();

  for (const it of items) {
    slugCounts.set(it.slug, (slugCounts.get(it.slug) || 0) + 1);
    categoryStats[it.category || 'Uncategorized'] = (categoryStats[it.category || 'Uncategorized'] || 0) + 1;
    const showKey = it.seriesId || it.slug;
    showIdSet.add(showKey);

    const v = vault[it.slug];
    const isHls =
      it.streamType === 'hls' ||
      (Array.isArray(v?.tgHlsSegments) && v.tgHlsSegments.length > 0) ||
      /\.m3u8(\?|$)/i.test(String(it.directUrl || '')) ||
      /\.m3u8(\?|$)/i.test(String(v?.r2Url || '')) ||
      String(v?.mimeType || '').toLowerCase().includes('mpegurl');
    if (isHls) sourceStats.hls++;
    else if (it.directUrl?.trim()) sourceStats.direct++;
    else if (v?.youtubeId) sourceStats.youtube++;
    else if (v?.tgChannel && (Number(v?.tgMsgId) > 0 || (Array.isArray(v?.tgParts) && v.tgParts.length > 0))) sourceStats.telegram++;
    else if (v?.sourceId) sourceStats.drive++;
    else sourceStats.r2++;

    if (it.seriesId) {
      const existing = seriesMap.get(it.seriesId);
      if (existing) {
        existing.episodeCount++;
        if (it.season) existing.seasons.add(it.season);
        if (it.hidden) existing.hiddenCount++;
      } else {
        seriesMap.set(it.seriesId, {
          seriesId: it.seriesId,
          seriesTitle: it.seriesTitle || it.seriesId,
          category: it.category || '',
          poster: it.poster || '',
          banner: it.banner || '',
          year: it.year || '',
          episodeCount: 1,
          seasons: new Set(it.season ? [it.season] : [1]),
          hiddenCount: it.hidden ? 1 : 0,
        });
      }
    }
  }

  const catalogSlugs = new Set(items.map((i) => i.slug));
  const orphanVaultSlugs = Object.keys(vault).filter((k) => !catalogSlugs.has(k));
  const missingVaultSlugs = items
    .filter((i) => !i.directUrl && !vault[i.slug])
    .map((i) => i.slug);
  const duplicateSlugs = Array.from(slugCounts.entries())
    .filter(([, n]) => n > 1)
    .map(([slug]) => slug);
  const brokenHeroSlugs = (catalog.heroSlugs || []).filter(
    (h) => !items.some((i) => i.slug === h || i.seriesId === h)
  );
  const missingPosterSlugs = items.filter((i) => !String(i.poster || '').trim()).map((i) => i.slug);
  const legacyAndroidNotes = items.filter((i) => /android/i.test(i.formatNote || '')).length;

  return {
    totalItems: items.length,
    totalShows: showIdSet.size,
    hiddenCount: items.filter((i) => i.hidden).length,
    featuredCount: items.filter((i) => i.featured).length,
    vaultEntries: Object.keys(vault).length,
    orphanVaultSlugs,
    missingVaultSlugs,
    duplicateSlugs,
    brokenHeroSlugs,
    missingPosterSlugs,
    legacyAndroidNotes,
    categoryStats,
    sourceStats,
    seriesList: Array.from(seriesMap.values()).map((s) => ({
      ...s,
      seasons: Array.from(s.seasons).sort((a, b) => a - b),
    })),
  };
}

function normalizeChaptersInput(raw: unknown): MediaChapter[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((c) => c && typeof c === 'object' && String((c as MediaChapter).label || '').trim())
    .map((c) => {
      const ch = c as Partial<MediaChapter>;
      return {
        label: String(ch.label || '').trim(),
        timeSeconds: Math.max(0, Math.round(Number(ch.timeSeconds) || 0)),
        description: String(ch.description || '').trim(),
        tint: /^#[0-9a-fA-F]{3,8}$/.test(String(ch.tint || '').trim())
          ? String(ch.tint).trim()
          : '#1a73e8',
      };
    });
}

function validateBase64Size(base64: string, maxMb = 4): void {
  const approxBytes = (base64.length * 3) / 4;
  if (approxBytes > maxMb * 1024 * 1024) {
    throw new Error(`Uploaded image exceeds ${maxMb} MB limit. Please compress it first.`);
  }
}

export async function handleStudioApi(request: Request, env: StudioEnv): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (!path.startsWith('/api/')) {
    return null;
  }

  try {
    const cfg = getRepoConfig(env);

    if (request.method === 'GET' && path === '/api/health') {
      const missing: string[] = [];
      if (cfg.storageMode === 'pc-db') {
        if (!cfg.pcNodeUrl) missing.push('PC_NODE_URL');
        if (!cfg.pcNodeKey) missing.push('PC_NODE_KEY');
      } else {
        if (!cfg.token) missing.push('GITHUB_TOKEN');
      }
      if (!cfg.passcode) missing.push('STUDIO_PASSCODE');
      const authed = await isAuthorized(request, env);
      return json({
        ok: true,
        configured: missing.length === 0,
        missing,
        authenticated: authed,
        storageMode: cfg.storageMode,
        owner: cfg.owner,
        repo: cfg.repo,
        branch: cfg.branch,
        siteUrl: cfg.siteUrl,
        studioUrl: cfg.studioUrl,
      });
    }

    if (request.method === 'POST' && path === '/api/auth/login') {
      if (!cfg.sessionSalt || !cfg.passcode) {
        const hint =
          cfg.storageMode === 'pc-db'
            ? 'Cloudflare env vars PC_NODE_KEY (or SESSION_SECRET) and STUDIO_PASSCODE must be set first.'
            : 'Cloudflare env vars GITHUB_TOKEN and STUDIO_PASSCODE must be set first.';
        return json({ error: hint }, 500);
      }
      const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';
      const rl = checkLoginRateLimit(clientIp);
      if (!rl.allowed) {
        return json(
          { error: `Too many failed attempts. Try again in ${rl.retryAfterSec}s.` },
          429,
          { 'Retry-After': String(rl.retryAfterSec) }
        );
      }
      const body = (await request.json().catch(() => ({}))) as { passcode?: string };
      const attempt = String(body.passcode || '').trim();
      if (!attempt || !constantTimeEquals(attempt, cfg.passcode)) {
        recordLoginFailure(clientIp);
        return json({ error: 'Invalid admin passcode.' }, 401);
      }
      loginFailures.delete(clientIp);
      const expMs = Date.now() + 30 * 24 * 60 * 60 * 1000;
      const token = await signSessionToken(cfg.passcode, cfg.sessionSalt, expMs);
      const secureFlag = url.protocol === 'https:' ? '; Secure' : '';
      return json(
        { ok: true },
        200,
        {
          'Set-Cookie': `${SESSION_COOKIE}=${encodeURIComponent(
            token
          )}; HttpOnly; Path=/; Max-Age=2592000; SameSite=Lax${secureFlag}`,
        }
      );
    }

    if (request.method === 'POST' && path === '/api/auth/logout') {
      const secureFlag = url.protocol === 'https:' ? '; Secure' : '';
      return json(
        { ok: true },
        200,
        {
          'Set-Cookie': `${SESSION_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${secureFlag}`,
        }
      );
    }

    // Machine-to-machine authenticated HLS publish endpoint (called by Home PC pipeline AFTER 10/10 verify & TG upload!)
    if (request.method === 'POST' && path === '/api/hls/publish') {
      const providedKey = (
        request.headers.get('X-Lumina-Admin-Key') ||
        request.headers.get('X-Lumina-PC-Key') ||
        ''
      ).trim();
      const expectedKey = cfg.adminSyncKey || cfg.pcNodeKey;
      const machineOk = Boolean(expectedKey && providedKey && constantTimeEquals(providedKey, expectedKey));
      if (!machineOk && !(await isAuthorized(request, env))) {
        return json({ error: 'Unauthorized' }, 403);
      }
      const body = (await request.json()) as {
        title?: string;
        category?: string;
        poster?: string;
        year?: string;
        quality?: string;
        description?: string;
        tags?: string[];
        durationSec?: number;
        totalBytes?: number;
        tgChannel?: string;
        hlsSegments?: TgHlsSegment[];
      };
      const title = String(body.title || '').trim();
      const tgChannel = String(body.tgChannel || '').trim();
      const hlsSegments = Array.isArray(body.hlsSegments)
        ? body.hlsSegments
            .map((s) => ({
              name: String(s.name || '').trim(),
              msgId: Math.floor(Number(s.msgId) || 0),
              size: Math.floor(Number(s.size) || 0),
              duration: Number(s.duration) || 6,
            }))
            .filter((s) => /^[a-zA-Z0-9._-]+\.ts$/.test(s.name) && s.msgId > 0 && s.size > 0)
        : [];
      if (!title || !tgChannel || hlsSegments.length === 0) {
        return json({ error: 'title, tgChannel, and verified hlsSegments are required' }, 400);
      }

      const db = await readRepoDatabase(env);
      const baseSlug = slugify(title) || `hls-${hlsSegments[0].msgId}`;
      let slug = baseSlug;
      let suf = 2;
      while (db.catalog.items.some((i) => i.slug === slug)) {
        slug = `${baseSlug}-${suf++}`;
      }
      const category = String(body.category || 'Movies').trim() || 'Movies';
      const poster = normalizeExternalPosterUrl(String(body.poster || ''));
      const totalBytes = Number(body.totalBytes || 0) || hlsSegments.reduce((a, s) => a + s.size, 0);
      const durSec = Number(body.durationSec || 0) || hlsSegments.reduce((a, s) => a + s.duration, 0);

      const item: MediaItem = {
        slug,
        title,
        subtitle: [String(body.year || '').trim(), category, 'HLS Lossless'].filter(Boolean).join(' • '),
        description: String(body.description || '').trim() || `${title} in LUMINA Cinema.`,
        category,
        badge: category.toUpperCase() === 'MOVIES' ? 'FULL MOVIE' : 'HD HLS',
        year: String(body.year || new Date().getFullYear()),
        durationLabel: formatDuration(durSec),
        quality: String(body.quality || '1080p'),
        sizeLabel: formatSize(totalBytes),
        poster,
        banner: poster,
        directUrl: '',
        streamType: 'hls',
        tags: Array.isArray(body.tags) && body.tags.length > 0 ? body.tags : [category],
        chapters: [
          {
            label: 'Start Watching',
            timeSeconds: 0,
            description: `Play ${title}`,
            tint: '#e50914',
          },
        ],
      };

      db.catalog.items.unshift(item);
      db.vault[slug] = {
        tgChannel,
        tgHlsSegments: hlsSegments,
        mimeType: 'application/vnd.apple.mpegurl',
        ext: 'm3u8',
      };
      db.catalog.version = bumpCatalogVersion(db.catalog.version);
      const writes = buildCatalogAndVaultWrites(db.catalog, db.vault);
      const commit = await commitAtomicFiles(
        env,
        writes,
        `Studio HLS: publish ${title} (${hlsSegments.length} verified segments)`
      );
      return json({
        ok: true,
        slug,
        version: db.catalog.version,
        segmentCount: hlsSegments.length,
        commitSha: commit.sha,
      });
    }

    if (!(await isAuthorized(request, env))) {
      return json({ error: 'Unauthorized. Please unlock Studio.' }, 401);
    }

    // Authenticated browser -> Home PC HLS Pipeline proxy (keeps PC_NODE_KEY secret!)
    if (path.startsWith('/api/pc-hls/')) {
      if (!cfg.pcNodeUrl) {
        return json({ error: 'PC_NODE_URL is not configured on Studio Worker.' }, 503);
      }
      const subPath = `/hls/${path.slice('/api/pc-hls/'.length)}${url.search}`;
      const fwdHeaders = new Headers();
      if (cfg.pcNodeKey) fwdHeaders.set('X-Lumina-PC-Key', cfg.pcNodeKey);
      const ct = request.headers.get('Content-Type');
      if (ct) fwdHeaders.set('Content-Type', ct);
      const cl = request.headers.get('Content-Length');
      if (cl) fwdHeaders.set('Content-Length', cl);
      try {
        const res = await fetch(`${cfg.pcNodeUrl}${subPath}`, {
          method: request.method,
          headers: fwdHeaders,
          body: request.method === 'GET' || request.method === 'HEAD' || request.method === 'DELETE' ? undefined : request.body,
          signal: AbortSignal.timeout(180_000),
        });
        const text = await res.text();
        return new Response(text, {
          status: res.status,
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      } catch (err) {
        return json({ error: `Home PC unreachable: ${err instanceof Error ? err.message : 'offline'}` }, 502);
      }
    }

    if (request.method === 'GET' && path === '/api/state') {
      const db = await readRepoDatabase(env);
      return json({
        catalog: db.catalog,
        vault: db.vault,
        headSha: db.headSha,
        commitMessage: db.commitMessage,
        commitDate: db.commitDate,
        storageMode: cfg.storageMode,
        siteUrl: (db.catalog.siteConfig?.siteUrl || cfg.siteUrl || DEFAULT_SITE_URL).replace(/\/+$/, ''),
        studioUrl: cfg.studioUrl,
        diagnostics: computeDiagnostics(db.catalog, db.vault),
      });
    }

    if (request.method === 'POST' && path === '/api/quota-check') {
      const body = (await request.json().catch(() => ({}))) as { targetUrl?: string };
      const target = String(body.targetUrl || cfg.siteUrl || DEFAULT_SITE_URL).trim().replace(/\/+$/, '');
      if (!isSafeExternalHttpUrl(target)) {
        return json({ ok: false, error: 'Blocked unsafe targetUrl' }, 400);
      }
      try {
        const r = await fetch(`${target}/api/quota?fresh=1`, { signal: AbortSignal.timeout(6000) });
        const data = await r.json().catch(() => ({}));
        return json({ ok: r.ok, status: r.status, url: `${target}/api/quota`, quota: data });
      } catch (e) {
        return json({ ok: false, error: e instanceof Error ? e.message : 'Unreachable', url: `${target}/api/quota` });
      }
    }

    if (request.method === 'GET' && path === '/api/commits') {
      if (cfg.storageMode === 'pc-db') {
        if (!cfg.pcNodeUrl || !cfg.pcNodeKey) {
          return json({ error: 'PC_NODE_URL and PC_NODE_KEY must be set.' }, 500);
        }
        try {
          const histRes = await fetch(`${cfg.pcNodeUrl}/history`, {
            method: 'GET',
            headers: { 'X-Lumina-PC-Key': cfg.pcNodeKey, 'Cache-Control': 'no-cache' },
            signal: AbortSignal.timeout(8000),
          });
          if (!histRes.ok) {
            const errTxt = await histRes.text().catch(() => '');
            return json({ error: `Home PC history failed (${histRes.status}): ${errTxt.slice(0, 140)}` }, 502);
          }
          const data = (await histRes.json().catch(() => ({ commits: [] }))) as { commits?: unknown[] };
          return json({ commits: Array.isArray(data.commits) ? data.commits : [] });
        } catch {
          return json({ error: 'Home PC Database is offline or unreachable.' }, 502);
        }
      }
      if (!cfg.token) return json({ error: 'GITHUB_TOKEN missing' }, 500);
      const commits = await ghFetchJson<
        Array<{
          sha: string;
          html_url?: string;
          commit?: { message?: string; author?: { name?: string; date?: string } };
        }>
      >(
        `https://api.github.com/repos/${cfg.owner}/${cfg.repo}/commits?sha=${encodeURIComponent(
          cfg.branch
        )}&per_page=20`,
        cfg.token
      );
      return json({
        commits: commits.map((c) => ({
          sha: c.sha,
          shortSha: c.sha.slice(0, 7),
          message: c.commit?.message || '',
          author: c.commit?.author?.name || '',
          date: c.commit?.author?.date || '',
          url: c.html_url || '',
        })),
      });
    }

    if (request.method === 'POST' && path === '/api/probe-link') {
      const body = (await request.json().catch(() => ({}))) as { link?: string };
      const link = String(body.link || '').trim();
      if (!link) return json({ error: 'Paste a YouTube, Google Drive, or R2 URL/key.' }, 400);
      const kind = detectSourceKind(link);
      if (kind === 'youtube') {
        const ytId = extractYouTubeId(link)!;
        const meta = await fetchYouTubeMeta(ytId);
        return json({ kind, youtubeId: ytId, sourceId: '', r2Url: '', mimeType: 'video/mp4', ext: 'mp4', ...meta });
      }
      if (kind === 'drive') {
        const driveId = extractDriveId(link)!;
        const meta = await probeDriveMeta(driveId);
        return json({ kind, youtubeId: '', sourceId: driveId, r2Url: '', ...meta });
      }
      if (kind === 'r2') {
        if (!isSafeExternalHttpUrl(link)) {
          return json({ error: 'Blocked unsafe URL.' }, 400);
        }
        const meta = await probeR2Meta(link);
        return json({ kind, youtubeId: '', sourceId: '', r2Url: link, ...meta });
      }
      const isMkv = link.toLowerCase().endsWith('.mkv');
      return json({
        kind: 'r2-key',
        youtubeId: '',
        sourceId: '',
        r2Url: '',
        r2Key: link,
        mimeType: isMkv ? 'video/x-matroska' : 'video/mp4',
        ext: isMkv ? 'mkv' : 'mp4',
        sizeLabel: 'R2 Bucket',
        quality: '1080p R2',
      });
    }

    if (request.method === 'POST' && path === '/api/test-stream') {
      const body = (await request.json().catch(() => ({}))) as { slug?: string; targetUrl?: string };
      if (body.targetUrl) {
        const target = String(body.targetUrl).trim().replace(/\/+$/, '');
        if (!isSafeExternalHttpUrl(target)) {
          return json({ ok: false, error: 'Blocked unsafe targetUrl' }, 400);
        }
        try {
          const r = await fetch(`${target}/api/health`, { signal: AbortSignal.timeout(6000) });
          const txt = await r.text();
          return json({ ok: r.ok, status: r.status, url: `${target}/api/health`, body: txt.slice(0, 400) });
        } catch (e) {
          return json({ ok: false, error: e instanceof Error ? e.message : 'Unreachable', url: `${target}/api/health` });
        }
      }
      const slug = String(body.slug || '').trim();
      if (!slug) return json({ error: 'Missing slug or targetUrl.' }, 400);
      const db = await readRepoDatabase(env);
      const item = db.catalog.items.find((x) => x.slug === slug);
      const v = db.vault[slug];
      if (!item && !v) return json({ error: `Not found: ${slug}` }, 404);
      if (item?.directUrl) {
        const meta = await probeR2Meta(item.directUrl);
        return json({ ok: true, source: 'direct', target: item.directUrl, ...meta });
      }
      if (v?.r2Url) {
        const meta = await probeR2Meta(v.r2Url);
        return json({ ok: true, source: 'r2Url', target: v.r2Url, ...meta });
      }
      if (v?.tgChannel && Array.isArray(v.tgHlsSegments) && v.tgHlsSegments.length > 0) {
        return json({
          ok: true,
          source: 'hls',
          tgChannel: v.tgChannel,
          segments: v.tgHlsSegments.length,
          note: `Adaptive HLS (${v.tgHlsSegments.length} segments) streamed via Telegram MTProto bridge pool.`,
        });
      }
      if (v?.tgChannel && ((Array.isArray(v.tgParts) && v.tgParts.length > 0) || Number(v.tgMsgId) > 0)) {
        return json({
          ok: true,
          source: 'telegram',
          tgChannel: v.tgChannel,
          parts: Array.isArray(v.tgParts) ? v.tgParts.length : 1,
          note: 'Streamed via Telegram MTProto bridge.',
        });
      }
      if (v?.youtubeId) {
        const meta = await fetchYouTubeMeta(v.youtubeId);
        return json({
          ok: true,
          source: 'youtube',
          youtubeId: v.youtubeId,
          title: meta.title,
          durationLabel: meta.durationLabel,
          sizeLabel: meta.sizeLabel,
          thumbnailUrl: meta.thumbnailUrl,
        });
      }
      if (v?.sourceId) {
        const meta = await probeDriveMeta(v.sourceId);
        return json({ ok: true, source: 'drive', sourceId: v.sourceId, ...meta });
      }
      if (v?.r2Key) {
        return json({ ok: true, source: 'r2-key', r2Key: v.r2Key, note: 'Served from private R2 binding MEDIA_BUCKET.' });
      }
      return json({ ok: false, error: 'No source configured in vault or directUrl.' });
    }

    if (request.method === 'POST' && path === '/api/extract') {
      const body = (await request.json()) as Record<string, unknown>;
      const db = await readRepoDatabase(env);
      const extracted = await buildExtractedPayload(body, db.catalog.version);
      return json(extracted);
    }

    if (request.method === 'POST' && path === '/api/media/add') {
      const body = (await request.json()) as {
        items: MediaItem[];
        vaultEntries: VaultDatabase;
        addToHero?: boolean;
        posterStorage?: 'external' | 'repo';
        previewThumbUrl?: string;
        suggestedPosterFile?: string;
        posterUpload?: { filename: string; base64: string };
      };
      if (!Array.isArray(body.items) || body.items.length === 0) {
        return json({ error: 'No media items provided.' }, 400);
      }

      const db = await readRepoDatabase(env);
      const extraFiles: GitFileWrite[] = [];

      for (const it of body.items) {
        const safeSlug = normalizeSlugSafe(it.slug);
        if (!safeSlug) return json({ error: `Invalid slug: ${it.slug}` }, 400);
        it.slug = safeSlug;
      }

      if (body.posterUpload?.base64 && body.posterUpload.filename) {
        validateBase64Size(body.posterUpload.base64, 4);
        const cleanName = sanitizeFilename(body.posterUpload.filename);
        const targetPoster = `/posters/${cleanName}`;
        extraFiles.push({
          path: `public/posters/${cleanName}`,
          content: body.posterUpload.base64,
          encoding: 'base64',
        });
        for (const it of body.items) {
          it.poster = targetPoster;
          it.banner = targetPoster;
        }
      } else if (
        body.posterStorage === 'repo' &&
        body.previewThumbUrl &&
        isSafeExternalHttpUrl(body.previewThumbUrl) &&
        body.suggestedPosterFile
      ) {
        const cleanName = sanitizeFilename(body.suggestedPosterFile);
        const targetPoster = `/posters/${cleanName}`;
        let uploadedOk = false;
        try {
          const imgRes = await fetch(body.previewThumbUrl, { signal: AbortSignal.timeout(10000) });
          const ct = (imgRes.headers.get('content-type') || '').toLowerCase();
          if (imgRes.ok && ct.startsWith('image/')) {
            const bytes = new Uint8Array(await imgRes.arrayBuffer());
            if (bytes.byteLength > 0 && bytes.byteLength <= 4 * 1024 * 1024) {
              const b64 = bytesToBase64(bytes);
              extraFiles.push({
                path: `public/posters/${cleanName}`,
                content: b64,
                encoding: 'base64',
              });
              for (const it of body.items) {
                it.poster = targetPoster;
                it.banner = targetPoster;
              }
              uploadedOk = true;
            }
          } else {
            await imgRes.body?.cancel().catch(() => {});
          }
        } catch {
          // Fallback to URL below if upstream blocked fetch
        }
        if (!uploadedOk) {
          for (const it of body.items) {
            it.poster = body.previewThumbUrl;
            it.banner = body.previewThumbUrl;
          }
        }
      }

      for (const item of body.items) {
        const idx = db.catalog.items.findIndex((x) => x.slug === item.slug);
        if (idx >= 0) db.catalog.items[idx] = item;
        else db.catalog.items.push(item);
      }
      for (const [k, v] of Object.entries(body.vaultEntries || {})) {
        const safeKey = normalizeSlugSafe(k);
        if (safeKey && v) db.vault[safeKey] = v;
      }

      if (body.addToHero) {
        const currentHero = new Set(db.catalog.heroSlugs || []);
        const targetKey = body.items[0].seriesId || body.items[0].slug;
        currentHero.add(targetKey);
        db.catalog.heroSlugs = Array.from(currentHero);
      }

      db.catalog.version = bumpCatalogVersion(db.catalog.version);
      const writes = buildCatalogAndVaultWrites(db.catalog, db.vault, extraFiles);
      const commit = await commitAtomicFiles(
        env,
        writes,
        `Studio: add ${body.items.length > 1 ? `${body.items[0].seriesTitle || body.items[0].title} (${body.items.length} eps)` : body.items[0].title}`
      );

      return json({
        ok: true,
        version: db.catalog.version,
        totalItems: db.catalog.items.length,
        commitSha: commit.sha,
      });
    }

    if (request.method === 'POST' && path === '/api/media/update') {
      const body = (await request.json()) as {
        originalSlug: string;
        item: MediaItem;
        vaultEntry?: VaultMediaSource;
        applyPosterToSeries?: boolean;
        applyCategoryToSeries?: boolean;
        applyTagsToSeries?: boolean;
        posterUpload?: { filename: string; base64: string };
      };
      const originalSlug = String(body.originalSlug || '').trim();
      const newSlug = normalizeSlugSafe(body.item?.slug || '');
      if (!originalSlug || !newSlug) {
        return json({ error: 'Missing or invalid originalSlug or item slug.' }, 400);
      }

      const db = await readRepoDatabase(env);
      const idx = db.catalog.items.findIndex((x) => x.slug === originalSlug);
      if (idx < 0) {
        return json({ error: `Item not found: ${originalSlug}` }, 404);
      }
      if (originalSlug !== newSlug && db.catalog.items.some((x) => x.slug === newSlug)) {
        return json({ error: `Another item already uses slug "${newSlug}".` }, 409);
      }

      body.item.slug = newSlug;
      body.item.chapters = normalizeChaptersInput(body.item.chapters);
      if (!body.item.featured) delete body.item.featured;
      if (!body.item.hidden) delete body.item.hidden;
      if (!body.item.heroBadge?.trim()) delete body.item.heroBadge;
      if (!body.item.formatNote?.trim()) delete body.item.formatNote;

      const extraFiles: GitFileWrite[] = [];
      if (body.posterUpload?.base64 && body.posterUpload.filename) {
        validateBase64Size(body.posterUpload.base64, 4);
        const cleanName = sanitizeFilename(body.posterUpload.filename);
        const targetPoster = `/posters/${cleanName}`;
        extraFiles.push({
          path: `public/posters/${cleanName}`,
          content: body.posterUpload.base64,
          encoding: 'base64',
        });
        body.item.poster = targetPoster;
        body.item.banner = targetPoster;
      } else {
        body.item.poster = normalizeExternalPosterUrl(body.item.poster);
        body.item.banner = normalizeExternalPosterUrl(body.item.banner || body.item.poster);
      }

      const prevSeriesId = db.catalog.items[idx].seriesId;
      db.catalog.items[idx] = body.item;

      const targetSeriesId = body.item.seriesId || prevSeriesId;
      if (targetSeriesId) {
        for (const ep of db.catalog.items) {
          if (ep.seriesId === targetSeriesId && ep.slug !== body.item.slug) {
            if (body.applyPosterToSeries) {
              ep.poster = body.item.poster;
              ep.banner = body.item.banner;
            }
            if (body.applyCategoryToSeries) {
              ep.category = body.item.category;
            }
            if (body.applyTagsToSeries) {
              ep.tags = [...(body.item.tags || [])];
            }
          }
        }
      }

      if (originalSlug !== body.item.slug) {
        if (db.vault[originalSlug] && !body.vaultEntry) {
          db.vault[body.item.slug] = db.vault[originalSlug];
        }
        delete db.vault[originalSlug];
        if (Array.isArray(db.catalog.heroSlugs)) {
          db.catalog.heroSlugs = db.catalog.heroSlugs.map((h) =>
            h === originalSlug ? body.item.slug : h
          );
        }
      }
      if (body.vaultEntry) {
        db.vault[body.item.slug] = body.vaultEntry;
      }

      db.catalog.version = bumpCatalogVersion(db.catalog.version);
      const writes = buildCatalogAndVaultWrites(db.catalog, db.vault, extraFiles);
      const commit = await commitAtomicFiles(env, writes, `Studio: update ${body.item.title}`);

      return json({
        ok: true,
        version: db.catalog.version,
        commitSha: commit.sha,
      });
    }

    if (request.method === 'POST' && path === '/api/media/duplicate') {
      const body = (await request.json()) as { slug: string; newSlug?: string; newTitle?: string };
      const slug = String(body.slug || '').trim();
      const db = await readRepoDatabase(env);
      const sourceItem = db.catalog.items.find((x) => x.slug === slug);
      if (!sourceItem) return json({ error: `Item not found: ${slug}` }, 404);

      let nextSlug = slugify(body.newSlug || `${slug}-copy`);
      let attempt = 2;
      while (db.catalog.items.some((x) => x.slug === nextSlug)) {
        nextSlug = slugify(`${body.newSlug || `${slug}-copy`}-${attempt++}`);
      }
      const cloned: MediaItem = {
        ...JSON.parse(JSON.stringify(sourceItem)),
        slug: nextSlug,
        title: String(body.newTitle || `${sourceItem.title} (Copy)`).trim(),
      };
      db.catalog.items.push(cloned);
      if (db.vault[slug]) {
        db.vault[nextSlug] = { ...db.vault[slug] };
      }
      db.catalog.version = bumpCatalogVersion(db.catalog.version);
      const writes = buildCatalogAndVaultWrites(db.catalog, db.vault);
      const commit = await commitAtomicFiles(env, writes, `Studio: duplicate ${sourceItem.title}`);
      return json({
        ok: true,
        newSlug: nextSlug,
        version: db.catalog.version,
        commitSha: commit.sha,
      });
    }

    if (request.method === 'POST' && path === '/api/media/bulk-update') {
      const body = (await request.json()) as {
        slugs: string[];
        patch: {
          category?: string;
          quality?: string;
          year?: string;
          badge?: string;
          heroBadge?: string;
          formatNote?: string;
          poster?: string;
          banner?: string;
          addTags?: string[];
          removeTags?: string[];
          featured?: boolean | null;
          hidden?: boolean | null;
          addToHero?: boolean;
          removeFromHero?: boolean;
        };
      };
      const slugSet = new Set((body.slugs || []).map((s) => String(s).trim()).filter(Boolean));
      if (slugSet.size === 0) return json({ error: 'No items selected.' }, 400);
      const patch = body.patch || {};

      const db = await readRepoDatabase(env);
      const heroSet = new Set(db.catalog.heroSlugs || []);
      let updatedCount = 0;

      for (const it of db.catalog.items) {
        if (!slugSet.has(it.slug)) continue;
        if (patch.category !== undefined && patch.category.trim()) it.category = patch.category.trim();
        if (patch.quality !== undefined && patch.quality.trim()) it.quality = patch.quality.trim();
        if (patch.year !== undefined && patch.year.trim()) it.year = patch.year.trim();
        if (patch.badge !== undefined && patch.badge.trim()) it.badge = patch.badge.trim();
        if (patch.heroBadge !== undefined) {
          if (patch.heroBadge.trim()) it.heroBadge = patch.heroBadge.trim();
          else delete it.heroBadge;
        }
        if (patch.formatNote !== undefined) {
          if (patch.formatNote.trim()) it.formatNote = patch.formatNote.trim();
          else delete it.formatNote;
        }
        if (patch.poster !== undefined && patch.poster.trim()) {
          it.poster = normalizeExternalPosterUrl(patch.poster);
        }
        if (patch.banner !== undefined && patch.banner.trim()) {
          it.banner = normalizeExternalPosterUrl(patch.banner);
        }
        if (Array.isArray(patch.addTags) && patch.addTags.length > 0) {
          const tSet = new Set(it.tags || []);
          for (const t of patch.addTags) {
            const clean = String(t).trim();
            if (clean) tSet.add(clean);
          }
          it.tags = Array.from(tSet);
        }
        if (Array.isArray(patch.removeTags) && patch.removeTags.length > 0) {
          const rm = new Set(patch.removeTags.map((t) => String(t).trim().toLowerCase()));
          it.tags = (it.tags || []).filter((t) => !rm.has(t.toLowerCase()));
        }
        if (patch.featured === true) it.featured = true;
        else if (patch.featured === false) delete it.featured;
        if (patch.hidden === true) it.hidden = true;
        else if (patch.hidden === false) delete it.hidden;
        if (patch.addToHero) heroSet.add(it.seriesId || it.slug);
        if (patch.removeFromHero) {
          heroSet.delete(it.slug);
          if (it.seriesId) heroSet.delete(it.seriesId);
        }
        updatedCount++;
      }

      db.catalog.heroSlugs = Array.from(heroSet);
      db.catalog.version = bumpCatalogVersion(db.catalog.version);
      const writes = buildCatalogAndVaultWrites(db.catalog, db.vault);
      const commit = await commitAtomicFiles(env, writes, `Studio: bulk update ${updatedCount} item(s)`);
      return json({
        ok: true,
        updatedCount,
        version: db.catalog.version,
        commitSha: commit.sha,
      });
    }

    if (request.method === 'POST' && path === '/api/series/update') {
      const body = (await request.json()) as {
        seriesId: string;
        newSeriesId?: string;
        seriesTitle?: string;
        category?: string;
        year?: string;
        quality?: string;
        poster?: string;
        banner?: string;
        tags?: string[];
        descriptionPrefix?: string;
        hidden?: boolean | null;
        featured?: boolean | null;
        heroBadge?: string;
        seasonFilter?: number | null;
        posterUpload?: { filename: string; base64: string };
      };
      const seriesId = String(body.seriesId || '').trim();
      if (!seriesId) return json({ error: 'Missing seriesId.' }, 400);

      const db = await readRepoDatabase(env);
      const matching = db.catalog.items.filter(
        (it) => it.seriesId === seriesId && (!body.seasonFilter || it.season === body.seasonFilter)
      );
      if (matching.length === 0) {
        return json({ error: `No episodes found for series "${seriesId}".` }, 404);
      }

      const extraFiles: GitFileWrite[] = [];
      let uploadedPosterPath = '';
      if (body.posterUpload?.base64 && body.posterUpload.filename) {
        validateBase64Size(body.posterUpload.base64, 4);
        const cleanName = sanitizeFilename(body.posterUpload.filename);
        uploadedPosterPath = `/posters/${cleanName}`;
        extraFiles.push({
          path: `public/posters/${cleanName}`,
          content: body.posterUpload.base64,
          encoding: 'base64',
        });
      }

      const nextSeriesId = body.newSeriesId?.trim() ? slugify(body.newSeriesId.trim()) : seriesId;
      for (const ep of matching) {
        if (!body.seasonFilter && nextSeriesId !== seriesId) ep.seriesId = nextSeriesId;
        if (body.seriesTitle?.trim()) ep.seriesTitle = body.seriesTitle.trim();
        if (body.category?.trim()) ep.category = body.category.trim();
        if (body.year?.trim()) ep.year = body.year.trim();
        if (body.quality?.trim()) ep.quality = body.quality.trim();
        if (uploadedPosterPath) {
          ep.poster = uploadedPosterPath;
          ep.banner = uploadedPosterPath;
        } else {
          if (body.poster?.trim()) ep.poster = normalizeExternalPosterUrl(body.poster);
          if (body.banner?.trim()) ep.banner = normalizeExternalPosterUrl(body.banner);
        }
        if (Array.isArray(body.tags)) {
          ep.tags = body.tags.map((t) => String(t).trim()).filter(Boolean);
        }
        if (body.descriptionPrefix?.trim()) {
          const epNum = ep.episode ?? 1;
          ep.description = `${body.descriptionPrefix.trim()} (S${ep.season || 1} Ep ${epNum})`;
        }
        if (body.hidden === true) ep.hidden = true;
        else if (body.hidden === false) delete ep.hidden;
        if (body.featured === true) ep.featured = true;
        else if (body.featured === false) delete ep.featured;
        if (body.heroBadge !== undefined) {
          if (body.heroBadge.trim()) ep.heroBadge = body.heroBadge.trim();
          else delete ep.heroBadge;
        }
      }

      if (!body.seasonFilter && nextSeriesId !== seriesId && Array.isArray(db.catalog.heroSlugs)) {
        db.catalog.heroSlugs = db.catalog.heroSlugs.map((h) => (h === seriesId ? nextSeriesId : h));
      }

      db.catalog.version = bumpCatalogVersion(db.catalog.version);
      const writes = buildCatalogAndVaultWrites(db.catalog, db.vault, extraFiles);
      const commit = await commitAtomicFiles(
        env,
        writes,
        `Studio: update series ${body.seriesTitle || seriesId} (${matching.length} eps)`
      );
      return json({
        ok: true,
        updatedCount: matching.length,
        seriesId: nextSeriesId,
        version: db.catalog.version,
        commitSha: commit.sha,
      });
    }

    if (request.method === 'POST' && path === '/api/categories/manage') {
      const body = (await request.json()) as {
        renameFrom?: string;
        renameTo?: string;
        categoryOrder?: string[];
        hiddenCategories?: string[];
      };
      const db = await readRepoDatabase(env);
      let renamedCount = 0;

      if (body.renameFrom?.trim() && body.renameTo?.trim()) {
        const from = body.renameFrom.trim();
        const to = body.renameTo.trim();
        for (const it of db.catalog.items) {
          if (it.category === from) {
            it.category = to;
            renamedCount++;
          }
        }
      }

      const nextCfg: SiteConfig = { ...(db.catalog.siteConfig || {}) };
      if (Array.isArray(body.categoryOrder)) {
        nextCfg.categoryOrder = body.categoryOrder.map((c) => String(c).trim()).filter(Boolean);
      }
      if (Array.isArray(body.hiddenCategories)) {
        nextCfg.hiddenCategories = body.hiddenCategories.map((c) => String(c).trim()).filter(Boolean);
      }
      db.catalog.siteConfig = nextCfg;
      db.catalog.version = bumpCatalogVersion(db.catalog.version);

      const writes = buildCatalogAndVaultWrites(db.catalog, db.vault);
      const commit = await commitAtomicFiles(
        env,
        writes,
        renamedCount > 0 ? `Studio: rename category (${renamedCount} items)` : 'Studio: update category order & visibility'
      );
      return json({
        ok: true,
        renamedCount,
        siteConfig: db.catalog.siteConfig,
        version: db.catalog.version,
        commitSha: commit.sha,
      });
    }

    if (request.method === 'POST' && path === '/api/site-config') {
      const body = (await request.json()) as {
        streamBaseUrl?: string;
        siteConfig?: SiteConfig;
      };
      const db = await readRepoDatabase(env);
      if (body.streamBaseUrl !== undefined) {
        db.catalog.streamBaseUrl = String(body.streamBaseUrl || '').trim().replace(/\/+$/, '');
      }
      const incoming = body.siteConfig || {};
      const color = incoming.announcementColor;
      const limitNum = Number(incoming.r2MonthlyLimit);
      db.catalog.siteConfig = {
        ...(db.catalog.siteConfig || {}),
        siteUrl: String(incoming.siteUrl || '').trim().replace(/\/+$/, ''),
        brandName: String(incoming.brandName || 'LUMINA').trim() || 'LUMINA',
        tagline: String(incoming.tagline || '').trim(),
        logoUrl: normalizeExternalPosterUrl(String(incoming.logoUrl || '')),
        announcementEnabled: Boolean(incoming.announcementEnabled),
        announcementText: String(incoming.announcementText || '').trim(),
        announcementColor:
          color === 'amber' || color === 'rose' || color === 'green' ? color : 'blue',
        defaultTheme: incoming.defaultTheme === 'dark' ? 'dark' : 'light',
        autoPlayNextDefault: incoming.autoPlayNextDefault !== false,
        resumePlaybackEnabled: incoming.resumePlaybackEnabled !== false,
        showHeroSection: incoming.showHeroSection !== false,
        exploreHeading: String(incoming.exploreHeading || 'Explore').trim() || 'Explore',
        searchPlaceholder: String(incoming.searchPlaceholder || '').trim(),
        footerText: String(incoming.footerText || '').trim(),
        categoryOrder: Array.isArray(incoming.categoryOrder)
          ? incoming.categoryOrder.map((c) => String(c).trim()).filter(Boolean)
          : db.catalog.siteConfig?.categoryOrder || [],
        hiddenCategories: Array.isArray(incoming.hiddenCategories)
          ? incoming.hiddenCategories.map((c) => String(c).trim()).filter(Boolean)
          : db.catalog.siteConfig?.hiddenCategories || [],
        maintenanceMode: Boolean(incoming.maintenanceMode),
        maintenanceMessage: String(incoming.maintenanceMessage || '').trim(),
        liveSyncSeconds: Math.max(0, Math.min(3600, Number(incoming.liveSyncSeconds ?? 60) || 0)),
        forceInstallApp: incoming.forceInstallApp !== false,
        r2QuotaEnabled: incoming.r2QuotaEnabled !== false,
        r2MonthlyLimit:
          Number.isFinite(limitNum) && limitNum > 0 ? Math.floor(limitNum) : 1_000_000,
        r2QuotaMessage: String(incoming.r2QuotaMessage || '').trim(),
      };
      db.catalog.version = bumpCatalogVersion(db.catalog.version);
      const writes = buildCatalogAndVaultWrites(db.catalog, db.vault);
      const commit = await commitAtomicFiles(env, writes, 'Studio: update live site settings');
      return json({
        ok: true,
        streamBaseUrl: db.catalog.streamBaseUrl,
        siteConfig: db.catalog.siteConfig,
        version: db.catalog.version,
        commitSha: commit.sha,
      });
    }

    if (request.method === 'POST' && path === '/api/telegram/publish') {
      const body = (await request.json()) as {
        title?: string;
        category?: string;
        tgChannel?: string;
        tgMsgId?: number;
        tgParts?: TgMediaPart[];
        poster?: string;
        quality?: string;
        year?: string;
        sizeLabel?: string;
        mimeType?: string;
      };
      const title = String(body.title || '').trim();
      const tgChannel = String(body.tgChannel || '').trim();
      const tgMsgId = Math.floor(Number(body.tgMsgId) || 0);
      const tgParts = Array.isArray(body.tgParts)
        ? body.tgParts
            .map((p) => ({
              msgId: Math.floor(Number(p.msgId) || 0),
              size: Math.floor(Number(p.size) || 0),
            }))
            .filter((p) => p.msgId > 0 && p.size > 0)
            .slice(0, 200)
        : [];
      const hasMulti = tgParts.length > 0;
      if (!title || !tgChannel || (!hasMulti && tgMsgId <= 0)) {
        return json({ error: 'title, tgChannel, and tgMsgId or tgParts are required' }, 400);
      }

      const db = await readRepoDatabase(env);
      const firstId = hasMulti ? tgParts[0].msgId : tgMsgId;
      const baseSlug = slugify(title) || `tg-${firstId}`;
      let slug = baseSlug;
      let suffix = 2;
      while (db.catalog.items.some((i) => i.slug === slug)) {
        slug = suffix === 2 ? `${baseSlug}-${firstId}` : `${baseSlug}-${firstId}-${suffix}`;
        suffix++;
      }
      const mimeType = String(body.mimeType || 'video/mp4').split(';')[0].trim() || 'video/mp4';
      const ext = mimeType.includes('mkv') || mimeType.includes('matroska') ? 'mkv' : 'mp4';
      const category = String(body.category || 'Movies').trim() || 'Movies';
      const poster = normalizeExternalPosterUrl(String(body.poster || ''));
      const computedBytes = hasMulti ? tgParts.reduce((a, p) => a + p.size, 0) : 0;
      const autoSizeLabel =
        body.sizeLabel?.trim() ||
        (computedBytes >= 1024 * 1024 * 1024
          ? `${(computedBytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
          : computedBytes > 0
          ? `${(computedBytes / (1024 * 1024)).toFixed(1)} MB`
          : '');

      const item: MediaItem = {
        slug,
        title,
        subtitle: [body.year?.trim(), category, 'Telegram Cloud'].filter(Boolean).join(' • '),
        description: `${title} in LUMINA Cinema.`,
        category,
        badge: category.toUpperCase() === 'MOVIES' ? 'FULL MOVIE' : 'HD VIDEO',
        year: String(body.year || new Date().getFullYear()),
        durationLabel: 'HD Stream',
        quality: String(body.quality || '1080p'),
        sizeLabel: autoSizeLabel,
        poster,
        banner: poster,
        directUrl: '',
        tags: [category],
        chapters: [
          {
            label: 'Start Watching',
            timeSeconds: 0,
            description: `Play ${title}`,
            tint: '#e50914',
          },
        ],
      };

      db.catalog.items.unshift(item);
      db.vault[slug] = hasMulti
        ? {
            tgChannel,
            tgParts,
            mimeType,
            ext,
          }
        : {
            tgChannel,
            tgMsgId,
            mimeType,
            ext,
          };
      db.catalog.version = bumpCatalogVersion(db.catalog.version);
      const writes = buildCatalogAndVaultWrites(db.catalog, db.vault);
      const commit = await commitAtomicFiles(
        env,
        writes,
        `Studio: publish Telegram video ${title}${hasMulti ? ` (${tgParts.length} parts)` : ''}`
      );
      return json({
        ok: true,
        slug,
        item,
        partsCount: hasMulti ? tgParts.length : 1,
        version: db.catalog.version,
        commitSha: commit.sha,
      });
    }

    if (request.method === 'POST' && path === '/api/media/delete') {
      const body = (await request.json()) as { slugs?: string[]; seriesId?: string; season?: number };
      const slugSet = new Set((body.slugs || []).map((s) => String(s).trim()).filter(Boolean));
      const targetSeries = String(body.seriesId || '').trim();
      const targetSeason =
        typeof body.season === 'number' && Number.isFinite(body.season) ? body.season : null;

      const db = await readRepoDatabase(env);
      if (targetSeries) {
        for (const it of db.catalog.items) {
          if (it.seriesId === targetSeries && (targetSeason === null || it.season === targetSeason)) {
            slugSet.add(it.slug);
          }
        }
      }
      if (slugSet.size === 0) {
        return json({ error: 'No slugs specified.' }, 400);
      }

      const before = db.catalog.items.length;
      db.catalog.items = db.catalog.items.filter((it) => !slugSet.has(it.slug));
      const removedCount = before - db.catalog.items.length;
      const seriesStillHasEpisodes = targetSeries
        ? db.catalog.items.some((it) => it.seriesId === targetSeries)
        : false;

      if (Array.isArray(db.catalog.heroSlugs)) {
        db.catalog.heroSlugs = db.catalog.heroSlugs.filter(
          (h) => !slugSet.has(h) && (!targetSeries || seriesStillHasEpisodes || h !== targetSeries)
        );
      }
      for (const s of slugSet) {
        delete db.vault[s];
      }

      db.catalog.version = bumpCatalogVersion(db.catalog.version);
      const writes = buildCatalogAndVaultWrites(db.catalog, db.vault);
      const commit = await commitAtomicFiles(
        env,
        writes,
        targetSeason !== null && targetSeries
          ? `Studio: remove ${targetSeries} S${targetSeason} (${removedCount} eps)`
          : `Studio: remove ${removedCount} item(s)`
      );

      return json({
        ok: true,
        removedCount,
        remainingItems: db.catalog.items.length,
        version: db.catalog.version,
        commitSha: commit.sha,
      });
    }

    if (request.method === 'POST' && path === '/api/hero') {
      const body = (await request.json()) as {
        heroTitle?: string;
        heroSlugs?: string[];
        showHeroSection?: boolean;
        heroBadges?: Record<string, string>;
      };
      const db = await readRepoDatabase(env);
      db.catalog.heroTitle = String(body.heroTitle || 'Today Special').trim() || 'Today Special';
      db.catalog.heroSlugs = Array.isArray(body.heroSlugs)
        ? body.heroSlugs.map((s) => String(s).trim()).filter(Boolean)
        : [];
      if (typeof body.showHeroSection === 'boolean') {
        db.catalog.siteConfig = {
          ...(db.catalog.siteConfig || {}),
          showHeroSection: body.showHeroSection,
        };
      }
      if (body.heroBadges && typeof body.heroBadges === 'object') {
        for (const it of db.catalog.items) {
          const key = it.seriesId && body.heroBadges[it.seriesId] !== undefined ? it.seriesId : it.slug;
          if (body.heroBadges[key] !== undefined) {
            const val = String(body.heroBadges[key]).trim();
            if (val) it.heroBadge = val;
            else delete it.heroBadge;
          }
        }
      }
      db.catalog.version = bumpCatalogVersion(db.catalog.version);

      const writes = buildCatalogAndVaultWrites(db.catalog, db.vault);
      const commit = await commitAtomicFiles(env, writes, `Studio: update hero banner "${db.catalog.heroTitle}"`);

      return json({
        ok: true,
        heroTitle: db.catalog.heroTitle,
        heroSlugs: db.catalog.heroSlugs,
        version: db.catalog.version,
        commitSha: commit.sha,
      });
    }

    if (request.method === 'POST' && path === '/api/maintenance/clean-notes') {
      const db = await readRepoDatabase(env);
      let cleaned = 0;
      for (const it of db.catalog.items) {
        if (it.formatNote && /android/i.test(it.formatNote)) {
          it.formatNote = it.formatNote.replace(/\s*\/\s*Android App/gi, '').trim();
          cleaned++;
        }
      }
      if (cleaned === 0) {
        return json({ ok: true, cleaned: 0, version: db.catalog.version });
      }
      db.catalog.version = bumpCatalogVersion(db.catalog.version);
      const writes = buildCatalogAndVaultWrites(db.catalog, db.vault);
      const commit = await commitAtomicFiles(env, writes, `Studio: clean ${cleaned} legacy format notes`);
      return json({ ok: true, cleaned, version: db.catalog.version, commitSha: commit.sha });
    }

    if (request.method === 'POST' && path === '/api/raw-save') {
      const body = (await request.json()) as { catalog?: CatalogDatabase; vault?: VaultDatabase; message?: string };
      const db = await readRepoDatabase(env);
      const nextCatalog = body.catalog ?? db.catalog;
      const nextVault = body.vault ?? db.vault;
      if (!nextCatalog || !Array.isArray(nextCatalog.items) || !nextVault || typeof nextVault !== 'object') {
        return json({ error: 'Invalid JSON: catalog.items array and vault object are required.' }, 400);
      }
      nextCatalog.version = bumpCatalogVersion(nextCatalog.version || db.catalog.version);
      const writes = buildCatalogAndVaultWrites(nextCatalog, nextVault);
      const msg = String(body.message || 'Studio: raw JSON update').trim().slice(0, 120);
      const commit = await commitAtomicFiles(env, writes, msg);
      return json({
        ok: true,
        totalItems: nextCatalog.items.length,
        vaultEntries: Object.keys(nextVault).length,
        version: nextCatalog.version,
        commitSha: commit.sha,
      });
    }

    if (request.method === 'POST' && path === '/api/admin/rebuild-shards') {
      const db = await readRepoDatabase(env);
      const allShards = buildStudioShardsMap(db.catalog, db.vault);
      const writes: GitFileWrite[] = [];
      for (const [p, content] of allShards.entries()) {
        writes.push({ path: p, content, encoding: 'utf-8' });
      }
      pendingPcWrites.set(writes, {
        catalog: db.catalog,
        vault: db.vault,
        prevShards: undefined,
        nextShards: allShards,
      });
      const commit = await commitAtomicFiles(
        env,
        writes,
        `Studio: rebuild ${allShards.size} catalog & vault shards`
      );
      return json({
        ok: true,
        shardCount: allShards.size,
        totalItems: db.catalog.items.length,
        pageSize: CATALOG_PAGE_SIZE,
        version: db.catalog.version,
        commitSha: commit.sha,
      });
    }

    if (request.method === 'POST' && path === '/api/maintenance/clean-vault') {
      const db = await readRepoDatabase(env);
      const activeSlugs = new Set(db.catalog.items.map((i) => i.slug));
      let cleaned = 0;
      for (const key of Object.keys(db.vault)) {
        if (!activeSlugs.has(key)) {
          delete db.vault[key];
          cleaned++;
        }
      }
      if (cleaned === 0) {
        return json({ ok: true, cleaned: 0, version: db.catalog.version });
      }
      db.catalog.version = bumpCatalogVersion(db.catalog.version);
      const writes = buildCatalogAndVaultWrites(db.catalog, db.vault);
      const commit = await commitAtomicFiles(env, writes, `Studio: clean ${cleaned} orphan vault entries`);
      return json({ ok: true, cleaned, version: db.catalog.version, commitSha: commit.sha });
    }

    if (request.method === 'POST' && path === '/api/maintenance/restore') {
      const body = (await request.json()) as { catalog?: CatalogDatabase; vault?: VaultDatabase };
      if (!body.catalog || !Array.isArray(body.catalog.items) || !body.vault) {
        return json({ error: 'Invalid backup JSON structure (requires catalog.items and vault).' }, 400);
      }
      body.catalog.version = bumpCatalogVersion(body.catalog.version);
      const writes = buildCatalogAndVaultWrites(body.catalog, body.vault);
      const commit = await commitAtomicFiles(env, writes, 'Studio: restore catalog & vault backup');
      return json({
        ok: true,
        totalItems: body.catalog.items.length,
        version: body.catalog.version,
        commitSha: commit.sha,
      });
    }

    if (request.method === 'GET' && path === '/api/yt-thumb') {
      const videoId = extractYouTubeId(url.searchParams.get('id') || '');
      if (!videoId) return json({ error: 'Invalid YouTube ID' }, 400);
      let thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
      try {
        const maxThumb = `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`;
        const head = await fetch(maxThumb, { method: 'HEAD', signal: AbortSignal.timeout(4000) });
        if (head.ok) thumbnailUrl = maxThumb;
      } catch {
        // Ignore
      }
      return json({ thumbnailUrl });
    }

    return json({ error: 'Endpoint not found' }, 404);
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : 'Studio API error' }, 500);
  }
}

export default {
  async fetch(request: Request, env: StudioEnv): Promise<Response> {
    const apiRes = await handleStudioApi(request, env);
    if (apiRes) return apiRes;
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response('Studio static assets binding missing', { status: 404 });
  },
};
