import { handleApiRequest, type MediaEnv } from './mediaEdge';
import { handleTelegramRequest, type TelegramEnv } from './telegramWs';
import { handleCatalogApiRequest, type CatalogEnv } from './catalogApi';
import { handleSystemStatusRequest } from './systemStatus';
import { handleR2MetaAdminRequest, type R2MetaEnv } from './r2Meta';
import { getDisabledTgBridges, recordCronRun } from './r2Quota';
import { recordBridgeHealthProbe, resolveConfiguredTgBridges } from './tgBridges';
export { R2QuotaCounter } from './r2Quota';

export interface Env extends MediaEnv, TelegramEnv, CatalogEnv, R2MetaEnv {
  ASSETS: Fetcher;
}

const REPO_RAW_BASE = 'https://raw.githubusercontent.com/wwwvasanth507-create/google-drive/main';
let catalogCache: { expiresAt: number; body: string; version: string } | null = null;

function extractCatalogVersion(rawJson: string): string {
  const m = rawJson.match(/"version"\s*:\s*"([^"]+)"/);
  return m?.[1] || '';
}

const FORBIDDEN_PATH_PATTERN =
  /(?:^\/(?:\.env|\.git|src\/|functions\/|studio-pages\/|scripts\/|android\/|node_modules\/|wrangler|package|tsconfig))|vault\.json|vault-shards/i;

function forbiddenResponse(): Response {
  return new Response(JSON.stringify({ error: 'Access denied' }), {
    status: 403,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function isDirectBrowserJsonNavigation(request: Request): boolean {
  const clientHeader = request.headers.get('X-Lumina-Client') || request.headers.get('X-Lumina-App');
  if (clientHeader) return false;
  const secDest = (request.headers.get('Sec-Fetch-Dest') || '').toLowerCase();
  const secMode = (request.headers.get('Sec-Fetch-Mode') || '').toLowerCase();
  const accept = (request.headers.get('Accept') || '').toLowerCase();
  return secDest === 'document' || secMode === 'navigate' || accept.includes('text/html');
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    let decodedPath = url.pathname;
    try {
      decodedPath = decodeURIComponent(url.pathname);
    } catch {
      return forbiddenResponse();
    }
    const lowerPath = decodedPath.toLowerCase();

    if (lowerPath === '/architecture' || lowerPath === '/status') {
      return Response.redirect(`${url.origin}/architecture.html`, 302);
    }

    // Hard-block secret files, source files, and vault.json from public viewing/downloading
    if (FORBIDDEN_PATH_PATTERN.test(lowerPath)) {
      return forbiddenResponse();
    }

    // Block arbitrary raw .json / .jsonc downloads (allow only internal /data/catalog.json for app fetches)
    if (
      (lowerPath.endsWith('.json') || lowerPath.endsWith('.jsonc')) &&
      lowerPath !== '/data/catalog.json'
    ) {
      return forbiddenResponse();
    }

    const tgResponse = await handleTelegramRequest(request, env);
    if (tgResponse) {
      return tgResponse;
    }

    const r2MetaAdminRes = await handleR2MetaAdminRequest(request, env);
    if (r2MetaAdminRes) {
      return r2MetaAdminRes;
    }

    const statusResponse = await handleSystemStatusRequest(request, env);
    if (statusResponse) {
      return statusResponse;
    }

    const catalogApiResponse = await handleCatalogApiRequest(
      request,
      isDirectBrowserJsonNavigation,
      forbiddenResponse,
      env
    );
    if (catalogApiResponse) {
      return catalogApiResponse;
    }

    const apiResponse = await handleApiRequest(request, env, ctx);
    if (apiResponse) {
      return apiResponse;
    }

    if (request.method === 'GET' && url.pathname === '/data/catalog.json') {
      if (isDirectBrowserJsonNavigation(request)) {
        return forbiddenResponse();
      }
      const now = Date.now();
      const bypassCache = url.searchParams.has('fresh');
      if (!bypassCache && catalogCache && now < catalogCache.expiresAt) {
        return new Response(catalogCache.body, {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'private, no-store',
            'X-Robots-Tag': 'noindex, nofollow, noarchive',
            'X-Content-Type-Options': 'nosniff',
            'X-Catalog-Source': 'live-cache',
            ...(catalogCache.version ? { 'X-Catalog-Version': catalogCache.version } : {}),
          },
        });
      }
      try {
        const res = await fetch(
          `${REPO_RAW_BASE}/public/data/catalog.json?t=${bypassCache ? now : Math.floor(now / 30000)}`,
          {
            signal: AbortSignal.timeout(4000),
          }
        );
        if (res.ok) {
          const text = await res.text();
          const version = extractCatalogVersion(text);
          catalogCache = { expiresAt: now + 30000, body: text, version };
          return new Response(text, {
            status: 200,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'private, no-store',
              'X-Robots-Tag': 'noindex, nofollow, noarchive',
              'X-Content-Type-Options': 'nosniff',
              'X-Catalog-Source': 'live-github',
              ...(version ? { 'X-Catalog-Version': version } : {}),
            },
          });
        }
        await res.body?.cancel().catch(() => {});
      } catch {
        // Fall through to bundled ASSETS copy
      }
    }

    const assetRes = await env.ASSETS.fetch(request);
    if (request.method === 'GET' && url.pathname === '/sw.js' && assetRes.ok) {
      const headers = new Headers(assetRes.headers);
      headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
      headers.set('Service-Worker-Allowed', '/');
      return new Response(assetRes.body, { status: assetRes.status, headers });
    }
    if (
      assetRes.status === 404 &&
      request.method === 'GET' &&
      /^\/posters\/[a-zA-Z0-9_.-]+$/.test(url.pathname)
    ) {
      const pcNodeUrl = String(env.PC_NODE_URL || '').trim().replace(/\/+$/, '');
      if (pcNodeUrl) {
        try {
          const pcPoster = await fetch(`${pcNodeUrl}${url.pathname}`, {
            signal: AbortSignal.timeout(4000),
          });
          if (pcPoster.ok) {
            const headers = new Headers(pcPoster.headers);
            headers.set('Cache-Control', 'public, max-age=86400');
            return new Response(pcPoster.body, { status: 200, headers });
          }
          await pcPoster.body?.cancel().catch(() => {});
        } catch {
          // Fall through to GitHub raw fallback if PC is offline
        }
      }
      try {
        const upstream = await fetch(`${REPO_RAW_BASE}/public${url.pathname}`, {
          signal: AbortSignal.timeout(6000),
        });
        if (upstream.ok) {
          const headers = new Headers(upstream.headers);
          headers.set('Cache-Control', 'public, max-age=86400');
          return new Response(upstream.body, { status: 200, headers });
        }
        await upstream.body?.cancel().catch(() => {});
      } catch {
        // Ignore and return original 404 asset response
      }
    }

    return assetRes;
  },

  // Free Cloudflare Cron Trigger keeps ALL configured Render Telegram bridges awake 24/7
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const bridges = resolveConfiguredTgBridges(env);
    const expr = controller.cron || '*/10 * * * *';
    ctx.waitUntil(
      (async () => {
        let ok = true;
        const disabledUrls = await getDisabledTgBridges(env.R2_QUOTA, true);
        const enabledBridges = bridges.filter((b) => !disabledUrls.has(b.url));
        if (enabledBridges.length > 0) {
          const results = await Promise.all(
            enabledBridges.map(async (b) => {
              const t0 = Date.now();
              try {
                const res = await fetch(`${b.url}/health`, {
                  method: 'GET',
                  headers: { 'User-Agent': 'lumina-cf-keepalive/1.0' },
                  signal: AbortSignal.timeout(15000),
                });
                const latencyMs = Date.now() - t0;
                if (res.ok) {
                  const data = (await res.json().catch(() => ({}))) as { connected?: boolean };
                  const healthy = data.connected !== false;
                  recordBridgeHealthProbe(b, healthy, latencyMs, res.status, healthy ? '' : 'disconnected');
                  return healthy;
                }
                await res.body?.cancel().catch(() => {});
                recordBridgeHealthProbe(b, false, latencyMs, res.status, `HTTP ${res.status}`);
                return false;
              } catch (err) {
                recordBridgeHealthProbe(b, false, Date.now() - t0, undefined, err instanceof Error ? err.name : 'timeout');
                return false;
              }
            })
          );
          ok = results.some(Boolean);
        }
        await recordCronRun(env.R2_QUOTA, expr, ok);
      })()
    );
  },
};
