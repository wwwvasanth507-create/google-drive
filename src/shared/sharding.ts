import type { CatalogDatabase, MediaItem, SiteConfig } from './catalog';

export const CATALOG_PAGE_SIZE = 50;
export const MONOLITHIC_SYNC_LIMIT = 5000;

export interface CategoryShardInfo {
  label: string;
  key: string;
  totalItems: number;
  totalPages: number;
}

export interface CatalogShardMeta {
  version: string;
  pageSize: number;
  totalItems: number;
  totalPagesAll: number;
  categories: Record<string, CategoryShardInfo>;
  updatedAt: string;
  streamBaseUrl?: string;
  heroTitle?: string;
  heroSlugs?: string[];
  siteConfig?: SiteConfig;
}

export interface CatalogPagePayload {
  version: string;
  scope: string;
  label: string;
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  hasMore: boolean;
  items: MediaItem[];
}

export interface SearchShardEntry {
  slug: string;
  title: string;
  category: string;
  year: string;
  poster: string;
  quality: string;
  badge: string;
  sizeLabel: string;
  durationLabel: string;
  subtitle: string;
  tags: string[];
  seriesId?: string;
  seriesTitle?: string;
  season?: number;
  episode?: number;
  streamType?: 'mp4' | 'hls';
}

export interface CatalogSearchPayload {
  version: string;
  query: string;
  category: string;
  page: number;
  limit: number;
  totalMatches: number;
  hasMore: boolean;
  items: MediaItem[];
}

export function normalizeCategoryKey(category: string): string {
  const clean = String(category || 'uncategorized')
    .trim()
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return clean || 'uncategorized';
}

export function normalizeSlugSafe(slug: string): string {
  return String(slug || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');
}

/**
 * Deterministic 2-hex-char bucket (00..ff = 256 buckets) using FNV-1a 32-bit hash.
 * Ensures O(1) per-slug vault path lookup with zero index scan.
 */
export function vaultShardBucket(slug: string): string {
  const s = String(slug || '');
  let hash = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return ((hash >>> 0) & 0xff).toString(16).padStart(2, '0');
}

export function vaultShardPath(slug: string): string {
  const safeSlug = normalizeSlugSafe(slug);
  if (!safeSlug) {
    throw new Error('Invalid vault shard slug');
  }
  return `src/worker/vault-shards/${vaultShardBucket(safeSlug)}/${safeSlug}.json`;
}

export function formatPageNumber(page: number): string {
  return String(Math.max(1, Math.floor(page))).padStart(4, '0');
}

export function catalogPagePath(scopeKey: string, page: number): string {
  return `public/data/pages/${scopeKey}/page-${formatPageNumber(page)}.json`;
}

export function searchBucketKey(title: string): string {
  const first = String(title || '').trim().toLowerCase().charAt(0);
  if (/^[a-z0-9]$/.test(first)) return first;
  return '_';
}

export function searchShardPath(bucketKey: string): string {
  return `public/data/search/${bucketKey}.json`;
}

export function toSearchEntry(item: MediaItem): SearchShardEntry {
  return {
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
  };
}

export function searchEntryToMediaItem(entry: SearchShardEntry): MediaItem {
  return {
    slug: entry.slug,
    title: entry.title,
    subtitle: entry.subtitle || `${entry.year || ''} • ${entry.category}`,
    description: `${entry.title} in LUMINA Cinema.`,
    category: entry.category,
    badge: entry.badge || 'HD VIDEO',
    year: entry.year || '',
    durationLabel: entry.durationLabel || 'HD Stream',
    quality: entry.quality || '1080p',
    sizeLabel: entry.sizeLabel || '',
    poster: entry.poster,
    banner: entry.poster,
    tags: Array.isArray(entry.tags) ? entry.tags : [entry.category],
    chapters: [],
    ...(entry.seriesId ? { seriesId: entry.seriesId } : {}),
    ...(entry.seriesTitle ? { seriesTitle: entry.seriesTitle } : {}),
    ...(typeof entry.season === 'number' ? { season: entry.season } : {}),
    ...(typeof entry.episode === 'number' ? { episode: entry.episode } : {}),
    ...(entry.streamType ? { streamType: entry.streamType } : {}),
  };
}

/**
 * Generates the complete deterministic shard file map from a CatalogDatabase + Vault map.
 * Used for both initial migration and incremental diff-commits in Studio.
 */
export function buildAllShardsMap(
  catalog: CatalogDatabase,
  vault: Record<string, unknown>,
  pageSize: number = CATALOG_PAGE_SIZE
): Map<string, string> {
  const files = new Map<string, string>();
  const visibleItems = (catalog.items || []).filter((i) => i && i.slug && !i.hidden);
  const byCategory = new Map<string, { label: string; items: MediaItem[] }>();
  const searchBuckets = new Map<string, SearchShardEntry[]>();

  for (const item of visibleItems) {
    const label = String(item.category || 'Uncategorized').trim() || 'Uncategorized';
    const key = normalizeCategoryKey(label);
    const existing = byCategory.get(key) || { label, items: [] };
    existing.items.push(item);
    byCategory.set(key, existing);

    const bKey = searchBucketKey(item.title);
    const list = searchBuckets.get(bKey) || [];
    list.push(toSearchEntry(item));
    searchBuckets.set(bKey, list);
  }

  const totalPagesAll = Math.max(1, Math.ceil(visibleItems.length / pageSize));
  const categoriesMeta: Record<string, CategoryShardInfo> = {};

  for (let p = 1; p <= totalPagesAll; p++) {
    const slice = visibleItems.slice((p - 1) * pageSize, p * pageSize);
    const payload: CatalogPagePayload = {
      version: catalog.version,
      scope: 'all',
      label: 'All',
      page: p,
      pageSize,
      totalItems: visibleItems.length,
      totalPages: totalPagesAll,
      hasMore: p < totalPagesAll,
      items: slice,
    };
    files.set(catalogPagePath('all', p), JSON.stringify(payload));
  }

  for (const [key, group] of byCategory.entries()) {
    const totalPages = Math.max(1, Math.ceil(group.items.length / pageSize));
    categoriesMeta[key] = {
      label: group.label,
      key,
      totalItems: group.items.length,
      totalPages,
    };
    for (let p = 1; p <= totalPages; p++) {
      const slice = group.items.slice((p - 1) * pageSize, p * pageSize);
      const payload: CatalogPagePayload = {
        version: catalog.version,
        scope: key,
        label: group.label,
        page: p,
        pageSize,
        totalItems: group.items.length,
        totalPages,
        hasMore: p < totalPages,
        items: slice,
      };
      files.set(catalogPagePath(key, p), JSON.stringify(payload));
    }
  }

  for (const [bKey, entries] of searchBuckets.entries()) {
    files.set(searchShardPath(bKey), JSON.stringify(entries));
  }

  const meta: CatalogShardMeta = {
    version: catalog.version,
    pageSize,
    totalItems: visibleItems.length,
    totalPagesAll,
    categories: categoriesMeta,
    updatedAt: new Date().toISOString(),
    streamBaseUrl: catalog.streamBaseUrl,
    heroTitle: catalog.heroTitle,
    heroSlugs: catalog.heroSlugs,
    siteConfig: catalog.siteConfig,
  };
  files.set('public/data/meta.json', JSON.stringify(meta));

  for (const [slug, source] of Object.entries(vault || {})) {
    if (!slug || !source) continue;
    files.set(vaultShardPath(slug), JSON.stringify(source));
  }

  return files;
}
