import fs from 'node:fs';
import path from 'node:path';

// Default mode: PC -> R2 catch-up mirror ONLY (NEVER overwrites Home PC DB from GitHub!).
// Studio writes directly to Home PC SQLite DB; GitHub stays code-only.
// Optional one-time migration: run `node pc-node/sync.mjs --seed-from-github` to import legacy repo JSON into PC DB.
const SEED_FROM_GITHUB = process.argv.includes('--seed-from-github');
const FORCE_R2 = process.argv.includes('--force-r2');
const PC_NODE_URL = (process.env.PC_NODE_URL || 'http://127.0.0.1:8788').replace(/\/+$/, '');
const PC_NODE_KEY = String(process.env.PC_NODE_KEY || '').trim();
const R2_SYNC_URL = (process.env.R2_SYNC_URL || '').replace(/\/+$/, '');
const ADMIN_SYNC_KEY = String(process.env.ADMIN_SYNC_KEY || PC_NODE_KEY || '').trim();
const DATA_DIR = path.resolve(process.env.LUMINA_DATA_DIR || './lumina-data');
const STATE_FILE = path.join(DATA_DIR, 'sync-state.json');
const REPO_RAW_BASE =
  process.env.LUMINA_RAW_BASE ||
  'https://raw.githubusercontent.com/wwwvasanth507-create/google-drive/main';
const PAGE_SIZE = 50;

const pcHeaders = { 'Content-Type': 'application/json' };
if (PC_NODE_KEY) pcHeaders['X-Lumina-PC-Key'] = PC_NODE_KEY;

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

function vaultShardBucket(slug) {
  const s = String(slug || '');
  let hash = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return ((hash >>> 0) & 0xff).toString(16).padStart(2, '0');
}

function searchBucketKey(title) {
  const first = String(title || '').trim().toLowerCase().charAt(0);
  return /^[a-z0-9]$/.test(first) ? first : '_';
}

function buildShardFiles(catalog, vault) {
  const files = [];
  const visible = (catalog.items || []).filter((i) => i && i.slug && !i.hidden);
  const byCat = new Map();
  const searchBuckets = new Map();

  for (const item of visible) {
    const label = String(item.category || 'Uncategorized').trim() || 'Uncategorized';
    const key = normalizeCategoryKey(label);
    const grp = byCat.get(key) || { label, items: [] };
    grp.items.push(item);
    byCat.set(key, grp);

    const bKey = searchBucketKey(item.title);
    const list = searchBuckets.get(bKey) || [];
    list.push({
      slug: item.slug,
      title: item.title,
      category: item.category,
      year: item.year,
      poster: item.poster,
      quality: item.quality,
      badge: item.badge,
      sizeLabel: item.sizeLabel,
      durationLabel: item.durationLabel,
      subtitle: item.subtitle,
      tags: Array.isArray(item.tags) ? item.tags.slice(0, 6) : [],
      ...(item.seriesId ? { seriesId: item.seriesId } : {}),
      ...(item.seriesTitle ? { seriesTitle: item.seriesTitle } : {}),
      ...(typeof item.season === 'number' ? { season: item.season } : {}),
      ...(typeof item.episode === 'number' ? { episode: item.episode } : {}),
      ...(item.streamType ? { streamType: item.streamType } : {}),
    });
    searchBuckets.set(bKey, list);
  }

  const totalPagesAll = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  for (let p = 1; p <= totalPagesAll; p++) {
    files.push({
      path: `pages/all/page-${String(p).padStart(4, '0')}.json`,
      content: JSON.stringify({
        version: catalog.version,
        scope: 'all',
        label: 'All',
        page: p,
        pageSize: PAGE_SIZE,
        totalItems: visible.length,
        totalPages: totalPagesAll,
        hasMore: p < totalPagesAll,
        items: visible.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE),
      }),
    });
  }

  const categories = {};
  for (const [key, grp] of byCat.entries()) {
    const totalPages = Math.max(1, Math.ceil(grp.items.length / PAGE_SIZE));
    categories[key] = { label: grp.label, key, totalItems: grp.items.length, totalPages };
    for (let p = 1; p <= totalPages; p++) {
      files.push({
        path: `pages/${key}/page-${String(p).padStart(4, '0')}.json`,
        content: JSON.stringify({
          version: catalog.version,
          scope: key,
          label: grp.label,
          page: p,
          pageSize: PAGE_SIZE,
          totalItems: grp.items.length,
          totalPages,
          hasMore: p < totalPages,
          items: grp.items.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE),
        }),
      });
    }
  }

  for (const [bKey, entries] of searchBuckets.entries()) {
    files.push({ path: `search/${bKey}.json`, content: JSON.stringify(entries) });
  }

  files.push({
    path: 'meta.json',
    content: JSON.stringify({
      version: catalog.version,
      pageSize: PAGE_SIZE,
      totalItems: visible.length,
      totalPagesAll,
      categories,
      updatedAt: new Date().toISOString(),
      streamBaseUrl: catalog.streamBaseUrl,
      heroTitle: catalog.heroTitle,
      heroSlugs: catalog.heroSlugs,
      siteConfig: catalog.siteConfig,
    }),
  });

  for (const [slug, src] of Object.entries(vault || {})) {
    const safeSlug = String(slug || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (!safeSlug || !src) continue;
    files.push({
      path: `vault-shards/${vaultShardBucket(safeSlug)}/${safeSlug}.json`,
      content: JSON.stringify(src),
    });
  }

  return files;
}

function loadSyncState() {
  try {
    if (fs.existsSync(STATE_FILE)) return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    // Ignore corrupt state file
  }
  return { lastVersion: '', lastR2Version: '', r2Paths: [] };
}

function saveSyncState(state) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${STATE_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state), 'utf8');
    fs.renameSync(tmp, STATE_FILE);
  } catch {
    // Ignore
  }
}

async function syncToR2(catalog, vault, prevState, sig) {
  if (!R2_SYNC_URL || !ADMIN_SYNC_KEY) return prevState;
  const files = buildShardFiles(catalog, vault);
  const nextPaths = files.map((f) => f.path);
  const nextSet = new Set(nextPaths);
  const deletedFiles = (prevState.r2Paths || [])
    .filter((p) => !nextSet.has(p))
    .map((p) => ({ path: p, delete: true }));

  const allOps = [...files, ...deletedFiles];
  const chunkSize = 40;
  let written = 0;
  let deleted = 0;
  for (let i = 0; i < allOps.length; i += chunkSize) {
    const batch = allOps.slice(i, i + chunkSize);
    const res = await fetch(`${R2_SYNC_URL}/api/admin/r2-meta/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Lumina-Admin-Key': ADMIN_SYNC_KEY,
      },
      body: JSON.stringify({ files: batch }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`R2 metadata sync failed (${res.status}): ${txt.slice(0, 180)}`);
    }
    const data = await res.json();
    written += Number(data.written || 0);
    deleted += Number(data.deleted || 0);
  }
  console.log(`[sync] R2 Metadata OK: ${written} written, ${deleted} deleted (1 GiB cap enforced).`);
  return { ...prevState, lastR2Version: sig, r2Paths: nextPaths };
}

async function mirrorPcToR2() {
  const prevState = loadSyncState();
  const r2Enabled = Boolean(R2_SYNC_URL && ADMIN_SYNC_KEY);
  if (!r2Enabled) {
    console.log('[sync] PC->R2 mirror idle (set R2_SYNC_URL + ADMIN_SYNC_KEY to enable R2 failover mirror).');
    return;
  }

  const expRes = await fetch(`${PC_NODE_URL}/export`, {
    method: 'GET',
    headers: pcHeaders,
    signal: AbortSignal.timeout(20000),
  });
  if (!expRes.ok) {
    const errText = await expRes.text().catch(() => '');
    throw new Error(`PC export failed (${expRes.status}): ${errText.slice(0, 180)}`);
  }
  const payload = await expRes.json();
  const catalog = payload?.catalog || { version: '1.0.0', items: [] };
  const vault = payload?.vault && typeof payload.vault === 'object' && !Array.isArray(payload.vault) ? payload.vault : {};
  const itemCount = Array.isArray(catalog.items) ? catalog.items.length : 0;
  const sig = `${String(catalog.version || '')}:${String(payload?.headSha || '')}:${itemCount}:${Object.keys(vault).length}`;

  if (!FORCE_R2 && prevState.lastR2Version === sig) {
    console.log(`[sync] R2 mirror up-to-date (${sig}) — no writes needed.`);
    return;
  }

  const afterR2 = await syncToR2(catalog, vault, prevState, sig);
  saveSyncState({ ...afterR2, lastVersion: sig });
}

async function seedFromGithub() {
  const ts = Date.now();
  const prevState = loadSyncState();
  console.log('[sync] One-time seed: importing legacy catalog & vault from GitHub into Home PC DB...');
  const [metaRes, catalogRes, vaultRes] = await Promise.all([
    fetch(`${REPO_RAW_BASE}/public/data/meta.json?t=${ts}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    }).catch(() => null),
    fetch(`${REPO_RAW_BASE}/public/data/catalog.json?t=${ts}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    }),
    fetch(`${REPO_RAW_BASE}/src/worker/vault.json?t=${ts}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    }),
  ]);

  if (!catalogRes.ok) {
    throw new Error(`Cloud catalog fetch failed: HTTP ${catalogRes.status}`);
  }
  if (!vaultRes.ok) {
    throw new Error(`Cloud vault fetch failed: HTTP ${vaultRes.status} — aborting seed to prevent vault wipe.`);
  }
  const catalog = await catalogRes.json();
  const curVersion = String(catalog.version || '');
  const meta =
    metaRes && metaRes.ok
      ? await metaRes.json()
      : {
          version: curVersion,
          streamBaseUrl: catalog.streamBaseUrl,
          heroTitle: catalog.heroTitle,
          heroSlugs: catalog.heroSlugs,
          siteConfig: catalog.siteConfig,
        };
  const vault = await vaultRes.json();
  if (!vault || typeof vault !== 'object' || Array.isArray(vault)) {
    throw new Error('Invalid vault JSON payload — aborting seed.');
  }
  const itemCount = Array.isArray(catalog.items) ? catalog.items.length : 0;
  const sig = `${curVersion}:seed:${itemCount}:${Object.keys(vault).length}`;

  const pushRes = await fetch(`${PC_NODE_URL}/sync/push`, {
    method: 'POST',
    headers: pcHeaders,
    body: JSON.stringify({
      replaceAll: true,
      allowEmpty: false,
      message: 'Initial seed from GitHub repository',
      meta: {
        version: curVersion,
        streamBaseUrl: meta.streamBaseUrl,
        heroTitle: meta.heroTitle,
        heroSlugs: meta.heroSlugs,
        siteConfig: meta.siteConfig,
      },
      items: Array.isArray(catalog.items) ? catalog.items : [],
      vault,
    }),
    signal: AbortSignal.timeout(20000),
  });

  if (!pushRes.ok) {
    const errText = await pushRes.text().catch(() => '');
    throw new Error(`PC seed push failed (${pushRes.status}): ${errText}`);
  }
  const result = await pushRes.json();
  console.log(
    `[sync] Seed OK (${result.mode}, replaceAll=true): ${result.upsertedItems} items, ${result.upsertedVault} vault, removed ${result.deletedItems || 0} stale items.`
  );

  const afterR2 = await syncToR2(catalog, vault, { ...prevState, lastVersion: sig }, sig);
  saveSyncState({ ...afterR2, lastVersion: sig });
}

const runner = SEED_FROM_GITHUB ? seedFromGithub : mirrorPcToR2;
runner().catch((err) => {
  console.error('[sync] error:', err?.message || err);
  process.exit(1);
});
