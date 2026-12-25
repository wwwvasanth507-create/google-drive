// Two-way sync script:
// 1. Pulls latest catalog & vault from GitHub cloud mirror into local 150 GB SQLite WAL PC node.
// 2. If R2_SYNC_URL + ADMIN_SYNC_KEY are set, pushes sharded metadata straight into Cloudflare R2 (1 GiB cap!).
const PC_NODE_URL = (process.env.PC_NODE_URL || 'http://127.0.0.1:8788').replace(/\/+$/, '');
const PC_NODE_KEY = String(process.env.PC_NODE_KEY || '').trim();
const R2_SYNC_URL = (process.env.R2_SYNC_URL || '').replace(/\/+$/, '');
const ADMIN_SYNC_KEY = String(process.env.ADMIN_SYNC_KEY || PC_NODE_KEY || '').trim();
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
    if (!slug || !src) continue;
    files.push({
      path: `vault-shards/${vaultShardBucket(slug)}/${slug}.json`,
      content: JSON.stringify(src),
    });
  }

  return files;
}

async function syncToR2(catalog, vault) {
  if (!R2_SYNC_URL || !ADMIN_SYNC_KEY) return;
  const files = buildShardFiles(catalog, vault);
  const chunkSize = 100;
  let written = 0;
  for (let i = 0; i < files.length; i += chunkSize) {
    const batch = files.slice(i, i + chunkSize);
    const res = await fetch(`${R2_SYNC_URL}/api/admin/r2-meta/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Lumina-Admin-Key': ADMIN_SYNC_KEY,
      },
      body: JSON.stringify({ files: batch }),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`R2 metadata sync failed (${res.status}): ${txt.slice(0, 180)}`);
    }
    const data = await res.json();
    written += Number(data.written || 0);
  }
  console.log(`[sync] R2 Metadata OK: ${written} shards synced (1 GiB cap enforced).`);
}

async function syncOnce() {
  const ts = Date.now();
  const [metaRes, catalogRes, vaultRes] = await Promise.all([
    fetch(`${REPO_RAW_BASE}/public/data/meta.json?t=${ts}`).catch(() => null),
    fetch(`${REPO_RAW_BASE}/public/data/catalog.json?t=${ts}`),
    fetch(`${REPO_RAW_BASE}/src/worker/vault.json?t=${ts}`).catch(() => null),
  ]);

  if (!catalogRes.ok) {
    throw new Error(`Cloud catalog fetch failed: HTTP ${catalogRes.status}`);
  }
  const catalog = await catalogRes.json();
  const meta =
    metaRes && metaRes.ok
      ? await metaRes.json()
      : {
          version: catalog.version,
          streamBaseUrl: catalog.streamBaseUrl,
          heroTitle: catalog.heroTitle,
          heroSlugs: catalog.heroSlugs,
          siteConfig: catalog.siteConfig,
        };
  const vault = vaultRes && vaultRes.ok ? await vaultRes.json() : {};

  const pushRes = await fetch(`${PC_NODE_URL}/sync/push`, {
    method: 'POST',
    headers: pcHeaders,
    body: JSON.stringify({
      meta: {
        version: meta.version || catalog.version,
        streamBaseUrl: meta.streamBaseUrl,
        heroTitle: meta.heroTitle,
        heroSlugs: meta.heroSlugs,
        siteConfig: meta.siteConfig,
      },
      items: Array.isArray(catalog.items) ? catalog.items : [],
      vault,
    }),
  });

  if (!pushRes.ok) {
    const errText = await pushRes.text().catch(() => '');
    throw new Error(`PC sync push failed (${pushRes.status}): ${errText}`);
  }
  const result = await pushRes.json();
  console.log(`[sync] PC OK (${result.mode}): ${result.upsertedItems} items, ${result.upsertedVault} vault entries synced.`);

  await syncToR2(catalog, vault);
}

syncOnce().catch((err) => {
  console.error('[sync] error:', err?.message || err);
  process.exit(1);
});
