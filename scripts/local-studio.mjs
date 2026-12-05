#!/usr/bin/env node
/**
 * LUMINA Local Media Studio (Runs ONLY on your local PC: http://127.0.0.1:4177)
 * Paste YouTube / Google Drive / Cloudflare R2 links -> extracts details & thumbnails ->
 * generates ready copy-paste JSON snippets with exact file paths & paste instructions
 * (or writes directly to repo files cleanly with one click).
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { exec } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const CATALOG_PATH = path.join(ROOT_DIR, 'public', 'data', 'catalog.json');
const VAULT_PATH = path.join(ROOT_DIR, 'src', 'worker', 'vault.json');
const POSTERS_DIR = path.join(ROOT_DIR, 'public', 'posters');
const ANDROID_ASSETS_DIR = path.join(ROOT_DIR, 'android', 'app', 'src', 'main', 'assets');

const PORT = 4177;
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36';
const YT_ANDROID_UA = 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip';

function slugify(text) {
  return (
    String(text || '')
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || `media-${Date.now()}`
  );
}

function formatDuration(totalSeconds) {
  const secs = Math.max(0, Math.round(Number(totalSeconds) || 0));
  if (!secs) return 'HD Stream';
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return s > 0 && m < 15 ? `${m}m ${s}s` : `${m}m`;
  return `${s}s`;
}

function formatSize(bytes) {
  const b = Number(bytes) || 0;
  if (b <= 0) return 'HD Stream';
  if (b < 1024 * 1024) return `${Math.max(1, Math.round(b / 1024))} KB`;
  const mb = b / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${mb.toFixed(1)} MB`;
}

function extractYouTubeId(raw) {
  const s = String(raw || '').trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
  const m = s.match(
    /(?:youtube\.com\/watch\?(?:.*&)?v=|youtu\.be\/|youtube\.com\/shorts\/|youtube\.com\/live\/|youtube\.com\/embed\/)([a-zA-Z0-9_-]{11})/i
  );
  return m?.[1] || null;
}

function extractDriveId(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/(?:\/file\/d\/|\/d\/|[?&]id=)([a-zA-Z0-9_-]{15,120})/);
  if (m?.[1]) return m[1];
  if (/^[a-zA-Z0-9_-]{20,120}$/.test(s) && !s.includes('http')) return s;
  return null;
}

function detectSourceKind(raw) {
  const s = String(raw || '').trim();
  if (extractYouTubeId(s) && (s.includes('youtu') || /^[a-zA-Z0-9_-]{11}$/.test(s))) {
    return 'youtube';
  }
  if (extractDriveId(s)) return 'drive';
  if (/^https?:\/\//i.test(s)) return 'r2';
  return 'r2-key';
}

function bumpCatalogVersion(prevVersion) {
  const now = new Date();
  const prefix = `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}.${String(
    now.getDate()
  ).padStart(2, '0')}`;
  const parts = String(prevVersion || '').split('.');
  const prevPrefix = parts.slice(0, 3).join('.');
  const prevSeq = Number(parts[3] || 0);
  const nextSeq = prevPrefix === prefix && Number.isFinite(prevSeq) ? prevSeq + 1 : 1;
  return `${prefix}.${nextSeq}`;
}

async function fetchYouTubeMeta(videoId) {
  let title = '';
  let author = 'LUMINA Cinema';
  let description = '';
  let durationSec = 0;
  let keywords = [];
  let year = String(new Date().getFullYear());
  let thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

  try {
    const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': YT_ANDROID_UA },
      body: JSON.stringify({
        videoId,
        context: {
          client: {
            clientName: 'ANDROID',
            clientVersion: '20.10.38',
            androidSdkVersion: 34,
            osName: 'Android',
            osVersion: '14',
          },
        },
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) {
      const data = await res.json();
      const vd = data?.videoDetails || {};
      title = vd.title || '';
      author = vd.author || author;
      durationSec = Number(vd.lengthSeconds || 0);
      keywords = Array.isArray(vd.keywords) ? vd.keywords.slice(0, 5) : [];
      const rawDesc = String(vd.shortDescription || '')
        .replace(/https?:\/\/\S+/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
      description = rawDesc ? rawDesc.slice(0, 180) + (rawDesc.length > 180 ? '...' : '') : '';
      const muxed = (data?.streamingData?.formats || []).find((f) => Boolean(f.url));
      if (muxed?.url) {
        const r = await fetch(muxed.url, {
          headers: { 'User-Agent': YT_ANDROID_UA, Range: 'bytes=0-1' },
          signal: AbortSignal.timeout(5000),
        });
        const cr = r.headers.get('content-range') || '';
        await r.body?.cancel().catch(() => {});
        const m = cr.match(/\/(\d+)/);
        if (m?.[1]) keywords._muxSize = formatSize(Number(m[1]));
      }
    }
  } catch {
    // Fallback below
  }

  try {
    const maxThumb = `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`;
    const head = await fetch(maxThumb, { method: 'HEAD', signal: AbortSignal.timeout(4000) });
    if (head.ok) thumbnailUrl = maxThumb;
  } catch {
    // Keep hqdefault
  }

  return {
    title: title || `Video ${videoId}`,
    author,
    description: description || `${title || 'Video'} in LUMINA Cinema.`,
    durationLabel: formatDuration(durationSec),
    durationSec,
    sizeLabel: keywords._muxSize || 'HD Stream',
    quality: 'HD Stream',
    year,
    tags: Array.isArray(keywords) && keywords.length > 0 ? keywords : ['Music Video', 'HD', year],
    thumbnailUrl,
  };
}

async function probeDriveMeta(sourceId) {
  const url = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
    sourceId
  )}&export=download&confirm=t`;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': BROWSER_UA, Range: 'bytes=0-32767' },
      redirect: 'follow',
      signal: AbortSignal.timeout(10000),
    });
    const cr = res.headers.get('content-range') || '';
    const m = cr.match(/\/(\d+)/);
    const total = m?.[1] ? Number(m[1]) : Number(res.headers.get('content-length') || 0);
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    const buf = Buffer.from(await res.arrayBuffer());
    const text = buf.toString('latin1');
    const isMkv =
      (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) ||
      ct.includes('matroska') ||
      text.includes('matroska');
    const hasHevc = text.includes('V_MPEGH/ISO/HEVC');
    return isMkv
      ? {
          mimeType: 'video/x-matroska',
          ext: 'mkv',
          sizeLabel: formatSize(total),
          quality: hasHevc ? '1080p HEVC' : 'HD MKV',
          formatNote: hasHevc
            ? 'MKV HEVC • Best in Chrome / Edge / Android App'
            : 'MKV • Best in Chrome / Edge / Android App',
        }
      : {
          mimeType: ct.startsWith('video/') ? ct : 'video/mp4',
          ext: 'mp4',
          sizeLabel: formatSize(total),
          quality: '1080p MP4',
        };
  } catch {
    return { mimeType: 'video/mp4', ext: 'mp4', sizeLabel: 'HD Stream', quality: '1080p MP4' };
  }
}

async function probeR2Meta(r2Url) {
  try {
    const res = await fetch(r2Url, { method: 'HEAD', signal: AbortSignal.timeout(7000) });
    const ct = (res.headers.get('content-type') || 'video/mp4').toLowerCase();
    const len = Number(res.headers.get('content-length') || 0);
    await res.body?.cancel().catch(() => {});
    const isMkv = r2Url.toLowerCase().endsWith('.mkv') || ct.includes('matroska');
    return {
      mimeType: isMkv ? 'video/x-matroska' : 'video/mp4',
      ext: isMkv ? 'mkv' : 'mp4',
      sizeLabel: formatSize(len),
      quality: isMkv ? 'HD MKV' : '1080p R2',
    };
  } catch {
    return { mimeType: 'video/mp4', ext: 'mp4', sizeLabel: 'R2 Stream', quality: '1080p R2' };
  }
}

function normalizeExternalPosterUrl(rawInput) {
  const clean = String(rawInput || '').trim();
  if (!clean) return '';
  if (clean.includes('drive.google.com')) {
    const driveId = extractDriveId(clean);
    if (driveId) return `https://lh3.googleusercontent.com/d/${driveId}=w1000`;
  }
  return clean;
}

async function buildPayload(body) {
  const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
  const nextVersion = bumpCatalogVersion(catalog.version);
  const mode = body.mode === 'series' ? 'series' : 'single';
  const externalPosterOnly = body.posterStorage !== 'repo';
  const links = String(body.links || '')
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (links.length === 0) throw new Error('Please paste at least one video link or R2 key.');

  const category = String(body.category || (mode === 'series' ? 'Anime Series' : 'Movies'));
  const year = String(body.year || new Date().getFullYear());
  const customPoster = normalizeExternalPosterUrl(body.poster || '');
  const customTitle = String(body.title || '').trim();
  const customSubtitle = String(body.subtitle || '').trim();

  const items = [];
  const vaultEntries = {};
  let previewThumbUrl = '';
  let suggestedPosterFile = '';

  if (mode === 'single') {
    const link = links[0];
    const kind = detectSourceKind(link);
    let meta = {};
    if (kind === 'youtube') {
      meta = await fetchYouTubeMeta(extractYouTubeId(link));
      previewThumbUrl = customPoster || meta.thumbnailUrl;
    } else if (kind === 'drive') {
      meta = await probeDriveMeta(extractDriveId(link));
      previewThumbUrl = customPoster;
    } else if (kind === 'r2') {
      meta = await probeR2Meta(link);
      previewThumbUrl = customPoster;
    } else {
      const isMkv = link.toLowerCase().endsWith('.mkv');
      meta = { mimeType: isMkv ? 'video/x-matroska' : 'video/mp4', ext: isMkv ? 'mkv' : 'mp4', sizeLabel: 'R2 Bucket', quality: '1080p R2' };
      previewThumbUrl = customPoster;
    }

    const title = customTitle || meta.title || 'New Title';
    const slug = slugify(body.slug || title);
    suggestedPosterFile = `${slug}.jpg`;
    const posterPath = customPoster.startsWith('/posters/')
      ? customPoster
      : externalPosterOnly && previewThumbUrl
      ? previewThumbUrl
      : `/posters/${suggestedPosterFile}`;

    items.push({
      slug,
      title,
      subtitle: customSubtitle || (kind === 'youtube' ? `${meta.author} • Official Feature` : `${year} • HD Stream`),
      description: meta.description || `${title} in LUMINA Cinema.`,
      category,
      badge: kind === 'youtube' ? 'HD VIDEO' : 'HD STREAM',
      year: meta.year || year,
      durationLabel: meta.durationLabel || 'HD Stream',
      quality: meta.quality || 'HD Stream',
      sizeLabel: meta.sizeLabel || 'HD Stream',
      ...(meta.formatNote ? { formatNote: meta.formatNote } : {}),
      poster: posterPath,
      banner: posterPath,
      directUrl: Boolean(body.directR2) && kind === 'r2' ? link : '',
      tags: meta.tags || [category, year],
      chapters: [
        { label: 'Opening', timeSeconds: 0, description: 'Opening sequence', tint: '#2563eb' },
        { label: 'Highlight', timeSeconds: 60, description: 'Core showcase', tint: '#7c3aed' },
      ],
    });

    vaultEntries[slug] =
      kind === 'youtube'
        ? { r2Key: `${slug}.mp4`, r2Url: '', youtubeId: extractYouTubeId(link), sourceId: '', mimeType: 'video/mp4', ext: 'mp4' }
        : kind === 'drive'
        ? { r2Key: `${slug}.${meta.ext}`, r2Url: '', sourceId: extractDriveId(link), mimeType: meta.mimeType, ext: meta.ext }
        : kind === 'r2'
        ? { r2Key: `${slug}.${meta.ext}`, r2Url: link, sourceId: '', mimeType: meta.mimeType, ext: meta.ext }
        : { r2Key: link, r2Url: '', sourceId: '', mimeType: meta.mimeType, ext: meta.ext };
  } else {
    const seriesTitle = customTitle || 'New Series';
    const seriesId = slugify(seriesTitle);
    const season = Math.max(1, Number(body.season || 1));
    const startEp = Math.max(1, Number(body.startEp || 1));
    suggestedPosterFile = `${seriesId}-poster.jpg`;
    previewThumbUrl = customPoster;

    for (let i = 0; i < links.length; i++) {
      const link = links[i];
      const epNum = startEp + i;
      const epPad = String(epNum).padStart(2, '0');
      const slug = `${seriesId}-s${season}-e${epPad}`;
      const kind = detectSourceKind(link);
      const meta =
        kind === 'youtube'
          ? await fetchYouTubeMeta(extractYouTubeId(link))
          : kind === 'drive'
          ? await probeDriveMeta(extractDriveId(link))
          : kind === 'r2'
          ? await probeR2Meta(link)
          : { mimeType: link.endsWith('.mkv') ? 'video/x-matroska' : 'video/mp4', ext: link.endsWith('.mkv') ? 'mkv' : 'mp4', sizeLabel: 'R2 Stream', quality: 'HD Stream' };
      if (!previewThumbUrl && meta.thumbnailUrl) previewThumbUrl = meta.thumbnailUrl;
      const resolvedSeriesPoster = customPoster.startsWith('/posters/')
        ? customPoster
        : externalPosterOnly && previewThumbUrl
        ? previewThumbUrl
        : `/posters/${suggestedPosterFile}`;

      items.push({
        slug,
        title: `${seriesTitle} S${season} Ep ${epPad}`,
        subtitle: `Season ${season} Episode ${epPad} • ${customSubtitle || 'HD Series'}`,
        description: `${seriesTitle} Season ${season} Episode ${epNum}.`,
        category,
        badge: `S${season} • E${epPad}`,
        year,
        durationLabel: meta.durationLabel || '24m',
        quality: meta.quality || 'HD Stream',
        sizeLabel: meta.sizeLabel || 'HD Stream',
        ...(meta.formatNote ? { formatNote: meta.formatNote } : {}),
        poster: resolvedSeriesPoster,
        banner: resolvedSeriesPoster,
        directUrl: Boolean(body.directR2) && kind === 'r2' ? link : '',
        tags: [seriesTitle, category, `Season ${season}`],
        chapters: [
          { label: 'Opening & Recap', timeSeconds: 0, description: 'Opening', tint: '#2563eb' },
          { label: 'Main Story', timeSeconds: 480, description: 'Main plot', tint: '#7c3aed' },
        ],
        seriesId,
        seriesTitle,
        season,
        episode: epNum,
      });

      vaultEntries[slug] =
        kind === 'youtube'
          ? { r2Key: `${slug}.mp4`, r2Url: '', youtubeId: extractYouTubeId(link), sourceId: '', mimeType: 'video/mp4', ext: 'mp4' }
          : kind === 'drive'
          ? { r2Key: `${slug}.${meta.ext}`, r2Url: '', sourceId: extractDriveId(link), mimeType: meta.mimeType, ext: meta.ext }
          : kind === 'r2'
          ? { r2Key: `${slug}.${meta.ext}`, r2Url: link, sourceId: '', mimeType: meta.mimeType, ext: meta.ext }
          : { r2Key: link, r2Url: '', sourceId: '', mimeType: meta.mimeType, ext: meta.ext };
    }
  }

  return {
    nextVersion,
    externalPosterOnly,
    items,
    vaultEntries,
    previewThumbUrl,
    suggestedPosterFile,
    catalogSnippet: items.map((x) => JSON.stringify(x, null, 2)).join(',\n'),
    vaultSnippet: Object.entries(vaultEntries)
      .map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v, null, 2)}`)
      .join(',\n'),
  };
}

async function applyToRepo(payload) {
  const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
  const vault = JSON.parse(fs.readFileSync(VAULT_PATH, 'utf8'));

  if (!payload.externalPosterOnly && payload.previewThumbUrl && /^https?:\/\//i.test(payload.previewThumbUrl) && payload.suggestedPosterFile) {
    try {
      fs.mkdirSync(POSTERS_DIR, { recursive: true });
      const res = await fetch(payload.previewThumbUrl, { signal: AbortSignal.timeout(10000) });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        fs.writeFileSync(path.join(POSTERS_DIR, payload.suggestedPosterFile), buf);
      }
    } catch {
      // Ignore if thumbnail URL is blocked
    }
  }

  for (const item of payload.items) {
    const idx = catalog.items.findIndex((x) => x.slug === item.slug);
    if (idx >= 0) catalog.items[idx] = item;
    else catalog.items.push(item);
  }
  Object.assign(vault, payload.vaultEntries);
  catalog.version = payload.nextVersion;

  fs.writeFileSync(CATALOG_PATH, JSON.stringify(catalog, null, 2) + '\n', 'utf8');
  fs.writeFileSync(VAULT_PATH, JSON.stringify(vault, null, 2) + '\n', 'utf8');
  if (fs.existsSync(ANDROID_ASSETS_DIR)) {
    fs.copyFileSync(CATALOG_PATH, path.join(ANDROID_ASSETS_DIR, 'catalog.json'));
    fs.copyFileSync(VAULT_PATH, path.join(ANDROID_ASSETS_DIR, 'vault.json'));
  }
  return { totalItems: catalog.items.length, version: catalog.version };
}

const STUDIO_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>LUMINA Local Link Extractor & Copy-Paste Studio</title>
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  body { font-family: system-ui, -apple-system, sans-serif; background: #0b1020; color: #f8fafc; margin: 0; padding: 24px; }
  .wrap { max-width: 960px; margin: 0 auto; }
  h1 { margin: 0 0 6px; font-size: 24px; }
  .sub { color: #94a3b8; margin: 0 0 20px; font-size: 14px; }
  .card { background: #131b31; border: 1px solid #243154; border-radius: 16px; padding: 18px; margin-bottom: 16px; }
  label { display: block; font-size: 13px; color: #cbd5e1; margin: 10px 0 6px; font-weight: 600; }
  input, select, textarea { width: 100%; box-sizing: border-box; background: #0b1020; color: #f8fafc; border: 1px solid #334155; border-radius: 10px; padding: 10px 12px; font-size: 14px; }
  .row { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; }
  .btns { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 14px; }
  button { background: #2563eb; color: #fff; border: 0; border-radius: 10px; padding: 10px 16px; font-weight: 700; cursor: pointer; font-size: 14px; }
  button.sec { background: #1e293b; border: 1px solid #334155; }
  button.ok { background: #059669; }
  pre { background: #070b16; border: 1px solid #1e293b; border-radius: 10px; padding: 12px; overflow: auto; max-height: 260px; font-size: 12px; color: #e2e8f0; }
  .where { background: #172554; border-left: 4px solid #3b82f6; padding: 10px 12px; border-radius: 8px; font-size: 13px; margin-bottom: 8px; color: #dbeafe; }
  .thumb { max-width: 240px; border-radius: 12px; margin-top: 8px; border: 1px solid #334155; }
  .hidden { display: none; }
</style>
</head>
<body>
<div class="wrap">
  <h1>LUMINA Local Media Studio</h1>
  <p class="sub">Runs ONLY on your PC (127.0.0.1:${PORT}). Paste YouTube / Google Drive / Cloudflare R2 links to extract thumbnails, details & copy-paste code.</p>

  <div class="card">
    <div class="row">
      <div>
        <label>Content Mode</label>
        <select id="mode">
          <option value="single">Single Video / Song / Movie / Kids</option>
          <option value="series">Anime / Series Season Episodes</option>
        </select>
      </div>
      <div>
        <label>Category</label>
        <select id="category">
          <option>Music Cinema</option>
          <option>Movies</option>
          <option>Comedy</option>
          <option>Anime Series</option>
          <option>Kids</option>
        </select>
      </div>
      <div>
        <label>Poster Storage</label>
        <select id="posterStorage">
          <option value="external">External URL (R2 / Google Drive / CDN — 0 repo bloat)</option>
          <option value="repo">Save locally inside public/posters/</option>
        </select>
      </div>
      <div>
        <label>Year</label>
        <input id="year" value="2026" />
      </div>
    </div>

    <label>Paste YouTube / Google Drive / R2 Link(s) (comma or line separated for series episodes)</label>
    <textarea id="links" rows="3" placeholder="https://youtu.be/... or https://drive.google.com/file/d/.../view or https://cdn.example.com/movie.mp4"></textarea>

    <div class="row">
      <div>
        <label>Title / Series Name (leave blank to auto-fetch from YouTube)</label>
        <input id="title" placeholder="Optional override..." />
      </div>
      <div>
        <label>Subtitle (Artist / Language / Edition)</label>
        <input id="subtitle" placeholder="e.g. Tamil Dub • Official Feature" />
      </div>
      <div>
        <label>Poster / Thumbnail URL (Cloudflare R2 / Google Drive share link / CDN)</label>
        <input id="poster" placeholder="https://r2.domain.com/poster.jpg or https://drive.google.com/file/d/.../view" />
      </div>
    </div>

    <div id="seriesFields" class="row hidden">
      <div><label>Season Number</label><input id="season" type="number" value="1" /></div>
      <div><label>Starting Episode Number</label><input id="startEp" type="number" value="1" /></div>
    </div>

    <div class="btns">
      <button onclick="extractNow()">1. Extract Details & Generate Code</button>
      <button class="ok" id="applyBtn" onclick="applyNow()" disabled>2. Or One-Click Save Directly into Files</button>
    </div>
    <p id="status" class="sub" style="margin-top:10px"></p>
  </div>

  <div class="card">
    <h3 style="margin-top:0">Live Top Banner Manager ("This Week Special" / "Top") — Zero App Rebuild</h3>
    <p class="sub" style="margin-bottom:10px">Choose a custom title and tick ONLY the shows/videos you want in the top carousel. Push <code>public/data/catalog.json</code> to update installed Android apps live.</p>
    <div class="row">
      <div>
        <label>Top Banner Title (e.g. This Week Special, Top, Trending)</label>
        <input id="heroTitleInput" placeholder="This Week Special" />
      </div>
      <div>
        <label>Selected Shows (Hold Ctrl/Cmd to select multiple in Top Carousel)</label>
        <select id="heroSlugsSelect" multiple size="5" style="min-height:110px"></select>
      </div>
    </div>
    <div class="btns">
      <button class="ok" onclick="saveHeroNow()">Save Top Banner Live Config</button>
    </div>
    <p id="heroStatus" class="sub" style="margin-top:8px"></p>
  </div>

  <div class="card">
    <h3 style="margin-top:0">Manage Existing Media: Update Thumbnail by Name & Remove Songs / Videos</h3>
    <p class="sub" style="margin-bottom:10px">Type a song, movie, or anime name to update its R2/Drive thumbnail URL OR delete it cleanly from both <code>catalog.json</code> and <code>vault.json</code>.</p>

    <div class="row">
      <div>
        <label>Filter by Name / Category</label>
        <input id="mgrSearch" placeholder="Type name (e.g. Carol, Varisu, Kannamma, Solo Leveling)..." oninput="renderManagerList()" />
      </div>
      <div>
        <label>Select Song / Video / Series</label>
        <select id="mgrSelect" onchange="onMgrSelectChange()"></select>
      </div>
    </div>

    <div style="display:flex; gap:14px; align-items:flex-start; flex-wrap:wrap; margin-top:12px;">
      <img id="mgrCurrentThumb" class="thumb hidden" style="max-width:190px; margin-top:0;" alt="Current thumbnail" />
      <div style="flex:1; min-width:240px;">
        <div id="mgrItemMeta" class="where" style="margin-bottom:8px;">Select an item above.</div>
        <label style="margin-top:0;">New Thumbnail / Poster URL (Cloudflare R2 / Google Drive / Direct URL)</label>
        <input id="mgrNewThumb" placeholder="https://pub-....r2.dev/posters/name.jpg or https://drive.google.com/..." />
        <label style="display:flex; align-items:center; gap:8px; font-weight:500; margin-top:8px;">
          <input id="mgrApplySeries" type="checkbox" checked style="width:auto;" />
          <span>If part of a Series (e.g. Solo Leveling), update thumbnail for all episodes in that series</span>
        </label>
        <div class="btns" style="margin-top:10px;">
          <button class="ok" onclick="updateThumbByName()">Save Thumbnail for Selected</button>
          <button class="sec hidden" id="mgrYtThumbBtn" onclick="fetchYtThumbForSelected()">Auto-Fetch YouTube HD Thumbnail</button>
          <button style="background:#dc2626;" onclick="removeSelectedMedia()">Delete Selected from Catalog & Vault</button>
        </div>
      </div>
    </div>
    <p id="mgrStatus" class="sub" style="margin-top:10px"></p>

    <label style="margin-top:14px;">Quick Catalog List (Click Delete to Remove Any Song / Video / Episode)</label>
    <div id="mgrQuickList" style="max-height:260px; overflow:auto; border:1px solid #243154; border-radius:12px; padding:8px; background:#0b1020;"></div>
  </div>

  <div id="resultWrap" class="hidden">
    <div class="card">
      <h3>Poster Thumbnail Preview</h3>
      <div class="where"><strong>Poster destination:</strong> <span id="posterWhereText"></span></div>
      <img id="thumbImg" class="thumb hidden" alt="Thumbnail preview" />
    </div>

    <div class="card">
      <h3>Step 1: Paste into <code>public/data/catalog.json</code></h3>
      <div class="where">
        <strong>Where to paste:</strong> Open <code>c:\\github repos\\google-drive\\public\\data\\catalog.json</code> → find <code>"items": [</code> → paste this block inside the array (add a comma <code>,</code> after the previous item) and set <code>"version"</code> to <code>"<span id="verSpan"></span>"</code>.
      </div>
      <div class="btns" style="margin-bottom:8px"><button class="sec" onclick="copyBox('catBox')">Copy catalog.json Code</button></div>
      <pre id="catBox"></pre>
    </div>

    <div class="card">
      <h3>Step 2: Paste into <code>src/worker/vault.json</code></h3>
      <div class="where">
        <strong>Where to paste:</strong> Open <code>c:\\github repos\\google-drive\\src\\worker\\vault.json</code> → paste inside the outer <code>{ ... }</code> before the closing <code>}</code> (with a comma <code>,</code> after the previous entry).
      </div>
      <div class="btns" style="margin-bottom:8px"><button class="sec" onclick="copyBox('vaultBox')">Copy vault.json Code</button></div>
      <pre id="vaultBox"></pre>
    </div>

    <div class="card">
      <h3>Step 3: Push Live (No App Rebuild Needed!)</h3>
      <pre id="gitBox">git add public/data/catalog.json src/worker/vault.json android/app/src/main/assets
git commit -m "Update cinema catalog"
git push origin main</pre>
    </div>
  </div>
</div>
<script>
let lastPayload = null;
document.getElementById('mode').addEventListener('change', (e) => {
  document.getElementById('seriesFields').classList.toggle('hidden', e.target.value !== 'series');
});

async function extractNow() {
  const status = document.getElementById('status');
  status.textContent = 'Extracting metadata & probing stream...';
  const body = {
    mode: document.getElementById('mode').value,
    category: document.getElementById('category').value,
    posterStorage: document.getElementById('posterStorage').value,
    year: document.getElementById('year').value,
    links: document.getElementById('links').value,
    title: document.getElementById('title').value,
    subtitle: document.getElementById('subtitle').value,
    poster: document.getElementById('poster').value,
    season: Number(document.getElementById('season').value || 1),
    startEp: Number(document.getElementById('startEp').value || 1),
  };
  const res = await fetch('/api/extract', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) { status.textContent = 'Error: ' + data.error; return; }
  lastPayload = data;
  document.getElementById('verSpan').textContent = data.nextVersion;
  document.getElementById('posterWhereText').textContent = data.externalPosterOnly
    ? 'Hosted externally at: ' + (data.items[0]?.poster || 'URL') + ' (NOT saved in GitHub repo!)'
    : 'Saved inside repo: public/posters/' + data.suggestedPosterFile;
  document.getElementById('catBox').textContent = data.catalogSnippet;
  document.getElementById('vaultBox').textContent = data.vaultSnippet;
  const img = document.getElementById('thumbImg');
  if (data.previewThumbUrl) { img.src = data.previewThumbUrl; img.classList.remove('hidden'); }
  else { img.classList.add('hidden'); }
  document.getElementById('resultWrap').classList.remove('hidden');
  document.getElementById('applyBtn').disabled = false;
  status.textContent = 'Ready! Copy-paste below OR click "One-Click Save Directly into Files".';
}

async function applyNow() {
  if (!lastPayload) return;
  const status = document.getElementById('status');
  const res = await fetch('/api/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(lastPayload) });
  const data = await res.json();
  status.textContent = res.ok
    ? 'Saved to repo files (version ' + data.version + ', total items ' + data.totalItems + ')! Now run git push origin main.'
    : 'Error: ' + data.error;
  if (res.ok) {
    loadHeroConfig();
    loadCatalogManager();
  }
}

function copyBox(id) {
  navigator.clipboard.writeText(document.getElementById(id).textContent);
}

async function loadHeroConfig() {
  try {
    const res = await fetch('/api/hero');
    if (!res.ok) return;
    const data = await res.json();
    document.getElementById('heroTitleInput').value = data.heroTitle || 'This Week Special';
    const sel = document.getElementById('heroSlugsSelect');
    sel.innerHTML = '';
    const selectedSet = new Set(data.heroSlugs || []);
    for (const s of data.shows || []) {
      const opt = document.createElement('option');
      opt.value = s.id;
      opt.textContent = s.title + ' (' + s.category + ')';
      opt.selected = selectedSet.has(s.id);
      sel.appendChild(opt);
    }
  } catch {}
}

async function saveHeroNow() {
  const heroStatus = document.getElementById('heroStatus');
  const heroTitle = document.getElementById('heroTitleInput').value.trim() || 'This Week Special';
  const sel = document.getElementById('heroSlugsSelect');
  const heroSlugs = Array.from(sel.selectedOptions).map((o) => o.value);
  const res = await fetch('/api/hero', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ heroTitle, heroSlugs }),
  });
  const data = await res.json();
  heroStatus.textContent = res.ok
    ? 'Top Banner saved ("' + data.heroTitle + '", ' + data.heroSlugs.length + ' featured items, v' + data.version + ')! Push catalog.json to go live.'
    : 'Error: ' + data.error;
}

let catalogMgrItems = [];

async function loadCatalogManager() {
  try {
    const res = await fetch('/api/catalog-items');
    if (!res.ok) return;
    const data = await res.json();
    catalogMgrItems = data.items || [];
    renderManagerList();
  } catch {}
}

function getFilteredMgrItems() {
  const q = (document.getElementById('mgrSearch').value || '').trim().toLowerCase();
  if (!q) return catalogMgrItems;
  return catalogMgrItems.filter((it) =>
    (it.title || '').toLowerCase().includes(q) ||
    (it.seriesTitle || '').toLowerCase().includes(q) ||
    (it.category || '').toLowerCase().includes(q) ||
    (it.slug || '').toLowerCase().includes(q)
  );
}

function renderManagerList() {
  const filtered = getFilteredMgrItems();
  const sel = document.getElementById('mgrSelect');
  const prevVal = sel.value;
  sel.innerHTML = '';
  for (const it of filtered) {
    const opt = document.createElement('option');
    opt.value = it.slug;
    opt.textContent = it.title + ' [' + it.category + ']';
    sel.appendChild(opt);
  }
  if (filtered.some((x) => x.slug === prevVal)) {
    sel.value = prevVal;
  }
  onMgrSelectChange();

  const quick = document.getElementById('mgrQuickList');
  quick.innerHTML = '';
  if (filtered.length === 0) {
    quick.innerHTML = '<div style="padding:10px;color:#94a3b8;font-size:13px;">No matching items found.</div>';
    return;
  }
  for (const it of filtered) {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:10px;padding:6px 8px;border-bottom:1px solid #1e293b;';
    const img = document.createElement('img');
    img.src = it.poster || '';
    img.style.cssText = 'width:64px;height:36px;object-fit:cover;border-radius:6px;background:#000;flex-shrink:0;';
    const info = document.createElement('div');
    info.style.cssText = 'flex:1;min-width:0;';
    const t = document.createElement('div');
    t.textContent = it.title;
    t.style.cssText = 'font-weight:700;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
    const sub = document.createElement('div');
    sub.textContent = it.category + ' • ' + it.slug;
    sub.style.cssText = 'font-size:11px;color:#94a3b8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
    info.appendChild(t);
    info.appendChild(sub);

    const pickBtn = document.createElement('button');
    pickBtn.textContent = 'Edit Thumb';
    pickBtn.className = 'sec';
    pickBtn.style.cssText = 'padding:6px 10px;font-size:12px;';
    pickBtn.onclick = () => {
      document.getElementById('mgrSelect').value = it.slug;
      onMgrSelectChange();
    };

    const delBtn = document.createElement('button');
    delBtn.textContent = 'Remove';
    delBtn.style.cssText = 'background:#dc2626;padding:6px 10px;font-size:12px;';
    delBtn.onclick = () => removeItemsBySlugs([it.slug], it.title);

    row.appendChild(img);
    row.appendChild(info);
    row.appendChild(pickBtn);
    row.appendChild(delBtn);
    quick.appendChild(row);
  }
}

function onMgrSelectChange() {
  const slug = document.getElementById('mgrSelect').value;
  const item = catalogMgrItems.find((x) => x.slug === slug);
  const img = document.getElementById('mgrCurrentThumb');
  const meta = document.getElementById('mgrItemMeta');
  const ytBtn = document.getElementById('mgrYtThumbBtn');
  if (!item) {
    img.classList.add('hidden');
    meta.textContent = 'No item selected.';
    ytBtn.classList.add('hidden');
    return;
  }
  if (item.poster) {
    img.src = item.poster;
    img.classList.remove('hidden');
  } else {
    img.classList.add('hidden');
  }
  meta.textContent = item.title + ' (' + item.category + ', slug: ' + item.slug + (item.seriesId ? ', series: ' + item.seriesId : '') + ')';
  document.getElementById('mgrNewThumb').value = item.poster || '';
  ytBtn.classList.toggle('hidden', !item.youtubeId);
}

async function fetchYtThumbForSelected() {
  const slug = document.getElementById('mgrSelect').value;
  const item = catalogMgrItems.find((x) => x.slug === slug);
  if (!item || !item.youtubeId) return;
  const st = document.getElementById('mgrStatus');
  st.textContent = 'Fetching YouTube HD thumbnail for ' + item.title + '...';
  const res = await fetch('/api/yt-thumb?id=' + encodeURIComponent(item.youtubeId));
  const data = await res.json();
  if (res.ok && data.thumbnailUrl) {
    document.getElementById('mgrNewThumb').value = data.thumbnailUrl;
    document.getElementById('mgrCurrentThumb').src = data.thumbnailUrl;
    document.getElementById('mgrCurrentThumb').classList.remove('hidden');
    st.textContent = 'Fetched HD thumbnail URL. Click "Save Thumbnail for Selected" to apply.';
  } else {
    st.textContent = 'Could not fetch YouTube thumbnail.';
  }
}

async function updateThumbByName() {
  const slug = document.getElementById('mgrSelect').value;
  const posterUrl = document.getElementById('mgrNewThumb').value.trim();
  const applySeries = document.getElementById('mgrApplySeries').checked;
  const st = document.getElementById('mgrStatus');
  if (!slug) { st.textContent = 'Please select a song/video first.'; return; }
  if (!posterUrl) { st.textContent = 'Please paste a thumbnail URL (R2 / Google Drive / CDN).'; return; }
  const res = await fetch('/api/update-thumbnail', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug, posterUrl, applySeries }),
  });
  const data = await res.json();
  if (res.ok) {
    st.textContent = 'Updated thumbnail for ' + data.updatedCount + ' item(s) -> ' + data.poster + ' (catalog v' + data.version + '). Now push to GitHub!';
    loadCatalogManager();
    loadHeroConfig();
  } else {
    st.textContent = 'Error: ' + data.error;
  }
}

async function removeSelectedMedia() {
  const slug = document.getElementById('mgrSelect').value;
  const item = catalogMgrItems.find((x) => x.slug === slug);
  if (!item) return;
  await removeItemsBySlugs([slug], item.title);
}

async function removeItemsBySlugs(slugs, label) {
  if (!slugs.length) return;
  if (!confirm('Remove "' + label + '" from catalog.json & vault.json? Users will stop seeing it after git push.')) {
    return;
  }
  const st = document.getElementById('mgrStatus');
  const res = await fetch('/api/remove-media', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slugs }),
  });
  const data = await res.json();
  if (res.ok) {
    st.textContent = 'Removed "' + label + '" (' + data.removedCount + ' item removed, remaining ' + data.remainingItems + ', v' + data.version + '). Run git push origin main to update users live!';
    loadCatalogManager();
    loadHeroConfig();
  } else {
    st.textContent = 'Error: ' + data.error;
  }
}

loadHeroConfig();
loadCatalogManager();
</script>
</body>
</html>`;

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
    if (req.method === 'GET' && u.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(STUDIO_HTML);
      return;
    }
    if (req.method === 'GET' && u.pathname === '/api/hero') {
      const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
      const showsMap = new Map();
      for (const item of catalog.items || []) {
        const key = item.seriesId || item.slug;
        if (!showsMap.has(key)) {
          showsMap.set(key, {
            id: key,
            title: item.seriesTitle || item.title,
            category: item.category,
          });
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          heroTitle: catalog.heroTitle || 'This Week Special',
          heroSlugs: catalog.heroSlugs || [],
          shows: Array.from(showsMap.values()),
        })
      );
      return;
    }
    if (req.method === 'POST' && u.pathname === '/api/hero') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
      catalog.heroTitle = String(body.heroTitle || 'This Week Special').trim() || 'This Week Special';
      catalog.heroSlugs = Array.isArray(body.heroSlugs)
        ? body.heroSlugs.map((s) => String(s).trim()).filter(Boolean)
        : [];
      catalog.version = bumpCatalogVersion(catalog.version);
      fs.writeFileSync(CATALOG_PATH, JSON.stringify(catalog, null, 2) + '\n', 'utf8');
      if (fs.existsSync(ANDROID_ASSETS_DIR)) {
        fs.copyFileSync(CATALOG_PATH, path.join(ANDROID_ASSETS_DIR, 'catalog.json'));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          heroTitle: catalog.heroTitle,
          heroSlugs: catalog.heroSlugs,
          version: catalog.version,
        })
      );
      return;
    }
    if (req.method === 'GET' && u.pathname === '/api/catalog-items') {
      const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
      const vault = JSON.parse(fs.readFileSync(VAULT_PATH, 'utf8'));
      const items = (catalog.items || []).map((it) => ({
        slug: it.slug,
        title: it.title,
        seriesId: it.seriesId || '',
        seriesTitle: it.seriesTitle || '',
        category: it.category || '',
        poster: it.poster || '',
        banner: it.banner || '',
        youtubeId: vault[it.slug]?.youtubeId || '',
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ version: catalog.version, items }));
      return;
    }
    if (req.method === 'GET' && u.pathname === '/api/yt-thumb') {
      const videoId = extractYouTubeId(u.searchParams.get('id') || '');
      if (!videoId) throw new Error('Invalid YouTube ID');
      let thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
      try {
        const maxThumb = `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`;
        const head = await fetch(maxThumb, { method: 'HEAD', signal: AbortSignal.timeout(4000) });
        if (head.ok) thumbnailUrl = maxThumb;
      } catch {}
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ thumbnailUrl }));
      return;
    }
    if (req.method === 'POST' && u.pathname === '/api/update-thumbnail') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const slug = String(body.slug || '').trim();
      const applySeries = Boolean(body.applySeries);
      const poster = normalizeExternalPosterUrl(body.posterUrl || '');
      if (!slug || !poster) throw new Error('Missing slug or poster URL');

      const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
      const targetItem = (catalog.items || []).find((x) => x.slug === slug);
      if (!targetItem) throw new Error('Item not found: ' + slug);

      let updatedCount = 0;
      for (const item of catalog.items || []) {
        const matches =
          item.slug === slug ||
          (applySeries && targetItem.seriesId && item.seriesId === targetItem.seriesId);
        if (matches) {
          item.poster = poster;
          item.banner = poster;
          updatedCount++;
        }
      }
      catalog.version = bumpCatalogVersion(catalog.version);
      const outJson = JSON.stringify(catalog, null, 2) + '\n';
      fs.writeFileSync(CATALOG_PATH, outJson, 'utf8');
      if (fs.existsSync(ANDROID_ASSETS_DIR)) {
        fs.writeFileSync(path.join(ANDROID_ASSETS_DIR, 'catalog.json'), outJson, 'utf8');
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ updatedCount, poster, version: catalog.version }));
      return;
    }
    if (req.method === 'POST' && u.pathname === '/api/remove-media') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const slugSet = new Set((body.slugs || []).map((s) => String(s).trim()).filter(Boolean));
      if (slugSet.size === 0) throw new Error('No slugs specified for removal');

      const catalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
      const vault = JSON.parse(fs.readFileSync(VAULT_PATH, 'utf8'));
      const before = (catalog.items || []).length;
      catalog.items = (catalog.items || []).filter((it) => !slugSet.has(it.slug));
      const removedCount = before - catalog.items.length;

      if (Array.isArray(catalog.heroSlugs)) {
        catalog.heroSlugs = catalog.heroSlugs.filter((h) => !slugSet.has(h));
      }
      for (const s of slugSet) {
        delete vault[s];
      }
      catalog.version = bumpCatalogVersion(catalog.version);

      const outCatalog = JSON.stringify(catalog, null, 2) + '\n';
      const outVault = JSON.stringify(vault, null, 2) + '\n';
      fs.writeFileSync(CATALOG_PATH, outCatalog, 'utf8');
      fs.writeFileSync(VAULT_PATH, outVault, 'utf8');
      if (fs.existsSync(ANDROID_ASSETS_DIR)) {
        fs.writeFileSync(path.join(ANDROID_ASSETS_DIR, 'catalog.json'), outCatalog, 'utf8');
        fs.writeFileSync(path.join(ANDROID_ASSETS_DIR, 'vault.json'), outVault, 'utf8');
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          removedCount,
          remainingItems: catalog.items.length,
          version: catalog.version,
        })
      );
      return;
    }
    if (req.method === 'POST' && (u.pathname === '/api/extract' || u.pathname === '/api/apply')) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const json = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const out = u.pathname === '/api/extract' ? await buildPayload(json) : await applyToRepo(json);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out));
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  } catch (err) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Request failed' }));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${PORT}`;
  console.log(`\nLUMINA Local Studio running ONLY on your PC at ${url}`);
  console.log('Press Ctrl+C to close.\n');
  if (!process.argv.includes('--no-open') && process.platform === 'win32') {
    exec(`start "" "${url}"`);
  }
});
