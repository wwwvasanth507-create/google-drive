import type { R2QuotaStatus } from '../shared/catalog';

export const DEFAULT_MONTHLY_R2_LIMIT = 1_000_000;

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

  constructor(state: DurableObjectState) {
    this.state = state;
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
    const record = await this.loadCurrent(month);

    if (request.method === 'POST' && url.pathname === '/hit') {
      const body = (await request.json().catch(() => ({}))) as {
        delta?: number;
        limit?: number;
      };
      const delta = Math.max(0, Math.min(1000, Math.floor(Number(body.delta ?? 1) || 0)));
      const limit = Math.max(1, Math.floor(Number(body.limit) || DEFAULT_MONTHLY_R2_LIMIT));

      if (delta > 0 && record.used < limit) {
        record.used += delta;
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
const BATCH_FLUSH_THRESHOLD = 1;
const BATCH_FLUSH_INTERVAL_MS = 1_000;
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
  syncIsolateMonth();
  const now = Date.now();

  if (!namespace) {
    return buildStatus(isolateKnownUsed + isolatePendingHits, cfg, 'memory-fallback');
  }

  if (forceRefresh || now >= isolateCacheExpiresAt || isolateKnownUsed + isolatePendingHits >= cfg.limit) {
    try {
      const stub = getQuotaStub(namespace);
      const pending = isolatePendingHits;
      if (pending > 0) {
        isolatePendingHits = 0;
        const res = await stub.fetch('https://r2-quota.internal/hit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ delta: pending, limit: cfg.limit }),
        });
        if (res.ok) {
          const data = (await res.json()) as { used: number };
          isolateKnownUsed = Number(data.used) || 0;
          isolateLastFlushAt = now;
        }
      } else {
        const res = await stub.fetch('https://r2-quota.internal/status');
        if (res.ok) {
          const data = (await res.json()) as { used: number };
          isolateKnownUsed = Number(data.used) || 0;
        }
      }
      isolateCacheExpiresAt = now + STATUS_CACHE_TTL_MS;
    } catch {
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

  syncIsolateMonth();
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
      const data = (await res.json()) as { used: number };
      isolateKnownUsed = Number(data.used) || 0;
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
