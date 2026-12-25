import { R2_META_MAX_BYTES, getR2MetaUsageStatus, trackR2MetaShardWrites } from './r2Quota';

export const R2_META_PREFIX = 'meta-v1/';

export interface R2MetaEnv {
  MEDIA_BUCKET?: R2Bucket;
  R2_QUOTA?: DurableObjectNamespace;
  ADMIN_SYNC_KEY?: string;
  PC_NODE_KEY?: string;
}

const ALLOWED_SHARD_PATH =
  /^(?:meta\.json|pages\/[a-z0-9_-]+\/page-\d{4}\.json|search\/[a-z0-9_]\.json|vault-shards\/[0-9a-f]{2}\/[a-z0-9_-]+\.json)$/i;

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function isAuthorizedAdmin(request: Request, env: R2MetaEnv): boolean {
  const expected = env.ADMIN_SYNC_KEY?.trim() || env.PC_NODE_KEY?.trim() || '';
  if (!expected) return false;
  const xKey = request.headers.get('X-Lumina-Admin-Key') || request.headers.get('X-Lumina-PC-Key') || '';
  const auth = request.headers.get('Authorization') || '';
  const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  const provided = xKey.trim() || bearer;
  if (!provided) return false;
  return timingSafeEqualStr(provided, expected);
}

export function normalizeR2MetaKey(relPath: string): string | null {
  const clean = String(relPath || '')
    .trim()
    .replace(/^\/+/, '')
    .replace(/^public\/data\//, '')
    .replace(/^src\/worker\//, '');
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
    if (files.length > 200) {
      return jsonRes({ error: 'Send at most 200 shard files per batch.' }, 400);
    }

    const encoder = new TextEncoder();
    const ops: Array<{ key: string; bytes: number; body?: Uint8Array; remove?: boolean }> = [];
    for (const f of files) {
      const key = normalizeR2MetaKey(f.path);
      if (!key) continue;
      if (f.delete) {
        ops.push({ key, bytes: 0, remove: true });
      } else {
        const bytes = encoder.encode(String(f.content || '{}'));
        ops.push({ key, bytes: bytes.byteLength, body: bytes });
      }
    }

    const tracked = await trackR2MetaShardWrites(
      env.R2_QUOTA,
      ops.map((o) => ({ key: o.key, bytes: o.bytes, remove: o.remove }))
    );
    if (!tracked.ok) {
      return jsonRes(
        {
          error: 'R2_META_CAP_EXCEEDED',
          message: 'R2 1 GiB metadata hard cap reached. Older metadata preserved safely.',
          capBytes: R2_META_MAX_BYTES,
          usedBytes: tracked.status?.usedBytes || 0,
        },
        507
      );
    }

    let written = 0;
    let deleted = 0;
    for (const op of ops) {
      if (op.remove) {
        await env.MEDIA_BUCKET.delete(op.key);
        deleted++;
      } else if (op.body) {
        await env.MEDIA_BUCKET.put(op.key, op.body, {
          httpMetadata: { contentType: 'application/json; charset=utf-8' },
        });
        written++;
      }
    }

    return jsonRes({
      ok: true,
      written,
      deleted,
      usedBytes: tracked.status?.usedBytes || 0,
      capBytes: R2_META_MAX_BYTES,
      shardCount: tracked.status?.shardCount || 0,
    });
  }

  return jsonRes({ error: 'Not found' }, 404);
}
