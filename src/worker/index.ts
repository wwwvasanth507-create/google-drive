import { handleApiRequest, type MediaEnv } from './mediaEdge';

export interface Env extends MediaEnv {
  ASSETS: Fetcher;
}

const REPO_RAW_BASE = 'https://raw.githubusercontent.com/wwwvasanth507-create/google-drive/main';
let catalogCache: { expiresAt: number; body: string } | null = null;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const apiResponse = await handleApiRequest(request, env);
    if (apiResponse) {
      return apiResponse;
    }

    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/data/catalog.json') {
      const now = Date.now();
      if (catalogCache && now < catalogCache.expiresAt) {
        return new Response(catalogCache.body, {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-cache',
            'X-Catalog-Source': 'live-cache',
          },
        });
      }
      try {
        const res = await fetch(`${REPO_RAW_BASE}/public/data/catalog.json?t=${Math.floor(now / 30000)}`, {
          signal: AbortSignal.timeout(4000),
        });
        if (res.ok) {
          const text = await res.text();
          catalogCache = { expiresAt: now + 30000, body: text };
          return new Response(text, {
            status: 200,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'no-cache',
              'X-Catalog-Source': 'live-github',
            },
          });
        }
      } catch {
        // Fall through to bundled ASSETS copy
      }
    }

    const assetRes = await env.ASSETS.fetch(request);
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
