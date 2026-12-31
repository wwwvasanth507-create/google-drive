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
const MAX_DOC_CACHE = 500;
const DOC_TTL_MS = 10 * 60 * 1000;
let ready = false;
let dialogsLoaded = false;
let connectInFlight = null;

function setDocCached(key, info) {
  if (docCache.size >= MAX_DOC_CACHE && !docCache.has(key)) {
    const oldest = docCache.keys().next().value;
    if (oldest !== undefined) docCache.delete(oldest);
  }
  docCache.set(key, { expiresAt: Date.now() + DOC_TTL_MS, info });
}

async function ensureConnected(refreshDialogs = false) {
  if (connectInFlight) {
    await connectInFlight;
    if (!refreshDialogs) return;
  }
  connectInFlight = (async () => {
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
  })();
  try {
    await connectInFlight;
  } finally {
    connectInFlight = null;
  }
}

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function waitForDrainOrClose(res) {
  return new Promise((resolve) => {
    const cleanup = () => {
      res.off('drain', onDone);
      res.off('close', onDone);
      res.off('error', onDone);
    };
    const onDone = () => {
      cleanup();
      resolve();
    };
    res.once('drain', onDone);
    res.once('close', onDone);
    res.once('error', onDone);
  });
}

function parseRange(rangeHeader, totalSize) {
  if (!Number.isFinite(totalSize) || totalSize <= 0) return null;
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
  if (cached) {
    if (Date.now() < cached.expiresAt) return cached.info;
    docCache.delete(cacheKey);
  }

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
  setDocCached(cacheKey, info);
  return info;
}

function parsePartsHeader(raw) {
  if (!raw) return null;
  const parts = String(raw)
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [idStr, sizeStr] = entry.split(':');
      const msgId = Math.floor(Number(idStr) || 0);
      const size = Math.floor(Number(sizeStr) || 0);
      return msgId > 0 && size > 0 ? { msgId, size } : null;
    })
    .filter(Boolean);
  return parts.length > 0 ? parts : null;
}

async function streamOneSegment({
  channelId,
  msgId,
  partOffset,
  partLength,
  res,
  headers,
  range,
  headersSentRef,
  abortCtrl,
  isAborted,
}) {
  const CHUNK = 512 * 1024;
  let remaining = partLength;
  let cursor = partOffset;
  let currentInfo = await resolveVideoMessage(channelId, msgId);
  if (!currentInfo || currentInfo.size <= 0) {
    throw new Error(`Telegram part msg=${msgId} not found`);
  }

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const iter = client.iterDownload(currentInfo.doc, {
        offset: cursor,
        requestSize: CHUNK,
        limit: remaining,
        signal: abortCtrl.signal,
      });

      for await (const rawChunk of iter) {
        if (remaining <= 0 || isAborted() || res.destroyed) break;
        let buf = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
        if (buf.length > remaining) {
          buf = buf.subarray(0, remaining);
        }
        if (!headersSentRef.sent) {
          res.writeHead(range.isPartial ? 206 : 200, headers);
          headersSentRef.sent = true;
        }
        cursor += buf.length;
        remaining -= buf.length;
        if (!res.write(buf)) {
          await waitForDrainOrClose(res);
          if (isAborted() || res.destroyed) break;
        }
      }

      if (remaining > 0 && !isAborted() && !res.destroyed && attempt < 2) {
        console.warn(`[stream] short read ch=${channelId} msg=${msgId} remaining=${remaining}, retrying`);
        docCache.delete(`${channelId}:${msgId}`);
        currentInfo = (await resolveVideoMessage(channelId, msgId)) || currentInfo;
        continue;
      }
      break;
    } catch (streamErr) {
      const msg = String(streamErr?.message || streamErr);
      const floodMatch = msg.match(/FLOOD_WAIT_(\d+)/i);
      const isFileRef = /FILE_REFERENCE/i.test(msg);
      if (attempt < 2 && !isAborted() && !res.destroyed) {
        if (isFileRef) {
          console.warn(`[stream] refreshing expired file_reference for ${channelId}:${msgId}`);
          docCache.delete(`${channelId}:${msgId}`);
          const refreshed = await resolveVideoMessage(channelId, msgId);
          if (refreshed) currentInfo = refreshed;
          continue;
        }
        if (floodMatch) {
          const waitSec = Math.min(8, Number(floodMatch[1]) || 2);
          console.warn(`[stream] FLOOD_WAIT_${waitSec}s, waiting & retrying`);
          await new Promise((r) => setTimeout(r, waitSec * 1000));
          continue;
        }
        if (!headersSentRef.sent) {
          console.warn(`[stream] transient error before headers (${msg}), retrying once`);
          await new Promise((r) => setTimeout(r, 800));
          continue;
        }
      }
      throw streamErr;
    }
  }
  return partLength - remaining;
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
          authConfigured: Boolean(BRIDGE_KEY),
        })
      );
      return;
    }

    const multiMatch = url.pathname.match(/^\/stream-multi\/([a-zA-Z0-9_@.-]+)$/);
    const streamMatch = url.pathname.match(/^\/stream\/([a-zA-Z0-9_@.-]+)\/(\d+)$/);
    const isUploadSegment = req.method === 'POST' && url.pathname === '/upload-segment';
    if (!multiMatch && !streamMatch && !isUploadSegment) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
      return;
    }

    if (!BRIDGE_KEY) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'BRIDGE_KEY secret is not configured' }));
      return;
    }
    const provided = String(req.headers['x-lumina-bridge-key'] || '');
    if (!timingSafeEqualStr(provided, BRIDGE_KEY)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Forbidden' }));
      return;
    }

    // Authenticated raw lossless segment upload (used locally by Home PC HLS pipeline — zero extra session!)
    if (isUploadSegment) {
      const channelId = String(req.headers['x-lumina-channel'] || url.searchParams.get('channel') || 'me').trim();
      const rawFileName = String(req.headers['x-lumina-filename'] || url.searchParams.get('name') || `seg-${Date.now()}.ts`).trim();
      const fileName = rawFileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'segment.ts';
      const caption = String(req.headers['x-lumina-caption'] || '').slice(0, 400);
      const chunks = [];
      let total = 0;
      const MAX_SEG_BYTES = 128 * 1024 * 1024;
      for await (const chunk of req) {
        total += chunk.length;
        if (total > MAX_SEG_BYTES) {
          res.writeHead(413, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Segment too large' }));
          return;
        }
        chunks.push(chunk);
      }
      if (total <= 0) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Empty upload body' }));
        return;
      }
      const buffer = Buffer.concat(chunks, total);
      // Attach filename directly to Buffer — works across all teleproto/gramjs versions without deep imports
      Object.defineProperty(buffer, 'name', { value: fileName, enumerable: false, configurable: true });
      await ensureConnected(false);
      let peer;
      try {
        peer = /^-?\d+$/.test(channelId) ? BigInt(channelId) : channelId;
      } catch {
        peer = channelId;
      }
      let sentMsg = null;
      let lastErr = null;
      for (let attempt = 1; attempt <= 4; attempt++) {
        try {
          sentMsg = await client.sendFile(peer, {
            file: buffer,
            caption,
            forceDocument: true,
          });
          break;
        } catch (err) {
          lastErr = err;
          const m = String(err?.message || err);
          const fm = m.match(/FLOOD_WAIT_(\d+)/i);
          if (attempt < 4) {
            const waitSec = fm ? Math.min(60, Number(fm[1]) + 1) : attempt * 2;
            console.warn(`[upload-segment] retry ${attempt} after ${waitSec}s (${m})`);
            await new Promise((r) => setTimeout(r, waitSec * 1000));
            if (/not connected|disconnect/i.test(m)) await ensureConnected(false);
            continue;
          }
          throw err;
        }
      }
      if (!sentMsg?.id) {
        throw lastErr || new Error('Telegram returned no message ID');
      }
      console.log(`[upload-segment] ok ch=${channelId} file=${fileName} msgId=${sentMsg.id} bytes=${total}`);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, msgId: Number(sentMsg.id), size: total, fileName }));
      return;
    }

    // Virtual single-file streaming across multiple 1 GiB lossless Telegram parts
    if (multiMatch) {
      const channelId = multiMatch[1];
      const parts = parsePartsHeader(req.headers['x-lumina-parts'] || url.searchParams.get('parts'));
      if (!parts) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Missing X-Lumina-Parts header' }));
        return;
      }

      const totalSize = parts.reduce((acc, p) => acc + p.size, 0);
      const mimeType =
        String(req.headers['x-lumina-mime'] || url.searchParams.get('mime') || 'video/mp4')
          .split(';')[0]
          .trim() || 'video/mp4';

      const range = parseRange(req.headers.range, totalSize);
      if (!range) {
        res.writeHead(416, { 'Content-Range': `bytes */${totalSize}` });
        res.end();
        return;
      }

      const length = range.end - range.start + 1;
      const headers = {
        'Content-Type': mimeType,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(length),
        'Cache-Control': 'private, max-age=86400',
      };
      if (range.isPartial) {
        headers['Content-Range'] = `bytes ${range.start}-${range.end}/${totalSize}`;
      }

      if (req.method === 'HEAD') {
        res.writeHead(range.isPartial ? 206 : 200, headers);
        res.end();
        return;
      }

      let clientAborted = false;
      const abortCtrl = new AbortController();
      res.on('close', () => {
        if (!res.writableEnded) {
          clientAborted = true;
          abortCtrl.abort();
        }
      });

      const headersSentRef = { sent: false };
      let totalSent = 0;
      let virtualBase = 0;
      console.log(
        `[stream-multi] ch=${channelId} parts=${parts.length} range=${range.start}-${range.end}/${totalSize} len=${length}`
      );

      for (const part of parts) {
        const partStart = virtualBase;
        const partEnd = virtualBase + part.size - 1;
        virtualBase += part.size;

        if (partEnd < range.start) continue;
        if (partStart > range.end) break;
        if (clientAborted || res.destroyed) break;

        const sliceStart = Math.max(range.start, partStart);
        const sliceEnd = Math.min(range.end, partEnd);
        const segOffset = sliceStart - partStart;
        const segLength = sliceEnd - sliceStart + 1;

        totalSent += await streamOneSegment({
          channelId,
          msgId: part.msgId,
          partOffset: segOffset,
          partLength: segLength,
          res,
          headers,
          range,
          headersSentRef,
          abortCtrl,
          isAborted: () => clientAborted,
        });
      }

      if (!headersSentRef.sent && !res.headersSent) {
        throw new Error('Telegram multi-part returned 0 bytes for requested range');
      }
      console.log(`[stream-multi] done ch=${channelId} sent=${totalSent}/${length}`);
      if (!res.writableEnded) res.end();
      return;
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

    if (req.method === 'HEAD') {
      res.writeHead(range.isPartial ? 206 : 200, headers);
      res.end();
      return;
    }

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

    const headersSentRef = { sent: false };
    const sent = await streamOneSegment({
      channelId,
      msgId,
      partOffset: range.start,
      partLength: length,
      res,
      headers,
      range,
      headersSentRef,
      abortCtrl,
      isAborted: () => clientAborted,
    });

    if (!headersSentRef.sent && !res.headersSent) {
      throw new Error('Telegram returned 0 bytes for requested range');
    }
    console.log(`[stream] done ch=${channelId} msg=${msgId} sent=${sent}/${length}`);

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

// Cleanly release Telegram session on Render redeploy/shutdown to prevent AUTH_KEY_DUPLICATED
async function shutdown(signal) {
  console.log(`Received ${signal}, disconnecting Telegram cleanly...`);
  try {
    if (client.connected) await client.disconnect();
  } catch {
    // Ignore disconnect errors during shutdown
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2500).unref();
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

// Keep HTTP sockets warm across parallel 4 MB chunk fetches from Cloudflare Worker
server.keepAliveTimeout = 65_000;
server.headersTimeout = 70_000;

// Start HTTP server FIRST so Render health checks pass immediately,
// then delay Telegram connect slightly so the old container finishes SIGTERM disconnect first!
server.listen(PORT, '0.0.0.0', () => {
  console.log(`LUMINA Telegram Stream Bridge listening on :${PORT}`);
  setTimeout(() => {
    ensureConnected(false).catch((err) => {
      console.error('Initial Telegram connect failed:', err?.message || err);
    });
  }, 5000);
});
