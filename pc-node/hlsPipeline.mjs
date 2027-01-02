import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * LUMINA Home PC Lossless FFmpeg HLS Pipeline
 * Flow per video (inside dedicated folder lumina-data/hls-jobs/<Safe_Video_Title>/):
 *   1. Studio uploads video in parallel 16 MB chunks + metadata (NOT directly to Telegram!)
 *   2. FFmpeg converts to HLS (lossless -c copy first, fallback CRF 18 near-lossless)
 *   3. Strict 10-Point Verification Gate runs BEFORE uploading a single byte to Telegram
 *      - Any check fails -> wipes broken hls/ output & automatically re-runs FFmpeg!
 *   4. Uploads verified .ts segments to Telegram via local Home PC bridge (:8790)
 *   5. Publishes metadata + HLS segment manifest to Studio / Website / APK
 *   6. Verifies LIVE playback (index.m3u8 + seg_00000.ts return HTTP 200)
 *   7. Permanently deletes source/ & hls/ from Home PC disk (0 MB left behind!)
 * Power-cut safe: job.json saved atomically on every step; resumes cleanly on boot!
 */

const SEGMENT_SECONDS = 6;
const MAX_HLS_RETRIES = 3;
const MAX_HLS_GB = Math.max(1, Number(process.env.MAX_HLS_GB || 50));
const MAX_HLS_BYTES = Math.floor(MAX_HLS_GB * 1024 * 1024 * 1024);
const TG_UPLOAD_LOCAL_URL = String(process.env.TG_LOCAL_UPLOAD_URL || 'http://127.0.0.1:8790').replace(/\/+$/, '');
const TG_BRIDGE_KEY = String(process.env.TG_BRIDGE_PC_KEY || process.env.TG_BRIDGE_KEY || process.env.BRIDGE_KEY || '').trim();
const DEFAULT_TG_CHANNEL = String(process.env.TG_STORAGE_CHANNEL || '').trim();
const STUDIO_URL = String(process.env.STUDIO_URL || 'https://lumina.www-vasanth2025.workers.dev').replace(/\/+$/, '');
const SITE_URL = String(process.env.SITE_URL || 'https://vk.720725115113.workers.dev').replace(/\/+$/, '');
const ADMIN_SYNC_KEY = String(process.env.ADMIN_SYNC_KEY || process.env.PC_NODE_KEY || '').trim();

function resolveUploadTargets() {
  const seen = new Set();
  const out = [];
  const defaultKey = String(process.env.TG_BRIDGE_KEY || process.env.BRIDGE_KEY || '').trim();
  const push = (name, rawUrl, key, isLocal = false) => {
    const url = String(rawUrl || '').trim().replace(/\/+$/, '');
    if (!url || (!url.startsWith('http://') && !url.startsWith('https://')) || seen.has(url)) return;
    seen.add(url);
    out.push({ name, url, key: String(key || defaultKey).trim(), isLocal });
  };

  // 1. Optional local PC bridge (used automatically only if running & connected)
  if (process.env.DISABLE_LOCAL_TG_UPLOAD !== '1') {
    const localKey = process.env.TG_BRIDGE_PC_KEY || defaultKey || process.env.PC_NODE_KEY || '';
    push('local-pc', TG_UPLOAD_LOCAL_URL, localKey, true);
  }
  // 2. TG_BRIDGES_JSON (same format as Cloudflare Worker vk!)
  if (String(process.env.TG_BRIDGES_JSON || '').trim()) {
    try {
      const parsed = JSON.parse(process.env.TG_BRIDGES_JSON);
      if (Array.isArray(parsed)) {
        parsed.forEach((b, i) => {
          if (b && b.url) push(String(b.name || `render-${i + 1}`), b.url, b.key || defaultKey, false);
        });
      }
    } catch {
      // Ignore malformed JSON
    }
  }
  // 3. Numbered env vars: TG_BRIDGE_URL_1, TG_BRIDGE_URL_2, ...
  const numbered = Object.keys(process.env)
    .map((k) => {
      const m = k.match(/^TG_BRIDGE_URL_(\d+)$/);
      return m ? { k, idx: Number(m[1]) } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.idx - b.idx);
  for (const e of numbered) {
    push(`render-${e.idx}`, process.env[e.k], process.env[`TG_BRIDGE_KEY_${e.idx}`] || defaultKey, false);
  }
  // 4. Comma/space-separated TG_UPLOAD_URLS or TG_BRIDGE_URLS
  const listRaw = String(process.env.TG_UPLOAD_URLS || process.env.TG_BRIDGE_URLS || '').trim();
  if (listRaw) {
    listRaw.split(/[\s,;]+/).filter(Boolean).forEach((u, i) => push(`render-pool-${i + 1}`, u, defaultKey, false));
  }
  // 5. Legacy single TG_BRIDGE_URL
  if (String(process.env.TG_BRIDGE_URL || '').trim()) {
    push('render-primary', process.env.TG_BRIDGE_URL, defaultKey, false);
  }
  return out;
}

let hlsRoot = '';
let historyFile = '';
let activeJobId = null;
let activeChild = null;
let loopRunning = false;
let toolStatusCache = null;

// Fast-path caches for parallel chunk uploads (zero directory scans / zero per-chunk fsync thrashing)
const CHUNK_JOB_SAVE_INTERVAL_MS = 2500;
const WRITE_COALESCE_BYTES = 1024 * 1024; // 1 MB write batches reduce libuv syscalls by ~16x
const jobDirCache = new Map();
const receivingJobsCache = new Map();
const jobRangesMap = new Map();
const lastChunkSaveMap = new Map();

function mergeByteRange(ranges, start, end) {
  if (!(end > start)) return ranges;
  const list = ranges.slice();
  list.push([start, end]);
  list.sort((a, b) => a[0] - b[0]);
  const merged = [list[0]];
  for (let i = 1; i < list.length; i++) {
    const prev = merged[merged.length - 1];
    const cur = list[i];
    if (cur[0] <= prev[1]) {
      prev[1] = Math.max(prev[1], cur[1]);
    } else {
      merged.push(cur);
    }
  }
  return merged;
}

function sumByteRanges(ranges) {
  let total = 0;
  for (const [s, e] of ranges) total += Math.max(0, e - s);
  return total;
}

function clearUploadCaches(jobId) {
  jobDirCache.delete(jobId);
  receivingJobsCache.delete(jobId);
  jobRangesMap.delete(jobId);
  lastChunkSaveMap.delete(jobId);
}

function sanitizeFolderName(raw) {
  const clean = String(raw || 'video')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
    .slice(0, 72);
  return clean || `video-${Date.now()}`;
}

function sanitizeFileName(raw) {
  return String(raw || 'input.mp4').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'input.mp4';
}

function atomicWriteJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const content = JSON.stringify(data, null, 2);
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(fd, content, 'utf8');
    fs.fsyncSync(fd); // Flush bytes straight to disk so hard power cuts never corrupt job.json!
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, filePath);
  // Keep a mirrored .bak copy for automatic recovery if power cuts mid-metadata flush
  try {
    const bakTmp = `${filePath}.bak.tmp`;
    const bfd = fs.openSync(bakTmp, 'w');
    try {
      fs.writeFileSync(bfd, content, 'utf8');
      fs.fsyncSync(bfd);
    } finally {
      fs.closeSync(bfd);
    }
    fs.renameSync(bakTmp, `${filePath}.bak`);
  } catch {
    // Non-fatal backup error
  }
}

function readJsonSafe(filePath, fallback = null) {
  for (const candidate of [filePath, `${filePath}.bak`]) {
    try {
      if (fs.existsSync(candidate)) {
        const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'));
        if (candidate.endsWith('.bak')) {
          // Auto-heal corrupt primary job.json from backup
          try {
            fs.copyFileSync(candidate, filePath);
          } catch {}
        }
        return parsed;
      }
    } catch {
      // Try .bak fallback cleanly
    }
  }
  return fallback;
}

function cleanOrphanTmpFiles(dirPath) {
  if (!fs.existsSync(dirPath)) return;
  for (const ent of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, ent.name);
    if (ent.isDirectory()) {
      cleanOrphanTmpFiles(full);
    } else if (ent.name.endsWith('.tmp')) {
      try { fs.unlinkSync(full); } catch {}
    }
  }
}

export function getHlsDiskUsageBytes() {
  return hlsRoot ? folderSizeBytes(hlsRoot) : 0;
}

export function computeSharedPool(dbUsedBytes, maxTotalBytes) {
  const hlsUsedBytes = getHlsDiskUsageBytes();
  const totalUsedBytes = dbUsedBytes + hlsUsedBytes;
  const totalFreeBytes = Math.max(0, maxTotalBytes - totalUsedBytes);
  // Dynamic sharing:
  //  - HLS uses at most min(50 GB, 150 GB - DB used)
  //  - When HLS is 0 GB (empty/cleaned), ALL 150 GB is available to the Database!
  const effectiveHlsCapBytes = Math.min(MAX_HLS_BYTES, Math.max(0, maxTotalBytes - dbUsedBytes));
  const availableForHlsBytes = Math.max(0, effectiveHlsCapBytes - hlsUsedBytes);
  const availableForDbBytes = totalFreeBytes;
  return {
    maxTotalBytes,
    maxTotalGb: Math.round((maxTotalBytes / (1024 ** 3)) * 100) / 100,
    maxHlsBytes: MAX_HLS_BYTES,
    maxHlsGb: MAX_HLS_GB,
    effectiveHlsCapBytes,
    dbUsedBytes,
    hlsUsedBytes,
    totalUsedBytes,
    availableForDbBytes,
    availableForHlsBytes,
  };
}

function detectTools(force = false) {
  if (toolStatusCache && !force) return toolStatusCache;
  let ffmpegAvailable = false;
  let ffprobeAvailable = false;
  let ffmpegVersion = '';
  try {
    const r = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8', timeout: 5000 });
    if (r.status === 0) {
      ffmpegAvailable = true;
      ffmpegVersion = String(r.stdout || '').split('\n')[0].trim().slice(0, 80);
    }
  } catch {
    ffmpegAvailable = false;
  }
  try {
    const p = spawnSync('ffprobe', ['-version'], { encoding: 'utf8', timeout: 5000 });
    ffprobeAvailable = p.status === 0;
  } catch {
    ffprobeAvailable = false;
  }
  toolStatusCache = { ffmpegAvailable, ffprobeAvailable, ffmpegVersion };
  return toolStatusCache;
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(1024 * 1024);
    while (true) {
      const read = fs.readSync(fd, buf, 0, buf.length, null);
      if (read <= 0) break;
      hash.update(read === buf.length ? buf : buf.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function folderSizeBytes(dirPath) {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  for (const ent of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, ent.name);
    if (ent.isDirectory()) total += folderSizeBytes(full);
    else {
      try {
        total += fs.statSync(full).size;
      } catch {
        // Ignore transient delete
      }
    }
  }
  return total;
}

function safeRmDir(dirPath) {
  try {
    if (fs.existsSync(dirPath)) fs.rmSync(dirPath, { recursive: true, force: true });
  } catch {
    // Ignore
  }
}

function jobDirForFolder(folderName) {
  return path.join(hlsRoot, folderName);
}

function findJobDirById(jobId) {
  if (!hlsRoot || !fs.existsSync(hlsRoot)) return null;
  const cachedDir = jobDirCache.get(jobId);
  if (cachedDir) {
    const cachedJob = receivingJobsCache.get(jobId) || readJsonSafe(path.join(cachedDir, 'job.json'));
    if (cachedJob && cachedJob.id === jobId) {
      return { dir: cachedDir, job: cachedJob };
    }
    jobDirCache.delete(jobId);
    receivingJobsCache.delete(jobId);
  }
  for (const ent of fs.readdirSync(hlsRoot, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    const dir = path.join(hlsRoot, ent.name);
    const jPath = path.join(dir, 'job.json');
    const job = readJsonSafe(jPath);
    if (job && job.id === jobId) {
      jobDirCache.set(jobId, dir);
      return { dir, job };
    }
  }
  return null;
}

function saveJob(jobDir, job) {
  job.updatedAt = new Date().toISOString();
  atomicWriteJson(path.join(jobDir, 'job.json'), job);
}

function appendHistory(summary) {
  const list = readJsonSafe(historyFile, []);
  const next = [summary, ...(Array.isArray(list) ? list : []).filter((x) => x.id !== summary.id)].slice(0, 120);
  atomicWriteJson(historyFile, next);
}

function listAllJobs() {
  const jobs = [];
  if (hlsRoot && fs.existsSync(hlsRoot)) {
    for (const ent of fs.readdirSync(hlsRoot, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const job = readJsonSafe(path.join(hlsRoot, ent.name, 'job.json'));
      if (job) {
        const liveRanges = jobRangesMap.get(job.id);
        const liveReceived = job.status === 'receiving' && liveRanges
          ? sumByteRanges(liveRanges)
          : job.receivedBytes;
        const livePct = job.status === 'receiving' && job.totalBytes > 0
          ? Math.min(100, Math.round((liveReceived / job.totalBytes) * 100))
          : job.uploadToPcPct;
        jobs.push({
          ...job,
          receivedBytes: liveReceived,
          uploadToPcPct: livePct,
          diskBytes: folderSizeBytes(path.join(hlsRoot, ent.name)),
          // Do not flood API response with huge segment hash arrays
          segments: undefined,
          segmentCount: Array.isArray(job.segments) ? job.segments.length : job.totalSegments || 0,
        });
      }
    }
  }
  const hist = readJsonSafe(historyFile, []);
  const activeIds = new Set(jobs.map((j) => j.id));
  const merged = [...jobs];
  if (Array.isArray(hist)) {
    for (const h of hist) {
      if (!activeIds.has(h.id)) merged.push(h);
    }
  }
  return merged.sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
}

function ffprobeJson(filePath, timeoutMs = 20000) {
  const res = spawnSync(
    'ffprobe',
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    { encoding: 'utf8', timeout: timeoutMs }
  );
  if (res.status !== 0) {
    throw new Error(`ffprobe failed: ${String(res.stderr || res.error?.message || '').slice(0, 220)}`);
  }
  return JSON.parse(res.stdout || '{}');
}

function parseM3u8Segments(m3u8Text) {
  const lines = String(m3u8Text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const segs = [];
  let pendingDur = 0;
  for (const line of lines) {
    if (line.startsWith('#EXTINF:')) {
      const num = parseFloat(line.slice(8).split(',')[0]);
      pendingDur = Number.isFinite(num) ? num : 0;
    } else if (!line.startsWith('#')) {
      segs.push({ name: line, duration: pendingDur });
      pendingDur = 0;
    }
  }
  return { lines, segs };
}

function runFfmpegHls(sourcePath, hlsDir, durationSec, mode, job, jobDir) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(hlsDir, { recursive: true });
    const outPlaylist = path.join(hlsDir, 'index.m3u8');
    const segPattern = path.join(hlsDir, 'seg_%05d.ts');

    const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', sourcePath];
    args.push('-map', '0:v:0', '-map', '0:a?');
    if (mode === 'copy') {
      // Exact original quality (ONLY used when source is already H.264 + AAC/no-audio!)
      args.push('-c', 'copy', '-avoid_negative_ts', 'make_zero');
    } else if (mode === 'copy-video-aac') {
      // Fast lossless video copy + universal AAC stereo audio (fixes AC3/EAC3/DTS/Opus in browsers!)
      args.push(
        '-c:v', 'copy',
        '-c:a', 'aac',
        '-b:a', '192k',
        '-ac', '2',
        '-avoid_negative_ts', 'make_zero'
      );
    } else {
      // Browser-universal H.264 + AAC with strict 6s keyframe alignment (fixes HEVC/H.265/VP9/AV1!)
      args.push(
        '-c:v', 'libx264',
        '-crf', '18',
        '-preset', 'veryfast',
        '-pix_fmt', 'yuv420p',
        '-force_key_frames', `expr:gte(t,n_forced*${SEGMENT_SECONDS})`,
        '-sc_threshold', '0',
        '-c:a', 'aac',
        '-b:a', '192k',
        '-ac', '2',
        '-avoid_negative_ts', 'make_zero'
      );
    }
    args.push(
      '-f', 'hls',
      '-hls_time', String(SEGMENT_SECONDS),
      '-hls_playlist_type', 'vod',
      '-hls_flags', 'independent_segments',
      '-hls_segment_filename', segPattern,
      '-progress', 'pipe:1',
      '-nostats',
      outPlaylist
    );

    const child = spawn('ffmpeg', args, { windowsHide: true });
    activeChild = child;
    let stderrBuf = '';
    let lastSaveAt = 0;
    let curSpeed = '';

    child.stdout.setEncoding('utf8');
    let stdoutCarry = '';
    child.stdout.on('data', (chunk) => {
      stdoutCarry += chunk;
      const lines = stdoutCarry.split(/\r?\n/);
      stdoutCarry = lines.pop() || '';
      for (const line of lines) {
        if (line.startsWith('out_time_us=')) {
          const us = Number(line.slice(12));
          if (Number.isFinite(us) && durationSec > 0) {
            const pct = Math.max(0, Math.min(99, Math.round((us / (durationSec * 1_000_000)) * 100)));
            job.ffmpegPct = pct;
            if (curSpeed) job.ffmpegSpeed = curSpeed;
            const speedNum = parseFloat(curSpeed) || 0;
            if (speedNum > 0.05) {
              const remSec = Math.max(0, durationSec - us / 1_000_000);
              job.ffmpegEtaSec = Math.round(remSec / speedNum);
            }
          }
        } else if (line.startsWith('speed=')) {
          curSpeed = line.slice(6).trim();
        }
      }
      const now = Date.now();
      if (now - lastSaveAt >= 1200) {
        lastSaveAt = now;
        saveJob(jobDir, job);
      }
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => {
      stderrBuf += d;
      if (stderrBuf.length > 4000) stderrBuf = stderrBuf.slice(-4000);
    });

    child.on('error', (err) => {
      activeChild = null;
      reject(err);
    });

    child.on('close', (code) => {
      activeChild = null;
      if (job.status === 'cancelled') {
        reject(new Error('CANCELLED'));
        return;
      }
      if (code !== 0) {
        reject(new Error(`ffmpeg exited ${code}: ${stderrBuf.trim().slice(0, 260)}`));
        return;
      }
      job.ffmpegPct = 100;
      job.ffmpegEtaSec = 0;
      saveJob(jobDir, job);
      resolve();
    });
  });
}

function runFfmpegDecodeCheck(playlistPath, durationSec = 0) {
  return new Promise((resolve) => {
    const child = spawn(
      'ffmpeg',
      ['-v', 'error', '-i', playlistPath, '-map', '0:v:0', '-f', 'null', '-'],
      { windowsHide: true }
    );
    let errText = '';
    // Scale timeout for long 2–3h movies so large videos never fail Check #9 falsely!
    const timeoutMs = Math.max(180_000, Math.min(1_800_000, Math.round((durationSec || 600) * 600)));
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
    }, timeoutMs);
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => {
      errText += d;
      if (errText.length > 1500) errText = errText.slice(0, 1500);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0 && errText.trim().length === 0, error: errText.trim().slice(0, 220) });
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ ok: false, error: String(e?.message || e) });
    });
  });
}

/**
 * Strict 10-Point Verification Gate — runs ALL 10 checks before ANY segment uploads to Telegram!
 */
async function verifyHls10Checks(hlsDir, srcInfo, job, jobDir) {
  const checks = [];
  const record = (num, name, ok, detail) => {
    checks.push({ num, name, ok, detail });
    job.verifyChecks = checks;
    job.verifyPassed = checks.filter((c) => c.ok).length;
    saveJob(jobDir, job);
  };

  const playlistPath = path.join(hlsDir, 'index.m3u8');

  // Check 1: index.m3u8 exists & starts with #EXTM3U
  const playlistExists = fs.existsSync(playlistPath) && fs.statSync(playlistPath).size > 20;
  const rawM3u8 = playlistExists ? fs.readFileSync(playlistPath, 'utf8') : '';
  const { lines, segs } = parseM3u8Segments(rawM3u8);
  record(1, 'Playlist Exists & #EXTM3U Header', playlistExists && lines[0] === '#EXTM3U', playlistExists ? `${segs.length} segments listed` : 'index.m3u8 missing/empty');

  // Check 2: Playlist cleanly closed with #EXT-X-ENDLIST
  const hasEnd = lines.includes('#EXT-X-ENDLIST') && segs.length > 0;
  record(2, 'Playlist Closed (#EXT-X-ENDLIST)', hasEnd, hasEnd ? 'VOD playlist cleanly terminated' : 'Missing #EXT-X-ENDLIST or 0 segments');

  // Check 3: Exact sequential segment numbering (zero gaps)
  let seqOk = segs.length > 0;
  let seqDetail = `seg_00000..seg_${String(Math.max(0, segs.length - 1)).padStart(5, '0')}`;
  for (let i = 0; i < segs.length; i++) {
    const expected = `seg_${String(i).padStart(5, '0')}.ts`;
    if (segs[i].name !== expected) {
      seqOk = false;
      seqDetail = `Gap/mismatch at #${i}: got ${segs[i].name}`;
      break;
    }
  }
  record(3, 'Sequential Segment Numbers (Zero Gaps)', seqOk, seqDetail);

  // Check 4: Every segment exists & non-zero bytes
  let allExist = segs.length > 0;
  let existDetail = `${segs.length}/${segs.length} present`;
  let totalHlsBytes = 0;
  const segSizes = [];
  for (const seg of segs) {
    const p = path.join(hlsDir, seg.name);
    if (!fs.existsSync(p)) {
      allExist = false;
      existDetail = `Missing file: ${seg.name}`;
      break;
    }
    const sz = fs.statSync(p).size;
    if (sz <= 0) {
      allExist = false;
      existDetail = `Zero-byte corrupt file: ${seg.name}`;
      break;
    }
    segSizes.push(sz);
    totalHlsBytes += sz;
  }
  record(4, 'All Segment Files Exist & Non-Empty', allExist, allExist ? `${existDetail} (${(totalHlsBytes / (1024 * 1024)).toFixed(1)} MB)` : existDetail);

  // Check 5: No corrupt tiny outlier segments (< 4 KB for non-final segments)
  let sizeOk = segs.length > 0 && allExist;
  let sizeDetail = 'All segment sizes healthy';
  for (let i = 0; i < segSizes.length - 1; i++) {
    if (segSizes[i] < 4096) {
      sizeOk = false;
      sizeDetail = `${segs[i].name} unusually tiny (${segSizes[i]} B)`;
      break;
    }
  }
  record(5, 'No Tiny / Truncated Corrupt Segments', sizeOk, sizeDetail);

  // Check 6: Total declared duration matches source duration (±3% or ±6s)
  const declaredDur = segs.reduce((acc, s) => acc + s.duration, 0);
  const srcDur = srcInfo.durationSec || 0;
  const diffSec = Math.abs(declaredDur - srcDur);
  const tolSec = Math.max(6, srcDur * 0.03);
  const durOk = srcDur <= 0 ? declaredDur > 0 : diffSec <= tolSec;
  record(6, 'Duration Parity vs Original Video', durOk, `HLS ${declaredDur.toFixed(1)}s vs Original ${srcDur.toFixed(1)}s (diff ${diffSec.toFixed(1)}s)`);

  // Check 7: FFprobe valid video stream on FIRST, MIDDLE & LAST segments
  let probeOk = allExist && segs.length > 0;
  let probeDetail = 'First/Middle/Last segments decoded OK';
  if (probeOk) {
    const idxs = Array.from(new Set([0, Math.floor(segs.length / 2), segs.length - 1]));
    for (const idx of idxs) {
      try {
        const info = ffprobeJson(path.join(hlsDir, segs[idx].name), 15000);
        const vStream = (info.streams || []).find((s) => s.codec_type === 'video');
        if (!vStream || !Number(vStream.width)) {
          probeOk = false;
          probeDetail = `${segs[idx].name} missing valid video stream`;
          break;
        }
        const vCodec = String(vStream.codec_name || '').toLowerCase();
        if (vCodec && vCodec !== 'h264') {
          probeOk = false;
          probeDetail = `${segs[idx].name} video codec "${vCodec}" is not browser-universal H.264`;
          break;
        }
      } catch (e) {
        probeOk = false;
        probeDetail = `${segs[idx].name} probe failed: ${e.message}`;
        break;
      }
    }
  }
  record(7, 'FFprobe Decode + H.264 Check (1st/Mid/Last)', probeOk, probeDetail);

  // Check 8: Audio stream parity & browser-universal AAC codec check
  let audioOk = true;
  let audioDetail = srcInfo.hasAudio ? 'AAC audio stream verified' : 'Source has no audio';
  if (srcInfo.hasAudio && allExist && segs.length > 0) {
    try {
      const info = ffprobeJson(path.join(hlsDir, segs[0].name), 15000);
      const aStream = (info.streams || []).find((s) => s.codec_type === 'audio');
      if (!aStream) {
        audioOk = false;
        audioDetail = 'Missing audio stream in HLS segment!';
      } else {
        const aCodec = String(aStream.codec_name || '').toLowerCase();
        if (aCodec && aCodec !== 'aac') {
          audioOk = false;
          audioDetail = `Audio codec "${aCodec}" is not browser-universal AAC`;
        }
      }
    } catch (e) {
      audioOk = false;
      audioDetail = `Audio check error: ${e.message}`;
    }
  }
  record(8, 'Audio Stream Parity (AAC)', audioOk, audioDetail);

  // Check 9: Full playlist bitstream integrity check via ffmpeg -v error -f null -
  let decodeOk = false;
  let decodeDetail = 'Skipped (earlier check failed)';
  if (playlistExists && allExist && hasEnd) {
    const dec = await runFfmpegDecodeCheck(playlistPath, srcInfo.durationSec);
    decodeOk = dec.ok;
    decodeDetail = dec.ok ? 'Zero bitstream/decode errors across playlist' : (dec.error || 'Decode error detected');
  }
  record(9, 'Full Playlist Bitstream Integrity', decodeOk, decodeDetail);

  // Check 10: SHA-256 checksum & manifest lock for every file before Telegram upload
  let hashOk = allExist && segs.length > 0;
  let lockedSegments = [];
  if (hashOk) {
    try {
      for (let i = 0; i < segs.length; i++) {
        const seg = segs[i];
        const full = path.join(hlsDir, seg.name);
        lockedSegments.push({
          name: seg.name,
          duration: Math.round(seg.duration * 1000) / 1000,
          size: segSizes[i],
          sha256: sha256File(full),
          msgId: 0,
        });
      }
      const playlistHash = sha256File(playlistPath);
      job.playlistSha256 = playlistHash;
      hashOk = lockedSegments.length === segs.length;
    } catch (e) {
      hashOk = false;
      lockedSegments = [];
      record(10, 'SHA-256 Manifest Lock', false, `Hash error: ${e.message}`);
    }
  }
  if (checks.length === 9) {
    record(10, 'SHA-256 Manifest Lock', hashOk, hashOk ? `Locked ${lockedSegments.length} segment hashes + playlist` : 'Could not compute SHA-256 lock');
  }

  const allPassed = checks.length === 10 && checks.every((c) => c.ok);
  return { ok: allPassed, checks, totalHlsBytes, lockedSegments };
}

async function findHealthyUploadTargets() {
  const candidates = resolveUploadTargets();
  const checks = await Promise.all(
    candidates.map(async (t) => {
      try {
        const hr = await fetch(`${t.url}/health`, { signal: AbortSignal.timeout(t.isLocal ? 1500 : 4000) });
        if (!hr.ok) return null;
        const hj = await hr.json().catch(() => ({}));
        if (hj.ok && hj.connected) return t;
      } catch {
        // Offline / unreachable
      }
      return null;
    })
  );
  return checks.filter(Boolean);
}

async function uploadSegmentToBridge(target, filePath, channelId, fileName, caption) {
  const buf = fs.readFileSync(filePath);
  const headers = {
    'Content-Type': 'application/octet-stream',
    'Content-Length': String(buf.byteLength),
    'X-Lumina-Channel': channelId,
    'X-Lumina-FileName': fileName,
    'X-Lumina-Caption': caption,
  };
  if (target.key) headers['X-Lumina-Bridge-Key'] = target.key;
  else if (TG_BRIDGE_KEY) headers['X-Lumina-Bridge-Key'] = TG_BRIDGE_KEY;

  const res = await fetch(`${target.url}/upload-segment`, {
    method: 'POST',
    headers,
    body: buf,
    signal: AbortSignal.timeout(180_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok || !data.msgId) {
    const err = new Error(`[${target.name}] ${data.error || data.detail || `HTTP ${res.status}`}`);
    err.status = res.status;
    throw err;
  }
  return Number(data.msgId);
}

async function publishHlsJob(job) {
  const payload = {
    title: job.title,
    category: job.category || 'Movies',
    poster: job.poster || '',
    year: job.year || String(new Date().getFullYear()),
    quality: job.quality || '1080p',
    description: job.description || `${job.title} in LUMINA Cinema.`,
    tags: Array.isArray(job.tags) ? job.tags : [job.category || 'Movies'],
    durationSec: job.durationSec || 0,
    totalBytes: job.totalHlsBytes || 0,
    tgChannel: job.tgChannel,
    hlsSegments: (job.segments || []).map((s) => ({
      name: s.name,
      msgId: s.msgId,
      size: s.size,
      duration: s.duration,
    })),
  };

  const headers = { 'Content-Type': 'application/json' };
  if (ADMIN_SYNC_KEY) headers['X-Lumina-Admin-Key'] = ADMIN_SYNC_KEY;

  const res = await fetch(`${STUDIO_URL}/api/hls/publish`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok || !data.slug) {
    throw new Error(data.error || `Studio publish HTTP ${res.status}`);
  }
  return data;
}

async function verifyLivePlayback(slug, firstSegName) {
  const m3u8Res = await fetch(`${SITE_URL}/api/hls/${encodeURIComponent(slug)}/index.m3u8?fresh=1`, {
    signal: AbortSignal.timeout(20_000),
  });
  if (!m3u8Res.ok) throw new Error(`Live playlist HTTP ${m3u8Res.status}`);
  const m3u8Text = await m3u8Res.text();
  if (!m3u8Text.includes('#EXTM3U') || !m3u8Text.includes('#EXT-X-ENDLIST')) {
    throw new Error('Live playlist invalid or truncated');
  }
  const segRes = await fetch(`${SITE_URL}/api/hls/${encodeURIComponent(slug)}/${encodeURIComponent(firstSegName)}`, {
    headers: { Range: 'bytes=0-1023' },
    signal: AbortSignal.timeout(25_000),
  });
  if (!segRes.ok && segRes.status !== 206) {
    throw new Error(`Live segment HTTP ${segRes.status}`);
  }
  const segBuf = await segRes.arrayBuffer();
  if (segBuf.byteLength <= 0) {
    throw new Error('Live segment returned 0 bytes');
  }
  return true;
}

async function processOneJob(jobDir, job) {
  const sourcePath = path.join(jobDir, 'source', job.fileName);
  const hlsDir = path.join(jobDir, 'hls');

  // If resuming mid-uploading_tg and all segments already locked, jump straight to upload!
  const canResumeUpload =
    job.status === 'uploading_tg' &&
    Array.isArray(job.segments) &&
    job.segments.length > 0 &&
    job.verifyPassed === 10 &&
    fs.existsSync(hlsDir);

  const canResumePublish =
    (job.status === 'publishing' || job.status === 'verifying_live') &&
    Array.isArray(job.segments) &&
    job.segments.length > 0 &&
    job.segments.every((s) => Number(s.msgId) > 0);

  if (!canResumeUpload && !canResumePublish) {
    if (!fs.existsSync(sourcePath)) {
      job.status = 'error';
      job.lastError = `Source video file missing: ${job.fileName}`;
      saveJob(jobDir, job);
      return;
    }

    const tools = detectTools(true);
    if (!tools.ffmpegAvailable || !tools.ffprobeAvailable) {
      job.status = 'error';
      job.lastError = 'FFmpeg / FFprobe not installed on Home PC (run: winget install Gyan.FFmpeg)';
      saveJob(jobDir, job);
      return;
    }

    let srcProbe;
    try {
      srcProbe = ffprobeJson(sourcePath);
    } catch (e) {
      job.status = 'error';
      job.lastError = `Source ffprobe error: ${e.message}`;
      saveJob(jobDir, job);
      return;
    }
    const durationSec = Math.max(0, Number(srcProbe.format?.duration || 0));
    const aStream = (srcProbe.streams || []).find((s) => s.codec_type === 'audio') || null;
    const hasAudio = Boolean(aStream);
    const vStream = (srcProbe.streams || []).find((s) => s.codec_type === 'video') || {};
    const vCodecLower = String(vStream.codec_name || '').toLowerCase();
    const aCodecLower = String(aStream?.codec_name || '').toLowerCase();
    const srcInfo = {
      durationSec,
      hasAudio,
      width: Number(vStream.width || 0),
      height: Number(vStream.height || 0),
      codec: vCodecLower,
      audioCodec: aCodecLower,
    };
    job.durationSec = Math.round(durationSec);
    job.sourceCodec = vCodecLower + (aCodecLower ? `/${aCodecLower}` : '');
    job.sourceResolution = srcInfo.width && srcInfo.height ? `${srcInfo.width}x${srcInfo.height}` : '';
    saveJob(jobDir, job);

    // Pick fastest mode that is 100% playable in ALL web browsers (Chrome / Edge / Firefox / Safari / Android):
    //  - h264 + (aac or silent) -> lossless -c copy (instant!)
    //  - h264 + non-aac (eac3/ac3/dts/opus) -> lossless video copy + AAC audio transcode (fast!)
    //  - hevc/h265/vp9/av1 -> libx264 H.264 + AAC transcode (fixes browser black screen!)
    const preferredFirstMode =
      vCodecLower !== 'h264'
        ? 'reencode'
        : hasAudio && aCodecLower !== 'aac'
        ? 'copy-video-aac'
        : 'copy';

    // Retry loop: up to MAX_HLS_RETRIES — wipes broken hls/ and re-runs automatically!
    let verified = null;
    for (let attempt = (job.hlsAttempt || 0) + 1; attempt <= MAX_HLS_RETRIES; attempt++) {
      if (job.status === 'cancelled') return;
      safeRmDir(hlsDir);
      const runMode = attempt === 1 ? preferredFirstMode : 'reencode';
      job.hlsAttempt = attempt;
      job.ffmpegMode =
        runMode === 'copy'
          ? 'copy'
          : runMode === 'copy-video-aac'
          ? 'copy-video+aac'
          : 'reencode-h264-aac';
      job.ffmpegPct = 0;
      job.verifyPassed = 0;
      job.verifyChecks = [];
      job.lastError = '';
      job.status = 'converting';
      saveJob(jobDir, job);

      try {
        await runFfmpegHls(sourcePath, hlsDir, durationSec, runMode, job, jobDir);
      } catch (convErr) {
        if (String(convErr?.message || '') === 'CANCELLED') return;
        job.lastError = `FFmpeg attempt ${attempt}/${MAX_HLS_RETRIES} failed: ${convErr.message}`;
        safeRmDir(hlsDir);
        saveJob(jobDir, job);
        continue;
      }

      // Run strict 10-Point Verification Gate!
      job.status = 'verifying';
      saveJob(jobDir, job);
      const checkRes = await verifyHls10Checks(hlsDir, srcInfo, job, jobDir);
      if (checkRes.ok) {
        verified = checkRes;
        break;
      }
      const failedList = checkRes.checks.filter((c) => !c.ok).map((c) => `#${c.num} ${c.name}: ${c.detail}`).join(' | ');
      job.lastError = `Verification failed on attempt ${attempt}/${MAX_HLS_RETRIES} (${failedList}) — wiped & retrying HLS`;
      safeRmDir(hlsDir);
      saveJob(jobDir, job);
    }

    if (!verified) {
      job.status = 'error';
      job.lastError = job.lastError || `HLS failed all ${MAX_HLS_RETRIES} attempts`;
      saveJob(jobDir, job);
      return;
    }

    job.totalHlsBytes = verified.totalHlsBytes;
    job.totalSegments = verified.lockedSegments.length;
    job.segments = verified.lockedSegments;
    job.uploadedSegments = 0;
    job.uploadedHlsBytes = 0;
    job.tgUploadPct = 0;
    job.status = 'uploading_tg';
    job.lastError = '';
    saveJob(jobDir, job);
  }

  // Stage 3: Upload every verified segment to Telegram (uses local :8790 if running, else healthy Render bridges!)
  if (!canResumePublish) {
    // Wait up to 90s for any healthy local or Render Telegram bridge to connect
    let healthyTargets = [];
    for (let w = 0; w < 18; w++) {
      if (job.status === 'cancelled') return;
      healthyTargets = await findHealthyUploadTargets();
      if (healthyTargets.length > 0) break;
      const totalCfg = resolveUploadTargets().filter((t) => !t.isLocal).length;
      job.lastError =
        totalCfg > 0
          ? `Waiting for ${totalCfg} Render / local Telegram bridge(s) to connect...`
          : 'No Telegram upload bridge available! Home PC is DB-only — set TG_BRIDGE_URL_1 (or TG_BRIDGES_JSON / TG_UPLOAD_URLS) + TG_BRIDGE_KEY in pc-node/.env.';
      saveJob(jobDir, job);
      await new Promise((r) => setTimeout(r, 5000));
    }
    if (healthyTargets.length === 0) {
      job.status = 'uploading_tg';
      const totalCfg = resolveUploadTargets().filter((t) => !t.isLocal).length;
      job.lastError =
        totalCfg > 0
          ? 'Waiting for network / Render Telegram bridge (auto-retrying in 60s)'
          : 'No Render upload bridge configured in pc-node/.env (set TG_BRIDGE_URL_1 + TG_BRIDGE_KEY and restart PC node). Auto-retrying in 60s.';
      job.nextRetryAt = Date.now() + 60_000;
      saveJob(jobDir, job);
      return;
    }
    job.activeUploadBridge = healthyTargets.map((t) => t.name).join(', ');
    saveJob(jobDir, job);

    const channelId = job.tgChannel || DEFAULT_TG_CHANNEL;
    if (!channelId) {
      job.status = 'error';
      job.lastError = 'Telegram Channel ID is missing (enter -100... channel ID in Studio HLS form)';
      saveJob(jobDir, job);
      return;
    }
    const segs = job.segments || [];
    // Verify all un-uploaded segments still exist & match locked size after any power cut!
    for (const seg of segs) {
      if (Number(seg.msgId) > 0) continue;
      const segPath = path.join(hlsDir, seg.name);
      const ok = fs.existsSync(segPath) && fs.statSync(segPath).size === seg.size;
      if (!ok) {
        console.warn(`[hls-recovery] Segment ${seg.name} missing/corrupt after power cut — wiping hls/ and re-running FFmpeg!`);
        safeRmDir(hlsDir);
        job.status = 'queued_hls';
        job.hlsAttempt = 0;
        job.ffmpegPct = 0;
        job.verifyPassed = 0;
        job.verifyChecks = [];
        job.segments = [];
        job.uploadedSegments = 0;
        job.tgUploadPct = 0;
        job.lastError = `Segment ${seg.name} corrupted by power cut — restarting clean FFmpeg HLS`;
        saveJob(jobDir, job);
        return;
      }
    }
    let uploadedBytes = segs.filter((s) => Number(s.msgId) > 0).reduce((a, s) => a + s.size, 0);
    let uploadedCount = segs.filter((s) => Number(s.msgId) > 0).length;
    const totalBytes = Math.max(1, segs.reduce((a, s) => a + s.size, 0));

    for (let i = 0; i < segs.length; i++) {
      if (job.status === 'cancelled') return;
      const seg = segs[i];
      if (Number(seg.msgId) > 0) continue;

      const segPath = path.join(hlsDir, seg.name);
      if (!fs.existsSync(segPath)) {
        job.status = 'error';
        job.lastError = `Missing segment during upload: ${seg.name}`;
        saveJob(jobDir, job);
        return;
      }

      let msgId = 0;
      let lastErr = null;
      let authOrConfigError = false;
      for (let retry = 1; retry <= 4; retry++) {
        const targets = retry === 1 ? healthyTargets : await findHealthyUploadTargets();
        const attemptList = targets.length > 0 ? targets : healthyTargets;
        for (const target of attemptList) {
          try {
            msgId = await uploadSegmentToBridge(
              target,
              segPath,
              channelId,
              `${job.folderName}_${seg.name}`,
              `[LUMINA-HLS] ${job.title} | ${seg.name}`
            );
            job.activeUploadBridge = target.name;
            break;
          } catch (err) {
            lastErr = err;
            if (err?.status === 400 || err?.status === 403 || err?.status === 413) {
              authOrConfigError = true;
            }
          }
        }
        if (msgId) break;
        if (retry < 4) await new Promise((r) => setTimeout(r, retry * 3000));
      }
      if (!msgId) {
        if (authOrConfigError && healthyTargets.length === 1) {
          job.status = 'error';
          job.lastError = `Telegram upload rejected on ${seg.name}: ${lastErr?.message || 'check BRIDGE_KEY / Channel ID'}`;
        } else {
          // Keep ALL already-uploaded segments safe and auto-resume from this exact segment in 60s!
          job.status = 'uploading_tg';
          job.nextRetryAt = Date.now() + 60_000;
          job.lastError = `Upload paused at ${seg.name} (${lastErr?.message || 'network'}) — auto-resuming in 60s (progress preserved!)`;
        }
        saveJob(jobDir, job);
        return;
      }
      seg.msgId = msgId;
      uploadedCount++;
      uploadedBytes += seg.size;
      job.uploadedSegments = uploadedCount;
      job.uploadedHlsBytes = uploadedBytes;
      job.tgUploadPct = Math.min(100, Math.round((uploadedBytes / totalBytes) * 100));
      job.lastError = '';
      saveJob(jobDir, job);
    }

    job.tgUploadPct = 100;
    job.status = 'publishing';
    saveJob(jobDir, job);
  }

  // Stage 4: Publish to Website + APK via Studio
  if (!job.publishedSlug) {
    try {
      const pub = await publishHlsJob(job);
      job.publishedSlug = pub.slug;
      job.publishedVersion = pub.version || '';
      job.status = 'verifying_live';
      saveJob(jobDir, job);
    } catch (pubErr) {
      // Transient network / Studio hiccup after power cut -> auto-retry in 60s instead of permanent failure!
      job.status = 'publishing';
      job.nextRetryAt = Date.now() + 60_000;
      job.lastError = `Publish waiting to retry (${pubErr.message}) — auto-retry in 60s`;
      saveJob(jobDir, job);
      return;
    }
  }

  // Stage 5: Live End-to-End Playback Check (playlist + first segment HTTP 200!)
  try {
    const firstSeg = job.segments?.[0]?.name || 'seg_00000.ts';
    await verifyLivePlayback(job.publishedSlug, firstSeg);
  } catch (liveErr) {
    // Keep PC copy SAFE & auto-retry live check every 60s until CDN/bridge responds 200 OK!
    job.status = 'verifying_live';
    job.nextRetryAt = Date.now() + 60_000;
    job.lastError = `Live check waiting to retry (PC copy kept safe!): ${liveErr.message}`;
    saveJob(jobDir, job);
    return;
  }

  // Stage 6: Live Verified -> PERMANENTLY DELETE source & hls files from Home PC!
  const freedBytes = folderSizeBytes(jobDir);
  job.status = 'done';
  job.cleanedUp = true;
  job.freedBytes = freedBytes;
  job.completedAt = new Date().toISOString();
  job.lastError = '';
  saveJob(jobDir, job);
  appendHistory({
    ...job,
    segments: undefined,
    segmentCount: job.totalSegments || 0,
    diskBytes: 0,
  });
  safeRmDir(jobDir);
  console.log(`[hls] DONE & CLEANED: "${job.title}" -> /api/hls/${job.publishedSlug}/index.m3u8 (freed ${(freedBytes / (1024 * 1024)).toFixed(1)} MB)`);
}

async function runPipelineLoop() {
  if (loopRunning) return;
  loopRunning = true;
  try {
    while (true) {
      let next = null;
      if (hlsRoot && fs.existsSync(hlsRoot)) {
        for (const ent of fs.readdirSync(hlsRoot, { withFileTypes: true })) {
          if (!ent.isDirectory()) continue;
          const dir = path.join(hlsRoot, ent.name);
          const job = readJsonSafe(path.join(dir, 'job.json'));
          if (job && ['queued_hls', 'converting', 'verifying', 'uploading_tg', 'publishing', 'verifying_live'].includes(job.status)) {
            if (job.nextRetryAt && Date.now() < Number(job.nextRetryAt)) continue;
            next = { dir, job };
            break;
          }
        }
      }
      if (!next) break;
      activeJobId = next.job.id;
      try {
        await processOneJob(next.dir, next.job);
      } catch (err) {
        next.job.status = 'error';
        next.job.lastError = String(err?.message || err);
        saveJob(next.dir, next.job);
      } finally {
        activeJobId = null;
      }
    }
  } finally {
    loopRunning = false;
  }
}

export function initHlsPipeline(dataDir) {
  hlsRoot = path.join(dataDir, 'hls-jobs');
  historyFile = path.join(dataDir, 'hls-history.json');
  fs.mkdirSync(hlsRoot, { recursive: true });

  // Power-cut recovery on boot: clean orphan *.tmp files, finish interrupted cleanup, wipe broken hls/!
  let resumed = 0;
  cleanOrphanTmpFiles(hlsRoot);
  for (const ent of fs.readdirSync(hlsRoot, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    const dir = path.join(hlsRoot, ent.name);
    const job = readJsonSafe(path.join(dir, 'job.json'));
    if (!job) continue;
    if (job.status === 'done' && job.cleanedUp) {
      console.log(`[hls-recovery] Finishing interrupted cleanup for "${job.title}"...`);
      safeRmDir(dir);
      continue;
    }
    if (job.status === 'converting' || job.status === 'verifying') {
      console.log(`[hls-recovery] Power cut detected during "${job.status}" for "${job.title}" — wiping broken hls/ and restarting FFmpeg!`);
      safeRmDir(path.join(dir, 'hls'));
      job.status = 'queued_hls';
      job.ffmpegPct = 0;
      job.verifyPassed = 0;
      job.verifyChecks = [];
      job.nextRetryAt = 0;
      job.lastError = 'Recovered after power cut — restarting clean HLS conversion';
      saveJob(dir, job);
      resumed++;
    } else if (job.status === 'receiving') {
      // Sync actual flushed bytes on disk so Studio can resume upload seamlessly!
      const srcPath = path.join(dir, 'source', job.fileName || '');
      const actual = fs.existsSync(srcPath) ? fs.statSync(srcPath).size : 0;
      job.receivedBytes = actual;
      job.uploadToPcPct = job.totalBytes > 0 ? Math.min(100, Math.round((actual / job.totalBytes) * 100)) : 0;
      saveJob(dir, job);
    } else if (['queued_hls', 'uploading_tg', 'publishing', 'verifying_live'].includes(job.status)) {
      job.nextRetryAt = 0;
      saveJob(dir, job);
      resumed++;
    }
  }
  if (resumed > 0) {
    console.log(`[hls-recovery] Resuming ${resumed} pending HLS job(s)...`);
    setTimeout(() => void runPipelineLoop(), 4000);
  }
  // Background auto-retry timer (every 60s) wakes jobs waiting for internet / TG bridge after power cuts!
  setInterval(() => void runPipelineLoop(), 60_000).unref();
}

export async function handleHlsRoute(req, res, url, { sendJson, readJsonBody, getDbSizeBytes, maxDbBytes }) {
  if (!url.pathname.startsWith('/hls/')) return false;

  if (req.method === 'GET' && url.pathname === '/hls/status') {
    const tools = detectTools(false);
    const healthyTargets = await findHealthyUploadTargets();
    const tgBridgeReady = healthyTargets.length > 0;
    const pool = computeSharedPool(getDbSizeBytes(), maxDbBytes);
    sendJson(res, 200, {
      ok: true,
      ...tools,
      tgBridgeReady,
      uploadTargetsConfigured: resolveUploadTargets().filter((t) => !t.isLocal).length,
      healthyUploadBridges: healthyTargets.map((t) => t.name),
      activeJobId,
      diskUsedBytes: pool.dbUsedBytes,
      hlsDiskBytes: pool.hlsUsedBytes,
      maxDbBytes: pool.maxTotalBytes,
      pool,
      jobs: listAllJobs(),
    });
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/hls/jobs') {
    const body = await readJsonBody(req, 2 * 1024 * 1024);
    const title = String(body.title || '').trim();
    const totalBytes = Math.max(0, Number(body.totalBytes || 0));
    if (!title || totalBytes <= 0) {
      sendJson(res, 400, { error: 'title and totalBytes are required' });
      return true;
    }
    // Dynamic 50 GB HLS temp cap inside shared 150 GB total pool!
    // (When HLS temp is empty, ALL 150 GB is available to the Database!)
    const pool = computeSharedPool(getDbSizeBytes(), maxDbBytes);
    const neededBytes = totalBytes * 2; // source + temporary HLS copy before auto-delete
    if (neededBytes > pool.availableForHlsBytes) {
      sendJson(res, 507, {
        error: 'HLS_TEMP_POOL_CAP',
        message: `Need ${(neededBytes / (1024 ** 3)).toFixed(2)} GB in HLS temp pool (max ${MAX_HLS_GB} GB inside shared 150 GB pool). Free right now: ${(pool.availableForHlsBytes / (1024 ** 3)).toFixed(2)} GB.`,
        pool,
      });
      return true;
    }
    const baseFolder = sanitizeFolderName(title);
    let folderName = baseFolder;
    let suf = 2;
    while (fs.existsSync(jobDirForFolder(folderName))) {
      folderName = `${baseFolder} (${suf++})`;
    }
    const jobId = `hls-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
    const jobDir = jobDirForFolder(folderName);
    fs.mkdirSync(path.join(jobDir, 'source'), { recursive: true });
    const fileName = sanitizeFileName(body.fileName || `${folderName}.mp4`);
    // Pre-create empty source file once so parallel chunk writes safely open with 'r+' (no truncation race)
    const sourcePath = path.join(jobDir, 'source', fileName);
    fs.closeSync(fs.openSync(sourcePath, 'w'));

    const job = {
      id: jobId,
      folderName,
      title,
      category: String(body.category || 'Movies').trim() || 'Movies',
      poster: String(body.poster || '').trim(),
      year: String(body.year || new Date().getFullYear()).trim(),
      quality: String(body.quality || '1080p').trim(),
      description: String(body.description || '').trim(),
      tags: Array.isArray(body.tags)
        ? body.tags.map((t) => String(t).trim()).filter(Boolean)
        : String(body.tags || '').split(',').map((t) => t.trim()).filter(Boolean),
      tgChannel: String(body.tgChannel || DEFAULT_TG_CHANNEL).trim(),
      fileName,
      totalBytes,
      receivedBytes: 0,
      uploadToPcPct: 0,
      status: 'receiving',
      hlsAttempt: 0,
      ffmpegMode: 'copy',
      ffmpegPct: 0,
      ffmpegSpeed: '',
      ffmpegEtaSec: null,
      verifyPassed: 0,
      verifyChecks: [],
      totalSegments: 0,
      uploadedSegments: 0,
      tgUploadPct: 0,
      publishedSlug: '',
      cleanedUp: false,
      freedBytes: 0,
      lastError: '',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    saveJob(jobDir, job);
    jobDirCache.set(jobId, jobDir);
    receivingJobsCache.set(jobId, job);
    jobRangesMap.set(jobId, []);
    lastChunkSaveMap.set(jobId, Date.now());
    sendJson(res, 200, { ok: true, jobId, folderName, job });
    return true;
  }

  const chunkMatch = url.pathname.match(/^\/hls\/jobs\/([a-zA-Z0-9_-]+)\/chunk$/);
  if (req.method === 'POST' && chunkMatch) {
    const jobId = chunkMatch[1];
    const found = findJobDirById(jobId);
    if (!found) {
      sendJson(res, 404, { error: 'Job not found' });
      return true;
    }
    if (found.job.status !== 'receiving') {
      sendJson(res, 409, { error: `Job is not receiving uploads (status: ${found.job.status})` });
      return true;
    }
    const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
    const sourcePath = path.join(found.dir, 'source', found.job.fileName);
    fs.mkdirSync(path.dirname(sourcePath), { recursive: true });
    // Ensure file exists before opening 'r+' (handles jobs created before pre-create patch or after cleanup)
    if (!fs.existsSync(sourcePath)) {
      fs.closeSync(fs.openSync(sourcePath, 'w'));
    }
    const fh = await fs.promises.open(sourcePath, 'r+');
    let written = 0;
    let pendingParts = [];
    let pendingBytes = 0;
    const flushPending = async () => {
      if (pendingBytes <= 0) return;
      const merged = pendingParts.length === 1 ? pendingParts[0] : Buffer.concat(pendingParts, pendingBytes);
      pendingParts = [];
      pendingBytes = 0;
      await fh.write(merged, 0, merged.length, offset + written);
      written += merged.length;
    };
    try {
      for await (const chunk of req) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (buf.length === 0) continue;
        pendingParts.push(buf);
        pendingBytes += buf.length;
        if (pendingBytes >= WRITE_COALESCE_BYTES) {
          await flushPending();
        }
      }
      await flushPending();
      // No per-chunk fsync: single fsync happens once inside /finalize-upload for maximum upload speed!
    } finally {
      await fh.close();
    }

    // If user cancelled or deleted this job while chunk was in flight, do not recreate job.json or update caches
    if (!jobDirCache.has(jobId) || found.job.status !== 'receiving') {
      sendJson(res, 409, { error: 'Job was cancelled or removed during chunk upload' });
      return true;
    }

    // Track exact unique byte ranges (safe for parallel out-of-order chunks!)
    const prevRanges = jobRangesMap.get(jobId) || (found.job.receivedBytes > 0 ? [[0, found.job.receivedBytes]] : []);
    const nextRanges = mergeByteRange(prevRanges, offset, offset + written);
    jobRangesMap.set(jobId, nextRanges);
    const exactReceived = sumByteRanges(nextRanges);
    const pct = found.job.totalBytes > 0
      ? Math.min(100, Math.round((exactReceived / found.job.totalBytes) * 100))
      : 0;

    found.job.receivedBytes = exactReceived;
    found.job.uploadToPcPct = pct;
    receivingJobsCache.set(jobId, found.job);

    // Throttle atomic job.json writes to at most once every 2.5s per job (eliminates 95%+ blocking disk flushes)
    const now = Date.now();
    const lastSaved = lastChunkSaveMap.get(jobId) || 0;
    if (now - lastSaved >= CHUNK_JOB_SAVE_INTERVAL_MS || (found.job.totalBytes > 0 && exactReceived >= found.job.totalBytes)) {
      lastChunkSaveMap.set(jobId, now);
      saveJob(found.dir, found.job);
    }

    sendJson(res, 200, { ok: true, receivedBytes: exactReceived, uploadToPcPct: pct, chunkBytes: written });
    return true;
  }

  const resumeMatch = url.pathname.match(/^\/hls\/jobs\/([a-zA-Z0-9_-]+)\/resume-info$/);
  if (req.method === 'GET' && resumeMatch) {
    const found = findJobDirById(resumeMatch[1]);
    if (!found) {
      sendJson(res, 404, { error: 'Job not found' });
      return true;
    }
    const sourcePath = path.join(found.dir, 'source', found.job.fileName);
    const actualDiskBytes = fs.existsSync(sourcePath) ? fs.statSync(sourcePath).size : 0;
    sendJson(res, 200, {
      ok: true,
      jobId: found.job.id,
      status: found.job.status,
      actualDiskBytes,
      totalBytes: found.job.totalBytes || 0,
    });
    return true;
  }

  const finalizeMatch = url.pathname.match(/^\/hls\/jobs\/([a-zA-Z0-9_-]+)\/finalize-upload$/);
  if (req.method === 'POST' && finalizeMatch) {
    const jobId = finalizeMatch[1];
    const found = findJobDirById(jobId);
    if (!found) {
      sendJson(res, 404, { error: 'Job not found' });
      return true;
    }
    const sourcePath = path.join(found.dir, 'source', found.job.fileName);
    if (!fs.existsSync(sourcePath)) {
      sendJson(res, 400, { error: 'Uploaded source file is missing on disk' });
      return true;
    }
    // Single power-cut-safe fsync after all parallel chunks finish
    const fh = await fs.promises.open(sourcePath, 'r+');
    try {
      await fh.sync();
    } finally {
      await fh.close();
    }
    const actualSize = fs.statSync(sourcePath).size;
    if (actualSize <= 0) {
      sendJson(res, 400, { error: 'Uploaded source file is empty' });
      return true;
    }
    const expectedTotal = Number(found.job.totalBytes || 0);
    if (expectedTotal > 0 && actualSize !== expectedTotal) {
      sendJson(res, 400, {
        error: 'INCOMPLETE_UPLOAD',
        message: `Expected ${expectedTotal} bytes but disk file is ${actualSize} bytes. Retry upload before HLS conversion.`,
        actualSize,
        expectedTotal,
      });
      return true;
    }
    const trackedRanges = jobRangesMap.get(jobId);
    if (trackedRanges && trackedRanges.length > 0) {
      const covered = sumByteRanges(trackedRanges);
      const contiguous = trackedRanges.length === 1 && trackedRanges[0][0] === 0 && trackedRanges[0][1] === actualSize;
      if (!contiguous || covered !== actualSize) {
        sendJson(res, 400, {
          error: 'INCOMPLETE_CHUNKS',
          message: `Missing chunk range detected (${covered} / ${actualSize} bytes received). Please re-send missing chunks.`,
          receivedBytes: covered,
          expectedTotal: actualSize,
        });
        return true;
      }
    }
    found.job.receivedBytes = actualSize;
    found.job.totalBytes = actualSize;
    found.job.uploadToPcPct = 100;
    found.job.status = 'queued_hls';
    found.job.lastError = '';
    clearUploadCaches(jobId);
    saveJob(found.dir, found.job);
    void runPipelineLoop();
    sendJson(res, 200, { ok: true, status: 'queued_hls', job: found.job });
    return true;
  }

  const retryMatch = url.pathname.match(/^\/hls\/jobs\/([a-zA-Z0-9_-]+)\/retry$/);
  if (req.method === 'POST' && retryMatch) {
    const found = findJobDirById(retryMatch[1]);
    if (!found) {
      sendJson(res, 404, { error: 'Job not found' });
      return true;
    }
    const hlsDir = path.join(found.dir, 'hls');
    const segs = Array.isArray(found.job.segments) ? found.job.segments : [];
    const allUploaded = segs.length > 0 && segs.every((s) => Number(s.msgId) > 0);
    if (allUploaded) {
      found.job.status = found.job.publishedSlug ? 'verifying_live' : 'publishing';
      found.job.nextRetryAt = 0;
      found.job.lastError = '';
    } else if (found.job.verifyPassed === 10 && segs.length > 0 && fs.existsSync(hlsDir)) {
      found.job.status = 'uploading_tg';
      found.job.nextRetryAt = 0;
      found.job.lastError = '';
    } else {
      safeRmDir(hlsDir);
      found.job.status = 'queued_hls';
      found.job.hlsAttempt = 0;
      found.job.ffmpegPct = 0;
      found.job.verifyPassed = 0;
      found.job.verifyChecks = [];
      found.job.nextRetryAt = 0;
      found.job.lastError = '';
    }
    saveJob(found.dir, found.job);
    void runPipelineLoop();
    sendJson(res, 200, { ok: true, job: found.job });
    return true;
  }

  const cancelMatch = url.pathname.match(/^\/hls\/jobs\/([a-zA-Z0-9_-]+)\/cancel$/);
  if (req.method === 'POST' && cancelMatch) {
    const found = findJobDirById(cancelMatch[1]);
    if (!found) {
      sendJson(res, 404, { error: 'Job not found' });
      return true;
    }
    clearUploadCaches(found.job.id);
    found.job.status = 'cancelled';
    found.job.lastError = 'Cancelled by user';
    saveJob(found.dir, found.job);
    if (activeJobId === found.job.id && activeChild) {
      try { activeChild.kill('SIGKILL'); } catch {}
    }
    sendJson(res, 200, { ok: true });
    return true;
  }

  const delMatch = url.pathname.match(/^\/hls\/jobs\/([a-zA-Z0-9_-]+)$/);
  if (req.method === 'DELETE' && delMatch) {
    const found = findJobDirById(delMatch[1]);
    clearUploadCaches(delMatch[1]);
    if (found) {
      if (activeJobId === found.job.id && activeChild) {
        found.job.status = 'cancelled';
        try { activeChild.kill('SIGKILL'); } catch {}
      }
      safeRmDir(found.dir);
    }
    sendJson(res, 200, { ok: true });
    return true;
  }

  sendJson(res, 404, { error: 'Unknown HLS endpoint' });
  return true;
}
