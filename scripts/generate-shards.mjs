import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const PAGE_SIZE = 50;
const ROOT = process.cwd();
const CATALOG_PATH = path.join(ROOT, 'public', 'data', 'catalog.json');
const VAULT_PATH = path.join(ROOT, 'src', 'worker', 'vault.json');

function normalizeCategoryKey(category) {
  const clean = String(category || 'uncategorized')
    .trim()
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return clean || 'uncategorized';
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
  if (/^[a-z0-9]$/.test(first)) return first;
  return '_';
}

function writeJson(relPath, data) {
  const fullPath = path.join(ROOT, relPath);
  mkdirSync(path.dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, JSON.stringify(data), 'utf8');
}

const catalog = JSON.parse(readFileSync(CATALOG_PATH, 'utf8'));
const vault = JSON.parse(readFileSync(VAULT_PATH, 'utf8'));
const visibleItems = (catalog.items || []).filter((i) => i && i.slug && !i.hidden);

// Clean previous shard folders so stale shards don't linger
for (const dir of ['public/data/pages', 'public/data/search', 'src/worker/vault-shards']) {
  rmSync(path.join(ROOT, dir), { recursive: true, force: true });
}

const byCategory = new Map();
const searchBuckets = new Map();

for (const item of visibleItems) {
  const label = String(item.category || 'Uncategorized').trim() || 'Uncategorized';
  const key = normalizeCategoryKey(label);
  const group = byCategory.get(key) || { label, items: [] };
  group.items.push(item);
  byCategory.set(key, group);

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

let written = 0;
const totalPagesAll = Math.max(1, Math.ceil(visibleItems.length / PAGE_SIZE));
for (let p = 1; p <= totalPagesAll; p++) {
  writeJson(`public/data/pages/all/page-${String(p).padStart(4, '0')}.json`, {
    version: catalog.version,
    scope: 'all',
    label: 'All',
    page: p,
    pageSize: PAGE_SIZE,
    totalItems: visibleItems.length,
    totalPages: totalPagesAll,
    hasMore: p < totalPagesAll,
    items: visibleItems.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE),
  });
  written++;
}

const categoriesMeta = {};
for (const [key, group] of byCategory.entries()) {
  const totalPages = Math.max(1, Math.ceil(group.items.length / PAGE_SIZE));
  categoriesMeta[key] = { label: group.label, key, totalItems: group.items.length, totalPages };
  for (let p = 1; p <= totalPages; p++) {
    writeJson(`public/data/pages/${key}/page-${String(p).padStart(4, '0')}.json`, {
      version: catalog.version,
      scope: key,
      label: group.label,
      page: p,
      pageSize: PAGE_SIZE,
      totalItems: group.items.length,
      totalPages,
      hasMore: p < totalPages,
      items: group.items.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE),
    });
    written++;
  }
}

for (const [bKey, entries] of searchBuckets.entries()) {
  writeJson(`public/data/search/${bKey}.json`, entries);
  written++;
}

writeJson('public/data/meta.json', {
  version: catalog.version,
  pageSize: PAGE_SIZE,
  totalItems: visibleItems.length,
  totalPagesAll,
  categories: categoriesMeta,
  updatedAt: new Date().toISOString(),
  streamBaseUrl: catalog.streamBaseUrl,
  heroTitle: catalog.heroTitle,
  heroSlugs: catalog.heroSlugs,
  siteConfig: catalog.siteConfig,
});
written++;

const activeSlugs = new Set((catalog.items || []).map((i) => i && i.slug).filter(Boolean));
let vaultWritten = 0;
for (const [slug, source] of Object.entries(vault || {})) {
  const safeSlug = String(slug || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  if (!safeSlug || !source || !activeSlugs.has(slug)) continue;
  writeJson(`src/worker/vault-shards/${vaultShardBucket(safeSlug)}/${safeSlug}.json`, source);
  written++;
  vaultWritten++;
}

console.log(`Generated ${written} shard files for ${visibleItems.length} visible items and ${vaultWritten} active vault entries.`);
