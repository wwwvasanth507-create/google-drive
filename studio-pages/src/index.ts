export interface StudioEnv {
  GITHUB_TOKEN?: string;
  STUDIO_PASSCODE?: string;
  GITHUB_OWNER?: string;
  GITHUB_REPO?: string;
  GITHUB_BRANCH?: string;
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
  seriesId?: string;
  seriesTitle?: string;
  season?: number;
  episode?: number;
  featured?: boolean;
  heroBadge?: string;
  tags: string[];
  chapters: MediaChapter[];
}

interface CatalogDatabase {
  version: string;
  streamBaseUrl?: string;
  heroTitle?: string;
  heroSlugs?: string[];
  items: MediaItem[];
}

interface VaultMediaSource {
  r2Key?: string;
  r2Url?: string;
  youtubeId?: string;
  sourceId?: string;
  mimeType: string;
  ext: string;
}

type VaultDatabase = Record<string, VaultMediaSource>;

const DEFAULT_OWNER = 'wwwvasanth507-create';
const DEFAULT_REPO = 'google-drive';
const DEFAULT_BRANCH = 'main';
const SESSION_COOKIE = 'lumina_studio_session';
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36';
const YT_ANDROID_UA = 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip';

function getRepoConfig(env: StudioEnv) {
  return {
    owner: (env.GITHUB_OWNER || DEFAULT_OWNER).trim(),
    repo: (env.GITHUB_REPO || DEFAULT_REPO).trim(),
    branch: (env.GITHUB_BRANCH || DEFAULT_BRANCH).trim(),
    token: (env.GITHUB_TOKEN || '').trim(),
    passcode: (env.STUDIO_PASSCODE || '').trim(),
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
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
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
  if (!cfg.passcode || !cfg.token) return false;

  const auth = request.headers.get('Authorization') || '';
  if (auth.startsWith('Bearer ')) {
    const candidate = auth.slice(7).trim();
    if (constantTimeEquals(candidate, cfg.passcode)) return true;
  }

  const cookieVal = getCookie(request, SESSION_COOKIE);
  if (!cookieVal) return false;
  return verifySessionToken(cookieVal, cfg.passcode, cfg.token);
}

function githubHeaders(token: string, accept = 'application/vnd.github+json'): HeadersInit {
  return {
    Authorization: `Bearer ${token}`,
    Accept: accept,
    'User-Agent': 'LUMINA-Cloud-Studio/1.0',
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

async function readRepoDatabase(env: StudioEnv): Promise<{
  catalog: CatalogDatabase;
  vault: VaultDatabase;
  headSha: string;
  commitMessage: string;
  commitDate: string;
}> {
  const { owner, repo, branch, token } = getRepoConfig(env);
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
}

async function commitAtomicFiles(
  env: StudioEnv,
  files: GitFileWrite[],
  message: string
): Promise<{ sha: string }> {
  const { owner, repo, branch, token } = getRepoConfig(env);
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

  const blobs = await Promise.all(
    files.map(async (file) => {
      const blob = await ghFetchJson<{ sha: string }>(`${base}/git/blobs`, token, {
        method: 'POST',
        body: JSON.stringify({ content: file.content, encoding: file.encoding }),
      });
      return {
        path: file.path,
        mode: '100644',
        type: 'blob',
        sha: blob.sha,
      };
    })
  );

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
  if (/^[a-zA-Z0-9_-]{20,120}$/.test(s) && !s.includes('http')) return s;
  return null;
}

function detectSourceKind(raw: string): 'youtube' | 'drive' | 'r2' | 'r2-key' {
  const s = String(raw || '').trim();
  if (extractYouTubeId(s) && (s.includes('youtu') || /^[a-zA-Z0-9_-]{11}$/.test(s))) {
    return 'youtube';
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
            ? 'MKV HEVC • Best in Chrome / Edge / Android App'
            : 'MKV • Best in Chrome / Edge / Android App',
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
  const customTitle = String(body.title || '').trim();
  const customSubtitle = String(body.subtitle || '').trim();
  const customDescription = String(body.description || '').trim();
  const customQuality = String(body.quality || '').trim();
  const customDuration = String(body.durationLabel || '').trim();
  const customTags = String(body.tags || '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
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

    items.push({
      slug,
      title,
      subtitle:
        customSubtitle || (kind === 'youtube' ? `${meta.author || 'LUMINA'} • Official Feature` : `${year} • HD Stream`),
      description: customDescription || meta.description || `${title} in LUMINA Cinema.`,
      category,
      badge: kind === 'youtube' ? 'HD VIDEO' : 'HD STREAM',
      year: meta.year || year,
      durationLabel: customDuration || meta.durationLabel || 'HD Stream',
      quality: customQuality || meta.quality || 'HD Stream',
      sizeLabel: meta.sizeLabel || 'HD Stream',
      ...(meta.formatNote ? { formatNote: meta.formatNote } : {}),
      poster: posterPath,
      banner: posterPath,
      directUrl: directR2 && kind === 'r2' ? link : '',
      tags: customTags.length > 0 ? customTags : meta.tags || [category, year],
      chapters: [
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

      items.push({
        slug,
        title: `${seriesTitle} S${season} Ep ${epPad}`,
        subtitle: `Season ${season} Episode ${epPad} • ${customSubtitle || 'HD Series'}`,
        description: customDescription || `${seriesTitle} Season ${season} Episode ${epNum}.`,
        category,
        badge: `S${season} • E${epPad}`,
        year,
        durationLabel: customDuration || ('durationLabel' in meta && meta.durationLabel ? meta.durationLabel : '24m'),
        quality: customQuality || meta.quality || 'HD Stream',
        sizeLabel: meta.sizeLabel || 'HD Stream',
        ...('formatNote' in meta && meta.formatNote ? { formatNote: meta.formatNote } : {}),
        poster: resolvedSeriesPoster,
        banner: resolvedSeriesPoster,
        directUrl: directR2 && kind === 'r2' ? link : '',
        tags: customTags.length > 0 ? customTags : [seriesTitle, category, `Season ${season}`],
        chapters: [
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
          ? { r2Key: `${slug}.${meta.ext}`, r2Url: '', sourceId: extractDriveId(link)!, mimeType: meta.mimeType, ext: meta.ext }
          : kind === 'r2'
          ? { r2Key: `${slug}.${meta.ext}`, r2Url: link, sourceId: '', mimeType: meta.mimeType, ext: meta.ext }
          : { r2Key: link, r2Url: '', sourceId: '', mimeType: meta.mimeType, ext: meta.ext };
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
  const catalogJson = `${JSON.stringify(catalog, null, 2)}\n`;
  const vaultJson = `${JSON.stringify(vault, null, 2)}\n`;
  return [
    { path: 'public/data/catalog.json', content: catalogJson, encoding: 'utf-8' },
    { path: 'src/worker/vault.json', content: vaultJson, encoding: 'utf-8' },
    { path: 'android/app/src/main/assets/catalog.json', content: catalogJson, encoding: 'utf-8' },
    { path: 'android/app/src/main/assets/vault.json', content: vaultJson, encoding: 'utf-8' },
    ...extraFiles,
  ];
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
      if (!cfg.token) missing.push('GITHUB_TOKEN');
      if (!cfg.passcode) missing.push('STUDIO_PASSCODE');
      const authed = await isAuthorized(request, env);
      return json({
        ok: true,
        configured: missing.length === 0,
        missing,
        authenticated: authed,
        owner: cfg.owner,
        repo: cfg.repo,
        branch: cfg.branch,
      });
    }

    if (request.method === 'POST' && path === '/api/auth/login') {
      if (!cfg.token || !cfg.passcode) {
        return json(
          { error: 'Cloudflare env vars GITHUB_TOKEN and STUDIO_PASSCODE must be set first.' },
          500
        );
      }
      const body = (await request.json().catch(() => ({}))) as { passcode?: string };
      const attempt = String(body.passcode || '').trim();
      if (!attempt || !constantTimeEquals(attempt, cfg.passcode)) {
        return json({ error: 'Invalid admin passcode.' }, 401);
      }
      const expMs = Date.now() + 30 * 24 * 60 * 60 * 1000;
      const token = await signSessionToken(cfg.passcode, cfg.token, expMs);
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
      return json(
        { ok: true },
        200,
        {
          'Set-Cookie': `${SESSION_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax`,
        }
      );
    }

    if (!(await isAuthorized(request, env))) {
      return json({ error: 'Unauthorized. Please unlock Studio.' }, 401);
    }

    if (request.method === 'GET' && path === '/api/state') {
      const db = await readRepoDatabase(env);
      const catalogSlugs = new Set(db.catalog.items.map((i) => i.slug));
      const orphanVaultSlugs = Object.keys(db.vault).filter((k) => !catalogSlugs.has(k));
      const missingVaultSlugs = db.catalog.items
        .filter((i) => !i.directUrl && !db.vault[i.slug])
        .map((i) => i.slug);

      return json({
        catalog: db.catalog,
        vault: db.vault,
        headSha: db.headSha,
        commitMessage: db.commitMessage,
        commitDate: db.commitDate,
        diagnostics: {
          totalItems: db.catalog.items.length,
          vaultEntries: Object.keys(db.vault).length,
          orphanVaultSlugs,
          missingVaultSlugs,
        },
      });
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

      if (body.posterUpload?.base64 && body.posterUpload.filename) {
        const cleanName = body.posterUpload.filename.replace(/[^a-zA-Z0-9_.-]/g, '-');
        const targetPoster = `/posters/${cleanName}`;
        extraFiles.push(
          { path: `public/posters/${cleanName}`, content: body.posterUpload.base64, encoding: 'base64' },
          { path: `android/app/src/main/assets/posters/${cleanName}`, content: body.posterUpload.base64, encoding: 'base64' }
        );
        for (const it of body.items) {
          it.poster = targetPoster;
          it.banner = targetPoster;
        }
      } else if (
        body.posterStorage === 'repo' &&
        body.previewThumbUrl &&
        /^https?:\/\//i.test(body.previewThumbUrl) &&
        body.suggestedPosterFile
      ) {
        const cleanName = body.suggestedPosterFile.replace(/[^a-zA-Z0-9_.-]/g, '-');
        let uploadedOk = false;
        try {
          const imgRes = await fetch(body.previewThumbUrl, { signal: AbortSignal.timeout(10000) });
          if (imgRes.ok) {
            const b64 = bytesToBase64(new Uint8Array(await imgRes.arrayBuffer()));
            extraFiles.push(
              { path: `public/posters/${cleanName}`, content: b64, encoding: 'base64' },
              { path: `android/app/src/main/assets/posters/${cleanName}`, content: b64, encoding: 'base64' }
            );
            uploadedOk = true;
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
      Object.assign(db.vault, body.vaultEntries || {});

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
        posterUpload?: { filename: string; base64: string };
      };
      const originalSlug = String(body.originalSlug || '').trim();
      if (!originalSlug || !body.item?.slug) {
        return json({ error: 'Missing originalSlug or item payload.' }, 400);
      }

      const db = await readRepoDatabase(env);
      const idx = db.catalog.items.findIndex((x) => x.slug === originalSlug);
      if (idx < 0) {
        return json({ error: `Item not found: ${originalSlug}` }, 404);
      }

      const extraFiles: GitFileWrite[] = [];
      if (body.posterUpload?.base64 && body.posterUpload.filename) {
        const cleanName = body.posterUpload.filename.replace(/[^a-zA-Z0-9_.-]/g, '-');
        const targetPoster = `/posters/${cleanName}`;
        extraFiles.push(
          { path: `public/posters/${cleanName}`, content: body.posterUpload.base64, encoding: 'base64' },
          { path: `android/app/src/main/assets/posters/${cleanName}`, content: body.posterUpload.base64, encoding: 'base64' }
        );
        body.item.poster = targetPoster;
        body.item.banner = targetPoster;
      } else {
        body.item.poster = normalizeExternalPosterUrl(body.item.poster);
        body.item.banner = normalizeExternalPosterUrl(body.item.banner || body.item.poster);
      }

      const prevSeriesId = db.catalog.items[idx].seriesId;
      db.catalog.items[idx] = body.item;

      if (body.applyPosterToSeries && (body.item.seriesId || prevSeriesId)) {
        const sid = body.item.seriesId || prevSeriesId;
        for (const ep of db.catalog.items) {
          if (ep.seriesId === sid) {
            ep.poster = body.item.poster;
            ep.banner = body.item.banner;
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

    if (request.method === 'POST' && path === '/api/media/delete') {
      const body = (await request.json()) as { slugs?: string[]; seriesId?: string };
      const slugSet = new Set((body.slugs || []).map((s) => String(s).trim()).filter(Boolean));
      const targetSeries = String(body.seriesId || '').trim();

      const db = await readRepoDatabase(env);
      if (targetSeries) {
        for (const it of db.catalog.items) {
          if (it.seriesId === targetSeries) slugSet.add(it.slug);
        }
      }
      if (slugSet.size === 0) {
        return json({ error: 'No slugs specified.' }, 400);
      }

      const before = db.catalog.items.length;
      db.catalog.items = db.catalog.items.filter((it) => !slugSet.has(it.slug));
      const removedCount = before - db.catalog.items.length;

      if (Array.isArray(db.catalog.heroSlugs)) {
        db.catalog.heroSlugs = db.catalog.heroSlugs.filter(
          (h) => !slugSet.has(h) && (!targetSeries || h !== targetSeries)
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
        `Studio: remove ${removedCount} item(s)`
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
      const body = (await request.json()) as { heroTitle?: string; heroSlugs?: string[] };
      const db = await readRepoDatabase(env);
      db.catalog.heroTitle = String(body.heroTitle || 'Today Special').trim() || 'Today Special';
      db.catalog.heroSlugs = Array.isArray(body.heroSlugs)
        ? body.heroSlugs.map((s) => String(s).trim()).filter(Boolean)
        : [];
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
