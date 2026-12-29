/**
 * Dynamic N-bridge Telegram pool with adaptive speed-based routing & failover.
 *
 * Supports connecting ANY number of Render (or other HTTP Range) Telegram bridges via:
 *   1. TG_BRIDGES_JSON  -> JSON array: [{"name":"render-1","url":"https://...","key":"..."}]
 *   2. TG_BRIDGE_URLS   -> Comma/newline-separated URLs (uses TG_BRIDGE_KEY)
 *   3. TG_BRIDGE_URL_1, TG_BRIDGE_URL_2, ... (with optional TG_BRIDGE_KEY_1, TG_BRIDGE_KEY_2, ...)
 *   4. Legacy TG_BRIDGE_URL + TG_BRIDGE_KEY
 *   5. Optional TG_BRIDGE_PC_URL + TG_BRIDGE_PC_KEY (omitted when Home PC is DB-only)
 *
 * IMPORTANT: Every bridge MUST use its own unique TG_SESSION (never reuse one session
 * across two servers, otherwise Telegram throws AUTH_KEY_DUPLICATED).
 */

export interface TgBridgeConfig {
  id: string;
  name: string;
  url: string;
  key: string;
  kind: 'render' | 'pc';
  timeoutMs: number;
}

export interface TgBridgeRuntimeStats {
  ewmaLatencyMs: number | null;
  ewmaMbps: number | null;
  inFlight: number;
  cooldownUntil: number;
  successCount: number;
  failCount: number;
  lastStatus: number | null;
  lastOk: boolean | null;
  lastCheckedAt: number | null;
  lastError: string;
}

export type TgBridgeEnvLike = Record<string, unknown> & {
  TG_BRIDGES_JSON?: string;
  TG_BRIDGE_URLS?: string;
  TG_BRIDGE_URL?: string;
  TG_BRIDGE_KEY?: string;
  TG_BRIDGE_PC_URL?: string;
  TG_BRIDGE_PC_KEY?: string;
};

const MAX_STATS_ENTRIES = 128;
const bridgeStats = new Map<string, TgBridgeRuntimeStats>();
const DEFAULT_RENDER_TIMEOUT_MS = 45_000;
const DEFAULT_PC_TIMEOUT_MS = 3_500;
const DEFAULT_LATENCY_MS = 450;
const DEFAULT_MBPS = 15; // Used until real 4 MiB block throughput is measured
const BLOCK_BITS = 4 * 1024 * 1024 * 8;

function cleanBaseUrl(raw: unknown): string {
  const s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return `${u.origin}${u.pathname}`.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

function getOrCreateStats(url: string): TgBridgeRuntimeStats {
  const existing = bridgeStats.get(url);
  if (existing) return existing;
  if (bridgeStats.size >= MAX_STATS_ENTRIES) {
    const oldest = bridgeStats.keys().next().value;
    if (oldest !== undefined) bridgeStats.delete(oldest);
  }
  const fresh: TgBridgeRuntimeStats = {
    ewmaLatencyMs: null,
    ewmaMbps: null,
    inFlight: 0,
    cooldownUntil: 0,
    successCount: 0,
    failCount: 0,
    lastStatus: null,
    lastOk: null,
    lastCheckedAt: null,
    lastError: '',
  };
  bridgeStats.set(url, fresh);
  return fresh;
}

/**
 * Parses and deduplicates all configured Telegram stream bridges from Worker env.
 * Works cleanly for 1, 2, 5, 10, or more Render services.
 */
export function resolveConfiguredTgBridges(env?: TgBridgeEnvLike): TgBridgeConfig[] {
  if (!env) return [];
  const defaultKey = String(env.TG_BRIDGE_KEY || '').trim();
  const seenUrls = new Set<string>();
  const out: TgBridgeConfig[] = [];

  const pushBridge = (entry: Omit<TgBridgeConfig, 'id'>) => {
    const url = cleanBaseUrl(entry.url);
    if (!url || seenUrls.has(url)) return;
    seenUrls.add(url);
    out.push({
      id: `${entry.kind}-${out.length + 1}`,
      name: entry.name.trim() || `${entry.kind}-${out.length + 1}`,
      url,
      key: entry.key.trim(),
      kind: entry.kind,
      timeoutMs: entry.timeoutMs,
    });
  };

  // 1. Optional legacy Home PC bridge (only if user explicitly sets TG_BRIDGE_PC_URL)
  if (env.TG_BRIDGE_PC_URL) {
    pushBridge({
      name: 'home-pc',
      url: String(env.TG_BRIDGE_PC_URL),
      key: String(env.TG_BRIDGE_PC_KEY || defaultKey),
      kind: 'pc',
      timeoutMs: DEFAULT_PC_TIMEOUT_MS,
    });
  }

  // 2. TG_BRIDGES_JSON array (recommended for unlimited Render nodes with separate keys)
  if (typeof env.TG_BRIDGES_JSON === 'string' && env.TG_BRIDGES_JSON.trim()) {
    try {
      const parsed = JSON.parse(env.TG_BRIDGES_JSON) as unknown;
      if (Array.isArray(parsed)) {
        parsed.forEach((item, idx) => {
          if (!item || typeof item !== 'object') return;
          const rec = item as Record<string, unknown>;
          const rawUrl = rec.url || rec.baseUrl;
          if (!rawUrl) return;
          const rawKind = String(rec.kind || '').toLowerCase() === 'pc' ? 'pc' : 'render';
          const timeoutNum = Number(rec.timeoutMs);
          pushBridge({
            name: String(rec.name || `render-${idx + 1}`),
            url: String(rawUrl),
            key: String(rec.key ?? defaultKey),
            kind: rawKind,
            timeoutMs:
              Number.isFinite(timeoutNum) && timeoutNum >= 1000
                ? Math.min(60_000, Math.floor(timeoutNum))
                : rawKind === 'pc'
                ? DEFAULT_PC_TIMEOUT_MS
                : DEFAULT_RENDER_TIMEOUT_MS,
          });
        });
      }
    } catch {
      // Ignore malformed TG_BRIDGES_JSON and fall through to other env vars
    }
  }

  // 3. Numbered env vars: TG_BRIDGE_URL_1, TG_BRIDGE_URL_2, ... (+ optional TG_BRIDGE_KEY_N)
  const numberedKeys = Object.keys(env)
    .map((k) => {
      const m = k.match(/^TG_BRIDGE_URL_(\d+)$/);
      return m ? { key: k, index: Number(m[1]) } : null;
    })
    .filter((x): x is { key: string; index: number } => x !== null)
    .sort((a, b) => a.index - b.index);

  for (const entry of numberedKeys) {
    const rawUrl = env[entry.key];
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) continue;
    const matchedKey = env[`TG_BRIDGE_KEY_${entry.index}`];
    pushBridge({
      name: `render-${entry.index}`,
      url: rawUrl,
      key: typeof matchedKey === 'string' && matchedKey.trim() ? matchedKey : defaultKey,
      kind: 'render',
      timeoutMs: DEFAULT_RENDER_TIMEOUT_MS,
    });
  }

  // 4. TG_BRIDGE_URLS comma/newline-separated list (shares TG_BRIDGE_KEY)
  if (typeof env.TG_BRIDGE_URLS === 'string' && env.TG_BRIDGE_URLS.trim()) {
    const list = env.TG_BRIDGE_URLS.split(/[\s,;]+/).filter(Boolean);
    list.forEach((rawUrl, idx) => {
      pushBridge({
        name: `render-pool-${idx + 1}`,
        url: rawUrl,
        key: defaultKey,
        kind: 'render',
        timeoutMs: DEFAULT_RENDER_TIMEOUT_MS,
      });
    });
  }

  // 5. Legacy single TG_BRIDGE_URL + TG_BRIDGE_KEY
  if (typeof env.TG_BRIDGE_URL === 'string' && env.TG_BRIDGE_URL.trim()) {
    pushBridge({
      name: out.length === 0 ? 'render-1' : `render-primary`,
      url: env.TG_BRIDGE_URL,
      key: defaultKey,
      kind: 'render',
      timeoutMs: DEFAULT_RENDER_TIMEOUT_MS,
    });
  }

  return out;
}

export function getBridgeStats(url: string): TgBridgeRuntimeStats {
  const s = getOrCreateStats(cleanBaseUrl(url) || url);
  return { ...s };
}

export function beginBridgeRequest(bridge: TgBridgeConfig): void {
  const s = getOrCreateStats(bridge.url);
  s.inFlight = Math.max(0, s.inFlight + 1);
}

export function endBridgeRequest(bridge: TgBridgeConfig): void {
  const s = getOrCreateStats(bridge.url);
  s.inFlight = Math.max(0, s.inFlight - 1);
}

export function recordBridgeHealthProbe(
  bridge: TgBridgeConfig,
  ok: boolean,
  latencyMs: number,
  status?: number,
  err?: string
): void {
  const s = getOrCreateStats(bridge.url);
  const now = Date.now();
  s.lastCheckedAt = now;
  s.lastOk = ok;
  s.lastStatus = status ?? null;
  if (ok) {
    s.lastError = '';
    const clamped = Math.max(1, latencyMs);
    s.ewmaLatencyMs = s.ewmaLatencyMs === null ? clamped : s.ewmaLatencyMs * 0.65 + clamped * 0.35;
    if (s.cooldownUntil <= now + 5_000) {
      s.cooldownUntil = 0;
    }
  } else {
    s.lastError = err || (status ? `HTTP ${status}` : 'offline');
    if (status === 401 || status === 403) {
      s.cooldownUntil = Math.max(s.cooldownUntil, now + 120_000);
    } else if (status === 402 || status === 429) {
      s.cooldownUntil = Math.max(s.cooldownUntil, now + 60_000);
    } else {
      s.cooldownUntil = Math.max(s.cooldownUntil, now + 20_000);
    }
  }
}

export function recordBridgeSuccess(
  bridge: TgBridgeConfig,
  ttfbMs: number,
  totalMs: number,
  bytes: number,
  status: number
): void {
  const s = getOrCreateStats(bridge.url);
  s.successCount += 1;
  s.lastOk = true;
  s.lastStatus = status;
  s.lastError = '';
  s.lastCheckedAt = Date.now();
  s.cooldownUntil = 0;

  const safeTtfb = Math.max(1, ttfbMs);
  s.ewmaLatencyMs = s.ewmaLatencyMs === null ? safeTtfb : s.ewmaLatencyMs * 0.6 + safeTtfb * 0.4;

  if (bytes >= 64 * 1024 && totalMs > 5) {
    const mbps = (bytes * 8) / (totalMs * 1000); // bytes/ms -> kbps -> Mbps
    if (Number.isFinite(mbps) && mbps > 0 && mbps < 10_000) {
      s.ewmaMbps = s.ewmaMbps === null ? mbps : s.ewmaMbps * 0.6 + mbps * 0.4;
    }
  }
}

export function recordBridgeFailure(
  bridge: TgBridgeConfig,
  status: number | null,
  errMsg: string
): void {
  const s = getOrCreateStats(bridge.url);
  const now = Date.now();
  s.failCount += 1;
  s.lastOk = false;
  s.lastStatus = status;
  s.lastError = errMsg.slice(0, 120);
  s.lastCheckedAt = now;

  if (status === 401 || status === 403) {
    s.cooldownUntil = now + 120_000;
  } else if (status === 402 || status === 429) {
    s.cooldownUntil = now + 60_000;
  } else {
    s.cooldownUntil = now + 30_000;
  }
}

function scoreBridge(bridge: TgBridgeConfig, stats: TgBridgeRuntimeStats): number {
  const latency = stats.ewmaLatencyMs ?? DEFAULT_LATENCY_MS;
  const mbps = Math.max(0.5, stats.ewmaMbps ?? DEFAULT_MBPS);
  const estTransferMs = BLOCK_BITS / (mbps * 1000);
  // Spread concurrent 4 MiB chunks smoothly across fast healthy Render machines
  const concurrencyPenalty = stats.inFlight * 350;
  // Tiny bonus for unmeasured nodes so newly added fast Render servers get sampled quickly
  const exploreBonus = stats.ewmaMbps === null && stats.successCount === 0 ? -150 : 0;
  // If a PC bridge is explicitly kept, don't override a much faster Render node — pure speed wins!
  return latency + estTransferMs + concurrencyPenalty + exploreBonus;
}

/**
 * Returns all configured bridges ordered fastest-first (lowest estimated block delivery time),
 * automatically skipping nodes currently in cooldown unless all nodes are cooling down.
 */
export function rankTgBridges(
  env?: TgBridgeEnvLike,
  disabledUrls?: Set<string>
): TgBridgeConfig[] {
  const configured = resolveConfiguredTgBridges(env);
  const bridges =
    disabledUrls && disabledUrls.size > 0
      ? configured.filter((b) => !disabledUrls.has(b.url))
      : configured;
  if (bridges.length <= 1) return bridges;

  const now = Date.now();
  const healthy: Array<{ bridge: TgBridgeConfig; score: number }> = [];
  const cooling: Array<{ bridge: TgBridgeConfig; cooldownUntil: number }> = [];

  for (const bridge of bridges) {
    const stats = getOrCreateStats(bridge.url);
    if (now >= stats.cooldownUntil) {
      healthy.push({ bridge, score: scoreBridge(bridge, stats) });
    } else {
      cooling.push({ bridge, cooldownUntil: stats.cooldownUntil });
    }
  }

  healthy.sort((a, b) => a.score - b.score);
  cooling.sort((a, b) => a.cooldownUntil - b.cooldownUntil);

  if (healthy.length > 0) {
    return healthy.map((x) => x.bridge);
  }
  return cooling.map((x) => x.bridge);
}
