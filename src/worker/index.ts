import { handleApiRequest, type MediaEnv } from './mediaEdge';
export { R2QuotaCounter } from './r2Quota';

export interface Env extends MediaEnv {
  ASSETS: Fetcher;
}

const REPO_RAW_BASE = 'https://raw.githubusercontent.com/wwwvasanth507-create/google-drive/main';
let catalogCache: { expiresAt: number; body: string; version: string } | null = null;

function extractCatalogVersion(rawJson: string): string {
  const m = rawJson.match(/"version"\s*:\s*"([^"]+)"/);
  return m?.[1] || '';
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const apiResponse = await handleApiRequest(request, env);
    if (apiResponse) {
      return apiResponse;
    }

    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/data/catalog.json') {
      const now = Date.now();
      const bypassCache = url.searchParams.has('fresh');
      if (!bypassCache && catalogCache && now < catalogCache.expiresAt) {
        return new Response(catalogCache.body, {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-cache',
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
              'Cache-Control': 'no-cache',
              'X-Catalog-Source': 'live-github',
              ...(version ? { 'X-Catalog-Version': version } : {}),
            },
          });
        }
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
      try {
        const upstream = await fetch(`${REPO_RAW_BASE}/public${url.pathname}`, {
          signal: AbortSignal.timeout(6000),
        });
        if (upstream.ok) {
          const headers = new Headers(upstream.headers);
          headers.set('Cache-Control', 'public, max-age=86400');
          return new Response(upstream.body, { status: 200, headers });
        }
      } catch {
        // Ignore and return original 404 asset response
      }
    }

    return assetRes;
  },
};
