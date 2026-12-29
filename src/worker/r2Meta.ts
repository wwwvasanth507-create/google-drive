import { R2_META_MAX_BYTES, getR2MetaUsageStatus, trackR2MetaShardWrites } from './r2Quota';

export const R2_META_PREFIX = 'meta-v1/';

export interface R2MetaEnv {
  MEDIA_BUCKET?: R2Bucket;
  R2_QUOTA?: DurableObjectNamespace;
  ADMIN_SYNC_KEY?: string;
  PC_NODE_KEY?: string;
}

const ALLOWED_SHARD_PATH =
  /^(?:meta\.json|pages\/[a-z0-9_-]+\/page-\d{4}\.json|search\/[a-z0-9_]\.json|vault-shards\/[0-9a-f]{2}\/[a-z0-9_-]+\.json)$/;
const MAX_SYNC_BATCH = 40;
const MAX_SHARD_BYTES = 2 * 1024 * 1024;

function timingSafeEqualStr(a: string, b: string): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function isAuthorizedAdmin(request: Request, env: R2MetaEnv): boolean {
  const adminSecret = env.ADMIN_SYNC_KEY?.trim() || '';
  const pcSecret = env.PC_NODE_KEY?.trim() || '';
  const expected = adminSecret || pcSecret;
  if (!expected) return false;
  const xAdmin = request.headers.get('X-Lumina-Admin-Key') || '';
  const xPc = adminSecret ? '' : request.headers.get('X-Lumina-PC-Key') || '';
  const auth = request.headers.get('Authorization') || '';
  const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  const provided = xAdmin.trim() || xPc.trim() || bearer;
  if (!provided) return false;
  return timingSafeEqualStr(provided, expected);
}

export function normalizeR2MetaKey(relPath: string): string | null {
  const clean = String(relPath || '')
    .trim()
    .replace(/^\/+/, '')
    .replace(/^public\/data\//, '')
    .replace(/^src\/worker\//, '')
    .toLowerCase();
  if (!clean || clean.includes('..') || !ALLOWED_SHARD_PATH.test(clean)) {
    return null;
  }
  return `${R2_META_PREFIX}${clean}`;
}

export async function readR2MetaJson<T>(
  bucket: R2Bucket | undefined,
  relPath: string
): Promise<T | null> {
  if (!bucket) return null;
  const key = normalizeR2MetaKey(relPath);
  if (!key) return null;
  try {
    const obj = await bucket.get(key);
    if (!obj) return null;
    return (await obj.json()) as T;
  } catch {
    return null;
  }
}

function jsonRes(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
    },
  });
}

export async function handleR2MetaAdminRequest(
  request: Request,
  env: R2MetaEnv
): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/admin/r2-meta/')) return null;

  if (!isAuthorizedAdmin(request, env)) {
    return jsonRes({ error: 'Unauthorized (set ADMIN_SYNC_KEY or PC_NODE_KEY secret on vk Worker)' }, 403);
  }

  if (request.method === 'GET' && url.pathname === '/api/admin/r2-meta/status') {
    const usage = await getR2MetaUsageStatus(env.R2_QUOTA);
    return jsonRes({
      ok: true,
      bound: Boolean(env.MEDIA_BUCKET),
      prefix: R2_META_PREFIX,
      usedBytes: usage.usedBytes,
      capBytes: R2_META_MAX_BYTES,
      shardCount: usage.shardCount,
    });
  }

  if (request.method === 'POST' && url.pathname === '/api/admin/r2-meta/sync') {
    if (!env.MEDIA_BUCKET) {
      return jsonRes({ error: 'MEDIA_BUCKET R2 binding not attached to vk Worker yet.' }, 503);
    }
    const body = (await request.json().catch(() => ({}))) as {
      files?: Array<{ path: string; content?: string; delete?: boolean }>;
    };
    const files = Array.isArray(body.files) ? body.files : [];
    if (files.length === 0) {
      return jsonRes({ ok: true, written: 0, deleted: 0 });
    }
    if (files.length > MAX_SYNC_BATCH) {
      return jsonRes({ error: `Send at most ${MAX_SYNC_BATCH} shard files per batch.` }, 400);
    }

    const encoder = new TextEncoder();
    const ops: Array<{ key: string; bytes: number; body?: Uint8Array; remove?: boolean }> = [];
    const invalidPaths: string[] = [];
    for (const f of files) {
      const key = normalizeR2MetaKey(f.path);
      if (!key) {
        invalidPaths.push(String(f?.path || ''));
        continue;
      }
      if (f.delete) {
        ops.push({ key, bytes: 0, remove: true });
      } else {
        const raw = typeof f.content === 'string' ? f.content : JSON.stringify(f.content ?? {});
        const bytes = encoder.encode(raw);
        if (bytes.byteLength > MAX_SHARD_BYTES) {
          return jsonRes({ error: `Shard exceeds ${MAX_SHARD_BYTES} bytes: ${f.path}` }, 413);
        }
        try {
          JSON.parse(raw);
        } catch {
          return jsonRes({ error: `Invalid JSON content for shard: ${f.path}` }, 400);
        }
        ops.push({ key, bytes: bytes.byteLength, body: bytes });
      }
    }
    if (invalidPaths.length > 0) {
      return jsonRes({ error: 'Invalid shard path(s)', invalidPaths }, 400);
    }

    const currentUsage = await getR2MetaUsageStatus(env.R2_QUOTA);
    const incomingBytes = ops.reduce((sum, o) => sum + o.bytes, 0);
    if (currentUsage.usedBytes + incomingBytes > R2_META_MAX_BYTES) {
      return jsonRes(
        {
          error: 'R2_META_CAP_EXCEEDED',
          message: 'R2 1 GiB metadata hard cap reached. Older metadata preserved safely.',
          capBytes: R2_META_MAX_BYTES,
          usedBytes: currentUsage.usedBytes,
        },
        507
      );
    }

    let written = 0;
    let deleted = 0;
    const appliedOps: Array<{ key: string; bytes: number; remove?: boolean }> = [];
    for (const op of ops) {
      if (op.remove) {
        await env.MEDIA_BUCKET.delete(op.key);
        deleted++;
        appliedOps.push({ key: op.key, bytes: 0, remove: true });
      } else if (op.body) {
        await env.MEDIA_BUCKET.put(op.key, op.body, {
          httpMetadata: { contentType: 'application/json; charset=utf-8' },
        });
        written++;
        appliedOps.push({ key: op.key, bytes: op.bytes });
      }
    }

    const tracked = await trackR2MetaShardWrites(env.R2_QUOTA, appliedOps);
    return jsonRes({
      ok: true,
      written,
      deleted,
      tracked: tracked.ok,
      usedBytes: tracked.status?.usedBytes || currentUsage.usedBytes,
      capBytes: R2_META_MAX_BYTES,
      shardCount: tracked.status?.shardCount || currentUsage.shardCount,
    });
  }

  return jsonRes({ error: 'Not found' }, 404);
}
