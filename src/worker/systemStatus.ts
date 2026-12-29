import {
  DEFAULT_MONTHLY_R2_LIMIT,
  R2_CACHE_MAX_BYTES,
  R2_META_MAX_BYTES,
  getCronStatus,
  getR2LruStatus,
  getR2MetaUsageStatus,
  getR2QuotaStatus,
} from './r2Quota';
import { readR2MetaJson } from './r2Meta';
import type { MediaEnv } from './mediaEdge';
import type { CatalogEnv } from './catalogApi';

const REPO_RAW_BASE = 'https://raw.githubusercontent.com/wwwvasanth507-create/google-drive/main';

export interface SystemStatusEnv extends MediaEnv, CatalogEnv {}

interface ProbeResult {
  configured: boolean;
  online: boolean;
  latencyMs: number | null;
  detail?: string;
  extra?: Record<string, unknown>;
}

const STATUS_CACHE_TTL_MS = 5_000;
let statusCache: { expiresAt: number; body: string } | null = null;

async function pingJson(url: string, timeoutMs: number): Promise<{ ok: boolean; latencyMs: number; json?: Record<string, unknown>; err?: string }> {
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { 'User-Agent': 'lumina-status-probe/1.0' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Date.now() - t0;
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return { ok: false, latencyMs, err: `HTTP ${res.status}` };
    }
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: true, latencyMs, json };
  } catch (e) {
    return { ok: false, latencyMs: Date.now() - t0, err: e instanceof Error ? e.name : 'timeout' };
  }
}

export async function handleSystemStatusRequest(
  request: Request,
  env: SystemStatusEnv
): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== '/api/system/status') return null;
  if (request.method !== 'GET') return null;

  const now = Date.now();
  if (statusCache && now < statusCache.expiresAt && !url.searchParams.has('fresh')) {
    return new Response(statusCache.body, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Robots-Tag': 'noindex, nofollow, noarchive',
        'X-Status-Cache': 'hit',
      },
    });
  }

  const pcBase = env.PC_NODE_URL?.trim().replace(/\/+$/, '') || '';
  const tgBase = env.TG_BRIDGE_URL?.trim().replace(/\/+$/, '') || '';
  const tgPcBase = env.TG_BRIDGE_PC_URL?.trim().replace(/\/+$/, '') || '';

  const [lru, metaUsage, cronStatus, r2MetaHead, pcPing, tgPing, tgPcPing, metaPing] = await Promise.all([
    getR2LruStatus(env.R2_QUOTA),
    getR2MetaUsageStatus(env.R2_QUOTA),
    getCronStatus(env.R2_QUOTA),
    readR2MetaJson<Record<string, unknown>>(env.MEDIA_BUCKET, 'meta.json'),
    pcBase
      ? pingJson(`${pcBase}/health`, 1500)
      : Promise.resolve({ ok: false, latencyMs: 0, err: 'not-configured', json: undefined }),
    tgBase
      ? pingJson(`${tgBase}/health`, 2200)
      : Promise.resolve({ ok: false, latencyMs: 0, err: 'not-configured', json: undefined }),
    tgPcBase
      ? pingJson(`${tgPcBase}/health`, 1500)
      : Promise.resolve({ ok: false, latencyMs: 0, err: 'not-configured', json: undefined }),
    pingJson(`${REPO_RAW_BASE}/public/data/meta.json?t=${Math.floor(now / 30000)}`, 2500),
  ]);

  let githubSource = 'meta-shard';
  let githubInfo = metaPing;
  if (!metaPing.ok) {
    githubSource = 'catalog-fallback';
    githubInfo = await pingJson(`${REPO_RAW_BASE}/public/data/catalog.json?t=${Math.floor(now / 30000)}`, 3000);
  }

  // Prefer fresh GitHub meta/catalog siteConfig (~30s) over R2 mirror (5m sync)
  // so Studio Site Settings changes appear almost immediately on /architecture.html!
  const liveSiteCfg = (
    (githubInfo.json?.siteConfig as Record<string, unknown> | undefined) ||
    (r2MetaHead?.siteConfig as Record<string, unknown> | undefined) ||
    {}
  );
  const rawLimit = Number(liveSiteCfg.r2MonthlyLimit);
  const liveLimit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : DEFAULT_MONTHLY_R2_LIMIT;
  const quota = await getR2QuotaStatus(env.R2_QUOTA, {
    enabled: liveSiteCfg.r2QuotaEnabled !== false,
    limit: liveLimit,
    message: typeof liveSiteCfg.r2QuotaMessage === 'string' ? liveSiteCfg.r2QuotaMessage : undefined,
  });

  const maintenanceMode = Boolean(liveSiteCfg.maintenanceMode);
  const maintenanceMessage =
    typeof liveSiteCfg.maintenanceMessage === 'string' && liveSiteCfg.maintenanceMessage.trim()
      ? liveSiteCfg.maintenanceMessage.trim()
      : 'We are updating the library. Please check back shortly.';

  const pcNode: ProbeResult = {
    configured: Boolean(pcBase),
    online: Boolean(pcBase && pcPing.ok),
    latencyMs: pcBase ? pcPing.latencyMs : null,
    detail: !pcBase ? 'Not linked yet (run pc-node/start-pc-node.ps1 + Cloudflare Tunnel)' : pcPing.ok ? 'Serving from local SQLite WAL' : `Offline / power cut (${pcPing.err}) — failover active`,
    extra: pcPing.json
      ? {
          mode: pcPing.json.mode,
          totalItems: pcPing.json.totalItems,
          dbSizeBytes: pcPing.json.dbSizeBytes,
          maxDbBytes: pcPing.json.maxDbBytes,
          maxDbGb: pcPing.json.maxDbGb,
          storagePercent: pcPing.json.storagePercent,
          storageLocked: Boolean(pcPing.json.storageLocked),
          uptimeSec: pcPing.json.uptimeSec,
        }
      : undefined,
  };

  const tgBridge: ProbeResult = {
    configured: Boolean(tgBase),
    online: Boolean(tgBase && tgPing.ok),
    latencyMs: tgBase ? tgPing.latencyMs : null,
    detail: !tgBase ? 'TG_BRIDGE_URL secret not configured' : tgPing.ok ? 'Render Node.js bridge healthy' : `Unreachable / sleeping (${tgPing.err})`,
    extra: tgPing.json
      ? {
          connected: Boolean(tgPing.json.connected),
          dialogsLoaded: Boolean(tgPing.json.dialogsLoaded),
        }
      : undefined,
  };

  const ghItems =
    githubSource === 'meta-shard'
      ? Number(githubInfo.json?.totalItems || 0)
      : Array.isArray(githubInfo.json?.items)
      ? githubInfo.json.items.length
      : 0;

  const issues: Array<{ severity: 'info' | 'warn' | 'error'; component: string; text: string }> = [];
  if (!pcNode.configured) {
    issues.push({
      severity: 'info',
      component: 'Home PC Node',
      text: 'Home PC optional node is not linked yet. Website runs 100% on Cloud Shards (zero downtime).',
    });
  } else if (!pcNode.online) {
    issues.push({
      severity: 'warn',
      component: 'Home PC Node',
      text: 'Home PC appears offline (power cut / tunnel down). Automatic failover to Cloud Shards is ACTIVE.',
    });
  }
  if (!env.MEDIA_BUCKET) {
    issues.push({
      severity: 'info',
      component: 'R2 7 GiB LRU Cache',
      text: 'MEDIA_BUCKET binding not attached in wrangler.jsonc yet — running Edge Cache only until R2 bucket is bound.',
    });
  }
  if (tgBridge.configured && !tgBridge.online) {
    issues.push({
      severity: 'warn',
      component: 'Telegram Bridge',
      text: `Render bridge is sleeping or slow. Cloudflare Cron (${cronStatus.expr || '*/10 * * * *'}) will wake it automatically.`,
    });
  } else if (tgBridge.configured && tgBridge.online && tgBridge.extra?.connected === false) {
    issues.push({
      severity: 'error',
      component: 'Telegram Bridge',
      text: 'Render server is up, but MTProto session is disconnected (check TG_SESSION / AUTH_KEY_DUPLICATED).',
    });
  }
  if (quota.blocked) {
    issues.push({
      severity: 'error',
      component: 'Monthly Quota',
      text: `Monthly request cap reached (${quota.used.toLocaleString()} / ${quota.limit.toLocaleString()}). Playback blocked until ${quota.resetAt}.`,
    });
  } else if (quota.percentUsed >= 85) {
    issues.push({
      severity: 'warn',
      component: 'Monthly Quota',
      text: `Monthly request quota is at ${quota.percentUsed}%. Consider monitoring traffic.`,
    });
  }
  if (maintenanceMode) {
    issues.unshift({
      severity: 'warn',
      component: 'Maintenance Mode',
      text: `MAINTENANCE MODE IS ON — UI shows maintenance screen and Worker blocks direct /api/v/* & /api/download/* (HTTP 503). Message: "${maintenanceMessage}"`,
    });
  }

  if (githubSource === 'catalog-fallback' && githubInfo.ok) {
    issues.push({
      severity: 'info',
      component: 'Catalog Shards',
      text: 'Running on catalog.json fallback. Run scripts/generate-shards.mjs or Studio Rebuild Shards once to activate O(1) shards.',
    });
  }

  const tgPcBridge: ProbeResult = {
    configured: Boolean(tgPcBase),
    online: Boolean(tgPcBase && tgPcPing.ok),
    latencyMs: tgPcBase ? tgPcPing.latencyMs : null,
    detail: !tgPcBase
      ? 'Optional — set TG_BRIDGE_PC_URL to stream from Home PC first and save Render 100 GB/mo'
      : tgPcPing.ok
      ? 'Home PC TG Bridge primary active (saving Render bandwidth!)'
      : `Offline / slow (${tgPcPing.err}) — auto-switched to Render`,
    extra: tgPcPing.json
      ? {
          connected: Boolean(tgPcPing.json.connected),
          dialogsLoaded: Boolean(tgPcPing.json.dialogsLoaded),
        }
      : undefined,
  };

  const body = JSON.stringify({
    ok: true,
    checkedAt: new Date().toISOString(),
    worker: { online: true, name: 'vk', region: 'Cloudflare Edge', hasD1: false },
    activeCatalogPath: pcNode.online ? 'pc-node' : r2MetaHead ? 'r2-meta-shard' : githubSource,
    activeTgBridge: tgPcBridge.online ? 'home-pc' : tgBridge.online ? 'render' : 'none',
    quota,
    maintenance: {
      enabled: maintenanceMode,
      message: maintenanceMessage,
    },
    cron: cronStatus,
    r2Meta: {
      bound: Boolean(env.MEDIA_BUCKET),
      synced: Boolean(r2MetaHead),
      usedBytes: metaUsage.usedBytes,
      capBytes: R2_META_MAX_BYTES,
      shardCount: metaUsage.shardCount,
    },
    r2Cache: {
      bound: Boolean(env.MEDIA_BUCKET),
      usedBytes: lru.usedBytes,
      capBytes: R2_CACHE_MAX_BYTES,
      safetyBufferBytes: 2 * 1024 * 1024 * 1024,
      entryCount: lru.entryCount,
      evictedCount: lru.evictedCount,
      hitCount: lru.hitCount,
      missCount: lru.missCount,
    },
    pcNode,
    tgBridge,
    tgPcBridge,
    githubShards: {
      online: githubInfo.ok,
      latencyMs: githubInfo.latencyMs,
      source: githubSource,
      version: String(githubInfo.json?.version || ''),
      totalItems: ghItems,
      pages: Number(githubInfo.json?.totalPagesAll || Math.max(1, Math.ceil(ghItems / 50))),
    },
    issues,
  });
  statusCache = { expiresAt: Date.now() + STATUS_CACHE_TTL_MS, body };

  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
    },
  });
}
