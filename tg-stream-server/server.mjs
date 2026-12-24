import http from 'node:http';
import crypto from 'node:crypto';
import { TelegramClient, sessions } from 'teleproto';

const PORT = Number(process.env.PORT || 7860);
const API_ID = Number(process.env.TG_API_ID || 0);
const API_HASH = String(process.env.TG_API_HASH || '').trim();
const SESSION = String(process.env.TG_SESSION || '').trim();
const BRIDGE_KEY = String(process.env.BRIDGE_KEY || '').trim();

if (!API_ID || !API_HASH || !SESSION) {
  console.error('Missing required env vars: TG_API_ID, TG_API_HASH, TG_SESSION');
  process.exit(1);
}

const client = new TelegramClient(
  new sessions.StringSession(SESSION),
  API_ID,
  API_HASH,
  { connectionRetries: 10 }
);

const docCache = new Map();
const DOC_TTL_MS = 10 * 60 * 1000;
let ready = false;
let dialogsLoaded = false;

async function ensureConnected(refreshDialogs = false) {
  if (!ready || !client.connected) {
    await client.connect();
    ready = true;
    dialogsLoaded = false;
  }
  if (!dialogsLoaded || refreshDialogs) {
    try {
      await client.getDialogs({ limit: 150 });
      dialogsLoaded = true;
    } catch (err) {
      console.warn('getDialogs warm-up warning:', err?.message || err);
    }
  }
}

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(a || '', 'utf8');
  const bufB = Buffer.from(b || '', 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function parseRange(rangeHeader, totalSize) {
  if (!rangeHeader) return { start: 0, end: totalSize - 1, isPartial: false };
  const match = String(rangeHeader).match(/bytes=(\d+)-(\d*)/i);
  if (!match) return { start: 0, end: totalSize - 1, isPartial: false };
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), totalSize - 1) : totalSize - 1;
  if (!Number.isFinite(start) || start < 0 || start >= totalSize || end < start) {
    return null;
  }
  return { start, end, isPartial: true };
}

async function resolveVideoMessage(channelId, msgId) {
  const cacheKey = `${channelId}:${msgId}`;
  const cached = docCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) return cached.info;

  const toPeer = (raw) => {
    const s = String(raw || '').trim();
    if (!s || s === 'me') return 'me';
    if (/^-?\d+$/.test(s)) return BigInt(s);
    return s;
  };

  await ensureConnected(false);
  let msgs;
  try {
    msgs = await client.getMessages(toPeer(channelId), { ids: [Number(msgId)] });
  } catch (firstErr) {
    console.warn('First getMessages failed, refreshing dialogs:', firstErr?.message || firstErr);
    await ensureConnected(true);
    msgs = await client.getMessages(toPeer(channelId), { ids: [Number(msgId)] });
  }
  const msg = msgs?.[0];
  const doc = msg?.media?.document;
  if (!msg || !doc) return null;

  const size = Number(doc.size?.value ?? doc.size ?? 0);
  const mimeType = String(doc.mimeType || 'video/mp4').split(';')[0].trim() || 'video/mp4';
  const info = { msg, doc, size, mimeType };
  docCache.set(cacheKey, { expiresAt: Date.now() + DOC_TTL_MS, info });
  return info;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://localhost:${PORT}`);

    if (url.pathname === '/' || url.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          service: 'lumina-tg-stream-bridge',
          connected: ready,
          dialogsLoaded,
        })
      );
      return;
    }

    const streamMatch = url.pathname.match(/^\/stream\/([a-zA-Z0-9_-]+)\/(\d+)$/);
    if (!streamMatch) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
      return;
    }

    if (BRIDGE_KEY) {
      const provided = String(req.headers['x-lumina-bridge-key'] || '');
      if (!timingSafeEqualStr(provided, BRIDGE_KEY)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Forbidden' }));
        return;
      }
    }

    const channelId = streamMatch[1];
    const msgId = Number(streamMatch[2]);
    const info = await resolveVideoMessage(channelId, msgId);
    if (!info || info.size <= 0) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Telegram video not found' }));
      return;
    }

    const range = parseRange(req.headers.range, info.size);
    if (!range) {
      res.writeHead(416, { 'Content-Range': `bytes */${info.size}` });
      res.end();
      return;
    }

    const length = range.end - range.start + 1;
    const headers = {
      'Content-Type': info.mimeType,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(length),
      'Cache-Control': 'private, max-age=86400',
    };
    if (range.isPartial) {
      headers['Content-Range'] = `bytes ${range.start}-${range.end}/${info.size}`;
    }

    res.writeHead(range.isPartial ? 206 : 200, headers);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    // Stream exact requested byte range in 512 KB MTProto chunks (tiny RAM footprint!)
    const CHUNK = 512 * 1024;
    let remaining = length;
    let clientAborted = false;
    const abortCtrl = new AbortController();

    res.on('close', () => {
      if (!res.writableEnded) {
        clientAborted = true;
        abortCtrl.abort();
      }
    });

    console.log(
      `[stream] ch=${channelId} msg=${msgId} range=${range.start}-${range.end}/${info.size} len=${length}`
    );

    const iter = client.iterDownload(info.doc, {
      offset: range.start,
      requestSize: CHUNK,
      limit: length,
      signal: abortCtrl.signal,
    });

    for await (const rawChunk of iter) {
      if (remaining <= 0 || clientAborted || res.destroyed) break;
      let buf = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
      if (buf.length > remaining) {
        buf = buf.subarray(0, remaining);
      }
      remaining -= buf.length;
      if (!res.write(buf)) {
        await new Promise((resolve) => res.once('drain', resolve));
      }
    }

    console.log(`[stream] done ch=${channelId} msg=${msgId} sent=${length - remaining}/${length}`);

    if (!res.writableEnded) res.end();
  } catch (err) {
    const detail = String(err?.message || err);
    console.error('Stream error:', detail);
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Upstream Telegram stream failed', detail }));
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

(async () => {
  await ensureConnected();
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`LUMINA Telegram Stream Bridge listening on :${PORT}`);
  });
})();
