import { handleApiRequest } from '../../src/worker/mediaEdge';
import { handleTelegramRequest } from '../../src/worker/telegramWs';
import { handleCatalogApiRequest } from '../../src/worker/catalogApi';
import { handleSystemStatusRequest } from '../../src/worker/systemStatus';
import { handleR2MetaAdminRequest } from '../../src/worker/r2Meta';
import type { Env } from '../../src/worker/index';

function isDirectBrowserJsonNavigation(request: Request): boolean {
  const clientHeader = request.headers.get('X-Lumina-Client') || request.headers.get('X-Lumina-App');
  if (clientHeader) return false;
  const secDest = (request.headers.get('Sec-Fetch-Dest') || '').toLowerCase();
  const secMode = (request.headers.get('Sec-Fetch-Mode') || '').toLowerCase();
  const accept = (request.headers.get('Accept') || '').toLowerCase();
  return secDest === 'document' || secMode === 'navigate' || accept.includes('text/html');
}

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

export const onRequest: PagesFunction<Env> = async (context) => {
  const { request, env } = context;
  const ctx = {
    waitUntil: (promise: Promise<unknown>) => context.waitUntil(promise),
    passThroughOnException: () => context.passThroughOnException(),
  } as ExecutionContext;

  const tgResponse = await handleTelegramRequest(request, env);
  if (tgResponse) return tgResponse;

  const r2MetaRes = await handleR2MetaAdminRequest(request, env);
  if (r2MetaRes) return r2MetaRes;

  const statusRes = await handleSystemStatusRequest(request, env);
  if (statusRes) return statusRes;

  const catalogRes = await handleCatalogApiRequest(
    request,
    isDirectBrowserJsonNavigation,
    forbiddenResponse,
    env
  );
  if (catalogRes) return catalogRes;

  const response = await handleApiRequest(request, env, ctx);
  if (response) return response;

  return new Response('Not found', { status: 404 });
};
