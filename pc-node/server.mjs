import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { initHlsPipeline, handleHlsRoute, computeSharedPool } from './hlsPipeline.mjs';

const PORT = Number(process.env.PORT || 8788);
const DATA_DIR = path.resolve(process.env.LUMINA_DATA_DIR || './lumina-data');
const DB_PATH = path.join(DATA_DIR, 'lumina-metadata.sqlite');
const NODE_KEY = String(process.env.PC_NODE_KEY || '').trim();
const MAX_DB_GB = Math.max(1, Number(process.env.MAX_DB_GB || 150));
const MAX_DB_BYTES = Math.floor(MAX_DB_GB * 1024 * 1024 * 1024);
const PAGE_SIZE = 50;

const POSTERS_DIR = path.join(DATA_DIR, 'posters');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(POSTERS_DIR, { recursive: true });

// Node.js 22.5+ built-in zero-dependency SQLite (power-cut safe with WAL + synchronous=FULL)
let db = null;
let storageMode = 'sqlite-wal';

try {
  const { DatabaseSync } = await import('node:sqlite');
  db = new DatabaseSync(DB_PATH);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS items (
      slug TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      title_lower TEXT NOT NULL,
      category TEXT NOT NULL,
      category_key TEXT NOT NULL,
      year TEXT NOT NULL DEFAULT '',
      hidden INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_items_cat_order ON items (hidden, category_key, sort_order, slug);
    CREATE INDEX IF NOT EXISTS idx_items_title ON items (hidden, title_lower);
    CREATE TABLE IF NOT EXISTS vault (
      slug TEXT PRIMARY KEY,
      json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS changelog (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sha TEXT NOT NULL,
      message TEXT NOT NULL,
      total_items INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
  `);
} catch (err) {
  console.warn('[pc-node] node:sqlite unavailable (use Node.js 22.5+); running JSON fallback mode:', err?.message);
  storageMode = 'json-fallback';
}

const FALLBACK_CATALOG_FILE = path.join(DATA_DIR, 'catalog-fallback.json');
const FALLBACK_VAULT_FILE = path.join(DATA_DIR, 'vault-fallback.json');
const FALLBACK_HISTORY_FILE = path.join(DATA_DIR, 'history-fallback.json');

function normalizeCategoryKey(category) {
  return (
    String(category || 'uncategorized')
      .trim()
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'uncategorized'
  );
}

function timingSafeEqualStr(a, b) {
  const ab = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

function checkAuth(req) {
  if (!NODE_KEY) return false;
  const provided = String(req.headers['x-lumina-pc-key'] || '');
  return timingSafeEqualStr(provided, NODE_KEY);
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function readJsonBody(req, maxBytes = 20 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) {
        reject(new Error('Body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function atomicWriteJson(filePath, data) {
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
  fs.renameSync(tmp, filePath);
}

function loadFallback() {
  const catalog = fs.existsSync(FALLBACK_CATALOG_FILE)
    ? JSON.parse(fs.readFileSync(FALLBACK_CATALOG_FILE, 'utf8'))
    : { version: '1.0.0', items: [] };
  const vault = fs.existsSync(FALLBACK_VAULT_FILE)
    ? JSON.parse(fs.readFileSync(FALLBACK_VAULT_FILE, 'utf8'))
    : {};
  return { catalog, vault };
}

function getDbSizeBytes() {
  let total = 0;
  for (const f of [DB_PATH, `${DB_PATH}-wal`, `${DB_PATH}-shm`, FALLBACK_CATALOG_FILE, FALLBACK_VAULT_FILE]) {
    try {
      if (fs.existsSync(f)) total += fs.statSync(f).size;
    } catch {
      // Ignore stat error
    }
  }
  return total;
}

function getMetaPayload() {
  if (db) {
    const metaRow = db.prepare('SELECT value FROM meta WHERE key = ?').get('site_meta');
    const baseMeta = metaRow ? JSON.parse(metaRow.value) : { version: '1.0.0' };
    const totalRow = db.prepare('SELECT COUNT(*) AS cnt FROM items WHERE hidden = 0').get();
    const totalItems = Number(totalRow?.cnt || 0);
    const catRows = db
      .prepare('SELECT category_key, MAX(category) AS label, COUNT(*) AS cnt FROM items WHERE hidden = 0 GROUP BY category_key')
      .all();
    const categories = {};
    for (const r of catRows) {
      const cnt = Number(r.cnt || 0);
      categories[r.category_key] = {
        label: r.label,
        key: r.category_key,
        totalItems: cnt,
        totalPages: Math.max(1, Math.ceil(cnt / PAGE_SIZE)),
      };
    }
    return {
      version: baseMeta.version || '1.0.0',
      pageSize: PAGE_SIZE,
      totalItems,
      totalPagesAll: Math.max(1, Math.ceil(totalItems / PAGE_SIZE)),
      categories,
      updatedAt: new Date().toISOString(),
      streamBaseUrl: baseMeta.streamBaseUrl,
      heroTitle: baseMeta.heroTitle,
      heroSlugs: baseMeta.heroSlugs,
      siteConfig: baseMeta.siteConfig,
      node: 'home-pc',
    };
  }
  const { catalog } = loadFallback();
  const visible = (catalog.items || []).filter((i) => i && i.slug && !i.hidden);
  const categories = {};
  for (const i of visible) {
    const key = normalizeCategoryKey(i.category);
    const cur = categories[key] || { label: i.category, key, totalItems: 0, totalPages: 1 };
    cur.totalItems++;
    cur.totalPages = Math.max(1, Math.ceil(cur.totalItems / PAGE_SIZE));
    categories[key] = cur;
  }
  return {
    version: catalog.version || '1.0.0',
    pageSize: PAGE_SIZE,
    totalItems: visible.length,
    totalPagesAll: Math.max(1, Math.ceil(visible.length / PAGE_SIZE)),
    categories,
    updatedAt: new Date().toISOString(),
    streamBaseUrl: catalog.streamBaseUrl,
    heroTitle: catalog.heroTitle,
    heroSlugs: catalog.heroSlugs,
    siteConfig: catalog.siteConfig,
    node: 'home-pc',
  };
}

function getPagePayload(categoryParam, pageParam) {
  const cleanCat = String(categoryParam || 'all').trim();
  const isAll = !cleanCat || cleanCat.toLowerCase() === 'all';
  const scopeKey = isAll ? 'all' : normalizeCategoryKey(cleanCat);
  const page = Math.max(1, Math.floor(Number(pageParam) || 1));
  const offset = (page - 1) * PAGE_SIZE;

  if (db) {
    const metaRow = db.prepare('SELECT value FROM meta WHERE key = ?').get('site_meta');
    const version = (metaRow ? JSON.parse(metaRow.value).version : '1.0.0') || '1.0.0';
    const totalRow = isAll
      ? db.prepare('SELECT COUNT(*) AS cnt FROM items WHERE hidden = 0').get()
      : db.prepare('SELECT COUNT(*) AS cnt FROM items WHERE hidden = 0 AND category_key = ?').get(scopeKey);
    const totalItems = Number(totalRow?.cnt || 0);
    const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
    const rows = isAll
      ? db
          .prepare('SELECT json FROM items WHERE hidden = 0 ORDER BY sort_order ASC, slug ASC LIMIT ? OFFSET ?')
          .all(PAGE_SIZE, offset)
      : db
          .prepare('SELECT json FROM items WHERE hidden = 0 AND category_key = ? ORDER BY sort_order ASC, slug ASC LIMIT ? OFFSET ?')
          .all(scopeKey, PAGE_SIZE, offset);
    const items = rows.map((r) => JSON.parse(r.json));
    return {
      version,
      scope: scopeKey,
      label: isAll ? 'All' : items[0]?.category || cleanCat,
      page,
      pageSize: PAGE_SIZE,
      totalItems,
      totalPages,
      hasMore: page < totalPages,
      items,
    };
  }

  const { catalog } = loadFallback();
  const visible = (catalog.items || []).filter((i) => i && i.slug && !i.hidden);
  const filtered = isAll ? visible : visible.filter((i) => normalizeCategoryKey(i.category) === scopeKey);
  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  const slice = filtered.slice(offset, offset + PAGE_SIZE);
  return {
    version: catalog.version || '1.0.0',
    scope: scopeKey,
    label: isAll ? 'All' : slice[0]?.category || cleanCat,
    page,
    pageSize: PAGE_SIZE,
    totalItems,
    totalPages,
    hasMore: page < totalPages,
    items: slice,
  };
}

function getSearchPayload(query, categoryParam, pageParam, limitParam) {
  const qLower = String(query || '').trim().toLowerCase();
  const cleanCat = String(categoryParam || 'all').trim();
  const isAll = !cleanCat || cleanCat.toLowerCase() === 'all';
  const scopeKey = isAll ? 'all' : normalizeCategoryKey(cleanCat);
  const page = Math.max(1, Math.floor(Number(pageParam) || 1));
  const limit = Math.min(50, Math.max(1, Math.floor(Number(limitParam) || 24)));
  const offset = (page - 1) * limit;

  if (!qLower) {
    const p = getPagePayload(cleanCat, page);
    return { version: p.version, query, category: cleanCat, page, limit: p.pageSize, totalMatches: p.totalItems, hasMore: p.hasMore, items: p.items };
  }

  if (db) {
    const escaped = qLower.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
    const like = `%${escaped}%`;
    const metaRow = db.prepare('SELECT value FROM meta WHERE key = ?').get('site_meta');
    const version = (metaRow ? JSON.parse(metaRow.value).version : '1.0.0') || '1.0.0';
    const totalRow = isAll
      ? db.prepare("SELECT COUNT(*) AS cnt FROM items WHERE hidden = 0 AND (title_lower LIKE ? ESCAPE '\\' OR category_key LIKE ? ESCAPE '\\')").get(like, like)
      : db.prepare("SELECT COUNT(*) AS cnt FROM items WHERE hidden = 0 AND category_key = ? AND title_lower LIKE ? ESCAPE '\\'").get(scopeKey, like);
    const rows = isAll
      ? db.prepare("SELECT json FROM items WHERE hidden = 0 AND (title_lower LIKE ? ESCAPE '\\' OR category_key LIKE ? ESCAPE '\\') ORDER BY sort_order ASC, slug ASC LIMIT ? OFFSET ?").all(like, like, limit, offset)
      : db.prepare("SELECT json FROM items WHERE hidden = 0 AND category_key = ? AND title_lower LIKE ? ESCAPE '\\' ORDER BY sort_order ASC, slug ASC LIMIT ? OFFSET ?").all(scopeKey, like, limit, offset);
    const totalMatches = Number(totalRow?.cnt || 0);
    const items = rows.map((r) => JSON.parse(r.json));
    return { version, query, category: cleanCat, page, limit, totalMatches, hasMore: offset + items.length < totalMatches, items };
  }

  const { catalog } = loadFallback();
  const matches = (catalog.items || []).filter(
    (i) =>
      i &&
      !i.hidden &&
      (isAll || normalizeCategoryKey(i.category) === scopeKey) &&
      (String(i.title || '').toLowerCase().includes(qLower) || String(i.category || '').toLowerCase().includes(qLower))
  );
  const items = matches.slice(offset, offset + limit);
  return { version: catalog.version || '1.0.0', query, category: cleanCat, page, limit, totalMatches: matches.length, hasMore: offset + items.length < matches.length, items };
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://localhost:${PORT}`);

    if (url.pathname === '/' || url.pathname === '/health') {
      const meta = getMetaPayload();
      const dbSizeBytes = getDbSizeBytes();
      let vaultCount = 0;
      let changelogCount = 0;
      let lastCommitMessage = '';
      let lastCommitDate = '';
      if (db) {
        vaultCount = Number(db.prepare('SELECT COUNT(*) AS c FROM vault').get()?.c || 0);
        changelogCount = Number(db.prepare('SELECT COUNT(*) AS c FROM changelog').get()?.c || 0);
        const latest = db.prepare('SELECT message, created_at FROM changelog ORDER BY id DESC LIMIT 1').get();
        if (latest) {
          lastCommitMessage = String(latest.message || '').slice(0, 120);
          lastCommitDate = String(latest.created_at || '');
        }
      } else {
        try {
          const fb = loadFallback();
          vaultCount = Object.keys(fb.vault || {}).length;
          if (fs.existsSync(FALLBACK_HISTORY_FILE)) {
            const hist = JSON.parse(fs.readFileSync(FALLBACK_HISTORY_FILE, 'utf8'));
            if (Array.isArray(hist)) {
              changelogCount = hist.length;
              if (hist[0]) {
                lastCommitMessage = String(hist[0].message || '').slice(0, 120);
                lastCommitDate = String(hist[0].date || '');
              }
            }
          }
        } catch {
          // Ignore optional count errors on /health
        }
      }
      let posterCount = 0;
      try {
        if (fs.existsSync(POSTERS_DIR)) {
          posterCount = fs.readdirSync(POSTERS_DIR).filter((f) => !f.startsWith('.') && /\.(jpg|jpeg|png|webp|gif)$/i.test(f)).length;
        }
      } catch {
        // Ignore
      }
      const pool = computeSharedPool(dbSizeBytes, MAX_DB_BYTES);
      const storagePercent = Math.min(100, Math.round((pool.totalUsedBytes / MAX_DB_BYTES) * 10000) / 100);
      return sendJson(res, 200, {
        ok: true,
        service: 'lumina-pc-node',
        mode: storageMode,
        totalItems: meta.totalItems,
        vaultCount,
        posterCount,
        changelogCount,
        lastCommitMessage,
        lastCommitDate,
        version: meta.version,
        dbSizeBytes: pool.totalUsedBytes,
        dbOnlyBytes: pool.dbUsedBytes,
        hlsUsedBytes: pool.hlsUsedBytes,
        maxDbBytes: MAX_DB_BYTES,
        maxDbGb: MAX_DB_GB,
        maxHlsGb: pool.maxHlsGb,
        availableForDbBytes: pool.availableForDbBytes,
        availableForHlsBytes: pool.availableForHlsBytes,
        storagePercent,
        storageLocked: pool.totalUsedBytes >= MAX_DB_BYTES,
        uptimeSec: Math.round(process.uptime()),
      });
    }

    const posterMatch = url.pathname.match(/^\/posters\/([a-zA-Z0-9._-]+)$/);
    if (req.method === 'GET' && posterMatch) {
      const safeName = path.basename(posterMatch[1]);
      if (!safeName || safeName.startsWith('.') || safeName.includes('..')) {
        return sendJson(res, 400, { error: 'Invalid poster name' });
      }
      const filePath = path.join(POSTERS_DIR, safeName);
      if (!fs.existsSync(filePath)) {
        return sendJson(res, 404, { error: 'Poster not found' });
      }
      const ext = path.extname(safeName).toLowerCase();
      const mime =
        ext === '.png' ? 'image/png' :
        ext === '.webp' ? 'image/webp' :
        ext === '.gif' ? 'image/gif' :
        'image/jpeg';
      const buf = fs.readFileSync(filePath);
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': String(buf.byteLength),
        'Cache-Control': 'public, max-age=86400',
      });
      res.end(buf);
      return;
    }

    if (!checkAuth(req)) {
      return sendJson(res, 403, { error: 'Forbidden' });
    }

    if (await handleHlsRoute(req, res, url, { sendJson, readJsonBody, getDbSizeBytes, maxDbBytes: MAX_DB_BYTES })) {
      return;
    }

    if (req.method === 'POST' && posterMatch) {
      const safeName = path.basename(posterMatch[1]);
      if (!safeName || safeName.startsWith('.') || safeName.includes('..') || !/\.(jpg|jpeg|png|webp|gif)$/i.test(safeName)) {
        return sendJson(res, 400, { error: 'Invalid poster filename' });
      }
      const body = await readJsonBody(req, 6 * 1024 * 1024);
      const b64 = String(body.base64 || '').trim();
      if (!b64) return sendJson(res, 400, { error: 'Missing base64 image data' });
      const rawBuf = Buffer.from(b64, 'base64');
      if (rawBuf.byteLength === 0 || rawBuf.byteLength > 4 * 1024 * 1024) {
        return sendJson(res, 413, { error: 'Poster exceeds 4 MB limit' });
      }
      const outPath = path.join(POSTERS_DIR, safeName);
      const tmp = `${outPath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, rawBuf);
      fs.renameSync(tmp, outPath);
      return sendJson(res, 200, { ok: true, filename: safeName, bytes: rawBuf.byteLength });
    }

    if (req.method === 'GET' && url.pathname === '/export') {
      if (db) {
        const metaRow = db.prepare('SELECT value FROM meta WHERE key = ?').get('site_meta');
        const baseMeta = metaRow ? JSON.parse(metaRow.value) : { version: '1.0.0' };
        const itemRows = db.prepare('SELECT json FROM items ORDER BY sort_order ASC, slug ASC').all();
        const items = itemRows.map((r) => JSON.parse(r.json));
        const vaultRows = db.prepare('SELECT slug, json FROM vault').all();
        const vault = {};
        for (const r of vaultRows) {
          vault[r.slug] = JSON.parse(r.json);
        }
        const latestLog = db.prepare('SELECT sha, message, created_at FROM changelog ORDER BY id DESC LIMIT 1').get();
        return sendJson(res, 200, {
          catalog: {
            version: baseMeta.version || '1.0.0',
            ...(baseMeta.streamBaseUrl !== undefined ? { streamBaseUrl: baseMeta.streamBaseUrl } : {}),
            ...(baseMeta.heroTitle !== undefined ? { heroTitle: baseMeta.heroTitle } : {}),
            ...(baseMeta.heroSlugs !== undefined ? { heroSlugs: baseMeta.heroSlugs } : {}),
            ...(baseMeta.siteConfig !== undefined ? { siteConfig: baseMeta.siteConfig } : {}),
            items,
          },
          vault,
          headSha: latestLog?.sha || `pc-${baseMeta.version || '1.0.0'}`,
          commitMessage: latestLog?.message || 'Home PC SQLite DB',
          commitDate: latestLog?.created_at || new Date().toISOString(),
        });
      }
      const { catalog, vault } = loadFallback();
      const hist = fs.existsSync(FALLBACK_HISTORY_FILE)
        ? JSON.parse(fs.readFileSync(FALLBACK_HISTORY_FILE, 'utf8'))
        : [];
      const latest = hist[0];
      return sendJson(res, 200, {
        catalog,
        vault,
        headSha: latest?.sha || `pc-${catalog.version || '1.0.0'}`,
        commitMessage: latest?.message || 'Home PC JSON DB',
        commitDate: latest?.date || new Date().toISOString(),
      });
    }

    if (req.method === 'GET' && url.pathname === '/history') {
      if (db) {
        const rows = db.prepare('SELECT sha, message, total_items, created_at FROM changelog ORDER BY id DESC LIMIT 20').all();
        return sendJson(res, 200, {
          commits: rows.map((r) => ({
            sha: r.sha,
            shortSha: String(r.sha).slice(0, 7),
            message: r.message,
            author: 'Home PC DB',
            date: r.created_at,
            totalItems: r.total_items,
            url: '',
          })),
        });
      }
      const hist = fs.existsSync(FALLBACK_HISTORY_FILE)
        ? JSON.parse(fs.readFileSync(FALLBACK_HISTORY_FILE, 'utf8'))
        : [];
      return sendJson(res, 200, { commits: hist.slice(0, 20) });
    }

    if (req.method === 'GET' && url.pathname === '/meta') {
      return sendJson(res, 200, getMetaPayload());
    }

    if (req.method === 'GET' && url.pathname === '/page') {
      return sendJson(res, 200, getPagePayload(url.searchParams.get('category'), url.searchParams.get('page')));
    }

    if (req.method === 'GET' && url.pathname === '/search') {
      return sendJson(
        res,
        200,
        getSearchPayload(
          url.searchParams.get('q'),
          url.searchParams.get('category'),
          url.searchParams.get('page'),
          url.searchParams.get('limit')
        )
      );
    }

    if (req.method === 'GET' && url.pathname === '/item') {
      const slug = String(url.searchParams.get('slug') || '').trim();
      if (!slug) return sendJson(res, 400, { error: 'Missing slug' });
      if (db) {
        const row = db.prepare('SELECT json FROM items WHERE slug = ?').get(slug);
        if (!row) return sendJson(res, 404, { error: 'Not found' });
        return sendJson(res, 200, { item: JSON.parse(row.json), source: 'pc-node' });
      }
      const { catalog } = loadFallback();
      const hit = (catalog.items || []).find((i) => i.slug === slug);
      return hit ? sendJson(res, 200, { item: hit, source: 'pc-node' }) : sendJson(res, 404, { error: 'Not found' });
    }

    const vaultMatch = url.pathname.match(/^\/vault\/([a-zA-Z0-9_-]+)$/);
    if (req.method === 'GET' && vaultMatch) {
      const slug = vaultMatch[1];
      if (db) {
        const row = db.prepare('SELECT json FROM vault WHERE slug = ?').get(slug);
        return row ? sendJson(res, 200, JSON.parse(row.json)) : sendJson(res, 404, { error: 'Not found' });
      }
      const { vault } = loadFallback();
      return vault[slug] ? sendJson(res, 200, vault[slug]) : sendJson(res, 404, { error: 'Not found' });
    }

    if (req.method === 'POST' && url.pathname === '/sync/push') {
      const body = await readJsonBody(req);
      const pool = computeSharedPool(getDbSizeBytes(), MAX_DB_BYTES);
      const incomingBytes = Buffer.byteLength(JSON.stringify(body), 'utf8');
      // Shared 150 GB pool: DB gets ALL space not currently used by active HLS temp files (0 GB HLS -> full 150 GB DB!)
      const projectedBytes = body.replaceAll ? pool.hlsUsedBytes + incomingBytes : pool.totalUsedBytes + incomingBytes;
      if (projectedBytes > MAX_DB_BYTES) {
        return sendJson(res, 507, {
          error: 'PC_STORAGE_LOCK_150GB',
          message: `Shared PC storage lock (${MAX_DB_GB} GB: DB + HLS temp) reached. Refusing write to protect disk.`,
          dbSizeBytes: pool.dbUsedBytes,
          hlsUsedBytes: pool.hlsUsedBytes,
          totalUsedBytes: pool.totalUsedBytes,
          maxDbBytes: MAX_DB_BYTES,
        });
      }
      const nowIso = new Date().toISOString();
      const items = Array.isArray(body.items) ? body.items : [];
      const vault = body.vault && typeof body.vault === 'object' ? body.vault : {};
      const replaceAll = Boolean(body.replaceAll);
      const allowEmpty = Boolean(body.allowEmpty);
      const changeMsg = String(body.message || 'Studio: update PC database').trim().slice(0, 180);
      const revSha = crypto.createHash('sha1').update(`${nowIso}:${changeMsg}:${items.length}`).digest('hex');

      if (db) {
        let deletedItems = 0;
        let deletedVault = 0;
        db.exec('BEGIN IMMEDIATE');
        try {
          if (body.meta && typeof body.meta === 'object') {
            db.prepare('INSERT INTO meta (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at')
              .run('site_meta', JSON.stringify(body.meta), nowIso);
          }
          if (replaceAll && (items.length > 0 || allowEmpty)) {
            const prevItemsCnt = Number(db.prepare('SELECT COUNT(*) AS cnt FROM items').get()?.cnt || 0);
            const prevVaultCnt = Number(db.prepare('SELECT COUNT(*) AS cnt FROM vault').get()?.cnt || 0);
            db.exec('DELETE FROM items; DELETE FROM vault;');
            deletedItems = Math.max(0, prevItemsCnt - items.length);
            deletedVault = Math.max(0, prevVaultCnt - Object.keys(vault).length);
          }
          const upsertItem = db.prepare(`
            INSERT INTO items (slug, title, title_lower, category, category_key, year, hidden, sort_order, json, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(slug) DO UPDATE SET
              title=excluded.title, title_lower=excluded.title_lower, category=excluded.category,
              category_key=excluded.category_key, year=excluded.year, hidden=excluded.hidden,
              sort_order=excluded.sort_order, json=excluded.json, updated_at=excluded.updated_at
          `);
          items.forEach((it, idx) => {
            if (!it?.slug) return;
            const cat = String(it.category || 'Uncategorized');
            upsertItem.run(
              String(it.slug),
              String(it.title || it.slug),
              String(it.title || it.slug).toLowerCase(),
              cat,
              normalizeCategoryKey(cat),
              String(it.year || ''),
              it.hidden ? 1 : 0,
              idx,
              JSON.stringify(it),
              nowIso
            );
          });
          const upsertVault = db.prepare(`
            INSERT INTO vault (slug, json, updated_at) VALUES (?, ?, ?)
            ON CONFLICT(slug) DO UPDATE SET json=excluded.json, updated_at=excluded.updated_at
          `);
          for (const [slug, src] of Object.entries(vault)) {
            if (slug && src) upsertVault.run(slug, JSON.stringify(src), nowIso);
          }
          db.prepare('INSERT INTO changelog (sha, message, total_items, created_at) VALUES (?, ?, ?, ?)')
            .run(revSha, changeMsg, items.length, nowIso);
          db.prepare('DELETE FROM changelog WHERE id NOT IN (SELECT id FROM changelog ORDER BY id DESC LIMIT 200)').run();
          db.exec('COMMIT');
        } catch (txErr) {
          db.exec('ROLLBACK');
          throw txErr;
        }
        return sendJson(res, 200, {
          ok: true,
          sha: revSha,
          mode: storageMode,
          replaceAll,
          upsertedItems: items.length,
          upsertedVault: Object.keys(vault).length,
          deletedItems,
          deletedVault,
        });
      }

      const prev = loadFallback();
      const bySlug = replaceAll && (items.length > 0 || allowEmpty)
        ? new Map()
        : new Map((prev.catalog.items || []).map((i) => [i.slug, i]));
      for (const it of items) if (it?.slug) bySlug.set(it.slug, it);
      const nextCatalog = {
        ...prev.catalog,
        ...(body.meta || {}),
        items: Array.from(bySlug.values()),
      };
      const nextVault = replaceAll && (items.length > 0 || allowEmpty) ? { ...vault } : { ...prev.vault, ...vault };
      atomicWriteJson(FALLBACK_CATALOG_FILE, nextCatalog);
      atomicWriteJson(FALLBACK_VAULT_FILE, nextVault);
      const prevHist = fs.existsSync(FALLBACK_HISTORY_FILE)
        ? JSON.parse(fs.readFileSync(FALLBACK_HISTORY_FILE, 'utf8'))
        : [];
      const nextHist = [{ sha: revSha, shortSha: revSha.slice(0, 7), message: changeMsg, author: 'Home PC DB', date: nowIso, totalItems: nextCatalog.items.length, url: '' }, ...prevHist].slice(0, 200);
      atomicWriteJson(FALLBACK_HISTORY_FILE, nextHist);
      return sendJson(res, 200, { ok: true, sha: revSha, mode: storageMode, replaceAll, upsertedItems: items.length, upsertedVault: Object.keys(vault).length });
    }

    return sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    console.error('[pc-node] error:', err?.message || err);
    return sendJson(res, 500, { error: err?.message || 'PC node error' });
  }
});

// Keep HTTP sockets warm across parallel 16 MB / 32 MB HLS chunk uploads
server.keepAliveTimeout = 65_000;
server.headersTimeout = 70_000;
server.requestTimeout = 300_000;

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[lumina-pc-node] Listening on http://0.0.0.0:${PORT} (${storageMode}) • data=${DATA_DIR}`);
  if (!NODE_KEY) {
    console.warn('[lumina-pc-node] WARNING: PC_NODE_KEY is empty — all protected endpoints are locked (403) until PC_NODE_KEY is set.');
  }
  initHlsPipeline(DATA_DIR);
});

function shutdown(sig) {
  console.log(`[lumina-pc-node] ${sig} received, flushing WAL cleanly...`);
  try {
    if (db) {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      db.close();
    }
  } catch {
    // Ignore close errors
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
