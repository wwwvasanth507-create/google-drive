/**
 * Zero-dependency Telegram MTProto WebSocket bridge for Cloudflare Workers.
 * Works WITHOUT BotFather using your personal my.telegram.org credentials
 * stored strictly as Cloudflare Worker Secrets (never committed to git).
 *
 * Supported endpoints:
 *   GET /api/tg/status            -> Safe config & WebSocket readiness status (no secrets leaked)
 *   GET /api/tg-ws/dc{1..5}       -> Outbound WSS MTProto proxy to Telegram production DC1-DC5
 *   GET /api/tg-ws/test/dc{1..3}  -> Outbound WSS MTProto proxy to Telegram test DC1-DC3
 */

export interface TelegramEnv {
  TG_API_ID?: string;
  TG_API_HASH?: string;
  TG_SESSION?: string;
  TG_STORAGE_CHANNEL?: string;
  TG_BRIDGE_URL?: string;
  TG_BRIDGE_KEY?: string;
  TG_WS_KEY?: string;
  TG_ALLOWED_ORIGINS?: string;
}

const PROD_DC_HOSTS: Record<string, string> = {
  '1': 'pluto.web.telegram.org',
  '2': 'venus.web.telegram.org',
  '3': 'aurora.web.telegram.org',
  '4': 'vesta.web.telegram.org',
  '5': 'flora.web.telegram.org',
};

const TEST_DC_HOSTS: Record<string, string> = {
  '1': 'pluto.web.telegram.org',
  '2': 'venus.web.telegram.org',
  '3': 'aurora.web.telegram.org',
};

const DEFAULT_ALLOWED_ORIGINS = new Set([
  'https://vk.720725115113.workers.dev',
  'https://lumina.www-vasanth2025.workers.dev',
]);

const ALLOWED_WS_PROTOCOLS = new Set(['binary']);

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Upgrade, Sec-WebSocket-Protocol, X-Lumina-TG-Key',
};

function constantTimeEq(a: string, b: string): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function isAllowedWsOrigin(request: Request, reqUrl: URL, env?: TelegramEnv): boolean {
  const origin = request.headers.get('Origin');
  if (!origin) return false;
  if (origin === reqUrl.origin) return true;
  if (DEFAULT_ALLOWED_ORIGINS.has(origin)) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
      return true;
    }
  } catch {
    return false;
  }
  const extra = (env?.TG_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return extra.includes(origin);
}

function isValidWsCloseCode(code: number): boolean {
  return (code === 1000 || (code >= 3000 && code <= 4999));
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...CORS_HEADERS,
    },
  });
}

async function proxyTelegramWebSocket(
  request: Request,
  host: string,
  isTest: boolean,
  env?: TelegramEnv
): Promise<Response> {
  if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') {
    return jsonResponse(
      { error: 'Expected WebSocket upgrade (wss://) for MTProto bridge.' },
      426
    );
  }

  const reqUrl = new URL(request.url);
  const wsKey = env?.TG_WS_KEY?.trim() || '';
  if (wsKey) {
    const provided = (
      request.headers.get('X-Lumina-TG-Key') ||
      reqUrl.searchParams.get('key') ||
      ''
    ).trim();
    if (!provided || !constantTimeEq(provided, wsKey)) {
      return jsonResponse({ error: 'Unauthorized WebSocket relay request.' }, 403);
    }
  } else if (!isAllowedWsOrigin(request, reqUrl, env)) {
    return jsonResponse({ error: 'Origin not allowed for Telegram WebSocket relay.' }, 403);
  }

  const rawProtoHeader = request.headers.get('Sec-WebSocket-Protocol') || 'binary';
  const requestedProto = rawProtoHeader
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .find((p) => ALLOWED_WS_PROTOCOLS.has(p)) || 'binary';
  const targetPath = isTest ? '/apiws_test' : '/apiws';
  const upstreamUrl = `https://${host}${targetPath}`;

  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(upstreamUrl, {
      headers: {
        Upgrade: 'websocket',
        'Sec-WebSocket-Protocol': requestedProto,
      },
    });
  } catch {
    return jsonResponse({ error: 'Failed to reach Telegram MTProto DC.' }, 502);
  }

  const upstreamWs = upstreamRes.webSocket;
  if (!upstreamWs) {
    await upstreamRes.body?.cancel().catch(() => {});
    return jsonResponse(
      { error: 'Telegram DC did not accept WebSocket upgrade.', status: upstreamRes.status },
      502
    );
  }

  const pair = new WebSocketPair();
  const clientWs = pair[0];
  const serverWs = pair[1];

  serverWs.accept();
  upstreamWs.accept();

  const safeClose = (ws: WebSocket, code = 1000, reason = '') => {
    const safeCode = isValidWsCloseCode(code) ? code : 1000;
    try {
      ws.close(safeCode, String(reason || '').slice(0, 120));
    } catch {
      try {
        ws.close();
      } catch {
        // Ignore already-closed sockets
      }
    }
  };

  serverWs.addEventListener('message', (event) => {
    try {
      upstreamWs.send(event.data);
    } catch {
      safeClose(upstreamWs, 1000, 'Upstream send failed');
    }
  });

  upstreamWs.addEventListener('message', (event) => {
    try {
      serverWs.send(event.data);
    } catch {
      safeClose(serverWs, 1000, 'Client send failed');
    }
  });

  serverWs.addEventListener('close', (event) => {
    safeClose(upstreamWs, event.code || 1000, event.reason || '');
  });

  upstreamWs.addEventListener('close', (event) => {
    safeClose(serverWs, event.code || 1000, event.reason || '');
  });

  serverWs.addEventListener('error', () => {
    safeClose(upstreamWs, 1000, 'Client socket error');
  });

  upstreamWs.addEventListener('error', () => {
    safeClose(serverWs, 1000, 'Upstream socket error');
  });

  const respHeaders = new Headers();
  if (requestedProto) {
    respHeaders.set('Sec-WebSocket-Protocol', requestedProto);
  }

  return new Response(null, {
    status: 101,
    webSocket: clientWs,
    headers: respHeaders,
  });
}

export async function handleTelegramRequest(
  request: Request,
  env?: TelegramEnv
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (!path.startsWith('/api/tg/') && !path.startsWith('/api/tg-ws/')) {
    return null;
  }

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (path === '/api/tg/status') {
    const hasApiId = Boolean(env?.TG_API_ID?.trim());
    const hasApiHash = Boolean(env?.TG_API_HASH?.trim());
    const hasSession = Boolean(env?.TG_SESSION?.trim());
    const hasStorageChannel = Boolean(env?.TG_STORAGE_CHANNEL?.trim());
    const hasBridgeUrl = Boolean(env?.TG_BRIDGE_URL?.trim());
    const hasBridgeKey = Boolean(env?.TG_BRIDGE_KEY?.trim());
    const origin = url.origin.replace(/^http/i, 'ws');

    return jsonResponse({
      ok: true,
      mode: 'mtproto-no-botfather',
      configured: hasApiId && hasApiHash,
      hasApiId,
      hasApiHash,
      hasSession,
      hasStorageChannel,
      hasBridgeUrl,
      hasBridgeKey,
      defaultDc: 2,
      wsProxyReady: true,
      wsEndpoints: {
        dc1: `${origin}/api/tg-ws/dc1`,
        dc2: `${origin}/api/tg-ws/dc2`,
        dc3: `${origin}/api/tg-ws/dc3`,
        dc4: `${origin}/api/tg-ws/dc4`,
        dc5: `${origin}/api/tg-ws/dc5`,
      },
      note:
        'Credentials are checked via Cloudflare Worker Secrets only (never exposed). Direct MTProto video decryption for viewers requires Workers Paid (30s CPU) for AES-256-IGE.',
    });
  }

  const testMatch = path.match(/^\/api\/tg-ws\/test\/dc([1-3])$/);
  if (testMatch?.[1]) {
    return proxyTelegramWebSocket(request, TEST_DC_HOSTS[testMatch[1]], true, env);
  }

  const prodMatch = path.match(/^\/api\/tg-ws\/dc([1-5])$/);
  if (prodMatch?.[1]) {
    return proxyTelegramWebSocket(request, PROD_DC_HOSTS[prodMatch[1]], false, env);
  }

  return jsonResponse({ error: 'Telegram endpoint not found' }, 404);
}
