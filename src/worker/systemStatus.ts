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
import {
  getBridgeStats,
  rankTgBridges,
  recordBridgeHealthProbe,
  resolveConfiguredTgBridges,
} from './tgBridges';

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

async function pingJson(
  url: string,
  timeoutMs: number,
  extraHeaders?: Record<string, string>
): Promise<{ ok: boolean; latencyMs: number; status?: number; json?: Record<string, unknown>; err?: string }> {
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { 'User-Agent': 'lumina-status-probe/1.0', ...(extraHeaders || {}) },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Date.now() - t0;
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return { ok: false, latencyMs, status: res.status, err: `HTTP ${res.status}` };
    }
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: true, latencyMs, status: res.status, json };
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
  const pcKey = env.PC_NODE_KEY?.trim() || '';
  const pcAuthHeaders = pcKey ? { 'X-Lumina-PC-Key': pcKey } : undefined;
  const allBridges = resolveConfiguredTgBridges(env);
  const renderBridges = allBridges.filter((b) => b.kind === 'render');
  const pcBridgeCfg = allBridges.find((b) => b.kind === 'pc') || null;

  const [lru, metaUsage, cronStatus, r2MetaHead, pcPing, pcMetaPing, bridgePings, metaPing] = await Promise.all([
    getR2LruStatus(env.R2_QUOTA),
    getR2MetaUsageStatus(env.R2_QUOTA),
    getCronStatus(env.R2_QUOTA),
    readR2MetaJson<Record<string, unknown>>(env.MEDIA_BUCKET, 'meta.json'),
    pcBase
      ? pingJson(`${pcBase}/health`, 1500)
      : Promise.resolve({ ok: false, latencyMs: 0, err: 'not-configured', json: undefined }),
    pcBase && pcKey
      ? pingJson(`${pcBase}/meta`, 1500, pcAuthHeaders)
      : Promise.resolve({ ok: false, latencyMs: 0, err: 'not-configured', json: undefined }),
    Promise.all(
      allBridges.map(async (b) => {
        const res = await pingJson(`${b.url}/health`, b.kind === 'pc' ? 1500 : 2500);
        const connected = res.json ? res.json.connected !== false : res.ok;
        recordBridgeHealthProbe(b, res.ok && connected, res.latencyMs, res.status, res.err);
        return { bridge: b, res };
      })
    ),
    pingJson(`${REPO_RAW_BASE}/public/data/meta.json?t=${Math.floor(now / 30000)}`, 2500),
  ]);

  let githubSource = 'meta-shard';
  let githubInfo = metaPing;
  if (!metaPing.ok) {
    githubSource = 'catalog-fallback';
    githubInfo = await pingJson(`${REPO_RAW_BASE}/public/data/catalog.json?t=${Math.floor(now / 30000)}`, 3000);
  }

  // Exact same priority as mediaEdge.ts: Home PC DB (/meta) -> R2 mirror -> legacy GitHub
  const pcSiteCfg = pcMetaPing.ok ? (pcMetaPing.json?.siteConfig as Record<string, unknown> | undefined) : undefined;
  const r2SiteCfg = r2MetaHead?.siteConfig as Record<string, unknown> | undefined;
  const ghSiteCfg = githubInfo.json?.siteConfig as Record<string, unknown> | undefined;
  const liveConfigSource = pcSiteCfg ? 'pc-node' : r2SiteCfg ? 'r2-meta-shard' : ghSiteCfg ? 'github-legacy' : 'default';
  const liveSiteCfg = pcSiteCfg || r2SiteCfg || ghSiteCfg || {};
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
    detail: !pcBase
      ? 'Not linked yet (run pc-node/start-pc-node.ps1 + Cloudflare Tunnel)'
      : pcPing.ok
      ? 'Database-only SQLite WAL node healthy'
      : `Offline / power cut (${pcPing.err}) — Cloud failover active`,
    extra: pcPing.json
      ? {
          mode: pcPing.json.mode,
          totalItems: pcPing.json.totalItems,
          vaultCount: pcPing.json.vaultCount,
          posterCount: pcPing.json.posterCount,
          changelogCount: pcPing.json.changelogCount,
          lastCommitMessage: pcPing.json.lastCommitMessage,
          lastCommitDate: pcPing.json.lastCommitDate,
          version: pcPing.json.version,
          dbSizeBytes: pcPing.json.dbSizeBytes,
          maxDbBytes: pcPing.json.maxDbBytes,
          maxDbGb: pcPing.json.maxDbGb,
          storagePercent: pcPing.json.storagePercent,
          storageLocked: Boolean(pcPing.json.storageLocked),
          uptimeSec: pcPing.json.uptimeSec,
        }
      : undefined,
  };

  const rankedUrls = rankTgBridges(env).map((b) => b.url);
  const pingByUrl = new Map(bridgePings.map((p) => [p.bridge.url, p.res]));
  const onlineRanked = rankedUrls.filter((u) => {
    const r = pingByUrl.get(u);
    return Boolean(r?.ok && r.json?.connected !== false);
  });
  const fastestOnlineUrl = onlineRanked[0] || '';

  const tgBridges = allBridges.map((b) => {
    const r = pingByUrl.get(b.url);
    const stats = getBridgeStats(b.url);
    const connected = Boolean(r?.json?.connected);
    const online = Boolean(r?.ok);
    const cooldownSec = stats.cooldownUntil > now ? Math.ceil((stats.cooldownUntil - now) / 1000) : 0;
    const role = !online
      ? 'offline'
      : !connected
      ? 'disconnected'
      : cooldownSec > 0
      ? 'cooldown'
      : b.url === fastestOnlineUrl
      ? 'fastest'
      : 'standby';
    return {
      id: b.id,
      name: b.name,
      kind: b.kind,
      online,
      connected,
      dialogsLoaded: Boolean(r?.json?.dialogsLoaded),
      latencyMs: r ? r.latencyMs : null,
      ewmaLatencyMs: stats.ewmaLatencyMs !== null ? Math.round(stats.ewmaLatencyMs) : null,
      ewmaMbps: stats.ewmaMbps !== null ? Math.round(stats.ewmaMbps * 10) / 10 : null,
      inFlight: stats.inFlight,
      cooldownSec,
      successCount: stats.successCount,
      failCount: stats.failCount,
      role,
    };
  });

  const fastestRender =
    tgBridges.find((b) => b.kind === 'render' && b.role === 'fastest') ||
    tgBridges.find((b) => b.kind === 'render' && b.online) ||
    tgBridges.find((b) => b.kind === 'render') ||
    null;

  const tgBridge: ProbeResult = {
    configured: renderBridges.length > 0,
    online: tgBridges.some((b) => b.kind === 'render' && b.online),
    latencyMs: fastestRender ? fastestRender.latencyMs : null,
    detail:
      renderBridges.length === 0
        ? 'No Render TG bridge configured (set TG_BRIDGES_JSON / TG_BRIDGE_URLS / TG_BRIDGE_URL)'
        : `${onlineRanked.length}/${allBridges.length} bridges healthy • speed-based auto-switch active`,
    extra: fastestRender
      ? {
          connected: fastestRender.connected,
          dialogsLoaded: fastestRender.dialogsLoaded,
          poolSize: renderBridges.length,
          fastestName: fastestRender.name,
          fastestMbps: fastestRender.ewmaMbps,
        }
      : { poolSize: renderBridges.length },
  };

  const pcTgStatus = pcBridgeCfg ? tgBridges.find((b) => b.id === pcBridgeCfg.id) : null;
  const tgPcBridge: ProbeResult = {
    configured: Boolean(pcBridgeCfg),
    online: Boolean(pcTgStatus?.online),
    latencyMs: pcTgStatus ? pcTgStatus.latencyMs : null,
    detail: !pcBridgeCfg
      ? 'Disabled (Home PC is Database-only — streaming runs on Render pool)'
      : pcTgStatus?.online
      ? 'Optional Home PC TG Bridge healthy'
      : 'Offline — Render pool handling traffic',
    extra: pcTgStatus
      ? {
          connected: pcTgStatus.connected,
          dialogsLoaded: pcTgStatus.dialogsLoaded,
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
      component: 'Home PC DB Node',
      text: 'Home PC DB node is not linked yet. Website runs 100% on Cloud Shards (zero downtime).',
    });
  } else if (!pcNode.online) {
    issues.push({
      severity: 'warn',
      component: 'Home PC DB Node',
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
  const disconnectedBridges = tgBridges.filter((b) => b.online && !b.connected);
  const offlineBridges = tgBridges.filter((b) => !b.online);
  if (allBridges.length === 0) {
    issues.push({
      severity: 'warn',
      component: 'Telegram Pool',
      text: 'No Telegram bridges configured. Set TG_BRIDGES_JSON, TG_BRIDGE_URLS, or TG_BRIDGE_URL on vk Worker.',
    });
  } else if (onlineRanked.length === 0) {
    issues.push({
      severity: 'error',
      component: 'Telegram Pool',
      text: `All ${allBridges.length} Telegram bridge(s) are sleeping or disconnected. Cron (${cronStatus.expr || '*/10 * * * *'}) will keep pinging them.`,
    });
  } else if (offlineBridges.length > 0) {
    issues.push({
      severity: 'warn',
      component: 'Telegram Pool',
      text: `${offlineBridges.length}/${allBridges.length} bridge(s) offline (${offlineBridges.map((b) => b.name).join(', ')}). Fastest healthy node is serving automatically.`,
    });
  }
  if (disconnectedBridges.length > 0) {
    issues.push({
      severity: 'error',
      component: 'Telegram MTProto',
      text: `Session disconnected on: ${disconnectedBridges.map((b) => b.name).join(', ')} (ensure each Render service uses its OWN unique TG_SESSION!).`,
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

  const fastestBridgeObj = tgBridges.find((b) => b.role === 'fastest') || null;

  const body = JSON.stringify({
    ok: true,
    checkedAt: new Date().toISOString(),
    worker: { online: true, name: 'vk', region: 'Cloudflare Edge', hasD1: false },
    activeCatalogPath: pcNode.online ? 'pc-node' : r2MetaHead ? 'r2-meta-shard' : githubSource,
    activeTgBridge: fastestBridgeObj ? fastestBridgeObj.name : 'none',
    storageArchitecture: {
      studioWriteTarget: 'pc-db',
      githubRole: 'code-only',
      pcDbOnline: pcNode.online,
      r2FailoverSynced: Boolean(r2MetaHead),
      liveConfigSource,
    },
    tgBridges,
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
