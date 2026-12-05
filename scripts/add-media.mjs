#!/usr/bin/env node
/**
 * LUMINA Media Catalog & Vault Manager
 * Automates adding YouTube videos, Google Drive movies/episodes, Cloudflare R2 files,
 * and Anime/Series seasons into public/data/catalog.json + src/worker/vault.json
 * so both Website and standalone Android App live-update with zero rebuilds.
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const CATALOG_PATH = path.join(ROOT_DIR, 'public', 'data', 'catalog.json');
const VAULT_PATH = path.join(ROOT_DIR, 'src', 'worker', 'vault.json');
const POSTERS_DIR = path.join(ROOT_DIR, 'public', 'posters');
const ANDROID_ASSETS_DIR = path.join(ROOT_DIR, 'android', 'app', 'src', 'main', 'assets');

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36';
const YT_ANDROID_UA = 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const eqIdx = token.indexOf('=');
    if (eqIdx !== -1) {
      const k = token.slice(2, eqIdx);
      args[k] = token.slice(eqIdx + 1);
      continue;
    }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      args[key] = true;
    } else {
      args[key] = next;
      i++;
    }
  }
  return args;
}

function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || `media-${Date.now()}`;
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
  if (extractDriveId(s)) {
    return 'drive';
  }
  if (/^https?:\/\//i.test(s)) {
    return 'r2';
  }
  return 'unknown';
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

async function fetchYouTubeMetadata(videoId) {
  let title = '';
  let author = 'LUMINA Cinema';
  let description = '';
  let durationSec = 0;
  let keywords = [];
  let year = String(new Date().getFullYear());
  let thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`;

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
      signal: AbortSignal.timeout(12000),
    });
    if (res.ok) {
      const data = await res.json();
      const vd = data?.videoDetails || {};
      const micro = data?.microformat?.playerMicroformatRenderer || {};
      title = vd.title || '';
      author = vd.author || author;
      durationSec = Number(vd.lengthSeconds || 0);
      keywords = Array.isArray(vd.keywords) ? vd.keywords.slice(0, 5) : [];
      const rawDesc = String(vd.shortDescription || '')
        .replace(/https?:\/\/\S+/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
      description = rawDesc ? rawDesc.slice(0, 190) + (rawDesc.length > 190 ? '...' : '') : '';
      const pubDate = String(micro.publishDate || micro.uploadDate || '');
      const yMatch = pubDate.match(/^(\d{4})/);
      if (yMatch?.[1]) year = yMatch[1];
      const thumbs = vd?.thumbnail?.thumbnails || [];
      const bestThumb = thumbs[thumbs.length - 1]?.url;
      if (bestThumb) thumbnailUrl = bestThumb.split('?')[0];
    }
  } catch {
    // Fallback to oEmbed below
  }

  if (!title) {
    try {
      const oe = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(
          `https://www.youtube.com/watch?v=${videoId}`
        )}&format=json`,
        { signal: AbortSignal.timeout(8000) }
      );
      if (oe.ok) {
        const j = await oe.json();
        title = j.title || `Stream ${videoId}`;
        author = j.author_name || author;
        if (j.thumbnail_url) thumbnailUrl = j.thumbnail_url;
      }
    } catch {
      title = `Stream ${videoId}`;
    }
  }

  // Prefer maxresdefault if reachable, otherwise hqdefault
  try {
    const hdThumb = `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`;
    const check = await fetch(hdThumb, { method: 'HEAD', signal: AbortSignal.timeout(5000) });
    if (check.ok) {
      thumbnailUrl = hdThumb;
    } else {
      thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    }
  } catch {
    // Keep discovered thumbnailUrl
  }

  const muxedFmtSize = await probeYouTubeMuxedSize(videoId);

  return {
    title: title || `Video ${videoId}`,
    author,
    description: description || `${title || 'Video'} in LUMINA Cinema streaming.`,
    durationLabel: formatDuration(durationSec),
    durationSec,
    sizeLabel: muxedFmtSize > 0 ? formatSize(muxedFmtSize) : 'HD Stream',
    year,
    tags: keywords.length > 0 ? keywords : ['Featured', 'Cinema', year],
    thumbnailUrl,
  };
}

async function probeYouTubeMuxedSize(videoId) {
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
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return 0;
    const j = await res.json();
    const muxed = (j?.streamingData?.formats || []).find((f) => Boolean(f.url));
    if (!muxed?.url) return 0;
    const r = await fetch(muxed.url, {
      headers: { 'User-Agent': YT_ANDROID_UA, Range: 'bytes=0-1' },
      signal: AbortSignal.timeout(5000),
    });
    const cr = r.headers.get('content-range') || '';
    await r.body?.cancel().catch(() => {});
    const m = cr.match(/\/(\d+)/);
    return m?.[1] ? Number(m[1]) : 0;
  } catch {
    return 0;
  }
}

async function probeDriveMetadata(sourceId) {
  const url = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(
    sourceId
  )}&export=download&confirm=t`;
  const defaults = {
    mimeType: 'video/mp4',
    ext: 'mp4',
    sizeLabel: 'HD Stream',
    quality: 'HD Stream',
    formatNote: undefined,
  };

  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': BROWSER_UA, Range: 'bytes=0-32767' },
      redirect: 'follow',
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok && res.status !== 206) {
      await res.body?.cancel().catch(() => {});
      return defaults;
    }

    const cr = res.headers.get('content-range') || '';
    const crMatch = cr.match(/\/(\d+)/);
    const totalBytes = crMatch?.[1]
      ? Number(crMatch[1])
      : Number(res.headers.get('content-length') || 0);
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    const buf = Buffer.from(await res.arrayBuffer());

    const isEbml = buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
    const headerLatin = buf.toString('latin1');
    const isMatroska = isEbml || ct.includes('matroska') || headerLatin.includes('matroska');
    const hasHevc = headerLatin.includes('V_MPEGH/ISO/HEVC');

    if (isMatroska) {
      return {
        mimeType: 'video/x-matroska',
        ext: 'mkv',
        sizeLabel: formatSize(totalBytes),
        quality: hasHevc ? '1080p HEVC' : 'HD MKV',
        formatNote: hasHevc
          ? 'MKV HEVC • Best in Chrome / Edge / Android App'
          : 'MKV • Best in Chrome / Edge / Android App',
      };
    }

    return {
      mimeType: ct.startsWith('video/') ? ct : 'video/mp4',
      ext: ct.includes('webm') ? 'webm' : 'mp4',
      sizeLabel: formatSize(totalBytes),
      quality: '1080p MP4',
      formatNote: undefined,
    };
  } catch {
    return defaults;
  }
}

async function probeR2Metadata(r2Url) {
  const defaults = {
    mimeType: 'video/mp4',
    ext: 'mp4',
    sizeLabel: 'R2 CDN HD',
    quality: '1080p R2',
    formatNote: undefined,
  };
  try {
    let res = await fetch(r2Url, { method: 'HEAD', signal: AbortSignal.timeout(8000) });
    if (!res.ok) {
      res = await fetch(r2Url, {
        headers: { Range: 'bytes=0-1' },
        signal: AbortSignal.timeout(8000),
      });
    }
    const ct = (res.headers.get('content-type') || 'video/mp4').toLowerCase();
    const cr = res.headers.get('content-range') || '';
    const crMatch = cr.match(/\/(\d+)/);
    const len = crMatch?.[1] ? Number(crMatch[1]) : Number(res.headers.get('content-length') || 0);
    await res.body?.cancel().catch(() => {});

    const lowerUrl = r2Url.toLowerCase();
    const isMkv = lowerUrl.endsWith('.mkv') || ct.includes('matroska');
    const isWebm = lowerUrl.endsWith('.webm') || ct.includes('webm');
    return {
      mimeType: isMkv ? 'video/x-matroska' : isWebm ? 'video/webm' : 'video/mp4',
      ext: isMkv ? 'mkv' : isWebm ? 'webm' : 'mp4',
      sizeLabel: len > 0 ? formatSize(len) : 'R2 CDN HD',
      quality: isMkv ? 'HD MKV' : '1080p MP4',
      formatNote: isMkv ? 'MKV • Best in Chrome / Edge / Android App' : undefined,
    };
  } catch {
    return defaults;
  }
}

async function resolvePosterPath(posterInput, baseSlug, dryRun = false, externalOnly = false) {
  const clean = String(posterInput || '').trim();
  if (!clean) return '/posters/solo-leveling-poster.jpg';
  if (clean.startsWith('/posters/')) return clean;

  if (clean.includes('drive.google.com')) {
    const driveId = extractDriveId(clean);
    if (driveId) {
      const cdnUrl = `https://lh3.googleusercontent.com/d/${driveId}=w1000`;
      if (externalOnly) return cdnUrl;
    }
  }

  if (externalOnly && /^https?:\/\//i.test(clean)) {
    const ytId = extractYouTubeId(clean);
    return ytId && clean.includes('youtu')
      ? `https://i.ytimg.com/vi/${ytId}/maxresdefault.jpg`
      : clean;
  }

  fs.mkdirSync(POSTERS_DIR, { recursive: true });

  if (/^https?:\/\//i.test(clean)) {
    const ytId = extractYouTubeId(clean);
    const imgUrl = ytId && clean.includes('youtu')
      ? `https://i.ytimg.com/vi/${ytId}/maxresdefault.jpg`
      : clean;
    if (dryRun) {
      return `/posters/${baseSlug}.jpg`;
    }
    try {
      let res = await fetch(imgUrl, { signal: AbortSignal.timeout(10000) });
      if (!res.ok && ytId) {
        res = await fetch(`https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`, {
          signal: AbortSignal.timeout(10000),
        });
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      const ext = ct.includes('png') ? 'png' : ct.includes('webp') ? 'webp' : 'jpg';
      const fileName = `${baseSlug}.${ext}`;
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(path.join(POSTERS_DIR, fileName), buf);
      console.log(`  [+] Saved poster -> public/posters/${fileName} (${formatSize(buf.length)})`);
      return `/posters/${fileName}`;
    } catch (err) {
      console.warn(`  [!] Poster download failed (${err.message}); keeping URL directly.`);
      return clean;
    }
  }

  // Copy local image file into public/posters/
  const absLocal = path.resolve(process.cwd(), clean);
  if (fs.existsSync(absLocal)) {
    const ext = path.extname(absLocal).replace('.', '') || 'jpg';
    const fileName = `${baseSlug}.${ext}`;
    if (!dryRun) {
      fs.copyFileSync(absLocal, path.join(POSTERS_DIR, fileName));
      console.log(`  [+] Copied local poster -> public/posters/${fileName}`);
    }
    return `/posters/${fileName}`;
  }

  return clean;
}

function buildDefaultChapters(isMusic, durationSec = 0) {
  if (isMusic) {
    const mid = durationSec > 60 ? Math.round(durationSec * 0.35) : 45;
    const peak = durationSec > 60 ? Math.round(durationSec * 0.7) : 105;
    return [
      { label: 'Opening Intro', timeSeconds: 0, description: 'Opening showcase & rhythm', tint: '#2563eb' },
      { label: 'Main Drop', timeSeconds: mid, description: 'Peak energy & choreography', tint: '#7c3aed' },
      { label: 'Grand Finale', timeSeconds: peak, description: 'Closing climax sequence', tint: '#ea4335' },
    ];
  }
  return [
    { label: 'Opening & Recap', timeSeconds: 0, description: 'Episode opening sequence', tint: '#2563eb' },
    { label: 'Main Battle / Story', timeSeconds: 480, description: 'Core action & story progression', tint: '#7c3aed' },
    { label: 'Climax & Ending', timeSeconds: 1020, description: 'Episode climax & preview', tint: '#f43f5e' },
  ];
}

function loadJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function upsertItem(catalog, vault, catalogItem, vaultEntry) {
  const existingIdx = catalog.items.findIndex((x) => x.slug === catalogItem.slug);
  if (existingIdx >= 0) {
    catalog.items[existingIdx] = catalogItem;
  } else {
    catalog.items.push(catalogItem);
  }
  vault[catalogItem.slug] = vaultEntry;
}

async function runInteractive() {
  const rl = readline.createInterface({ input, output });
  try {
    console.log('\n=== LUMINA Media Manager ===');
    console.log('1) Single Video / Movie (YouTube, Google Drive, or Cloudflare R2)');
    console.log('2) Anime / Series Season Episodes (like Solo Leveling S1 / S2)\n');

    const modeChoice = (await rl.question('Choose mode [1 or 2]: ')).trim();
    const isSeries = modeChoice === '2';

    if (!isSeries) {
      const link = (await rl.question('Paste YouTube / Google Drive / R2 URL (or --r2-key in CLI): ')).trim();
      if (!link) throw new Error('Link is required.');
      const kind = detectSourceKind(link);
      console.log(`Detected source: ${kind.toUpperCase()}`);

      const autoMeta =
        kind === 'youtube'
          ? await fetchYouTubeMetadata(extractYouTubeId(link))
          : kind === 'drive'
          ? await probeDriveMetadata(extractDriveId(link))
          : await probeR2Metadata(link);

      if (kind === 'youtube') {
        console.log(`  Auto-fetched YouTube details: "${autoMeta.title}" (${autoMeta.durationLabel})`);
      }

      const defaultTitle = kind === 'youtube' ? autoMeta.title : 'New Cinema Title';
      const titleInput = (await rl.question(`Title [${defaultTitle}]: `)).trim() || defaultTitle;
      const slugInput = (await rl.question(`Slug [${slugify(titleInput)}]: `)).trim() || slugify(titleInput);
      const categoryDefault = kind === 'youtube' ? 'Music Cinema' : 'Movies';
      const category = (await rl.question(`Category (Movies / Anime Series / Music Cinema) [${categoryDefault}]: `)).trim() || categoryDefault;
      const defaultSubtitle =
        kind === 'youtube' ? `${autoMeta.author} • HD Feature` : `${new Date().getFullYear()} • HD Stream`;
      const subtitle = (await rl.question(`Subtitle [${defaultSubtitle}]: `)).trim() || defaultSubtitle;
      const posterPrompt =
        kind === 'youtube'
          ? `Poster URL or local path [auto YouTube thumbnail]: `
          : 'Poster URL or local path: ';
      const posterRaw = (await rl.question(posterPrompt)).trim() || (kind === 'youtube' ? autoMeta.thumbnailUrl : '');
      const poster = await resolvePosterPath(posterRaw, slugInput, false);

      const useDirectR2 =
        kind === 'r2'
          ? ((await rl.question('Stream straight from Public R2 CDN URL? (y/n) [n]: ')).trim().toLowerCase() === 'y')
          : false;

      const year = autoMeta.year || String(new Date().getFullYear());
      const durationLabel = autoMeta.durationLabel || (category === 'Movies' ? '2h 15m' : '4m');

      const item = {
        slug: slugInput,
        title: titleInput,
        subtitle,
        description: autoMeta.description || `${titleInput} streaming cleanly on LUMINA.`,
        category,
        badge: kind === 'youtube' ? 'HD VIDEO' : 'HD STREAM',
        year,
        durationLabel,
        quality: autoMeta.quality || 'HD Stream',
        sizeLabel: autoMeta.sizeLabel || 'HD Stream',
        ...(autoMeta.formatNote ? { formatNote: autoMeta.formatNote } : {}),
        poster,
        banner: poster,
        directUrl: useDirectR2 ? link : '',
        tags: autoMeta.tags || [category, year],
        chapters: buildDefaultChapters(category === 'Music Cinema', autoMeta.durationSec || 0),
      };

      const vaultEntry =
        kind === 'youtube'
          ? {
              r2Key: `${slugInput}.mp4`,
              r2Url: '',
              youtubeId: extractYouTubeId(link),
              sourceId: '',
              mimeType: 'video/mp4',
              ext: 'mp4',
            }
          : kind === 'drive'
          ? {
              r2Key: `${slugInput}.${autoMeta.ext}`,
              r2Url: '',
              sourceId: extractDriveId(link),
              mimeType: autoMeta.mimeType,
              ext: autoMeta.ext,
            }
          : {
              r2Key: `${slugInput}.${autoMeta.ext}`,
              r2Url: link,
              sourceId: '',
              mimeType: autoMeta.mimeType,
              ext: autoMeta.ext,
            };

      const catalog = loadJson(CATALOG_PATH);
      const vault = loadJson(VAULT_PATH);
      catalog.version = bumpCatalogVersion(catalog.version);
      upsertItem(catalog, vault, item, vaultEntry);
      saveAll(catalog, vault, true);
      printSummary([item.slug], false);
      return;
    }

    // Series / Anime Season Wizard
    const seriesTitle = (await rl.question('Anime / Series Name (e.g. Solo Leveling): ')).trim();
    if (!seriesTitle) throw new Error('Series name is required.');
    const seriesId = slugify(seriesTitle);
    const season = Number((await rl.question('Season Number [1]: ')).trim() || '1');
    const startEp = Number((await rl.question('Starting Episode Number [1]: ')).trim() || '1');
    const subtitleBase =
      (await rl.question('Edition / Audio note [Tamil Dub • Action Fantasy Anime]: ')).trim() ||
      'Tamil Dub • Action Fantasy Anime';
    const category = (await rl.question('Category [Anime Series]: ')).trim() || 'Anime Series';
    const year = (await rl.question(`Year [${new Date().getFullYear()}]: `)).trim() || String(new Date().getFullYear());
    const posterRaw = (await rl.question('Poster Image URL or local file path (saved once for all episodes): ')).trim();
    const bannerRaw = (await rl.question('Banner Image URL or Enter to reuse poster: ')).trim();
    const linksRaw = (await rl.question('Paste Episode Links (comma-separated Google Drive / YouTube / R2 URLs):\n> ')).trim();

    const links = linksRaw
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (links.length === 0) throw new Error('No episode links provided.');

    await processSeriesBatch({
      seriesTitle,
      seriesId,
      season,
      startEp,
      subtitleBase,
      category,
      year,
      posterRaw,
      bannerRaw,
      links,
      dryRun: false,
      syncAssets: true,
    });
  } finally {
    rl.close();
  }
}

async function processSeriesBatch(opts) {
  const {
    seriesTitle,
    seriesId,
    season,
    startEp,
    subtitleBase,
    category,
    year,
    posterRaw,
    bannerRaw,
    links,
    tags = [seriesTitle, category, `Season ${season}`],
    durationLabel = '24m',
    directR2 = false,
    externalPoster = false,
    dryRun = false,
    syncAssets = true,
  } = opts;

  const catalog = loadJson(CATALOG_PATH);
  const vault = loadJson(VAULT_PATH);

  const poster = await resolvePosterPath(posterRaw, `${seriesId}-poster`, dryRun, externalPoster);
  const banner = bannerRaw
    ? await resolvePosterPath(bannerRaw, `${seriesId}-banner`, dryRun, externalPoster)
    : poster;

  const addedSlugs = [];
  for (let i = 0; i < links.length; i++) {
    const link = links[i];
    const epNum = startEp + i;
    const epPad = String(epNum).padStart(2, '0');
    const slug = `${seriesId}-s${season}-e${epPad}`;
    const kind = detectSourceKind(link);

    console.log(`Processing ${slug} (${kind})...`);
    let meta = { mimeType: 'video/mp4', ext: 'mp4', sizeLabel: 'HD Stream', quality: 'HD Stream' };
    let epDuration = durationLabel;
    let epTitle = `${seriesTitle} S${season} Ep ${epPad}`;
    let epDesc = `${seriesTitle} Season ${season} Episode ${epNum}.`;

    let vaultEntry;
    if (kind === 'youtube') {
      const ytId = extractYouTubeId(link);
      const yt = await fetchYouTubeMetadata(ytId);
      meta.sizeLabel = yt.sizeLabel;
      meta.quality = 'HD Video';
      epDuration = yt.durationLabel;
      epDesc = yt.description;
      vaultEntry = {
        r2Key: `${slug}.mp4`,
        r2Url: '',
        youtubeId: ytId,
        sourceId: '',
        mimeType: 'video/mp4',
        ext: 'mp4',
      };
    } else if (kind === 'drive') {
      const id = extractDriveId(link);
      meta = await probeDriveMetadata(id);
      vaultEntry = {
        r2Key: `${slug}.${meta.ext}`,
        r2Url: '',
        sourceId: id,
        mimeType: meta.mimeType,
        ext: meta.ext,
      };
    } else if (kind === 'r2') {
      meta = await probeR2Metadata(link);
      vaultEntry = {
        r2Key: `${slug}.${meta.ext}`,
        r2Url: link,
        sourceId: '',
        mimeType: meta.mimeType,
        ext: meta.ext,
      };
    } else {
      throw new Error(`Unrecognized link at episode ${epNum}: ${link}`);
    }

    const item = {
      slug,
      title: epTitle,
      subtitle: `Season ${season} Episode ${epPad} • ${subtitleBase}`,
      description: epDesc,
      category,
      badge: `S${season} • E${epPad}`,
      year: String(year),
      durationLabel: epDuration,
      quality: meta.quality,
      sizeLabel: meta.sizeLabel,
      ...(meta.formatNote ? { formatNote: meta.formatNote } : {}),
      poster,
      banner,
      directUrl: directR2 && kind === 'r2' ? link : '',
      tags,
      chapters: buildDefaultChapters(false),
      seriesId,
      seriesTitle,
      season,
      episode: epNum,
    };

    upsertItem(catalog, vault, item, vaultEntry);
    addedSlugs.push(slug);
  }

  catalog.version = bumpCatalogVersion(catalog.version);
  if (!dryRun) {
    saveAll(catalog, vault, syncAssets);
  } else {
    console.log('\n[DRY-RUN] Preview catalog version:', catalog.version);
    console.log('[DRY-RUN] Would write slugs:', addedSlugs.join(', '));
  }
  printSummary(addedSlugs, dryRun);
}

function saveAll(catalog, vault, syncAssets) {
  fs.writeFileSync(CATALOG_PATH, JSON.stringify(catalog, null, 2) + '\n', 'utf8');
  fs.writeFileSync(VAULT_PATH, JSON.stringify(vault, null, 2) + '\n', 'utf8');

  if (syncAssets && fs.existsSync(ANDROID_ASSETS_DIR)) {
    fs.copyFileSync(CATALOG_PATH, path.join(ANDROID_ASSETS_DIR, 'catalog.json'));
    fs.copyFileSync(VAULT_PATH, path.join(ANDROID_ASSETS_DIR, 'vault.json'));
  }
}

function printSummary(slugs, dryRun) {
  console.log(`\n${dryRun ? 'Previewed' : 'Updated'} ${slugs.length} entry(s): ${slugs.join(', ')}`);
  if (!dryRun) {
    console.log('\nNext step to make it live on BOTH Website & installed Android APKs (no APK rebuild needed):');
    console.log('  git add public/data/catalog.json public/posters src/worker/vault.json android/app/src/main/assets');
    console.log('  git commit -m "Add new media content"');
    console.log('  git push origin main\n');
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const hasCliInputs = Boolean(args.url || args.links || args['links-file'] || args['r2-key']);

  if (!hasCliInputs) {
    await runInteractive();
    return;
  }

  const dryRun = Boolean(args['dry-run']);
  const syncAssets = args['no-sync-assets'] ? false : true;

  if (args.links || args['links-file'] || args.mode === 'series') {
    const fileLinks = args['links-file']
      ? fs.readFileSync(path.resolve(process.cwd(), String(args['links-file'])), 'utf8')
      : '';
    const rawLinks = String(args.links || fileLinks || args.url || '');
    const links = rawLinks
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (links.length === 0) throw new Error('Pass --links or --links-file with at least one link.');

    const seriesTitle = String(args.series || args.title || 'New Series');
    await processSeriesBatch({
      seriesTitle,
      seriesId: slugify(args['series-id'] || seriesTitle),
      season: Number(args.season || 1),
      startEp: Number(args['start-ep'] || 1),
      subtitleBase: String(args.subtitle || 'HD Series'),
      category: String(args.category || 'Anime Series'),
      year: String(args.year || new Date().getFullYear()),
      posterRaw: String(args.poster || ''),
      bannerRaw: String(args.banner || ''),
      links,
      tags: args.tags ? String(args.tags).split(',').map((t) => t.trim()).filter(Boolean) : undefined,
      durationLabel: String(args.duration || '24m'),
      directR2: Boolean(args.direct),
      externalPoster: Boolean(args['external-poster']),
      dryRun,
      syncAssets,
    });
    return;
  }

  // Single CLI mode
  const rawUrl = String(args.url || '').trim();
  const r2KeyArg = args['r2-key'] ? String(args['r2-key']).trim() : '';
  const kind = args.type ? String(args.type) : r2KeyArg && !rawUrl ? 'r2-bucket' : detectSourceKind(rawUrl);

  let autoMeta = {};
  if (kind === 'youtube') {
    const ytId = extractYouTubeId(rawUrl);
    if (!ytId) throw new Error('Invalid YouTube URL');
    autoMeta = await fetchYouTubeMetadata(ytId);
  } else if (kind === 'drive') {
    const driveId = extractDriveId(rawUrl);
    if (!driveId) throw new Error('Invalid Google Drive URL');
    autoMeta = await probeDriveMetadata(driveId);
  } else if (kind === 'r2') {
    autoMeta = await probeR2Metadata(rawUrl);
  } else if (kind === 'r2-bucket') {
    const isMkv = r2KeyArg.toLowerCase().endsWith('.mkv');
    autoMeta = {
      mimeType: isMkv ? 'video/x-matroska' : 'video/mp4',
      ext: isMkv ? 'mkv' : 'mp4',
      sizeLabel: String(args.size || 'R2 Bucket HD'),
      quality: isMkv ? 'HD MKV' : '1080p R2',
      formatNote: isMkv ? 'MKV • Best in Chrome / Edge / Android App' : undefined,
    };
  } else {
    throw new Error('Could not detect media source. Pass a valid YouTube, Google Drive, or R2 URL.');
  }

  const title = String(args.title || autoMeta.title || 'Untitled Video');
  const slug = slugify(args.slug || title);
  const category = String(args.category || (kind === 'youtube' ? 'Music Cinema' : 'Movies'));
  const year = String(args.year || autoMeta.year || new Date().getFullYear());
  const poster = await resolvePosterPath(
    args.poster || autoMeta.thumbnailUrl || '',
    slug,
    dryRun,
    Boolean(args['external-poster'])
  );
  const banner = args.banner
    ? await resolvePosterPath(args.banner, `${slug}-banner`, dryRun, Boolean(args['external-poster']))
    : poster;

  const item = {
    slug,
    title,
    subtitle: String(
      args.subtitle ||
        (kind === 'youtube' ? `${autoMeta.author || 'LUMINA'} • Official Feature` : `${year} • HD Feature`)
    ),
    description: String(args.description || autoMeta.description || `${title} on LUMINA.`),
    category,
    badge: String(args.badge || (kind === 'youtube' ? 'HD VIDEO' : 'HD STREAM')),
    year,
    durationLabel: String(args.duration || autoMeta.durationLabel || 'HD Stream'),
    quality: String(args.quality || autoMeta.quality || 'HD Stream'),
    sizeLabel: String(args.size || autoMeta.sizeLabel || 'HD Stream'),
    ...(autoMeta.formatNote ? { formatNote: autoMeta.formatNote } : {}),
    poster,
    banner,
    directUrl: Boolean(args.direct) && kind === 'r2' ? rawUrl : '',
    tags: args.tags
      ? String(args.tags).split(',').map((t) => t.trim()).filter(Boolean)
      : autoMeta.tags || [category, year],
    chapters: buildDefaultChapters(category === 'Music Cinema', autoMeta.durationSec || 0),
  };

  const vaultEntry =
    kind === 'youtube'
      ? {
          r2Key: `${slug}.mp4`,
          r2Url: '',
          youtubeId: extractYouTubeId(rawUrl),
          sourceId: '',
          mimeType: 'video/mp4',
          ext: 'mp4',
        }
      : kind === 'drive'
      ? {
          r2Key: `${slug}.${autoMeta.ext}`,
          r2Url: '',
          sourceId: extractDriveId(rawUrl),
          mimeType: autoMeta.mimeType,
          ext: autoMeta.ext,
        }
      : kind === 'r2'
      ? {
          r2Key: r2KeyArg || `${slug}.${autoMeta.ext}`,
          r2Url: rawUrl,
          sourceId: '',
          mimeType: autoMeta.mimeType,
          ext: autoMeta.ext,
        }
      : {
          r2Key: r2KeyArg,
          r2Url: '',
          sourceId: '',
          mimeType: autoMeta.mimeType,
          ext: autoMeta.ext,
        };

  const catalog = loadJson(CATALOG_PATH);
  const vault = loadJson(VAULT_PATH);
  catalog.version = bumpCatalogVersion(catalog.version);
  upsertItem(catalog, vault, item, vaultEntry);

  if (!dryRun) {
    saveAll(catalog, vault, syncAssets);
  } else {
    console.log('\n[DRY-RUN] Preview catalog item:\n', JSON.stringify(item, null, 2));
    console.log('[DRY-RUN] Preview vault entry:\n', JSON.stringify({ [slug]: vaultEntry }, null, 2));
  }
  printSummary([slug], dryRun);
}

main().catch((err) => {
  console.error('Error:', err.message);
  process.exit(1);
});
