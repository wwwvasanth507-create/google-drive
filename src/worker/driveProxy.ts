import {
  cleanDriveFilename,
  formatBytes,
  isValidDriveId,
  type DriveVideoMeta,
} from '../shared/drive';

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Range, Content-Type, Accept',
  'Access-Control-Expose-Headers':
    'Content-Range, Content-Length, Accept-Ranges, Content-Type',
};

function jsonResponse(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function inferVideoMimeType(upstreamType: string | null, filename: string): string {
  const normalized = (upstreamType || '').split(';')[0].trim().toLowerCase();
  if (normalized.startsWith('video/') || normalized.startsWith('audio/')) {
    return normalized;
  }

  const lowerName = filename.toLowerCase();
  if (lowerName.endsWith('.webm')) return 'video/webm';
  if (lowerName.endsWith('.mkv')) return 'video/x-matroska';
  if (lowerName.endsWith('.mov')) return 'video/quicktime';
  if (lowerName.endsWith('.m4v')) return 'video/x-m4v';
  if (lowerName.endsWith('.avi')) return 'video/x-msvideo';
  return 'video/mp4';
}

function parseFilenameFromDisposition(disposition: string | null): string | null {
  if (!disposition) return null;
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch {
      return utf8Match[1];
    }
  }
  const plainMatch = disposition.match(/filename="([^"]+)"/i) || disposition.match(/filename=([^;]+)/i);
  return plainMatch?.[1]?.trim() || null;
}

function parseTotalSizeFromHeaders(headers: Headers): number | null {
  const contentRange = headers.get('content-range');
  if (contentRange) {
    const totalMatch = contentRange.match(/\/(\d+)$/);
    if (totalMatch?.[1]) {
      const parsed = Number(totalMatch[1]);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  const contentLength = headers.get('content-length');
  if (contentLength) {
    const parsed = Number(contentLength);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

/**
 * Resolves Google Drive's direct download stream, automatically handling
 * virus-scan confirmation HTML pages for large files (>100MB).
 */
async function fetchDriveStream(
  fileId: string,
  rangeHeader: string | null,
  method: 'GET' | 'HEAD' = 'GET'
): Promise<Response> {
  const baseUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
    fileId
  )}&export=download&confirm=t`;

  const reqHeaders = new Headers({
    'User-Agent': USER_AGENT,
    Accept: '*/*',
  });
  if (rangeHeader) {
    reqHeaders.set('Range', rangeHeader);
  }

  let upstream = await fetch(baseUrl, {
    method: method === 'HEAD' ? 'GET' : method,
    headers: reqHeaders,
    redirect: 'follow',
  });

  const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html')) {
    const html = await upstream.text();
    const actionMatch = html.match(/action="([^"]+)"/i);
    const hiddenInputs = [...html.matchAll(/<input[^>]+type="hidden"[^>]+name="([^"]+)"[^>]+value="([^"]*)"/gi)];

    if (actionMatch?.[1] && hiddenInputs.length > 0) {
      const confirmUrl = new URL(actionMatch[1].replace(/&amp;/g, '&'));
      for (const [, name, value] of hiddenInputs) {
        confirmUrl.searchParams.set(name, value);
      }
      upstream = await fetch(confirmUrl.toString(), {
        method: method === 'HEAD' ? 'GET' : method,
        headers: reqHeaders,
        redirect: 'follow',
      });
    } else {
      // Re-return a readable error marker if Drive returned HTML (private/quota exceeded)
      return new Response(html, {
        status: 422,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }
  }

  return upstream;
}

async function handleStream(request: Request, fileId: string): Promise<Response> {
  if (!isValidDriveId(fileId)) {
    return jsonResponse({ error: 'Invalid Google Drive file ID' }, 400);
  }

  const method = request.method === 'HEAD' ? 'HEAD' : 'GET';
  const rangeHeader = request.headers.get('Range');

  const upstream = await fetchDriveStream(fileId, rangeHeader, method);
  const upstreamType = (upstream.headers.get('content-type') || '').toLowerCase();

  if (upstream.status === 422 || upstreamType.includes('text/html')) {
    return jsonResponse(
      {
        error:
          'Google Drive returned a web page instead of a media stream. Ensure the file sharing is set to "Anyone with the link" or use Drive Embed fallback.',
      },
      422
    );
  }

  if (!upstream.ok && upstream.status !== 206) {
    return jsonResponse(
      { error: `Upstream Google Drive error (${upstream.status})` },
      upstream.status >= 400 ? upstream.status : 502
    );
  }

  const filename =
    parseFilenameFromDisposition(upstream.headers.get('content-disposition')) || `${fileId}.mp4`;
  const mimeType = inferVideoMimeType(upstream.headers.get('content-type'), filename);

  const outHeaders = new Headers(CORS_HEADERS);
  outHeaders.set('Content-Type', mimeType);
  outHeaders.set('Content-Disposition', 'inline');
  outHeaders.set('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes');
  outHeaders.set('Cache-Control', 'public, max-age=3600');

  const contentRange = upstream.headers.get('content-range');
  if (contentRange) {
    outHeaders.set('Content-Range', contentRange);
  }

  const contentLength = upstream.headers.get('content-length');
  if (contentLength) {
    outHeaders.set('Content-Length', contentLength);
  }

  if (method === 'HEAD') {
    await upstream.body?.cancel().catch(() => {});
    return new Response(null, {
      status: upstream.status,
      headers: outHeaders,
    });
  }

  return new Response(upstream.body, {
    status: upstream.status,
    headers: outHeaders,
  });
}

async function handleMeta(fileId: string): Promise<Response> {
  if (!isValidDriveId(fileId)) {
    return jsonResponse({ error: 'Invalid Google Drive file ID' }, 400);
  }

  const [streamProbeResult, viewPageResult] = await Promise.allSettled([
    fetchDriveStream(fileId, 'bytes=0-0', 'GET'),
    fetch(`https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`, {
      headers: { 'User-Agent': USER_AGENT },
    }),
  ]);

  let rawFilename = '';
  let mimeType = 'video/mp4';
  let sizeBytes: number | null = null;
  let streamable = false;

  if (streamProbeResult.status === 'fulfilled') {
    const probe = streamProbeResult.value;
    const probeType = (probe.headers.get('content-type') || '').toLowerCase();
    await probe.body?.cancel().catch(() => {});

    if ((probe.ok || probe.status === 206) && !probeType.includes('text/html')) {
      streamable = true;
      rawFilename =
        parseFilenameFromDisposition(probe.headers.get('content-disposition')) || '';
      mimeType = inferVideoMimeType(probeType, rawFilename || `${fileId}.mp4`);
      sizeBytes = parseTotalSizeFromHeaders(probe.headers);
    }
  }

  if (!rawFilename && viewPageResult.status === 'fulfilled' && viewPageResult.value.ok) {
    const html = await viewPageResult.value.text();
    const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
    if (titleMatch?.[1]) {
      rawFilename = titleMatch[1].replace(/\s*-\s*Google Drive$/i, '').trim();
    }
  }

  if (!rawFilename) {
    rawFilename = `Drive Video (${fileId.slice(0, 8)})`;
  }

  const meta: DriveVideoMeta = {
    id: fileId,
    title: cleanDriveFilename(rawFilename),
    rawFilename,
    mimeType,
    sizeBytes,
    sizeFormatted: formatBytes(sizeBytes),
    streamable,
    streamUrl: `/api/stream/${encodeURIComponent(fileId)}`,
    thumbUrl: `/api/thumb/${encodeURIComponent(fileId)}`,
    previewUrl: `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview`,
    driveUrl: `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view?usp=sharing`,
  };

  return jsonResponse(meta, 200, {
    'Cache-Control': 'public, max-age=300',
  });
}

async function handleThumb(fileId: string): Promise<Response> {
  if (!isValidDriveId(fileId)) {
    return jsonResponse({ error: 'Invalid Google Drive file ID' }, 400);
  }

  const thumbUrl = `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w1280`;
  const upstream = await fetch(thumbUrl, {
    headers: { 'User-Agent': USER_AGENT },
    redirect: 'follow',
  });

  if (upstream.ok && (upstream.headers.get('content-type') || '').startsWith('image/')) {
    return new Response(upstream.body, {
      status: 200,
      headers: {
        'Content-Type': upstream.headers.get('content-type') || 'image/jpeg',
        'Cache-Control': 'public, max-age=86400',
        ...CORS_HEADERS,
      },
    });
  }

  // Sleek SVG cinema poster fallback if thumbnail is unavailable
  const fallbackSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#14141c"/>
        <stop offset="55%" stop-color="#220b10"/>
        <stop offset="100%" stop-color="#09090d"/>
      </linearGradient>
    </defs>
    <rect width="1280" height="720" fill="url(#bg)"/>
    <circle cx="640" cy="360" r="78" fill="#e50914" fill-opacity="0.9"/>
    <polygon points="620,322 686,360 620,398" fill="#ffffff"/>
  </svg>`;

  return new Response(fallbackSvg, {
    status: 200,
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
      ...CORS_HEADERS,
    },
  });
}

export async function handleApiRequest(request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (!path.startsWith('/api/')) {
    return null;
  }

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (path === '/api/health') {
    return jsonResponse({ ok: true, service: 'cinedrive-worker', timestamp: Date.now() });
  }

  const streamMatch = path.match(/^\/api\/stream\/([^/]+)$/);
  if (streamMatch?.[1]) {
    return handleStream(request, decodeURIComponent(streamMatch[1]));
  }

  const metaMatch = path.match(/^\/api\/meta\/([^/]+)$/);
  if (metaMatch?.[1]) {
    return handleMeta(decodeURIComponent(metaMatch[1]));
  }

  const thumbMatch = path.match(/^\/api\/thumb\/([^/]+)$/);
  if (thumbMatch?.[1]) {
    return handleThumb(decodeURIComponent(thumbMatch[1]));
  }

  return jsonResponse({ error: 'API route not found' }, 404);
}
