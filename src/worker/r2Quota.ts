import type { R2QuotaStatus } from '../shared/catalog';

export const DEFAULT_MONTHLY_R2_LIMIT = 1_000_000;
export const R2_META_MAX_BYTES = 1 * 1024 * 1024 * 1024; // Hard 1 GiB cap for R2 metadata shards (~800K-1M movies)
export const R2_CACHE_MAX_BYTES = 7 * 1024 * 1024 * 1024; // Hard 7 GiB cap for Hot LRU Video Cache (1+7 = 8 GiB, 2 GiB free buffer under 10 GB!)

export interface R2LruStatus {
  usedBytes: number;
  capBytes: number;
  entryCount: number;
  evictedCount: number;
  hitCount: number;
  missCount: number;
}

export interface R2MetaUsageStatus {
  usedBytes: number;
  capBytes: number;
  shardCount: number;
}

export interface CronRunStatus {
  expr: string;
  lastRunAt: number | null;
  runCount: number;
  lastOk: boolean | null;
}

interface StoredMetaUsageState {
  usedBytes: number;
  sizes: Record<string, number>;
}

interface StoredLruEntry {
  bytes: number;
  lastAccess: number;
}

interface StoredLruState {
  usedBytes: number;
  evictedCount: number;
  hitCount: number;
  missCount: number;
  entries: Record<string, StoredLruEntry>;
}

interface StoredQuotaRecord {
  month: string;
  used: number;
}

export interface QuotaRuntimeConfig {
  enabled: boolean;
  limit: number;
  message?: string;
}

export function getMonthWindow(nowMs = Date.now()): {
  month: string;
  resetAt: string;
  retryAfterSeconds: number;
} {
  const now = new Date(nowMs);
  const year = now.getUTCFullYear();
  const monthIdx = now.getUTCMonth();
  const month = `${year}-${String(monthIdx + 1).padStart(2, '0')}`;
  const nextMonthMs = Date.UTC(year, monthIdx + 1, 1, 0, 0, 0, 0);
  const retryAfterSeconds = Math.max(1, Math.ceil((nextMonthMs - nowMs) / 1000));
  return {
    month,
    resetAt: new Date(nextMonthMs).toISOString(),
    retryAfterSeconds,
  };
}

function buildStatus(
  used: number,
  cfg: QuotaRuntimeConfig,
  storage: 'durable-object' | 'memory-fallback'
): R2QuotaStatus {
  const limit = Math.max(1, Math.floor(Number(cfg.limit) || DEFAULT_MONTHLY_R2_LIMIT));
  const safeUsed = Math.max(0, Math.floor(used));
  const { month, resetAt, retryAfterSeconds } = getMonthWindow();
  const remaining = Math.max(0, limit - safeUsed);
  const blocked = Boolean(cfg.enabled && safeUsed >= limit);
  const percentUsed = Math.min(100, Math.round((safeUsed / limit) * 1000) / 10);
  return {
    ok: true,
    enabled: cfg.enabled,
    blocked,
    used: safeUsed,
    limit,
    remaining,
    percentUsed,
    month,
    resetAt,
    retryAfterSeconds,
    message:
      cfg.message?.trim() ||
      'Sorry, monthly video request limit reached. Please come back and try after the countdown ends.',
    storage,
  };
}

/**
 * Strongly-consistent monthly R2 request counter backed by Cloudflare Durable Object Storage
 * (SQLite-backed on Workers Free plan via `new_sqlite_classes` — NO D1 database used).
 */
export class R2QuotaCounter {
  private readonly state: DurableObjectState;
  private cached: StoredQuotaRecord | null = null;
  private lruCached: StoredLruState | null = null;
  private metaUsageCached: StoredMetaUsageState | null = null;

  constructor(state: DurableObjectState) {
    this.state = state;
  }

  private async loadMetaUsage(): Promise<StoredMetaUsageState> {
    if (!this.metaUsageCached) {
      const stored = await this.state.storage.get<StoredMetaUsageState>('r2_meta_usage_v1');
      if (stored && stored.sizes && typeof stored.usedBytes === 'number') {
        this.metaUsageCached = stored;
      } else {
        this.metaUsageCached = { usedBytes: 0, sizes: {} };
      }
    }
    return this.metaUsageCached;
  }

  private async saveMetaUsage(state: StoredMetaUsageState): Promise<void> {
    this.metaUsageCached = state;
    await this.state.storage.put('r2_meta_usage_v1', state);
  }

  private async loadLru(): Promise<StoredLruState> {
    if (!this.lruCached) {
      const stored = await this.state.storage.get<StoredLruState>('r2_lru_v1');
      if (stored && stored.entries && typeof stored.usedBytes === 'number') {
        this.lruCached = stored;
      } else {
        this.lruCached = { usedBytes: 0, evictedCount: 0, hitCount: 0, missCount: 0, entries: {} };
      }
    }
    return this.lruCached;
  }

  private async saveLru(lru: StoredLruState): Promise<void> {
    this.lruCached = lru;
    await this.state.storage.put('r2_lru_v1', lru);
  }

  private async loadCurrent(month: string): Promise<StoredQuotaRecord> {
    if (!this.cached) {
      const stored = await this.state.storage.get<StoredQuotaRecord>('quota');
      if (stored && typeof stored.month === 'string' && Number.isFinite(stored.used)) {
        this.cached = stored;
      } else {
        this.cached = { month, used: 0 };
      }
    }
    if (this.cached.month !== month) {
      this.cached = { month, used: 0 };
      await this.state.storage.put('quota', this.cached);
    }
    return this.cached;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const { month, resetAt, retryAfterSeconds } = getMonthWindow();

    // 7 GiB hard-capped R2 Hot LRU Cache ledger (zero R2 LIST calls, zero D1!)
    if (url.pathname.startsWith('/lru/')) {
      const lru = await this.loadLru();

      if (request.method === 'POST' && url.pathname === '/lru/reserve') {
        const body = (await request.json().catch(() => ({}))) as {
          key?: string;
          bytes?: number;
          capBytes?: number;
        };
        const key = String(body.key || '').trim();
        const bytes = Math.max(0, Math.floor(Number(body.bytes) || 0));
        const capBytes = Math.min(R2_CACHE_MAX_BYTES, Math.max(1, Math.floor(Number(body.capBytes) || R2_CACHE_MAX_BYTES)));
        const evictKeys: string[] = [];

        if (key && bytes > 0 && bytes <= capBytes) {
          const prev = lru.entries[key];
          if (prev) {
            lru.usedBytes = Math.max(0, lru.usedBytes - prev.bytes);
            delete lru.entries[key];
          }
          if (lru.usedBytes + bytes > capBytes) {
            const ordered = Object.entries(lru.entries).sort((a, b) => a[1].lastAccess - b[1].lastAccess);
            for (const [oldKey, meta] of ordered) {
              if (lru.usedBytes + bytes <= capBytes) break;
              lru.usedBytes = Math.max(0, lru.usedBytes - meta.bytes);
              delete lru.entries[oldKey];
              evictKeys.push(oldKey);
              lru.evictedCount += 1;
            }
          }
          lru.entries[key] = { bytes, lastAccess: Date.now() };
          lru.usedBytes += bytes;
          await this.saveLru(lru);
        }

        return new Response(
          JSON.stringify({
            ok: true,
            evictKeys,
            usedBytes: lru.usedBytes,
            capBytes,
            entryCount: Object.keys(lru.entries).length,
            evictedCount: lru.evictedCount,
          }),
          { headers: { 'Content-Type': 'application/json; charset=utf-8' } }
        );
      }

      if (request.method === 'POST' && url.pathname === '/lru/touch') {
        const body = (await request.json().catch(() => ({}))) as { key?: string };
        const key = String(body.key || '').trim();
        if (key && lru.entries[key]) {
          lru.entries[key].lastAccess = Date.now();
          lru.hitCount += 1;
          await this.saveLru(lru);
        }
        return new Response(JSON.stringify({ ok: true }), {
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        });
      }

      if (request.method === 'POST' && url.pathname === '/lru/miss') {
        lru.missCount += 1;
        await this.saveLru(lru);
        return new Response(JSON.stringify({ ok: true }), {
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        });
      }

      return new Response(
        JSON.stringify({
          usedBytes: lru.usedBytes,
          capBytes: R2_CACHE_MAX_BYTES,
          entryCount: Object.keys(lru.entries).length,
          evictedCount: lru.evictedCount,
          hitCount: lru.hitCount,
          missCount: lru.missCount,
        } satisfies R2LruStatus),
        { headers: { 'Content-Type': 'application/json; charset=utf-8' } }
      );
    }

    // 1 GiB hard-capped R2 Metadata Shards ledger (zero R2 LIST ops, zero D1!)
    if (url.pathname.startsWith('/meta-usage/')) {
      const usage = await this.loadMetaUsage();

      if (request.method === 'POST' && url.pathname === '/meta-usage/track') {
        const body = (await request.json().catch(() => ({}))) as {
          items?: Array<{ key: string; bytes: number; remove?: boolean }>;
        };
        const items = Array.isArray(body.items) ? body.items : [];
        let projectedBytes = usage.usedBytes;
        const projectedSizes = new Map<string, number>();

        for (const it of items) {
          const k = String(it?.key || '').trim();
          if (!k) continue;
          const prevSize = projectedSizes.has(k) ? projectedSizes.get(k)! : (usage.sizes[k] || 0);
          if (it.remove) {
            projectedBytes = Math.max(0, projectedBytes - prevSize);
            projectedSizes.set(k, 0);
          } else {
            const nextSize = Math.max(0, Math.floor(Number(it.bytes) || 0));
            projectedBytes = Math.max(0, projectedBytes - prevSize + nextSize);
            projectedSizes.set(k, nextSize);
          }
        }

        if (projectedBytes > R2_META_MAX_BYTES) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: 'R2_META_CAP_EXCEEDED',
              usedBytes: usage.usedBytes,
              projectedBytes,
              capBytes: R2_META_MAX_BYTES,
            }),
            { status: 507, headers: { 'Content-Type': 'application/json; charset=utf-8' } }
          );
        }

        for (const it of items) {
          const k = String(it?.key || '').trim();
          if (!k) continue;
          const prevSize = usage.sizes[k] || 0;
          if (it.remove) {
            usage.usedBytes = Math.max(0, usage.usedBytes - prevSize);
            delete usage.sizes[k];
          } else {
            const nextSize = Math.max(0, Math.floor(Number(it.bytes) || 0));
            usage.usedBytes = Math.max(0, usage.usedBytes - prevSize + nextSize);
            usage.sizes[k] = nextSize;
          }
        }
        await this.saveMetaUsage(usage);

        return new Response(
          JSON.stringify({
            ok: true,
            usedBytes: usage.usedBytes,
            capBytes: R2_META_MAX_BYTES,
            shardCount: Object.keys(usage.sizes).length,
          } satisfies R2MetaUsageStatus & { ok: boolean }),
          { headers: { 'Content-Type': 'application/json; charset=utf-8' } }
        );
      }

      return new Response(
        JSON.stringify({
          usedBytes: usage.usedBytes,
          capBytes: R2_META_MAX_BYTES,
          shardCount: Object.keys(usage.sizes).length,
        } satisfies R2MetaUsageStatus),
        { headers: { 'Content-Type': 'application/json; charset=utf-8' } }
      );
    }

    // Live Cron Trigger telemetry (captures exact controller.cron from Cloudflare Dashboard!)
    if (url.pathname.startsWith('/cron/')) {
      const stored = (await this.state.storage.get<CronRunStatus>('cron_status_v1')) || {
        expr: '*/10 * * * *',
        lastRunAt: null,
        runCount: 0,
        lastOk: null,
      };
      if (request.method === 'POST' && url.pathname === '/cron/record') {
        const body = (await request.json().catch(() => ({}))) as { expr?: string; ok?: boolean };
        const next: CronRunStatus = {
          expr: String(body.expr || stored.expr || '*/10 * * * *').trim(),
          lastRunAt: Date.now(),
          runCount: (stored.runCount || 0) + 1,
          lastOk: typeof body.ok === 'boolean' ? body.ok : true,
        };
        await this.state.storage.put('cron_status_v1', next);
        return new Response(JSON.stringify(next), {
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        });
      }
      return new Response(JSON.stringify(stored), {
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    }

    // Persistent manual ON/OFF toggles for individual Render TG bridges (zero GitHub commits!)
    if (url.pathname.startsWith('/tg-bridges/')) {
      const stored = (await this.state.storage.get<string[]>('disabled_tg_bridges_v1')) || [];
      const set = new Set(Array.isArray(stored) ? stored.map((s) => String(s).trim().replace(/\/+$/, '')).filter(Boolean) : []);
      if (request.method === 'POST' && url.pathname === '/tg-bridges/toggle') {
        const body = (await request.json().catch(() => ({}))) as { url?: string; disabled?: boolean };
        const cleanUrl = String(body.url || '').trim().replace(/\/+$/, '');
        if (!cleanUrl || (!cleanUrl.startsWith('https://') && !cleanUrl.startsWith('http://'))) {
          return new Response(JSON.stringify({ ok: false, error: 'Invalid bridge URL' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json; charset=utf-8' },
          });
        }
        if (body.disabled) {
          if (set.size >= 128 && !set.has(cleanUrl)) {
            return new Response(JSON.stringify({ ok: false, error: 'Disabled list limit reached' }), {
              status: 400,
              headers: { 'Content-Type': 'application/json; charset=utf-8' },
            });
          }
          set.add(cleanUrl);
        } else {
          set.delete(cleanUrl);
        }
        const disabledUrls = Array.from(set);
        await this.state.storage.put('disabled_tg_bridges_v1', disabledUrls);
        return new Response(JSON.stringify({ ok: true, disabledUrls }), {
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        });
      }
      return new Response(JSON.stringify({ disabledUrls: Array.from(set) }), {
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    }

    const record = await this.loadCurrent(month);

    if (request.method === 'POST' && url.pathname === '/hit') {
      const body = (await request.json().catch(() => ({}))) as {
        delta?: number;
        limit?: number;
      };
      const delta = Math.max(0, Math.min(1000, Math.floor(Number(body.delta ?? 1) || 0)));
      const limit = Math.max(1, Math.floor(Number(body.limit) || DEFAULT_MONTHLY_R2_LIMIT));

      if (delta > 0 && record.used < limit) {
        record.used = Math.min(limit, record.used + delta);
        this.cached = record;
        await this.state.storage.put('quota', record);
      }

      return new Response(
        JSON.stringify({
          month,
          used: record.used,
          limit,
          blocked: record.used >= limit,
          resetAt,
          retryAfterSeconds,
        }),
        { headers: { 'Content-Type': 'application/json; charset=utf-8' } }
      );
    }

    if (request.method === 'POST' && url.pathname === '/set') {
      const body = (await request.json().catch(() => ({}))) as { used?: number };
      const nextUsed = Math.max(0, Math.floor(Number(body.used) || 0));
      record.used = nextUsed;
      this.cached = record;
      await this.state.storage.put('quota', record);
      return new Response(
        JSON.stringify({ month, used: record.used, resetAt, retryAfterSeconds }),
        { headers: { 'Content-Type': 'application/json; charset=utf-8' } }
      );
    }

    return new Response(
      JSON.stringify({ month, used: record.used, resetAt, retryAfterSeconds }),
      { headers: { 'Content-Type': 'application/json; charset=utf-8' } }
    );
  }
}

/* Isolate-level smart batching keeps Durable Object requests low while staying exact near the cap */
const DO_ID_NAME = 'global-monthly-r2-quota-v1';
const STATUS_CACHE_TTL_MS = 2_000;
const BATCH_FLUSH_THRESHOLD = 10;
const BATCH_FLUSH_INTERVAL_MS = 2_000;
const STRICT_ZONE_REMAINING = 50_000;

let isolateMonth = '';
let isolateKnownUsed = 0;
let isolatePendingHits = 0;
let isolateCacheExpiresAt = 0;
let isolateLastFlushAt = 0;

function syncIsolateMonth(): string {
  const { month } = getMonthWindow();
  if (isolateMonth !== month) {
    isolateMonth = month;
    isolateKnownUsed = 0;
    isolatePendingHits = 0;
    isolateCacheExpiresAt = 0;
    isolateLastFlushAt = 0;
  }
  return month;
}

function getQuotaStub(namespace: DurableObjectNamespace): DurableObjectStub {
  const id = namespace.idFromName(DO_ID_NAME);
  return namespace.get(id);
}

export async function getR2QuotaStatus(
  namespace: DurableObjectNamespace | undefined,
  cfg: QuotaRuntimeConfig,
  forceRefresh = false
): Promise<R2QuotaStatus> {
  const activeMonth = syncIsolateMonth();
  const now = Date.now();

  if (!namespace) {
    return buildStatus(isolateKnownUsed + isolatePendingHits, cfg, 'memory-fallback');
  }

  if (forceRefresh || now >= isolateCacheExpiresAt || isolateKnownUsed + isolatePendingHits >= cfg.limit) {
    const pending = isolatePendingHits;
    try {
      const stub = getQuotaStub(namespace);
      if (pending > 0) {
        isolatePendingHits = 0;
        const res = await stub.fetch('https://r2-quota.internal/hit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ delta: pending, limit: cfg.limit }),
        });
        if (res.ok) {
          const data = (await res.json()) as { used: number; month?: string };
          if (!data.month || data.month === activeMonth) {
            isolateKnownUsed = Math.max(isolateKnownUsed, Number(data.used) || 0);
          }
          isolateLastFlushAt = now;
        } else {
          isolatePendingHits += pending;
        }
      } else {
        const res = await stub.fetch('https://r2-quota.internal/status');
        if (res.ok) {
          const data = (await res.json()) as { used: number; month?: string };
          if (!data.month || data.month === activeMonth) {
            isolateKnownUsed = Math.max(isolateKnownUsed, Number(data.used) || 0);
          }
        }
      }
      isolateCacheExpiresAt = now + STATUS_CACHE_TTL_MS;
    } catch {
      if (pending > 0) {
        isolatePendingHits += pending;
      }
      // Fall back gracefully to last known isolate count
    }
  }

  return buildStatus(isolateKnownUsed + isolatePendingHits, cfg, 'durable-object');
}

export async function recordR2Request(
  namespace: DurableObjectNamespace | undefined,
  cfg: QuotaRuntimeConfig,
  forceFlush = false
): Promise<R2QuotaStatus> {
  if (!cfg.enabled) {
    return buildStatus(isolateKnownUsed + isolatePendingHits, cfg, namespace ? 'durable-object' : 'memory-fallback');
  }

  const activeMonth = syncIsolateMonth();
  const now = Date.now();

  if (!namespace) {
    isolateKnownUsed = Math.min(cfg.limit, isolateKnownUsed + 1);
    return buildStatus(isolateKnownUsed, cfg, 'memory-fallback');
  }

  isolatePendingHits += 1;
  const approxTotal = isolateKnownUsed + isolatePendingHits;
  const remaining = cfg.limit - approxTotal;
  const shouldFlush =
    forceFlush ||
    remaining <= STRICT_ZONE_REMAINING ||
    isolatePendingHits >= BATCH_FLUSH_THRESHOLD ||
    now - isolateLastFlushAt >= BATCH_FLUSH_INTERVAL_MS ||
    now >= isolateCacheExpiresAt;

  if (!shouldFlush) {
    return buildStatus(approxTotal, cfg, 'durable-object');
  }

  const delta = isolatePendingHits;
  isolatePendingHits = 0;
  try {
    const stub = getQuotaStub(namespace);
    const res = await stub.fetch('https://r2-quota.internal/hit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ delta, limit: cfg.limit }),
    });
    if (res.ok) {
      const data = (await res.json()) as { used: number; month?: string };
      if (!data.month || data.month === activeMonth) {
        isolateKnownUsed = Math.max(isolateKnownUsed, Number(data.used) || 0);
      }
      isolateLastFlushAt = now;
      isolateCacheExpiresAt = now + (remaining <= STRICT_ZONE_REMAINING ? 2_000 : STATUS_CACHE_TTL_MS);
    } else {
      isolatePendingHits += delta;
    }
  } catch {
    isolatePendingHits += delta;
  }

  return buildStatus(isolateKnownUsed + isolatePendingHits, cfg, 'durable-object');
}

export async function getR2LruStatus(
  namespace: DurableObjectNamespace | undefined
): Promise<R2LruStatus> {
  if (!namespace) {
    return {
      usedBytes: 0,
      capBytes: R2_CACHE_MAX_BYTES,
      entryCount: 0,
      evictedCount: 0,
      hitCount: 0,
      missCount: 0,
    };
  }
  try {
    const stub = getQuotaStub(namespace);
    const res = await stub.fetch('https://r2-quota.internal/lru/status');
    if (res.ok) return (await res.json()) as R2LruStatus;
  } catch {
    // Fallback cleanly
  }
  return {
    usedBytes: 0,
    capBytes: R2_CACHE_MAX_BYTES,
    entryCount: 0,
    evictedCount: 0,
    hitCount: 0,
    missCount: 0,
  };
}

export async function reserveR2LruSlot(
  namespace: DurableObjectNamespace | undefined,
  key: string,
  bytes: number
): Promise<string[]> {
  if (!namespace || !key || bytes <= 0) return [];
  try {
    const stub = getQuotaStub(namespace);
    const res = await stub.fetch('https://r2-quota.internal/lru/reserve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, bytes, capBytes: R2_CACHE_MAX_BYTES }),
    });
    if (res.ok) {
      const data = (await res.json()) as { evictKeys?: string[] };
      return Array.isArray(data.evictKeys) ? data.evictKeys : [];
    }
  } catch {
    // Never break streaming if LRU bookkeeping fails
  }
  return [];
}

export async function touchR2LruHit(
  namespace: DurableObjectNamespace | undefined,
  key: string
): Promise<void> {
  if (!namespace || !key) return;
  try {
    const stub = getQuotaStub(namespace);
    await stub.fetch('https://r2-quota.internal/lru/touch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key }),
    });
  } catch {
    // Ignore
  }
}

export async function recordR2LruMiss(
  namespace: DurableObjectNamespace | undefined
): Promise<void> {
  if (!namespace) return;
  try {
    const stub = getQuotaStub(namespace);
    await stub.fetch('https://r2-quota.internal/lru/miss', { method: 'POST' });
  } catch {
    // Ignore
  }
}

export async function getR2MetaUsageStatus(
  namespace: DurableObjectNamespace | undefined
): Promise<R2MetaUsageStatus> {
  if (!namespace) {
    return { usedBytes: 0, capBytes: R2_META_MAX_BYTES, shardCount: 0 };
  }
  try {
    const stub = getQuotaStub(namespace);
    const res = await stub.fetch('https://r2-quota.internal/meta-usage/status');
    if (res.ok) return (await res.json()) as R2MetaUsageStatus;
  } catch {
    // Fallback cleanly
  }
  return { usedBytes: 0, capBytes: R2_META_MAX_BYTES, shardCount: 0 };
}

export async function trackR2MetaShardWrites(
  namespace: DurableObjectNamespace | undefined,
  items: Array<{ key: string; bytes: number; remove?: boolean }>
): Promise<{ ok: boolean; status?: R2MetaUsageStatus; error?: string }> {
  if (!namespace || items.length === 0) {
    return { ok: true };
  }
  try {
    const stub = getQuotaStub(namespace);
    const res = await stub.fetch('https://r2-quota.internal/meta-usage/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
    });
    const data = (await res.json().catch(() => ({}))) as R2MetaUsageStatus & {
      ok?: boolean;
      error?: string;
    };
    if (!res.ok) {
      return { ok: false, error: data.error || 'R2_META_CAP_EXCEEDED', status: data };
    }
    return { ok: true, status: data };
  } catch {
    return { ok: false, error: 'R2_META_TRACKING_UNAVAILABLE' };
  }
}

export async function recordCronRun(
  namespace: DurableObjectNamespace | undefined,
  expr: string,
  ok: boolean
): Promise<void> {
  if (!namespace) return;
  try {
    const stub = getQuotaStub(namespace);
    await stub.fetch('https://r2-quota.internal/cron/record', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expr, ok }),
    });
  } catch {
    // Never fail scheduled handler if telemetry write hiccups
  }
}

export async function getCronStatus(
  namespace: DurableObjectNamespace | undefined
): Promise<CronRunStatus> {
  const fallback: CronRunStatus = {
    expr: '',
    lastRunAt: null,
    runCount: 0,
    lastOk: null,
  };
  if (!namespace) return fallback;
  try {
    const stub = getQuotaStub(namespace);
    const res = await stub.fetch('https://r2-quota.internal/cron/status');
    if (res.ok) return (await res.json()) as CronRunStatus;
  } catch {
    // Ignore
  }
  return fallback;
}

let disabledBridgesCache: { expiresAt: number; urls: Set<string> } | null = null;
const DISABLED_BRIDGES_CACHE_MS = 5_000;

export async function getDisabledTgBridges(
  namespace: DurableObjectNamespace | undefined,
  bypassCache = false
): Promise<Set<string>> {
  const now = Date.now();
  if (!bypassCache && disabledBridgesCache && now < disabledBridgesCache.expiresAt) {
    return disabledBridgesCache.urls;
  }
  if (!namespace) return new Set<string>();
  try {
    const stub = getQuotaStub(namespace);
    const res = await stub.fetch('https://r2-quota.internal/tg-bridges/disabled');
    if (res.ok) {
      const data = (await res.json()) as { disabledUrls?: string[] };
      const urls = new Set(
        Array.isArray(data.disabledUrls)
          ? data.disabledUrls.map((u) => String(u).trim().replace(/\/+$/, '')).filter(Boolean)
          : []
      );
      disabledBridgesCache = { expiresAt: now + DISABLED_BRIDGES_CACHE_MS, urls };
      return urls;
    }
  } catch {
    // Keep last known disabled set on transient DO hiccup
    if (disabledBridgesCache) return disabledBridgesCache.urls;
  }
  return new Set<string>();
}

export async function setTgBridgeDisabled(
  namespace: DurableObjectNamespace | undefined,
  url: string,
  disabled: boolean
): Promise<{ ok: boolean; disabledUrls: string[]; error?: string }> {
  if (!namespace) {
    return { ok: false, disabledUrls: [], error: 'Durable Object R2_QUOTA binding unavailable' };
  }
  try {
    const stub = getQuotaStub(namespace);
    const res = await stub.fetch('https://r2-quota.internal/tg-bridges/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, disabled }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      disabledUrls?: string[];
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, disabledUrls: data.disabledUrls || [], error: data.error || `HTTP ${res.status}` };
    }
    const list = Array.isArray(data.disabledUrls) ? data.disabledUrls : [];
    disabledBridgesCache = { expiresAt: Date.now() + DISABLED_BRIDGES_CACHE_MS, urls: new Set(list) };
    return { ok: true, disabledUrls: list };
  } catch {
    return { ok: false, disabledUrls: [], error: 'Durable Object toggle failed' };
  }
}
