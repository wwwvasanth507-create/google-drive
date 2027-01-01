import vaultData from './vault.json';
import {
  DEFAULT_MONTHLY_R2_LIMIT,
  getDisabledTgBridges,
  getR2QuotaStatus,
  recordR2LruMiss,
  recordR2Request,
  reserveR2LruSlot,
  touchR2LruHit,
  type QuotaRuntimeConfig,
} from './r2Quota';
import type { R2QuotaStatus, SiteConfig } from '../shared/catalog';
import { readR2MetaJson } from './r2Meta';
import { vaultShardPath } from '../shared/sharding';
import {
  beginBridgeRequest,
  endBridgeRequest,
  rankTgBridges,
  recordBridgeFailure,
  recordBridgeSuccess,
  resolveConfiguredTgBridges,
} from './tgBridges';

export interface TgMediaPart {
  msgId: number;
  size: number;
}

export interface TgHlsSegment {
  name: string;
  msgId: number;
  size: number;
  duration: number;
}

export interface VaultMediaSource {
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

export interface MediaEnv {
  MEDIA_BUCKET?: R2Bucket;
  R2_QUOTA?: DurableObjectNamespace;
  PC_NODE_URL?: string;
  PC_NODE_KEY?: string;
  TG_BRIDGES_JSON?: string;
  TG_BRIDGE_URLS?: string;
  TG_BRIDGE_URL?: string;
  TG_BRIDGE_KEY?: string;
  TG_BRIDGE_PC_URL?: string;
  TG_BRIDGE_PC_KEY?: string;
  [key: string]: unknown;
}

const MEDIA_VAULT = vaultData as Record<string, VaultMediaSource>;
const REPO_RAW_BASE = 'https://raw.githubusercontent.com/wwwvasanth507-create/google-drive/main';
let liveVaultCache: { expiresAt: number; data: Record<string, VaultMediaSource> } | null = null;
const vaultShardCache = new Map<string, { expiresAt: number; value: VaultMediaSource | null }>();
const MAX_VAULT_SHARD_CACHE = 500;
const VAULT_SHARD_TTL_MS = 300_000;
const PC_NODE_COOLDOWN_MS = 15_000;
let pcNodeCooldownUntil = 0;

interface RuntimeSiteConfig extends QuotaRuntimeConfig {
  maintenanceMode: boolean;
  maintenanceMessage: string;
}

let liveQuotaCfgCache: { expiresAt: number; cfg: RuntimeSiteConfig } | null = null;

async function fetchPcJson<T>(env: MediaEnv | undefined, path: string, timeoutMs = 1500): Promise<T | null> {
  const baseUrl = String(env?.PC_NODE_URL || '').trim().replace(/\/+$/, '');
  if (!baseUrl) return null;
  const now = Date.now();
  if (now < pcNodeCooldownUntil) return null;

  const headers: Record<string, string> = { Accept: 'application/json' };
  const key = String(env?.PC_NODE_KEY || '').trim();
  if (key) headers['X-Lumina-PC-Key'] = key;

  try {
    const res = await fetch(`${baseUrl}${path}`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) {
      return (await res.json()) as T;
    }
    await res.body?.cancel().catch(() => {});
    // Trip cooldown only on server errors; 404/4xx means the PC node is alive
    if (res.status >= 500) {
      pcNodeCooldownUntil = now + PC_NODE_COOLDOWN_MS;
    }
    return null;
  } catch {
    pcNodeCooldownUntil = now + PC_NODE_COOLDOWN_MS;
    return null;
  }
}

function setVaultShardCached(slug: string, value: VaultMediaSource | null): void {
  if (vaultShardCache.size >= MAX_VAULT_SHARD_CACHE) {
    const oldest = vaultShardCache.keys().next().value;
    if (oldest !== undefined) vaultShardCache.delete(oldest);
  }
  vaultShardCache.set(slug, { expiresAt: Date.now() + VAULT_SHARD_TTL_MS, value });
}

function buildRuntimeSiteConfig(sc?: SiteConfig): RuntimeSiteConfig {
  const cfgObj = sc || {};
  const limitNum = Number(cfgObj.r2MonthlyLimit);
  return {
    enabled: cfgObj.r2QuotaEnabled !== false,
    limit: Number.isFinite(limitNum) && limitNum > 0 ? Math.floor(limitNum) : DEFAULT_MONTHLY_R2_LIMIT,
    message: typeof cfgObj.r2QuotaMessage === 'string' ? cfgObj.r2QuotaMessage : undefined,
    maintenanceMode: Boolean(cfgObj.maintenanceMode),
    maintenanceMessage:
      typeof cfgObj.maintenanceMessage === 'string' && cfgObj.maintenanceMessage.trim()
        ? cfgObj.maintenanceMessage.trim()
        : 'We are updating the library. Please check back shortly.',
  };
}

async function resolveQuotaConfig(env?: MediaEnv): Promise<RuntimeSiteConfig> {
  const now = Date.now();
  if (liveQuotaCfgCache && now < liveQuotaCfgCache.expiresAt) {
    return liveQuotaCfgCache.cfg;
  }
  const fallback: RuntimeSiteConfig = liveQuotaCfgCache?.cfg || buildRuntimeSiteConfig();

  // Priority 1: Home PC Database /meta (instant live site settings from Studio)
  const pcMeta = await fetchPcJson<{ siteConfig?: SiteConfig }>(env, '/meta');
  if (pcMeta && typeof pcMeta === 'object') {
    const cfg = buildRuntimeSiteConfig(pcMeta.siteConfig);
    liveQuotaCfgCache = { expiresAt: now + 120_000, cfg };
    return cfg;
  }

  // Priority 2: R2 Metadata mirror meta.json (24/7 failover when PC is off)
  if (env?.MEDIA_BUCKET) {
    const r2Meta = await readR2MetaJson<{ siteConfig?: SiteConfig }>(env.MEDIA_BUCKET, 'meta.json');
    if (r2Meta && typeof r2Meta === 'object') {
      const cfg = buildRuntimeSiteConfig(r2Meta.siteConfig);
      liveQuotaCfgCache = { expiresAt: now + 120_000, cfg };
      return cfg;
    }
  }

  // Priority 3: Legacy GitHub raw fallback
  try {
    let res = await fetch(`${REPO_RAW_BASE}/public/data/meta.json?t=${Math.floor(now / 30000)}`, {
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) {
      res = await fetch(`${REPO_RAW_BASE}/public/data/catalog.json?t=${Math.floor(now / 30000)}`, {
        signal: AbortSignal.timeout(3000),
      });
    }
    if (res.ok) {
      const parsed = (await res.json()) as { siteConfig?: SiteConfig };
      const cfg = buildRuntimeSiteConfig(parsed.siteConfig);
      liveQuotaCfgCache = { expiresAt: now + 120_000, cfg };
      return cfg;
    }
  } catch {
    // Keep last known config or default 1,000,000 cap
  }
  liveQuotaCfgCache = { expiresAt: now + 10_000, cfg: fallback };
  return fallback;
}

function maintenanceBlockedResponse(message: string): Response {
  return new Response(
    JSON.stringify({
      error: 'MAINTENANCE_MODE',
      message: message || 'We are updating the library. Please check back shortly.',
    }),
    {
      status: 503,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Retry-After': '300',
        ...BASE_CORS_HEADERS,
      },
    }
  );
}

function quotaExceededResponse(status: R2QuotaStatus): Response {
  return new Response(
    JSON.stringify({
      error: 'R2_MONTHLY_QUOTA_EXCEEDED',
      message:
        status.message ||
        'Sorry, monthly video request limit reached. Please come back and try after the countdown ends.',
      used: status.used,
      limit: status.limit,
      remaining: 0,
      percentUsed: status.percentUsed,
      month: status.month,
      resetAt: status.resetAt,
      retryAfterSeconds: status.retryAfterSeconds,
    }),
    {
      status: 429,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Retry-After': String(status.retryAfterSeconds),
        'X-Lumina-Quota-Used': String(status.used),
        'X-Lumina-Quota-Limit': String(status.limit),
        'X-Lumina-Reset-At': status.resetAt,
        ...BASE_CORS_HEADERS,
      },
    }
  );
}

async function resolveVaultSource(slug: string, env?: MediaEnv): Promise<VaultMediaSource | undefined> {
  const now = Date.now();
  const cachedShard = vaultShardCache.get(slug);
  if (cachedShard && now < cachedShard.expiresAt) {
    return cachedShard.value ?? undefined;
  }

  // Priority 1: Home PC SQLite DB (live Studio edits without any GitHub commit!)
  const pcVault = await fetchPcJson<VaultMediaSource>(env, `/vault/${encodeURIComponent(slug)}`);
  if (pcVault && pcVault.mimeType) {
    setVaultShardCached(slug, pcVault);
    return pcVault;
  }

  // Priority 2: R2 Metadata Vault Shard (1 GiB cap, 24/7 failover edge read!)
  if (env?.MEDIA_BUCKET) {
    const r2Vault = await readR2MetaJson<VaultMediaSource>(env.MEDIA_BUCKET, vaultShardPath(slug));
    if (r2Vault && r2Vault.mimeType) {
      setVaultShardCached(slug, r2Vault);
      return r2Vault;
    }
  }

  // Priority 3: Legacy GitHub per-slug vault shard (~300 bytes)
  try {
    const shardRes = await fetch(
      `${REPO_RAW_BASE}/${vaultShardPath(slug)}?t=${Math.floor(now / VAULT_SHARD_TTL_MS)}`,
      { signal: AbortSignal.timeout(3000) }
    );
    if (shardRes.ok) {
      const parsed = (await shardRes.json()) as VaultMediaSource;
      if (parsed && parsed.mimeType) {
        setVaultShardCached(slug, parsed);
        return parsed;
      }
    }
  } catch {
    // Fall through cleanly to monolithic vault.json fallback
  }

  if (liveVaultCache && now < liveVaultCache.expiresAt) {
    return liveVaultCache.data[slug];
  }
  try {
    const res = await fetch(`${REPO_RAW_BASE}/src/worker/vault.json?t=${Math.floor(now / 30000)}`, {
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) {
      const parsed = (await res.json()) as Record<string, VaultMediaSource>;
      liveVaultCache = { expiresAt: now + 30000, data: parsed };
      return parsed[slug];
    }
  } catch {
    // Fallback cleanly if GitHub raw is temporarily unreachable
  }
  if (liveVaultCache) {
    return liveVaultCache.data[slug];
  }
  return MEDIA_VAULT[slug];
}

// 4 MB blocks start rapidly on slow mobile networks and stay safe for large 1.6GB+ movies
const BLOCK_SIZE = 4 * 1024 * 1024;
const EDGE_CACHE_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days at Cloudflare edge
const BROWSER_CACHE_TTL_SECONDS = 60 * 60 * 24; // 24 hours in viewer browser
const COOLDOWN_MS = 60 * 1000;
const UPSTREAM_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36';
const YT_ANDROID_UA =
  'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip';
const YT_VR_UA =
  'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12; en_US) gzip';
const YT_IOS_UA =
  'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)';

export type YouTubeTier = 'top1' | 'top2';
export type MediaTrackKind = 'video' | 'audio';

interface ResolvedYouTubeStream {
  url: string;
  userAgent: string;
  mimeType: string;
  ext: string;
  qualitiesLabel: string;
  dualAudio: boolean;
}

const YT_STREAM_CACHE_TTL_MS = 90 * 1000;
const MAX_YT_CACHE_ENTRIES = 300;
const MAX_COOLDOWN_ENTRIES = 500;
const MAX_KNOWN_SIZE_ENTRIES = 1000;

function setBoundedMap<K, V>(map: Map<K, V>, key: K, value: V, maxEntries: number): void {
  if (map.size >= maxEntries && !map.has(key)) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

function safeExt(ext?: string): string {
  const clean = String(ext || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '');
  return clean || 'mp4';
}

function safeContentDispName(slug: string, ext?: string): string {
  const cleanSlug = String(slug || 'video').replace(/[^a-zA-Z0-9_-]/g, '');
  return `inline; filename="${cleanSlug || 'video'}.${safeExt(ext)}"`;
}

const ytStreamCache = new Map<string, { expiresAt: number; value: ResolvedYouTubeStream }>();

function getBrowserContentType(source: VaultMediaSource, overrideMime?: string): string {
  const mime = (overrideMime || source.mimeType).toLowerCase();
  return mime.split(';')[0].trim() || source.mimeType;
}

async function resolveYouTubeTopStream(
  rawIdOrUrl: string,
  tier: YouTubeTier = 'top1'
): Promise<ResolvedYouTubeStream> {
  const idMatch = rawIdOrUrl.match(
    /(?:youtube\.com\/watch\?(?:.*&)?v=|youtu\.be\/|youtube\.com\/shorts\/|youtube\.com\/live\/|youtube\.com\/embed\/|^)([a-zA-Z0-9_-]{11})/
  );
  const videoId = idMatch?.[1];
  if (!videoId) throw new Error('NO_UPSTREAM_SOURCE');

  const cacheKey = `${videoId}:${tier}`;
  const cached = ytStreamCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.value;
  }

  const clients = [
    {
      ua: YT_ANDROID_UA,
      client: {
        clientName: 'ANDROID',
        clientVersion: '20.10.38',
        androidSdkVersion: 34,
        osName: 'Android',
        osVersion: '14',
      },
    },
    {
      ua: YT_IOS_UA,
      client: {
        clientName: 'IOS',
        clientVersion: '20.10.4',
        deviceMake: 'Apple',
        deviceModel: 'iPhone16,2',
        osName: 'iPhone',
        osVersion: '18.3.2',
      },
    },
    {
      ua: YT_VR_UA,
      client: {
        clientName: 'ANDROID_VR',
        clientVersion: '1.60.19',
        androidSdkVersion: 32,
        osName: 'Android',
        osVersion: '12',
      },
    },
  ];

  for (const entry of clients) {
    const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': entry.ua },
      body: JSON.stringify({ videoId, context: { client: entry.client } }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      continue;
    }
    const data = (await res.json()) as {
      playabilityStatus?: { status?: string };
      streamingData?: {
        formats?: Array<{ url?: string; mimeType?: string; height?: number; bitrate?: number }>;
        adaptiveFormats?: Array<{ url?: string; mimeType?: string; height?: number; bitrate?: number }>;
      };
    };
    if (data.playabilityStatus?.status !== 'OK') continue;

    // Prefer complete progressive muxed streams (highest height first) so playback never hits HTTP 403 mid-stream
    const muxed = (data.streamingData?.formats || [])
      .filter((f) => Boolean(f.url))
      .sort((a, b) => (b.height || 0) - (a.height || 0) || (b.bitrate || 0) - (a.bitrate || 0));

    if (muxed.length > 0) {
      const top1 = muxed[0];
      const top2 = muxed[1] || top1;
      const picked = tier === 'top2' ? top2 : top1;
      const qLabel =
        top2 && (top2.height || 0) !== (top1.height || 0)
          ? `${top1.height || 360}p,${top2.height || 360}p`
          : `${top1.height || 360}p`;
      const result: ResolvedYouTubeStream = {
        url: picked.url!,
        userAgent: entry.ua,
        mimeType: 'video/mp4',
        ext: 'mp4',
        qualitiesLabel: qLabel,
        dualAudio: false,
      };
      setBoundedMap(
        ytStreamCache,
        cacheKey,
        { expiresAt: Date.now() + YT_STREAM_CACHE_TTL_MS, value: result },
        MAX_YT_CACHE_ENTRIES
      );
      return result;
    }
  }

  throw new Error('NO_UPSTREAM_SOURCE');
}

interface BlockData {
  buffer: ArrayBuffer;
  totalSize: number;
  blockStart: number;
  blockEnd: number;
  mimeType?: string;
  ext?: string;
  qualitiesLabel?: string;
  dualAudio?: boolean;
}

const inFlightBlocks = new Map<string, Promise<BlockData>>();
const cooldownUntil = new Map<string, number>();
const knownTotalSizes = new Map<string, number>();

const BASE_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range, Accept',
  'Access-Control-Expose-Headers':
    'Content-Range, Content-Length, Accept-Ranges, Content-Type, X-Lumina-Track-Mode, X-Lumina-Qualities, X-Lumina-Quota-Used, X-Lumina-Quota-Limit, X-Lumina-Reset-At, X-Lumina-InApp, X-Lumina-Source-Kind, Retry-After',
};

function jsonError(message: string, status: number, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...BASE_CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function getEdgeCache(): Cache | null {
  try {
    if (typeof caches !== 'undefined' && 'default' in caches) {
      return (caches as unknown as { default: Cache }).default;
    }
  } catch {
    // Local Node dev has no Cloudflare Cache API
  }
  return null;
}

function parseContentRangeTotal(contentRange: string | null): number | null {
  if (!contentRange) return null;
  const match = contentRange.match(/bytes\s+\d+-\d+\/(\d+)/i);
  if (!match?.[1]) return null;
  const total = Number(match[1]);
  return Number.isFinite(total) && total > 0 ? total : null;
}

function parseRangeHeader(rangeHeader: string | null): { start: number; end: number | null } {
  if (!rangeHeader) {
    return { start: 0, end: null };
  }
  const match = rangeHeader.match(/bytes=(\d+)-(\d*)/i);
  if (!match) {
    return { start: 0, end: null };
  }
  const start = Number(match[1]);
  const end = match[2] ? Number(match[2]) : null;
  return {
    start: Number.isFinite(start) && start >= 0 ? start : 0,
    end: end !== null && Number.isFinite(end) && end >= start ? end : null,
  };
}

/**
 * Serves directly from Cloudflare R2 Bucket binding if configured and object exists.
 * Optimized to execute only 1 R2 Class B operation per Range GET (instead of head + get).
 */
async function tryServeFromR2Binding(
  request: Request,
  slug: string,
  source: VaultMediaSource,
  env: MediaEnv | undefined,
  quotaStatus: R2QuotaStatus | null
): Promise<Response | null> {
  if (!env?.MEDIA_BUCKET || !source.r2Key) {
    return null;
  }

  const quotaHeaders: Record<string, string> = quotaStatus
    ? {
        'X-Lumina-Quota-Used': String(quotaStatus.used),
        'X-Lumina-Quota-Limit': String(quotaStatus.limit),
        'X-Lumina-Reset-At': quotaStatus.resetAt,
      }
    : {};

  const rangeHeader = request.headers.get('Range');
  if (request.method === 'HEAD') {
    const headObj = await env.MEDIA_BUCKET.head(source.r2Key);
    if (!headObj) return null;
    return new Response(null, {
      status: 200,
      headers: {
        ...BASE_CORS_HEADERS,
        ...quotaHeaders,
        'Content-Type': getBrowserContentType(source),
        'Content-Disposition': safeContentDispName(slug, source.ext),
        'Accept-Ranges': 'bytes',
        'Content-Length': String(headObj.size),
        'Cache-Control': `public, max-age=${BROWSER_CACHE_TTL_SECONDS}`,
        'X-Edge-Node': 'lumina-r2',
      },
    });
  }

  if (rangeHeader) {
    const { start, end } = parseRangeHeader(rangeHeader);
    const requestedLength = end !== null ? Math.min(BLOCK_SIZE, end - start + 1) : BLOCK_SIZE;

    const obj = await env.MEDIA_BUCKET.get(source.r2Key, {
      range: { offset: start, length: Math.max(1, requestedLength) },
    });
    if (!obj) return null;

    if (start >= obj.size) {
      await obj.body.cancel().catch(() => {});
      return new Response(null, {
        status: 416,
        headers: {
          'Content-Range': `bytes */${obj.size}`,
          ...BASE_CORS_HEADERS,
        },
      });
    }

    const actualEnd = Math.min(start + requestedLength - 1, obj.size - 1);
    const length = Math.max(0, actualEnd - start + 1);

    return new Response(obj.body, {
      status: 206,
      headers: {
        ...BASE_CORS_HEADERS,
        ...quotaHeaders,
        'Content-Type': getBrowserContentType(source),
        'Content-Disposition': safeContentDispName(slug, source.ext),
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${start}-${actualEnd}/${obj.size}`,
        'Content-Length': String(length),
        'Cache-Control': `public, max-age=${BROWSER_CACHE_TTL_SECONDS}`,
        'X-Edge-Node': 'lumina-r2',
      },
    });
  }

  const fullObj = await env.MEDIA_BUCKET.get(source.r2Key);
  if (!fullObj) return null;

  return new Response(fullObj.body, {
    status: 200,
    headers: {
      ...BASE_CORS_HEADERS,
      ...quotaHeaders,
      'Content-Type': getBrowserContentType(source),
      'Content-Disposition': safeContentDispName(slug, source.ext),
      'Accept-Ranges': 'bytes',
      'Content-Length': String(fullObj.size),
      'Cache-Control': `public, max-age=${BROWSER_CACHE_TTL_SECONDS}`,
      'X-Edge-Node': 'lumina-r2',
    },
  });
}

async function fetchUpstreamBlock(
  slug: string,
  source: VaultMediaSource,
  blockStart: number,
  blockEnd: number,
  tier: YouTubeTier,
  track: MediaTrackKind,
  env?: MediaEnv
): Promise<BlockData> {
  const variantKey = source.youtubeId ? `${slug}:${tier}:${track}` : slug;
  const blockedUntil = cooldownUntil.get(variantKey) || 0;
  if (Date.now() < blockedUntil) {
    throw new Error('UPSTREAM_COOLDOWN');
  }

  // Prefer explicit R2 URL, then Telegram private bridge, then YouTube Top-2, then Drive sourceId
  let upstreamUrl = '';
  let upstreamUa = UPSTREAM_USER_AGENT;
  let overrideMime: string | undefined;
  let overrideExt: string | undefined;
  let qualitiesLabel: string | undefined;
  let dualAudio = false;
  let extraPartsHeader = '';
  let extraMimeHeader = '';
  const hasTgMulti = Boolean(
    source.tgChannel?.trim() && Array.isArray(source.tgParts) && source.tgParts.length > 0
  );
  const hasTgSingle = Boolean(source.tgChannel?.trim() && Number(source.tgMsgId) > 0);
  let tgRoutePath = '';

  const isTgBridge = Boolean((hasTgMulti || hasTgSingle) && !source.r2Url?.trim());
  let upstream: Response | null = null;
  let isDriveOrigin = false;

  if (source.r2Url?.trim()) {
    upstreamUrl = source.r2Url.trim();
  } else if (hasTgMulti) {
    if (resolveConfiguredTgBridges(env).length === 0) {
      throw new Error('TG_BRIDGE_NOT_CONFIGURED');
    }
    tgRoutePath = `/stream-multi/${encodeURIComponent(source.tgChannel!.trim())}`;
    extraPartsHeader = source.tgParts!
      .filter((p) => Number(p.msgId) > 0 && Number(p.size) > 0)
      .map((p) => `${Math.floor(Number(p.msgId))}:${Math.floor(Number(p.size))}`)
      .join(',');
    extraMimeHeader = getBrowserContentType(source);
  } else if (hasTgSingle) {
    if (resolveConfiguredTgBridges(env).length === 0) {
      throw new Error('TG_BRIDGE_NOT_CONFIGURED');
    }
    tgRoutePath = `/stream/${encodeURIComponent(source.tgChannel!.trim())}/${Math.floor(Number(source.tgMsgId))}`;
  } else if (source.youtubeId?.trim()) {
    const yt = await resolveYouTubeTopStream(source.youtubeId.trim(), tier);
    upstreamUrl = yt.url;
    upstreamUa = yt.userAgent;
    overrideMime = yt.mimeType;
    overrideExt = yt.ext;
    qualitiesLabel = yt.qualitiesLabel;
    dualAudio = false;
  } else if (source.sourceId) {
    upstreamUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
      source.sourceId
    )}&export=download&confirm=t`;
    isDriveOrigin = true;
  }

  const knownTotal = knownTotalSizes.get(variantKey);
  const clampedEnd =
    knownTotal && knownTotal > 0 ? Math.min(blockEnd, knownTotal - 1) : blockEnd;
  const reqHeaders = new Headers({
    'User-Agent': upstreamUa,
    Accept: '*/*',
    Range: `bytes=${blockStart}-${Math.max(blockStart, clampedEnd)}`,
  });
  if (extraPartsHeader) {
    reqHeaders.set('X-Lumina-Parts', extraPartsHeader);
  }
  if (extraMimeHeader) {
    reqHeaders.set('X-Lumina-Mime', extraMimeHeader);
  }

  if (!isTgBridge && !upstreamUrl) {
    throw new Error('NO_UPSTREAM_SOURCE');
  }

  if (isTgBridge) {
    // Dynamic N-Bridge Speed-Based Router with SEAMLESS mid-body failover:
    // - Picks the fastest healthy Render bridge (EWMA latency + real MB/s + in-flight load balancing).
    // - Fast 6s TTFB timeout whenever another healthy fallback exists (no 45s blackhole stalls!).
    // - Downloads & byte-validates the full 4 MiB block INSIDE the failover loop, so even a
    //   mid-transfer crash, truncated chunk, or 404 on one Render retries transparently on the
    //   next healthy Render — zero lag or broken downloads for users!
    const disabledUrls = await getDisabledTgBridges(env?.R2_QUOTA);
    const candidates = rankTgBridges(env, disabledUrls);
    if (candidates.length === 0) {
      throw new Error(disabledUrls.size > 0 ? 'ALL_TG_BRIDGES_DISABLED' : 'TG_BRIDGE_NOT_CONFIGURED');
    }

    let lastErr: unknown = null;
    for (let idx = 0; idx < candidates.length; idx++) {
      const cand = candidates[idx];
      const hasFallbackLeft = idx < candidates.length - 1;
      const attemptHeaders = new Headers(reqHeaders);
      if (cand.key) attemptHeaders.set('X-Lumina-Bridge-Key', cand.key);
      else attemptHeaders.delete('X-Lumina-Bridge-Key');
      const targetUrl = `${cand.url}${tgRoutePath}`;
      const attemptStart = Date.now();
      const headerTimeoutMs = hasFallbackLeft ? Math.min(6_000, cand.timeoutMs) : Math.min(25_000, cand.timeoutMs);
      const bodyTimeoutMs = hasFallbackLeft ? Math.min(20_000, cand.timeoutMs) : Math.min(40_000, cand.timeoutMs);

      beginBridgeRequest(cand);
      try {
        const fetchWithHeaderTimeout = async (): Promise<Response> => {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(new Error('BRIDGE_TTFB_TIMEOUT')), headerTimeoutMs);
          try {
            return await fetch(targetUrl, {
              method: 'GET',
              headers: attemptHeaders,
              redirect: 'follow',
              signal: ctrl.signal,
            });
          } finally {
            clearTimeout(timer);
          }
        };

        let res = await fetchWithHeaderTimeout();
        // Retry Render cold starts ONLY on the last remaining candidate
        if (cand.kind === 'render' && !hasFallbackLeft) {
          for (let retry = 1; retry <= 2; retry++) {
            if (res.status !== 502 && res.status !== 503 && res.status !== 504) break;
            await res.body?.cancel().catch(() => {});
            await new Promise((r) => setTimeout(r, retry * 750));
            res = await fetchWithHeaderTimeout();
          }
        }
        const ttfbMs = Date.now() - attemptStart;
        const badStatus =
          res.status === 401 ||
          res.status === 402 ||
          res.status === 403 ||
          res.status === 429 ||
          res.status >= 500 ||
          (res.status === 404 && hasFallbackLeft);
        if (badStatus) {
          recordBridgeFailure(cand, res.status, `HTTP ${res.status}`);
          await res.body?.cancel().catch(() => {});
          lastErr = new Error(
            res.status === 403 || res.status === 404 ? `UPSTREAM_STATUS_${res.status}` : `${cand.name.toUpperCase()}_STATUS_${res.status}`
          );
          if (hasFallbackLeft) continue;
          throw lastErr;
        }

        const cType = (res.headers.get('content-type') || '').toLowerCase();
        if (cType.includes('text/html')) {
          recordBridgeFailure(cand, res.status, 'html_response');
          await res.body?.cancel().catch(() => {});
          lastErr = new Error('UPSTREAM_RATE_LIMITED');
          if (hasFallbackLeft) continue;
          throw lastErr;
        }

        if (!res.ok && res.status !== 206) {
          await res.body?.cancel().catch(() => {});
          lastErr = new Error(`UPSTREAM_STATUS_${res.status}`);
          if (hasFallbackLeft) {
            recordBridgeFailure(cand, res.status, `HTTP ${res.status}`);
            continue;
          }
          throw lastErr;
        }

        // Read the full 4 MiB body with a dedicated body deadline so stalled/dropped transfers failover cleanly!
        let readTimer: ReturnType<typeof setTimeout> | undefined;
        let buffer: ArrayBuffer;
        try {
          const timeoutPromise = new Promise<never>((_, reject) => {
            readTimer = setTimeout(() => {
              void res.body?.cancel().catch(() => {});
              reject(new Error('BRIDGE_BODY_TIMEOUT'));
            }, bodyTimeoutMs);
          });
          buffer = await Promise.race([res.arrayBuffer(), timeoutPromise]);
        } finally {
          if (readTimer) clearTimeout(readTimer);
        }

        if (buffer.byteLength === 0) {
          throw new Error('BRIDGE_EMPTY_BODY');
        }
        const expectedLen = Number(res.headers.get('content-length') || 0);
        if (Number.isFinite(expectedLen) && expectedLen > 0 && buffer.byteLength !== expectedLen) {
          throw new Error(`BRIDGE_SHORT_READ_${buffer.byteLength}_OF_${expectedLen}`);
        }
        const crHeader = res.headers.get('content-range') || '';
        const crMatch = crHeader.match(/bytes\s+(\d+)-(\d+)\/(\d+)/i);
        if (crMatch) {
          const crLen = Number(crMatch[2]) - Number(crMatch[1]) + 1;
          if (Number.isFinite(crLen) && crLen > 0 && buffer.byteLength !== crLen) {
            throw new Error(`BRIDGE_RANGE_SHORT_${buffer.byteLength}_OF_${crLen}`);
          }
        }

        // Prevent cache poisoning if a bridge ever ignored Range and returned 200 OK from byte 0
        let finalBuf = buffer;
        const parsedTotal = parseContentRangeTotal(crHeader);
        let totalSize = parsedTotal ?? blockStart + buffer.byteLength;
        if (blockStart > 0 && res.status === 200) {
          if (buffer.byteLength > blockStart && buffer.byteLength <= 32 * 1024 * 1024) {
            finalBuf = buffer.slice(blockStart, Math.min(blockEnd + 1, buffer.byteLength));
            totalSize = buffer.byteLength;
          } else {
            throw new Error('UPSTREAM_RANGE_IGNORED');
          }
        }

        recordBridgeSuccess(cand, ttfbMs, Date.now() - attemptStart, buffer.byteLength, res.status);
        if (totalSize > 0) {
          setBoundedMap(knownTotalSizes, variantKey, totalSize, MAX_KNOWN_SIZE_ENTRIES);
        }
        const actualEnd = Math.min(blockStart + finalBuf.byteLength - 1, totalSize - 1);
        return {
          buffer: finalBuf,
          totalSize,
          blockStart,
          blockEnd: actualEnd,
          mimeType: overrideMime,
          ext: overrideExt,
          qualitiesLabel,
          dualAudio,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'fetch_error';
        if (!msg.startsWith('UPSTREAM_STATUS_404')) {
          recordBridgeFailure(cand, null, msg);
        }
        lastErr = err;
        if (!hasFallbackLeft) {
          throw err;
        }
      } finally {
        endBridgeRequest(cand);
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('TG_ALL_BRIDGES_UNAVAILABLE');
  } else {
    upstream = await fetch(upstreamUrl, {
      method: 'GET',
      headers: reqHeaders,
      redirect: 'follow',
      signal: AbortSignal.timeout(15000),
    });
  }

  try {
    const upstreamType = (upstream.headers.get('content-type') || '').toLowerCase();
    if (upstreamType.includes('text/html')) {
      // Only follow virus-scan confirmation forms for Google Drive origins; never leak bridge headers
      if (!isDriveOrigin) {
        await upstream.body?.cancel().catch(() => {});
        setBoundedMap(cooldownUntil, variantKey, Date.now() + COOLDOWN_MS, MAX_COOLDOWN_ENTRIES);
        throw new Error('UPSTREAM_RATE_LIMITED');
      }
      const html = await upstream.text();
      const actionMatch = html.match(/action="([^"]+)"/i);
      const hiddenInputs = [
        ...html.matchAll(/<input[^>]+type="hidden"[^>]+name="([^"]+)"[^>]+value="([^"]*)"/gi),
      ];

      if (actionMatch?.[1] && hiddenInputs.length > 0) {
        const confirmUrl = new URL(actionMatch[1].replace(/&amp;/g, '&'));
        const allowedDriveHost =
          confirmUrl.protocol === 'https:' &&
          (confirmUrl.hostname === 'drive.usercontent.google.com' ||
            confirmUrl.hostname === 'drive.google.com' ||
            confirmUrl.hostname === 'docs.google.com');
        if (!allowedDriveHost) {
          setBoundedMap(cooldownUntil, variantKey, Date.now() + COOLDOWN_MS, MAX_COOLDOWN_ENTRIES);
          throw new Error('UPSTREAM_RATE_LIMITED');
        }
        for (const [, name, value] of hiddenInputs) {
          confirmUrl.searchParams.set(name, value);
        }
        const cleanDriveHeaders = new Headers({
          'User-Agent': upstreamUa,
          Accept: '*/*',
          Range: `bytes=${blockStart}-${Math.max(blockStart, clampedEnd)}`,
        });
        upstream = await fetch(confirmUrl.toString(), {
          method: 'GET',
          headers: cleanDriveHeaders,
          redirect: 'follow',
          signal: AbortSignal.timeout(15000),
        });
      } else {
        setBoundedMap(cooldownUntil, variantKey, Date.now() + COOLDOWN_MS, MAX_COOLDOWN_ENTRIES);
        throw new Error('UPSTREAM_RATE_LIMITED');
      }
    }

    if (upstream.status === 403 || upstream.status === 429) {
      await upstream.body?.cancel().catch(() => {});
      setBoundedMap(cooldownUntil, variantKey, Date.now() + COOLDOWN_MS, MAX_COOLDOWN_ENTRIES);
      throw new Error('UPSTREAM_RATE_LIMITED');
    }

    if (!upstream.ok && upstream.status !== 206) {
      await upstream.body?.cancel().catch(() => {});
      throw new Error(`UPSTREAM_STATUS_${upstream.status}`);
    }

    // Prevent cache poisoning when an upstream ignores Range and returns 200 OK from byte 0
    if (blockStart > 0 && upstream.status === 200) {
      const contentLen = Number(upstream.headers.get('content-length') || 0);
      if (contentLen > 0 && contentLen <= 32 * 1024 * 1024 && contentLen > blockStart) {
        const fullBuf = await upstream.arrayBuffer();
        const sliceEnd = Math.min(blockEnd + 1, fullBuf.byteLength);
        const sliced = fullBuf.slice(blockStart, sliceEnd);
        setBoundedMap(knownTotalSizes, variantKey, fullBuf.byteLength, MAX_KNOWN_SIZE_ENTRIES);
        return {
          buffer: sliced,
          totalSize: fullBuf.byteLength,
          blockStart,
          blockEnd: blockStart + sliced.byteLength - 1,
          mimeType: overrideMime,
          ext: overrideExt,
          qualitiesLabel,
          dualAudio,
        };
      }
      await upstream.body?.cancel().catch(() => {});
      throw new Error('UPSTREAM_RANGE_IGNORED');
    }

    const buffer = await upstream.arrayBuffer();
    const parsedTotal = parseContentRangeTotal(upstream.headers.get('content-range'));
    if (parsedTotal && parsedTotal > 0) {
      setBoundedMap(knownTotalSizes, variantKey, parsedTotal, MAX_KNOWN_SIZE_ENTRIES);
    }
    const totalSize = parsedTotal ?? blockStart + buffer.byteLength;
    const actualEnd = Math.min(blockStart + buffer.byteLength - 1, totalSize - 1);

    return {
      buffer,
      totalSize,
      blockStart,
      blockEnd: actualEnd,
      mimeType: overrideMime,
      ext: overrideExt,
      qualitiesLabel,
      dualAudio,
    };
  } finally {
    // Non-TG origins release no bridge slot
  }
}

function sourceFingerprint(source: VaultMediaSource): string {
  const partsSig = Array.isArray(source.tgParts)
    ? source.tgParts.map((p) => `${p.msgId}:${p.size}`).join(',')
    : '';
  const raw = `${source.youtubeId || ''}|${source.sourceId || ''}|${source.r2Url || ''}|${source.r2Key || ''}|${source.tgChannel || ''}:${source.tgMsgId || ''}|${partsSig}`;
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

async function getOrFetchBlock(
  slug: string,
  source: VaultMediaSource,
  blockIndex: number,
  tier: YouTubeTier,
  track: MediaTrackKind,
  env?: MediaEnv,
  ctx?: ExecutionContext
): Promise<BlockData> {
  const blockStart = blockIndex * BLOCK_SIZE;
  const blockEnd = blockStart + BLOCK_SIZE - 1;
  const sig = sourceFingerprint(source);
  const variant = source.youtubeId ? `v6/${sig}/${tier}/${track}` : `v6/${sig}`;
  const cacheUrl = `https://lumina-edge-cache.internal/${variant}/${encodeURIComponent(slug)}/b/${blockIndex}`;
  const r2CacheKey = `lru/${variant}/${slug}/b/${blockIndex}`;
  const cacheKey = new Request(cacheUrl, { method: 'GET' });
  const edgeCache = getEdgeCache();

  if (edgeCache) {
    try {
      const cached = await edgeCache.match(cacheKey);
      if (cached) {
        const totalHeader = Number(cached.headers.get('X-Total-Size'));
        const buffer = await cached.arrayBuffer();
        const totalSize =
          Number.isFinite(totalHeader) && totalHeader > 0
            ? totalHeader
            : blockStart + buffer.byteLength;
        return {
          buffer,
          totalSize,
          blockStart,
          blockEnd: blockStart + buffer.byteLength - 1,
          mimeType: cached.headers.get('Content-Type') || undefined,
          ext: cached.headers.get('X-Ext') || undefined,
          qualitiesLabel: cached.headers.get('X-Lumina-Qualities') || undefined,
          dualAudio: cached.headers.get('X-Lumina-Track-Mode') === 'dual',
        };
      }
    } catch {
      // Ignore Edge Cache read errors and fall through to R2 / origin
    }
  }

  // Layer 2: 7 GiB hard-capped R2 Hot LRU Video Cache (only active when MEDIA_BUCKET is bound!)
  if (env?.MEDIA_BUCKET && !source.youtubeId) {
    try {
      const r2Obj = await env.MEDIA_BUCKET.get(r2CacheKey);
      if (r2Obj) {
        const buffer = await r2Obj.arrayBuffer();
        const totalHeader = Number(r2Obj.customMetadata?.totalSize);
        const totalSize =
          Number.isFinite(totalHeader) && totalHeader > 0
            ? totalHeader
            : blockStart + buffer.byteLength;
        const mimeOut = r2Obj.httpMetadata?.contentType || source.mimeType;
        const extOut = r2Obj.customMetadata?.ext || source.ext;
        const touchTask = touchR2LruHit(env.R2_QUOTA, r2CacheKey);
        if (ctx) ctx.waitUntil(touchTask);
        else void touchTask;
        // Backfill free Edge Cache so 100+ concurrent viewers/downloaders hit Edge (~10ms) instead of R2!
        if (edgeCache && buffer.byteLength > 0) {
          const fillHeaders: Record<string, string> = {
            'Content-Type': mimeOut,
            'Content-Length': String(buffer.byteLength),
            'Cache-Control': `public, max-age=${EDGE_CACHE_TTL_SECONDS}, immutable`,
            'X-Total-Size': String(totalSize),
            'X-Ext': safeExt(extOut),
          };
          const fillTask = edgeCache
            .put(cacheKey, new Response(buffer.slice(0), { status: 200, headers: fillHeaders }))
            .catch(() => {});
          if (ctx) ctx.waitUntil(fillTask);
          else void fillTask;
        }
        return {
          buffer,
          totalSize,
          blockStart,
          blockEnd: blockStart + buffer.byteLength - 1,
          mimeType: mimeOut,
          ext: extOut,
        };
      } else {
        const missTask = recordR2LruMiss(env.R2_QUOTA);
        if (ctx) ctx.waitUntil(missTask);
        else void missTask;
      }
    } catch {
      // Fall through cleanly to origin
    }
  }

  const flightKey = `${slug}:${variant}:${blockIndex}`;
  const existingFlight = inFlightBlocks.get(flightKey);
  if (existingFlight) {
    return existingFlight;
  }

  const promise = (async () => {
    const data = await fetchUpstreamBlock(slug, source, blockStart, blockEnd, tier, track, env);

    // Promote active non-YouTube block into 7 GiB hard-capped R2 LRU Cache in background
    if (env?.MEDIA_BUCKET && !source.youtubeId && data.buffer.byteLength > 0 && data.buffer.byteLength <= BLOCK_SIZE) {
      const copyBuf = data.buffer.slice(0);
      const putTask = (async () => {
        try {
          if (!env.MEDIA_BUCKET) return;
          await env.MEDIA_BUCKET.put(r2CacheKey, copyBuf, {
            httpMetadata: { contentType: data.mimeType || source.mimeType },
            customMetadata: {
              totalSize: String(data.totalSize),
              ext: safeExt(data.ext || source.ext),
            },
          });
          const evictKeys = await reserveR2LruSlot(env.R2_QUOTA, r2CacheKey, copyBuf.byteLength);
          if (evictKeys.length > 0 && env.MEDIA_BUCKET) {
            await env.MEDIA_BUCKET.delete(evictKeys);
          }
        } catch {
          // Never interrupt playback if background cache write fails
        }
      })();
      if (ctx) ctx.waitUntil(putTask);
      else void putTask;
    }

    if (edgeCache && data.buffer.byteLength > 0) {
      const cacheHeaders: Record<string, string> = {
        'Content-Type': data.mimeType || source.mimeType,
        'Content-Length': String(data.buffer.byteLength),
        'Cache-Control': `public, max-age=${EDGE_CACHE_TTL_SECONDS}, immutable`,
        'X-Total-Size': String(data.totalSize),
      };
      if (data.ext) cacheHeaders['X-Ext'] = safeExt(data.ext);
      if (data.qualitiesLabel) cacheHeaders['X-Lumina-Qualities'] = data.qualitiesLabel;
      if (data.dualAudio) cacheHeaders['X-Lumina-Track-Mode'] = 'dual';

      const cacheResponse = new Response(data.buffer.slice(0), {
        status: 200,
        headers: cacheHeaders,
      });
      await edgeCache.put(cacheKey, cacheResponse).catch(() => {});
    }

    return data;
  })().finally(() => {
    inFlightBlocks.delete(flightKey);
  });

  inFlightBlocks.set(flightKey, promise);
  return promise;
}

async function handleMediaStream(
  request: Request,
  slug: string,
  env?: MediaEnv,
  ctx?: ExecutionContext,
  preloadedSource?: VaultMediaSource
): Promise<Response> {
  const quotaCfg = await resolveQuotaConfig(env);

  // Worker-level block for direct /api/v/* & /api/download/* when Maintenance Mode is ON
  // (keeps /api/catalog/*, /api/system/status, /architecture.html, and Studio completely open!)
  if (quotaCfg.maintenanceMode) {
    return maintenanceBlockedResponse(quotaCfg.maintenanceMessage);
  }

  const source = preloadedSource || (await resolveVaultSource(slug, env));
  if (!source) {
    return jsonError('Media not found', 404);
  }

  const reqUrl = new URL(request.url);
  // Gracefully redirect legacy/search/stale /api/v/:slug calls for HLS-only videos to their playlist
  const isHlsOnly =
    Array.isArray(source.tgHlsSegments) &&
    source.tgHlsSegments.length > 0 &&
    !source.tgMsgId &&
    !(Array.isArray(source.tgParts) && source.tgParts.length > 0) &&
    !source.sourceId &&
    !source.r2Url &&
    !source.youtubeId;
  if (isHlsOnly) {
    return new Response(null, {
      status: 302,
      headers: {
        ...BASE_CORS_HEADERS,
        Location: `${reqUrl.origin}/api/hls/${encodeURIComponent(slug)}/index.m3u8`,
        'Cache-Control': 'no-store',
      },
    });
  }

  const tier: YouTubeTier = reqUrl.searchParams.get('q') === 'top2' ? 'top2' : 'top1';
  const track: MediaTrackKind = reqUrl.searchParams.get('track') === 'audio' ? 'audio' : 'video';

  try {
    // 0. Enforce AND count global monthly request cap across ALL videos
    // (R2, Google Drive, YouTube, cached & uncached, plays & downloads)
    // Uses isolate-level batching (flushes every 10 hits / 2s, exact per-hit near cap)
    let quotaStatus: R2QuotaStatus | null = null;
    if (quotaCfg.enabled) {
      if (request.method === 'GET') {
        quotaStatus = await recordR2Request(env?.R2_QUOTA, quotaCfg, false);
      } else {
        quotaStatus = await getR2QuotaStatus(env?.R2_QUOTA, quotaCfg);
      }
      if (quotaStatus.blocked) {
        return quotaExceededResponse(quotaStatus);
      }
    }

    // 1. Prioritize native Cloudflare R2 binding if attached & object uploaded
    const r2Response = await tryServeFromR2Binding(request, slug, source, env, quotaStatus);
    if (r2Response) {
      return r2Response;
    }

    // 2. Fallback / Hybrid edge-cached block streaming (R2 public URL, YouTube Top-2, or Drive source)
    const hasRangeHeader = request.headers.has('Range');
    const { start, end: requestedEnd } = parseRangeHeader(request.headers.get('Range'));
    const blockIndex = Math.floor(start / BLOCK_SIZE);

    const block = await getOrFetchBlock(slug, source, blockIndex, tier, track, env, ctx);

    // Smooth Telegram/origin direct playback: warm next 4 MiB block in background (zero stall at block boundaries!)
    if (request.method === 'GET' && block.blockEnd + 1 < block.totalSize) {
      const nextBlockIdx = blockIndex + 1;
      const warmNext = getOrFetchBlock(slug, source, nextBlockIdx, tier, track, env, ctx).catch(() => {});
      if (ctx) ctx.waitUntil(warmNext);
      else void warmNext;
    }

    if (start >= block.totalSize) {
      return new Response(null, {
        status: 416,
        headers: {
          'Content-Range': `bytes */${block.totalSize}`,
          ...BASE_CORS_HEADERS,
        },
      });
    }

    const sliceStart = start - block.blockStart;
    const maxEndInBlock = block.blockEnd;
    const targetEnd =
      requestedEnd !== null ? Math.min(requestedEnd, maxEndInBlock) : maxEndInBlock;
    const sliceEndExclusive = targetEnd - block.blockStart + 1;

    const payloadLength = Math.max(0, sliceEndExclusive - sliceStart);
    const outExt = block.ext || source.ext;
    const outHeaders = new Headers({
      ...BASE_CORS_HEADERS,
      'Content-Type': getBrowserContentType(source, block.mimeType),
      'Content-Disposition': safeContentDispName(slug, outExt),
      'Accept-Ranges': 'bytes',
      'Content-Length': String(payloadLength),
      'Cache-Control': `public, max-age=${BROWSER_CACHE_TTL_SECONDS}`,
      ETag: `"${slug}-v6-${tier}-${track}"`,
      'X-Edge-Node': 'lumina-media',
    });
    if (block.dualAudio) {
      outHeaders.set('X-Lumina-Track-Mode', 'dual');
    }
    if (block.qualitiesLabel) {
      outHeaders.set('X-Lumina-Qualities', block.qualitiesLabel);
    }
    if (quotaStatus) {
      outHeaders.set('X-Lumina-Quota-Used', String(quotaStatus.used));
      outHeaders.set('X-Lumina-Quota-Limit', String(quotaStatus.limit));
      outHeaders.set('X-Lumina-Reset-At', quotaStatus.resetAt);
    }

    const isFullSingleFileWithoutRange =
      !hasRangeHeader && start === 0 && targetEnd === block.totalSize - 1;

    if (!isFullSingleFileWithoutRange) {
      outHeaders.set('Content-Range', `bytes ${start}-${targetEnd}/${block.totalSize}`);
    }

    if (request.method === 'HEAD') {
      return new Response(null, {
        status: isFullSingleFileWithoutRange ? 200 : 206,
        headers: outHeaders,
      });
    }

    const bodySlice =
      sliceStart === 0 && sliceEndExclusive === block.buffer.byteLength
        ? block.buffer
        : block.buffer.slice(sliceStart, sliceEndExclusive);

    return new Response(bodySlice, {
      status: isFullSingleFileWithoutRange ? 200 : 206,
      headers: outHeaders,
    });
  } catch (err) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'R2_MONTHLY_QUOTA_EXCEEDED') {
      const qStatus = await getR2QuotaStatus(env?.R2_QUOTA, quotaCfg, true);
      return quotaExceededResponse(qStatus);
    }
    if (code === 'ALL_TG_BRIDGES_DISABLED') {
      return jsonError('All Render stream bridges are manually turned OFF. Turn ON at least one in /architecture.html.', 503, {
        'Retry-After': '10',
      });
    }
    if (code === 'TG_BRIDGE_NOT_CONFIGURED') {
      return jsonError('TG_BRIDGE_URL secret is missing on Cloudflare vk Worker.', 503);
    }
    if (code === 'UPSTREAM_STATUS_403') {
      return jsonError('Telegram bridge key mismatch (check TG_BRIDGE_KEY vs BRIDGE_KEY).', 502);
    }
    if (code === 'UPSTREAM_STATUS_404') {
      return jsonError('Telegram video message not found on bridge.', 404);
    }
    if (code === 'UPSTREAM_COOLDOWN' || code === 'UPSTREAM_RATE_LIMITED') {
      return jsonError('Media edge is cooling down. Please retry shortly.', 503, {
        'Retry-After': '30',
      });
    }
    return jsonError(`Media stream temporarily busy (${code || 'RETRY'}).`, 503, {
      'Retry-After': '2',
    });
  }
}

function getSafeSourceKind(
  source: VaultMediaSource,
  env?: MediaEnv
): 'youtube' | 'drive' | 'r2' | 'telegram' | 'hls' {
  if (
    (source.tgChannel?.trim() && Array.isArray(source.tgHlsSegments) && source.tgHlsSegments.length > 0) ||
    (source.r2Url?.trim() && /\.m3u8(\?|$)/i.test(source.r2Url.trim())) ||
    source.mimeType?.toLowerCase().includes('mpegurl')
  ) {
    return 'hls';
  }
  if (
    source.tgChannel?.trim() &&
    (Number(source.tgMsgId) > 0 || (Array.isArray(source.tgParts) && source.tgParts.length > 0))
  ) {
    return 'telegram';
  }
  if (source.r2Url?.trim()) return 'r2';
  if (source.youtubeId?.trim()) return 'youtube';
  if (source.sourceId?.trim()) return 'drive';
  if (env?.MEDIA_BUCKET && source.r2Key?.trim()) return 'r2';
  return 'r2';
}

async function handleSourceInfo(slug: string, env?: MediaEnv): Promise<Response> {
  const source = await resolveVaultSource(slug, env);
  if (!source) {
    return jsonError('Media not found', 404);
  }
  const sourceKind = getSafeSourceKind(source, env);
  const downloadable = sourceKind === 'r2' || sourceKind === 'drive';
  return new Response(
    JSON.stringify({
      ok: true,
      slug,
      sourceKind,
      downloadable,
      mimeType: getBrowserContentType(source),
      ext: safeExt(source.ext),
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...BASE_CORS_HEADERS,
      },
    }
  );
}

async function handleInAppDownload(
  request: Request,
  slug: string,
  env?: MediaEnv,
  ctx?: ExecutionContext
): Promise<Response> {
  const source = await resolveVaultSource(slug, env);
  if (!source) {
    return jsonError('Media not found', 404);
  }

  const sourceKind = getSafeSourceKind(source, env);
  if (sourceKind === 'youtube' || sourceKind === 'telegram' || sourceKind === 'hls') {
    return jsonError('DOWNLOAD_NOT_ALLOWED_FOR_SOURCE', 403);
  }

  const streamRes = await handleMediaStream(request, slug, env, ctx, source);
  if (!streamRes.ok && streamRes.status !== 206) {
    return streamRes;
  }

  const headers = new Headers(streamRes.headers);
  headers.set('Cache-Control', 'private, no-store');
  headers.set('Content-Disposition', 'inline');
  headers.set('X-Lumina-InApp', '1');
  headers.set('X-Lumina-Source-Kind', sourceKind);
  return new Response(streamRes.body, {
    status: streamRes.status,
    headers,
  });
}

const inFlightHlsSegments = new Map<
  string,
  Promise<{ buf: ArrayBuffer; contentType: string; cacheTag: string; servedBy?: string }>
>();

async function handleHlsPlaylist(
  request: Request,
  slug: string,
  env?: MediaEnv,
  ctx?: ExecutionContext
): Promise<Response> {
  const reqUrl = new URL(request.url);
  const bypassCache = reqUrl.searchParams.has('fresh');
  const edgeCache = getEdgeCache();
  const plCacheReq = new Request(
    `https://lumina-edge-cache.internal/hls-pl/${encodeURIComponent(reqUrl.origin)}/${encodeURIComponent(slug)}/index.m3u8`,
    { method: 'GET' }
  );

  // Instant Layer 1 playlist hit (~20-40ms instead of fetching 130 KB vault JSON from Home PC!)
  if (request.method === 'GET' && !bypassCache && edgeCache) {
    if (liveQuotaCfgCache?.cfg.maintenanceMode) {
      return maintenanceBlockedResponse(liveQuotaCfgCache.cfg.maintenanceMessage);
    }
    const cachedPl = await edgeCache.match(plCacheReq).catch(() => null);
    if (cachedPl && cachedPl.body) {
      if (!liveQuotaCfgCache || Date.now() >= liveQuotaCfgCache.expiresAt) {
        const refresh = resolveQuotaConfig(env).catch(() => {});
        if (ctx) ctx.waitUntil(refresh); else void refresh;
      }
      return new Response(cachedPl.body, {
        status: 200,
        headers: {
          ...BASE_CORS_HEADERS,
          'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
          'Cache-Control': 'public, max-age=300',
          'X-Content-Type-Options': 'nosniff',
          'X-Lumina-Cache': 'EDGE-HIT',
        },
      });
    }
  }

  const [quotaCfg, source] = await Promise.all([
    resolveQuotaConfig(env),
    resolveVaultSource(slug, env),
  ]);
  if (quotaCfg.maintenanceMode) {
    return maintenanceBlockedResponse(quotaCfg.maintenanceMessage);
  }
  if (!source || !source.tgChannel || !Array.isArray(source.tgHlsSegments) || source.tgHlsSegments.length === 0) {
    return jsonError('HLS playlist not found', 404);
  }
  const segs = source.tgHlsSegments;
  const maxDur = Math.max(1, Math.ceil(segs.reduce((m, s) => Math.max(m, Number(s.duration) || 6), 6)));
  const lines = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    `#EXT-X-TARGETDURATION:${maxDur}`,
    '#EXT-X-MEDIA-SEQUENCE:0',
    '#EXT-X-PLAYLIST-TYPE:VOD',
  ];
  for (const s of segs) {
    lines.push(`#EXTINF:${(Number(s.duration) || 6).toFixed(3)},`);
    lines.push(`${reqUrl.origin}/api/hls/${encodeURIComponent(slug)}/${encodeURIComponent(s.name)}`);
  }
  lines.push('#EXT-X-ENDLIST');
  const body = `${lines.join('\n')}\n`;

  if (request.method === 'GET' && !bypassCache && edgeCache) {
    const putPl = edgeCache
      .put(
        plCacheReq,
        new Response(body, {
          status: 200,
          headers: {
            'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
            'Cache-Control': 'public, max-age=300',
          },
        })
      )
      .catch(() => {});
    if (ctx) ctx.waitUntil(putPl); else void putPl;
  }

  return new Response(request.method === 'HEAD' ? null : body, {
    status: 200,
    headers: {
      ...BASE_CORS_HEADERS,
      'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
      'Cache-Control': bypassCache ? 'no-store' : 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      'X-Lumina-Cache': 'ORIGIN-MISS',
    },
  });
}

async function fetchHlsSegmentFromBridges(
  slug: string,
  tgChannel: string,
  seg: { name: string; msgId: number; size: number },
  env?: MediaEnv,
  ctx?: ExecutionContext
): Promise<{ buf: ArrayBuffer; contentType: string; status: number; cacheTag: string; servedBy?: string }> {
  const r2Key = `lru/hls/${slug}/${seg.name}`;
  const edgeCache = getEdgeCache();
  const edgeReq = new Request(
    `https://lumina-edge-cache.internal/hls/${encodeURIComponent(slug)}/${encodeURIComponent(seg.name)}`,
    { method: 'GET' }
  );

  // Layer 1: Edge Cache
  if (edgeCache) {
    const hit = await edgeCache.match(edgeReq).catch(() => null);
    if (hit) {
      const buf = await hit.arrayBuffer();
      if (buf.byteLength > 0) {
        return { buf, contentType: 'video/mp2t', status: 200, cacheTag: 'EDGE-HIT' };
      }
    }
  }

  // Layer 2: 7 GB R2 Hot LRU Cache (+ backfill Edge Cache!)
  if (env?.MEDIA_BUCKET) {
    try {
      const obj = await env.MEDIA_BUCKET.get(r2Key);
      if (obj) {
        const buf = await obj.arrayBuffer();
        const t = touchR2LruHit(env.R2_QUOTA, r2Key);
        if (ctx) ctx.waitUntil(t); else void t;
        if (edgeCache && buf.byteLength > 0) {
          const fill = edgeCache
            .put(
              edgeReq,
              new Response(buf.slice(0), {
                status: 200,
                headers: {
                  'Content-Type': 'video/mp2t',
                  'Content-Length': String(buf.byteLength),
                  'Cache-Control': `public, max-age=${EDGE_CACHE_TTL_SECONDS}, immutable`,
                },
              })
            )
            .catch(() => {});
          if (ctx) ctx.waitUntil(fill); else void fill;
        }
        return { buf, contentType: 'video/mp2t', status: 200, cacheTag: 'R2-LRU-HIT' };
      }
    } catch {
      // Fall through to Telegram bridge pool
    }
  }

  // Layer 3: Dynamic Render TG Pool (ALWAYS honors manually disabled Render nodes!)
  const disabledUrls = await getDisabledTgBridges(env?.R2_QUOTA);
  const bridges = rankTgBridges(env, disabledUrls);
  if (bridges.length === 0) {
    throw new Error(disabledUrls.size > 0 ? 'ALL_TG_BRIDGES_DISABLED' : 'TG_BRIDGE_NOT_CONFIGURED');
  }

  const routePath = `/stream/${encodeURIComponent(tgChannel.trim())}/${Math.floor(Number(seg.msgId))}`;
  let lastStatus = 503;
  for (let idx = 0; idx < bridges.length; idx++) {
    const bridge = bridges[idx];
    const hasFallbackLeft = idx < bridges.length - 1;
    const headers = new Headers({ Accept: '*/*' });
    if (bridge.key) headers.set('X-Lumina-Bridge-Key', bridge.key);
    const tStart = Date.now();
    const headerTimeoutMs = hasFallbackLeft ? Math.min(6_000, bridge.timeoutMs) : Math.min(25_000, bridge.timeoutMs);
    const bodyTimeoutMs = hasFallbackLeft ? Math.min(20_000, bridge.timeoutMs) : Math.min(40_000, bridge.timeoutMs);

    beginBridgeRequest(bridge);
    try {
      const ctrl = new AbortController();
      const hTimer = setTimeout(() => ctrl.abort(new Error('BRIDGE_TTFB_TIMEOUT')), headerTimeoutMs);
      let upstream: Response;
      try {
        upstream = await fetch(`${bridge.url}${routePath}`, {
          method: 'GET',
          headers,
          signal: ctrl.signal,
        });
      } finally {
        clearTimeout(hTimer);
      }
      const ttfbMs = Date.now() - tStart;
      const badStatus =
        upstream.status === 401 ||
        upstream.status === 402 ||
        upstream.status === 403 ||
        upstream.status === 429 ||
        upstream.status >= 500 ||
        (upstream.status === 404 && hasFallbackLeft);
      if (badStatus || (!upstream.ok && upstream.status !== 206)) {
        lastStatus = upstream.status;
        await upstream.body?.cancel().catch(() => {});
        recordBridgeFailure(bridge, upstream.status, `HTTP ${upstream.status}`);
        if (hasFallbackLeft) continue;
        throw new Error(`HLS_UPSTREAM_${upstream.status}`);
      }

      let bTimer: ReturnType<typeof setTimeout> | undefined;
      let buf: ArrayBuffer;
      try {
        const timeoutP = new Promise<never>((_, reject) => {
          bTimer = setTimeout(() => {
            void upstream.body?.cancel().catch(() => {});
            reject(new Error('BRIDGE_BODY_TIMEOUT'));
          }, bodyTimeoutMs);
        });
        buf = await Promise.race([upstream.arrayBuffer(), timeoutP]);
      } finally {
        if (bTimer) clearTimeout(bTimer);
      }
      if (buf.byteLength === 0) throw new Error('BRIDGE_EMPTY_BODY');
      if (seg.size > 0 && buf.byteLength !== seg.size) {
        throw new Error(`HLS_SHORT_SEG_${buf.byteLength}_OF_${seg.size}`);
      }

      recordBridgeSuccess(bridge, ttfbMs, Date.now() - tStart, buf.byteLength, upstream.status);

      // Write immutable .ts segment into free Edge Cache + 7 GB R2 LRU Cache in background!
      if (edgeCache) {
        const edgeRes = new Response(buf.slice(0), {
          status: 200,
          headers: {
            'Content-Type': 'video/mp2t',
            'Content-Length': String(buf.byteLength),
            'Cache-Control': `public, max-age=${EDGE_CACHE_TTL_SECONDS}, immutable`,
          },
        });
        const ep = edgeCache.put(edgeReq, edgeRes).catch(() => {});
        if (ctx) ctx.waitUntil(ep); else void ep;
      }
      if (env?.MEDIA_BUCKET) {
        const copyBuf = buf.slice(0);
        const rp = (async () => {
          try {
            if (!env.MEDIA_BUCKET) return;
            await env.MEDIA_BUCKET.put(r2Key, copyBuf, { httpMetadata: { contentType: 'video/mp2t' } });
            const evictKeys = await reserveR2LruSlot(env.R2_QUOTA, r2Key, copyBuf.byteLength);
            if (evictKeys.length > 0 && env.MEDIA_BUCKET) await env.MEDIA_BUCKET.delete(evictKeys);
          } catch {}
        })();
        if (ctx) ctx.waitUntil(rp); else void rp;
      }
      return {
        buf,
        contentType: 'video/mp2t',
        status: 200,
        cacheTag: 'ORIGIN-MISS',
        servedBy: bridge.name || bridge.id || '',
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'fetch_error';
      recordBridgeFailure(bridge, lastStatus, msg);
      if (!hasFallbackLeft) throw e;
    } finally {
      endBridgeRequest(bridge);
    }
  }
  throw new Error(`HLS_UPSTREAM_${lastStatus}`);
}

function warmNextHlsSegments(
  slug: string,
  tgChannel: string,
  segs: TgHlsSegment[],
  segIdx: number,
  env: MediaEnv | undefined,
  ctx: ExecutionContext | undefined,
  edgeCache: Cache | null,
  count = 3
): void {
  if (!tgChannel || segIdx < 0 || segs.length === 0) return;
  const tasks: Promise<void>[] = [];
  for (let offset = 1; offset <= count; offset++) {
    const nextSeg = segs[segIdx + offset];
    if (!nextSeg || !(Number(nextSeg.msgId) > 0)) continue;
    const nextKey = `${slug}:${nextSeg.name}`;
    if (inFlightHlsSegments.has(nextKey)) continue;
    tasks.push(
      (async () => {
        try {
          if (edgeCache) {
            const nReq = new Request(
              `https://lumina-edge-cache.internal/hls/${encodeURIComponent(slug)}/${encodeURIComponent(nextSeg.name)}`,
              { method: 'GET' }
            );
            const already = await edgeCache.match(nReq).catch(() => null);
            if (already) return;
          }
          if (inFlightHlsSegments.has(nextKey)) return;
          const p = fetchHlsSegmentFromBridges(slug, tgChannel, nextSeg, env, ctx)
            .then((r) => ({
              buf: r.buf,
              contentType: r.contentType,
              cacheTag: r.cacheTag,
              servedBy: r.servedBy,
            }))
            .finally(() => {
              inFlightHlsSegments.delete(nextKey);
            });
          inFlightHlsSegments.set(nextKey, p);
          await p;
        } catch {
          // Prefetch is strictly best-effort
        }
      })()
    );
  }
  if (tasks.length === 0) return;
  const all = Promise.allSettled(tasks).then(() => {});
  if (ctx) ctx.waitUntil(all); else void all;
}

async function handleHlsSegment(
  request: Request,
  slug: string,
  segName: string,
  env?: MediaEnv,
  ctx?: ExecutionContext
): Promise<Response> {
  const edgeCache = getEdgeCache();
  const edgeReq = new Request(
    `https://lumina-edge-cache.internal/hls/${encodeURIComponent(slug)}/${encodeURIComponent(segName)}`,
    { method: 'GET' }
  );
  const rangeHdr = request.headers.get('Range');
  const now = Date.now();

  // Ultra-fast zero-copy Layer 1 & Layer 2 path: on GET without Range, serve Edge Cache or R2 LRU
  // directly WITHOUT waiting for Home PC /meta or /vault/:slug (eliminates 1-2s stalls on every segment!).
  let precheckedQuotaCfg: RuntimeSiteConfig | null = liveQuotaCfgCache?.cfg ?? null;
  if (request.method === 'GET' && !rangeHdr) {
    if (!liveQuotaCfgCache || now >= liveQuotaCfgCache.expiresAt) {
      const refresh = resolveQuotaConfig(env).catch(() => {});
      if (ctx) ctx.waitUntil(refresh); else void refresh;
    }

    if (precheckedQuotaCfg?.maintenanceMode) {
      return maintenanceBlockedResponse(precheckedQuotaCfg.maintenanceMessage);
    }

    const warmPrefetchIfKnown = () => {
      const cachedShard = vaultShardCache.get(slug)?.value;
      if (cachedShard?.tgChannel && Array.isArray(cachedShard.tgHlsSegments)) {
        const idx = cachedShard.tgHlsSegments.findIndex((s) => s.name === segName);
        if (idx >= 0) {
          warmNextHlsSegments(slug, cachedShard.tgChannel, cachedShard.tgHlsSegments, idx, env, ctx, edgeCache, 3);
        }
      }
    };

    // Layer 1: Cloudflare Edge Cache (~20-50ms)
    if (edgeCache) {
      const edgeHit = (await edgeCache.match(edgeReq).catch(() => null)) ?? null;
      if (edgeHit && edgeHit.body && edgeHit.headers.get('Content-Length') !== '0') {
        const qCfg = precheckedQuotaCfg || buildRuntimeSiteConfig();
        if (qCfg.enabled) {
          const qp = recordR2Request(env?.R2_QUOTA, qCfg, false).catch(() => {});
          if (ctx) ctx.waitUntil(qp); else void qp;
        }
        warmPrefetchIfKnown();
        const headers: Record<string, string> = {
          ...BASE_CORS_HEADERS,
          'Content-Type': 'video/mp2t',
          'Accept-Ranges': 'bytes',
          'Cache-Control': `public, max-age=${BROWSER_CACHE_TTL_SECONDS}`,
          'X-Lumina-Cache': 'EDGE-HIT',
        };
        const len = edgeHit.headers.get('Content-Length');
        if (len) headers['Content-Length'] = len;
        return new Response(edgeHit.body, { status: 200, headers });
      }
    }

    // Layer 2: R2 Hot LRU Cache streamed zero-copy with body.tee() (~50-140ms, zero Home PC round-trip!)
    if (env?.MEDIA_BUCKET) {
      const r2Key = `lru/hls/${slug}/${segName}`;
      try {
        const r2Obj = await env.MEDIA_BUCKET.get(r2Key);
        if (r2Obj && r2Obj.body && r2Obj.size > 0) {
          const qCfg = precheckedQuotaCfg || buildRuntimeSiteConfig();
          if (qCfg.enabled) {
            const qp = recordR2Request(env?.R2_QUOTA, qCfg, false).catch(() => {});
            if (ctx) ctx.waitUntil(qp); else void qp;
          }
          const touchP = touchR2LruHit(env.R2_QUOTA, r2Key).catch(() => {});
          if (ctx) ctx.waitUntil(touchP); else void touchP;
          warmPrefetchIfKnown();

          let outStream: ReadableStream = r2Obj.body;
          if (edgeCache) {
            const [toClient, toEdge] = r2Obj.body.tee();
            outStream = toClient;
            const fill = edgeCache
              .put(
                edgeReq,
                new Response(toEdge, {
                  status: 200,
                  headers: {
                    'Content-Type': 'video/mp2t',
                    'Content-Length': String(r2Obj.size),
                    'Cache-Control': `public, max-age=${EDGE_CACHE_TTL_SECONDS}, immutable`,
                  },
                })
              )
              .catch(() => {});
            if (ctx) ctx.waitUntil(fill); else void fill;
          }
          return new Response(outStream, {
            status: 200,
            headers: {
              ...BASE_CORS_HEADERS,
              'Content-Type': 'video/mp2t',
              'Accept-Ranges': 'bytes',
              'Content-Length': String(r2Obj.size),
              'Cache-Control': `public, max-age=${BROWSER_CACHE_TTL_SECONDS}`,
              'X-Lumina-Cache': 'R2-LRU-HIT',
            },
          });
        }
      } catch {
        // Fall through cleanly to vault lookup + Telegram bridge pool
      }
    }
  }

  const [quotaCfg, source] = await Promise.all([
    precheckedQuotaCfg ? Promise.resolve(precheckedQuotaCfg) : resolveQuotaConfig(env),
    resolveVaultSource(slug, env),
  ]);
  if (quotaCfg.maintenanceMode) {
    return maintenanceBlockedResponse(quotaCfg.maintenanceMessage);
  }
  const segs = Array.isArray(source?.tgHlsSegments) ? source.tgHlsSegments : [];
  const segIdx = segs.findIndex((s) => s.name === segName);
  const seg = segIdx >= 0 ? segs[segIdx] : undefined;
  if (!source?.tgChannel || !seg || !(Number(seg.msgId) > 0)) {
    return jsonError('HLS segment not found', 404);
  }

  // Use isolate-level quota batching (immediate=false) so every segment never stalls on a DO round-trip!
  let quotaStatus: R2QuotaStatus | null = null;
  if (quotaCfg.enabled) {
    if (request.method === 'GET') {
      quotaStatus = await recordR2Request(env?.R2_QUOTA, quotaCfg, false);
    } else {
      quotaStatus = await getR2QuotaStatus(env?.R2_QUOTA, quotaCfg);
    }
    if (quotaStatus.blocked) {
      return quotaExceededResponse(quotaStatus);
    }
  }

  if (request.method === 'HEAD') {
    return new Response(null, {
      status: 200,
      headers: {
        ...BASE_CORS_HEADERS,
        'Content-Type': 'video/mp2t',
        'Accept-Ranges': 'bytes',
        'Content-Length': String(seg.size || 0),
        'Cache-Control': `public, max-age=${BROWSER_CACHE_TTL_SECONDS}`,
      },
    });
  }

  const serveBytes = (buf: ArrayBuffer, cacheTag: string, servedBy?: string): Response => {
    const extraHeaders: Record<string, string> = { 'X-Lumina-Cache': cacheTag };
    if (servedBy) extraHeaders['X-Lumina-Served-By'] = servedBy;
    if (rangeHdr) {
      const { start, end } = parseRangeHeader(rangeHdr);
      const safeStart = Math.max(0, start);
      const safeEnd = end !== null ? Math.min(end, buf.byteLength - 1) : buf.byteLength - 1;
      if (safeStart >= buf.byteLength || safeEnd < safeStart) {
        return new Response(null, {
          status: 416,
          headers: { ...BASE_CORS_HEADERS, 'Content-Range': `bytes */${buf.byteLength}` },
        });
      }
      const slice = buf.slice(safeStart, safeEnd + 1);
      return new Response(slice, {
        status: 206,
        headers: {
          ...BASE_CORS_HEADERS,
          'Content-Type': 'video/mp2t',
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes ${safeStart}-${safeEnd}/${buf.byteLength}`,
          'Content-Length': String(slice.byteLength),
          'Cache-Control': `public, max-age=${BROWSER_CACHE_TTL_SECONDS}`,
          ...extraHeaders,
        },
      });
    }
    return new Response(buf, {
      status: 200,
      headers: {
        ...BASE_CORS_HEADERS,
        'Content-Type': 'video/mp2t',
        'Accept-Ranges': 'bytes',
        'Content-Length': String(buf.byteLength),
        'Cache-Control': `public, max-age=${BROWSER_CACHE_TTL_SECONDS}`,
        ...extraHeaders,
      },
    });
  };

  // Layer 1 fallback for Range requests (non-Range GET already handled above)
  if (edgeCache && rangeHdr) {
    const hit = await edgeCache.match(edgeReq).catch(() => null);
    if (hit) {
      const buf = await hit.arrayBuffer();
      if (buf.byteLength > 0) {
        return serveBytes(buf, 'EDGE-HIT');
      }
    }
  }

  // Coalesce concurrent requests for the same uncached segment (zero stampede on Render!)
  const flightKey = `${slug}:${seg.name}`;
  let flight = inFlightHlsSegments.get(flightKey);
  let wasOriginFetch = false;
  if (!flight) {
    wasOriginFetch = true;
    flight = fetchHlsSegmentFromBridges(slug, source.tgChannel, seg, env, ctx)
      .then((r) => ({
        buf: r.buf,
        contentType: r.contentType,
        cacheTag: r.cacheTag,
        servedBy: r.servedBy,
      }))
      .finally(() => {
        inFlightHlsSegments.delete(flightKey);
      });
    inFlightHlsSegments.set(flightKey, flight);
  }

  try {
    const result = await flight;
    // Smooth playback boost: warm next 3 segments in parallel in background into Edge Cache + R2 LRU!
    if (wasOriginFetch && !rangeHdr) {
      warmNextHlsSegments(slug, source.tgChannel, segs, segIdx, env, ctx, edgeCache, 3);
    }
    return serveBytes(result.buf, wasOriginFetch ? result.cacheTag : 'COALESCED-HIT', result.servedBy);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'RETRY';
    if (msg === 'ALL_TG_BRIDGES_DISABLED') {
      return jsonError('All Render bridges are manually turned OFF. Turn ON at least one in /architecture.html.', 503, {
        'Retry-After': '10',
      });
    }
    if (msg === 'TG_BRIDGE_NOT_CONFIGURED') {
      return jsonError('TG_BRIDGE_NOT_CONFIGURED', 503);
    }
    return jsonError(`HLS segment unavailable (${msg})`, 503, { 'Retry-After': '2' });
  }
}

export async function handleApiRequest(
  request: Request,
  env?: MediaEnv,
  ctx?: ExecutionContext
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (!path.startsWith('/api/')) {
    return null;
  }

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: BASE_CORS_HEADERS });
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonError('Method not allowed', 405);
  }

  const hlsPlaylistMatch = path.match(/^\/api\/hls\/([a-z0-9_-]+)\/index\.m3u8$/i);
  if (hlsPlaylistMatch?.[1]) {
    return handleHlsPlaylist(request, hlsPlaylistMatch[1], env, ctx);
  }

  const hlsSegMatch = path.match(/^\/api\/hls\/([a-z0-9_-]+)\/([a-zA-Z0-9._-]+\.ts)$/);
  if (hlsSegMatch?.[1] && hlsSegMatch?.[2]) {
    return handleHlsSegment(request, hlsSegMatch[1], hlsSegMatch[2], env, ctx);
  }

  const sourceInfoMatch = path.match(/^\/api\/source-info\/([a-z0-9_-]+)$/);
  if (sourceInfoMatch?.[1]) {
    return handleSourceInfo(sourceInfoMatch[1], env);
  }

  const downloadMatch = path.match(/^\/api\/download\/([a-z0-9_-]+)$/);
  if (downloadMatch?.[1]) {
    return handleInAppDownload(request, downloadMatch[1], env, ctx);
  }

  const mediaMatch = path.match(/^\/api\/v\/([a-z0-9_-]+)$/);
  if (mediaMatch?.[1]) {
    return handleMediaStream(request, mediaMatch[1], env, ctx);
  }

  if (path === '/api/quota') {
    const quotaCfg = await resolveQuotaConfig(env);
    const forceFresh = url.searchParams.has('fresh');
    const status = await getR2QuotaStatus(env?.R2_QUOTA, quotaCfg, forceFresh);
    return new Response(JSON.stringify(status), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...BASE_CORS_HEADERS,
      },
    });
  }

  if (path === '/api/health') {
    const quotaCfg = await resolveQuotaConfig(env);
    const r2Quota = await getR2QuotaStatus(env?.R2_QUOTA, quotaCfg, false);
    return new Response(
      JSON.stringify({
        ok: true,
        service: 'lumina-stream',
        edgeTime: new Date().toISOString(),
        hasR2Binding: Boolean(env?.MEDIA_BUCKET),
        hasQuotaObject: Boolean(env?.R2_QUOTA),
        bundledVaultEntries: Object.keys(MEDIA_VAULT).length,
        r2Quota,
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          ...BASE_CORS_HEADERS,
        },
      }
    );
  }

  return jsonError('Not found', 404);
}
