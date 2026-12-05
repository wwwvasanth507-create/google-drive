import vaultData from './vault.json';

export interface VaultMediaSource {
  r2Key?: string;
  r2Url?: string;
  youtubeId?: string;
  sourceId?: string;
  mimeType: string;
  ext: string;
}

export interface MediaEnv {
  MEDIA_BUCKET?: R2Bucket;
}

const MEDIA_VAULT = vaultData as Record<string, VaultMediaSource>;

// 4 MB blocks start rapidly on slow mobile networks and stay safe for large 1.6GB+ movies
const BLOCK_SIZE = 4 * 1024 * 1024;
const EDGE_CACHE_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days at Cloudflare edge
const BROWSER_CACHE_TTL_SECONDS = 60 * 60 * 24; // 24 hours in viewer browser
const COOLDOWN_MS = 60 * 1000;
const UPSTREAM_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36';
const YT_ANDROID_UA =
  'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip';
const YT_VR_UA =
  'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12; en_US) gzip';
const YT_IOS_UA =
  'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)';

function getBrowserContentType(source: VaultMediaSource): string {
  // Browsers reject video/x-matroska upfront in <video>, whereas Chromium's
  // WebM/Matroska demuxer decodes H.264/HEVC+AAC/Opus inside Matroska under video/webm.
  if (source.mimeType.toLowerCase() === 'video/x-matroska') {
    return 'video/webm';
  }
  return source.mimeType;
}

async function resolveYouTubeMuxedStream(
  rawIdOrUrl: string
): Promise<{ url: string; userAgent: string }> {
  const idMatch = rawIdOrUrl.match(
    /(?:youtube\.com\/watch\?(?:.*&)?v=|youtu\.be\/|youtube\.com\/shorts\/|youtube\.com\/live\/|youtube\.com\/embed\/|^)([a-zA-Z0-9_-]{11})/
  );
  const videoId = idMatch?.[1];
  if (!videoId) throw new Error('NO_UPSTREAM_SOURCE');

  const clients = [
    {
      ua: YT_ANDROID_UA,
      client: {
        clientName: 'ANDROID',
        clientVersion: '20.10.38',
        androidSdkVersion: 34,
        osName: 'Android',
        osVersion: '14',
      },
    },
    {
      ua: YT_VR_UA,
      client: {
        clientName: 'ANDROID_VR',
        clientVersion: '1.60.19',
        androidSdkVersion: 32,
        osName: 'Android',
        osVersion: '12',
      },
    },
    {
      ua: YT_IOS_UA,
      client: {
        clientName: 'IOS',
        clientVersion: '20.10.4',
        deviceMake: 'Apple',
        deviceModel: 'iPhone16,2',
        osName: 'iPhone',
        osVersion: '18.3.2',
      },
    },
  ];

  for (const entry of clients) {
    const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': entry.ua },
      body: JSON.stringify({ videoId, context: { client: entry.client } }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) continue;
    const data = (await res.json()) as {
      playabilityStatus?: { status?: string };
      streamingData?: {
        formats?: Array<{ url?: string; height?: number }>;
        adaptiveFormats?: Array<{ url?: string; mimeType?: string; height?: number }>;
      };
    };
    if (data.playabilityStatus?.status !== 'OK') continue;

    const muxed = (data.streamingData?.formats || []).filter((f) => Boolean(f.url));
    muxed.sort((a, b) => (b.height || 0) - (a.height || 0));
    if (muxed[0]?.url) {
      return { url: muxed[0].url, userAgent: entry.ua };
    }

    const adaptiveMp4 = (data.streamingData?.adaptiveFormats || []).filter(
      (f) => f.url && (f.mimeType || '').toLowerCase().startsWith('video/mp4') && (f.height || 0) <= 1080
    );
    adaptiveMp4.sort((a, b) => (b.height || 0) - (a.height || 0));
    if (adaptiveMp4[0]?.url) {
      return { url: adaptiveMp4[0].url, userAgent: entry.ua };
    }
  }

  throw new Error('NO_UPSTREAM_SOURCE');
}

interface BlockData {
  buffer: ArrayBuffer;
  totalSize: number;
  blockStart: number;
  blockEnd: number;
}

const inFlightBlocks = new Map<string, Promise<BlockData>>();
const cooldownUntil = new Map<string, number>();
const knownTotalSizes = new Map<string, number>();

const BASE_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range, Accept',
  'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges, Content-Type',
};

function jsonError(message: string, status: number, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...BASE_CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function getEdgeCache(): Cache | null {
  try {
    if (typeof caches !== 'undefined' && 'default' in caches) {
      return (caches as unknown as { default: Cache }).default;
    }
  } catch {
    // Local Node dev has no Cloudflare Cache API
  }
  return null;
}

function parseContentRangeTotal(contentRange: string | null): number | null {
  if (!contentRange) return null;
  const match = contentRange.match(/bytes\s+\d+-\d+\/(\d+)/i);
  if (!match?.[1]) return null;
  const total = Number(match[1]);
  return Number.isFinite(total) && total > 0 ? total : null;
}

function parseRangeHeader(rangeHeader: string | null): { start: number; end: number | null } {
  if (!rangeHeader) {
    return { start: 0, end: null };
  }
  const match = rangeHeader.match(/bytes=(\d+)-(\d*)/i);
  if (!match) {
    return { start: 0, end: null };
  }
  const start = Number(match[1]);
  const end = match[2] ? Number(match[2]) : null;
  return {
    start: Number.isFinite(start) && start >= 0 ? start : 0,
    end: end !== null && Number.isFinite(end) && end >= start ? end : null,
  };
}

/**
 * Serves directly from Cloudflare R2 Bucket binding if configured and object exists.
 */
async function tryServeFromR2Binding(
  request: Request,
  slug: string,
  source: VaultMediaSource,
  env?: MediaEnv
): Promise<Response | null> {
  if (!env?.MEDIA_BUCKET || !source.r2Key) {
    return null;
  }

  const rangeHeader = request.headers.get('Range');
  if (request.method === 'HEAD') {
    const headObj = await env.MEDIA_BUCKET.head(source.r2Key);
    if (!headObj) return null;
    return new Response(null, {
      status: 200,
      headers: {
        ...BASE_CORS_HEADERS,
        'Content-Type': getBrowserContentType(source),
        'Content-Disposition': `inline; filename="${slug}.${source.ext}"`,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(headObj.size),
        'Cache-Control': `public, max-age=${BROWSER_CACHE_TTL_SECONDS}`,
        'X-Edge-Node': 'lumina-r2',
      },
    });
  }

  if (rangeHeader) {
    const { start, end } = parseRangeHeader(rangeHeader);
    const headObj = await env.MEDIA_BUCKET.head(source.r2Key);
    if (!headObj) return null;

    if (start >= headObj.size) {
      return new Response(null, {
        status: 416,
        headers: {
          'Content-Range': `bytes */${headObj.size}`,
          ...BASE_CORS_HEADERS,
        },
      });
    }

    const actualEnd = end !== null ? Math.min(end, headObj.size - 1) : Math.min(start + BLOCK_SIZE - 1, headObj.size - 1);
    const length = actualEnd - start + 1;
    const obj = await env.MEDIA_BUCKET.get(source.r2Key, {
      range: { offset: start, length },
    });
    if (!obj) return null;

    return new Response(obj.body, {
      status: 206,
      headers: {
        ...BASE_CORS_HEADERS,
        'Content-Type': getBrowserContentType(source),
        'Content-Disposition': `inline; filename="${slug}.${source.ext}"`,
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${start}-${actualEnd}/${headObj.size}`,
        'Content-Length': String(length),
        'Cache-Control': `public, max-age=${BROWSER_CACHE_TTL_SECONDS}`,
        'X-Edge-Node': 'lumina-r2',
      },
    });
  }

  const fullObj = await env.MEDIA_BUCKET.get(source.r2Key);
  if (!fullObj) return null;

  return new Response(fullObj.body, {
    status: 200,
    headers: {
      ...BASE_CORS_HEADERS,
      'Content-Type': getBrowserContentType(source),
      'Content-Disposition': `inline; filename="${slug}.${source.ext}"`,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(fullObj.size),
      'Cache-Control': `public, max-age=${BROWSER_CACHE_TTL_SECONDS}`,
      'X-Edge-Node': 'lumina-r2',
    },
  });
}

async function fetchUpstreamBlock(
  slug: string,
  source: VaultMediaSource,
  blockStart: number,
  blockEnd: number
): Promise<BlockData> {
  const blockedUntil = cooldownUntil.get(slug) || 0;
  if (Date.now() < blockedUntil) {
    throw new Error('UPSTREAM_COOLDOWN');
  }

  // Prefer explicit R2 URL, then YouTube InnerTube muxed MP4, then private sourceId
  let upstreamUrl = '';
  let upstreamUa = UPSTREAM_USER_AGENT;

  if (source.r2Url?.trim()) {
    upstreamUrl = source.r2Url.trim();
  } else if (source.youtubeId?.trim()) {
    const yt = await resolveYouTubeMuxedStream(source.youtubeId.trim());
    upstreamUrl = yt.url;
    upstreamUa = yt.userAgent;
  } else if (source.sourceId) {
    upstreamUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
      source.sourceId
    )}&export=download&confirm=t`;
  }

  const knownTotal = knownTotalSizes.get(slug);
  const clampedEnd =
    knownTotal && knownTotal > 0 ? Math.min(blockEnd, knownTotal - 1) : blockEnd;
  const reqHeaders = new Headers({
    'User-Agent': upstreamUa,
    Accept: '*/*',
    Range: `bytes=${blockStart}-${Math.max(blockStart, clampedEnd)}`,
  });

  if (!upstreamUrl) {
    throw new Error('NO_UPSTREAM_SOURCE');
  }

  let upstream = await fetch(upstreamUrl, {
    method: 'GET',
    headers: reqHeaders,
    redirect: 'follow',
    signal: AbortSignal.timeout(15000),
  });

  const upstreamType = (upstream.headers.get('content-type') || '').toLowerCase();
  if (upstreamType.includes('text/html')) {
    const html = await upstream.text();
    const actionMatch = html.match(/action="([^"]+)"/i);
    const hiddenInputs = [
      ...html.matchAll(/<input[^>]+type="hidden"[^>]+name="([^"]+)"[^>]+value="([^"]*)"/gi),
    ];

    if (actionMatch?.[1] && hiddenInputs.length > 0) {
      const confirmUrl = new URL(actionMatch[1].replace(/&amp;/g, '&'));
      for (const [, name, value] of hiddenInputs) {
        confirmUrl.searchParams.set(name, value);
      }
      upstream = await fetch(confirmUrl.toString(), {
        method: 'GET',
        headers: reqHeaders,
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
      });
    } else {
      cooldownUntil.set(slug, Date.now() + COOLDOWN_MS);
      throw new Error('UPSTREAM_RATE_LIMITED');
    }
  }

  if (upstream.status === 403 || upstream.status === 429) {
    await upstream.body?.cancel().catch(() => {});
    cooldownUntil.set(slug, Date.now() + COOLDOWN_MS);
    throw new Error('UPSTREAM_RATE_LIMITED');
  }

  if (!upstream.ok && upstream.status !== 206) {
    await upstream.body?.cancel().catch(() => {});
    throw new Error(`UPSTREAM_STATUS_${upstream.status}`);
  }

  const buffer = await upstream.arrayBuffer();
  const parsedTotal = parseContentRangeTotal(upstream.headers.get('content-range'));
  if (parsedTotal && parsedTotal > 0) {
    knownTotalSizes.set(slug, parsedTotal);
  }
  const totalSize = parsedTotal ?? blockStart + buffer.byteLength;
  const actualEnd = Math.min(blockStart + buffer.byteLength - 1, totalSize - 1);

  return {
    buffer,
    totalSize,
    blockStart,
    blockEnd: actualEnd,
  };
}

async function getOrFetchBlock(
  slug: string,
  source: VaultMediaSource,
  blockIndex: number
): Promise<BlockData> {
  const blockStart = blockIndex * BLOCK_SIZE;
  const blockEnd = blockStart + BLOCK_SIZE - 1;
  const cacheUrl = `https://lumina-edge-cache.internal/v4/${encodeURIComponent(slug)}/b/${blockIndex}`;
  const cacheKey = new Request(cacheUrl, { method: 'GET' });
  const edgeCache = getEdgeCache();

  if (edgeCache) {
    const cached = await edgeCache.match(cacheKey);
    if (cached) {
      const totalHeader = Number(cached.headers.get('X-Total-Size'));
      const buffer = await cached.arrayBuffer();
      const totalSize =
        Number.isFinite(totalHeader) && totalHeader > 0
          ? totalHeader
          : blockStart + buffer.byteLength;
      return {
        buffer,
        totalSize,
        blockStart,
        blockEnd: blockStart + buffer.byteLength - 1,
      };
    }
  }

  const flightKey = `${slug}:${blockIndex}`;
  const existingFlight = inFlightBlocks.get(flightKey);
  if (existingFlight) {
    return existingFlight;
  }

  const promise = (async () => {
    const data = await fetchUpstreamBlock(slug, source, blockStart, blockEnd);

    if (edgeCache && data.buffer.byteLength > 0) {
      const cacheResponse = new Response(data.buffer.slice(0), {
        status: 200,
        headers: {
          'Content-Type': source.mimeType,
          'Content-Length': String(data.buffer.byteLength),
          'Cache-Control': `public, max-age=${EDGE_CACHE_TTL_SECONDS}, immutable`,
          'X-Total-Size': String(data.totalSize),
        },
      });
      await edgeCache.put(cacheKey, cacheResponse).catch(() => {});
    }

    return data;
  })().finally(() => {
    inFlightBlocks.delete(flightKey);
  });

  inFlightBlocks.set(flightKey, promise);
  return promise;
}

async function handleMediaStream(
  request: Request,
  slug: string,
  env?: MediaEnv
): Promise<Response> {
  const source = MEDIA_VAULT[slug];
  if (!source) {
    return jsonError('Media not found', 404);
  }

  try {
    // 1. Prioritize native Cloudflare R2 binding if attached & object uploaded
    const r2Response = await tryServeFromR2Binding(request, slug, source, env);
    if (r2Response) {
      return r2Response;
    }

    // 2. Fallback / Hybrid edge-cached block streaming (R2 public URL or private Drive source)
    const hasRangeHeader = request.headers.has('Range');
    const { start, end: requestedEnd } = parseRangeHeader(request.headers.get('Range'));
    const blockIndex = Math.floor(start / BLOCK_SIZE);

    const block = await getOrFetchBlock(slug, source, blockIndex);

    if (start >= block.totalSize) {
      return new Response(null, {
        status: 416,
        headers: {
          'Content-Range': `bytes */${block.totalSize}`,
          ...BASE_CORS_HEADERS,
        },
      });
    }

    const sliceStart = start - block.blockStart;
    const maxEndInBlock = block.blockEnd;
    const targetEnd =
      requestedEnd !== null ? Math.min(requestedEnd, maxEndInBlock) : maxEndInBlock;
    const sliceEndExclusive = targetEnd - block.blockStart + 1;

    const payloadLength = Math.max(0, sliceEndExclusive - sliceStart);
    const outHeaders = new Headers({
      ...BASE_CORS_HEADERS,
      'Content-Type': getBrowserContentType(source),
      'Content-Disposition': `inline; filename="${slug}.${source.ext}"`,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(payloadLength),
      'Cache-Control': `public, max-age=${BROWSER_CACHE_TTL_SECONDS}`,
      ETag: `"${slug}-v4-${start}-${targetEnd}"`,
      'X-Edge-Node': 'lumina-media',
    });

    const isFullSingleFileWithoutRange =
      !hasRangeHeader && start === 0 && targetEnd === block.totalSize - 1;

    if (!isFullSingleFileWithoutRange) {
      outHeaders.set('Content-Range', `bytes ${start}-${targetEnd}/${block.totalSize}`);
    }

    if (request.method === 'HEAD') {
      return new Response(null, {
        status: isFullSingleFileWithoutRange ? 200 : 206,
        headers: outHeaders,
      });
    }

    const bodySlice =
      sliceStart === 0 && sliceEndExclusive === block.buffer.byteLength
        ? block.buffer
        : block.buffer.slice(sliceStart, sliceEndExclusive);

    return new Response(bodySlice, {
      status: isFullSingleFileWithoutRange ? 200 : 206,
      headers: outHeaders,
    });
  } catch (err) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'UPSTREAM_COOLDOWN' || code === 'UPSTREAM_RATE_LIMITED') {
      return jsonError('Media edge is cooling down. Please retry shortly.', 503, {
        'Retry-After': '30',
      });
    }
    return jsonError('Media stream temporarily busy. Please retry.', 503);
  }
}

export async function handleApiRequest(request: Request, env?: MediaEnv): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (!path.startsWith('/api/')) {
    return null;
  }

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: BASE_CORS_HEADERS });
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return jsonError('Method not allowed', 405);
  }

  const mediaMatch = path.match(/^\/api\/v\/([a-z0-9-]+)$/);
  if (mediaMatch?.[1]) {
    return handleMediaStream(request, mediaMatch[1], env);
  }

  return jsonError('Not found', 404);
}
