import { readR2MetaJson } from './r2Meta';
import type { CatalogDatabase, MediaItem } from '../shared/catalog';
import {
  CATALOG_PAGE_SIZE,
  catalogPagePath,
  normalizeCategoryKey,
  normalizeSlugSafe,
  searchBucketKey,
  searchEntryToMediaItem,
  searchShardPath,
  type CatalogPagePayload,
  type CatalogSearchPayload,
  type CatalogShardMeta,
  type CategoryShardInfo,
  type SearchShardEntry,
} from '../shared/sharding';

const REPO_RAW_BASE = 'https://raw.githubusercontent.com/wwwvasanth507-create/google-drive/main';
const CACHE_TTL_MS = 30_000;
const MAX_CACHE_ENTRIES = 120;

let metaCache: { expiresAt: number; data: CatalogShardMeta } | null = null;
const pageCache = new Map<string, { expiresAt: number; data: CatalogPagePayload }>();
const searchCache = new Map<string, { expiresAt: number; data: SearchShardEntry[] }>();
let fallbackCatalogCache: { expiresAt: number; data: CatalogDatabase } | null = null;

function setBounded<K, V>(map: Map<K, V>, key: K, value: V): void {
  if (map.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
  map.set(key, value);
}

function jsonPrivate(payload: unknown, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex, nofollow, noarchive',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

function jsonNotFound(msg: string): Response {
  return new Response(JSON.stringify({ error: msg }), {
    status: 404,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function fetchRepoJson<T>(repoPath: string, bypassCache: boolean): Promise<T | null> {
  const now = Date.now();
  const url = `${REPO_RAW_BASE}/${repoPath}?t=${bypassCache ? now : Math.floor(now / CACHE_TTL_MS)}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function loadFallbackCatalog(bypassCache: boolean): Promise<CatalogDatabase | null> {
  const now = Date.now();
  if (!bypassCache && fallbackCatalogCache && now < fallbackCatalogCache.expiresAt) {
    return fallbackCatalogCache.data;
  }
  const db = await fetchRepoJson<CatalogDatabase>('public/data/catalog.json', bypassCache);
  if (db && Array.isArray(db.items)) {
    fallbackCatalogCache = { expiresAt: now + CACHE_TTL_MS, data: db };
    return db;
  }
  return fallbackCatalogCache?.data || null;
}

function buildMetaFromCatalog(db: CatalogDatabase, pageSize: number): CatalogShardMeta {
  const visible = (db.items || []).filter((i) => i && i.slug && !i.hidden);
  const counts = new Map<string, { label: string; count: number }>();
  for (const item of visible) {
    const label = String(item.category || 'Uncategorized').trim() || 'Uncategorized';
    const key = normalizeCategoryKey(label);
    const cur = counts.get(key) || { label, count: 0 };
    cur.count++;
    counts.set(key, cur);
  }
  const categories: Record<string, CategoryShardInfo> = {};
  for (const [key, info] of counts.entries()) {
    categories[key] = {
      label: info.label,
      key,
      totalItems: info.count,
      totalPages: Math.max(1, Math.ceil(info.count / pageSize)),
    };
  }
  return {
    version: db.version || '1.0.0',
    pageSize,
    totalItems: visible.length,
    totalPagesAll: Math.max(1, Math.ceil(visible.length / pageSize)),
    categories,
    updatedAt: new Date().toISOString(),
    streamBaseUrl: db.streamBaseUrl,
    heroTitle: db.heroTitle,
    heroSlugs: db.heroSlugs,
    siteConfig: db.siteConfig,
  };
}

async function getMeta(
  bypassCache: boolean,
  bucket?: R2Bucket
): Promise<{ meta: CatalogShardMeta; source: string } | null> {
  const now = Date.now();
  if (!bypassCache && metaCache && now < metaCache.expiresAt) {
    return { meta: metaCache.data, source: 'meta-cache' };
  }
  // Priority 2: R2 Metadata Backend (1 GiB cap inside free tier)
  const r2Meta = await readR2MetaJson<CatalogShardMeta>(bucket, 'meta.json');
  if (r2Meta && typeof r2Meta.totalItems === 'number' && r2Meta.categories) {
    metaCache = { expiresAt: now + CACHE_TTL_MS, data: r2Meta };
    return { meta: r2Meta, source: 'r2-meta-shard' };
  }
  // Priority 3: GitHub Shards
  const shardMeta = await fetchRepoJson<CatalogShardMeta>('public/data/meta.json', bypassCache);
  if (shardMeta && typeof shardMeta.totalItems === 'number' && shardMeta.categories) {
    metaCache = { expiresAt: now + CACHE_TTL_MS, data: shardMeta };
    return { meta: shardMeta, source: 'meta-shard' };
  }
  const fallbackDb = await loadFallbackCatalog(bypassCache);
  if (!fallbackDb) return null;
  const computed = buildMetaFromCatalog(fallbackDb, CATALOG_PAGE_SIZE);
  metaCache = { expiresAt: now + CACHE_TTL_MS, data: computed };
  return { meta: computed, source: 'catalog-fallback' };
}

async function getPage(
  categoryParam: string,
  pageNum: number,
  bypassCache: boolean,
  bucket?: R2Bucket
): Promise<{ payload: CatalogPagePayload; source: string } | null> {
  const cleanCat = String(categoryParam || 'all').trim();
  const isAll = !cleanCat || cleanCat.toLowerCase() === 'all';
  const scopeKey = isAll ? 'all' : normalizeCategoryKey(cleanCat);
  const page = Math.max(1, Math.floor(pageNum) || 1);
  const cacheKey = `${scopeKey}:${page}`;
  const now = Date.now();

  if (!bypassCache) {
    const cached = pageCache.get(cacheKey);
    if (cached && now < cached.expiresAt) {
      return { payload: cached.data, source: 'page-cache' };
    }
  }

  // Priority 2: R2 Metadata Page Shard
  const r2Shard = await readR2MetaJson<CatalogPagePayload>(bucket, catalogPagePath(scopeKey, page));
  if (r2Shard && Array.isArray(r2Shard.items)) {
    setBounded(pageCache, cacheKey, { expiresAt: now + CACHE_TTL_MS, data: r2Shard });
    return { payload: r2Shard, source: 'r2-page-shard' };
  }

  // Priority 3: GitHub Page Shard
  const shard = await fetchRepoJson<CatalogPagePayload>(catalogPagePath(scopeKey, page), bypassCache);
  if (shard && Array.isArray(shard.items)) {
    setBounded(pageCache, cacheKey, { expiresAt: now + CACHE_TTL_MS, data: shard });
    return { payload: shard, source: 'page-shard' };
  }

  // Graceful fallback when shards are not rebuilt yet
  const fallbackDb = await loadFallbackCatalog(bypassCache);
  if (!fallbackDb) return null;
  const visible = (fallbackDb.items || []).filter((i) => i && i.slug && !i.hidden);
  const filtered = isAll
    ? visible
    : visible.filter((i) => normalizeCategoryKey(i.category) === scopeKey);
  const totalItems = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / CATALOG_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const slice = filtered.slice((safePage - 1) * CATALOG_PAGE_SIZE, safePage * CATALOG_PAGE_SIZE);
  const payload: CatalogPagePayload = {
    version: fallbackDb.version || '1.0.0',
    scope: scopeKey,
    label: isAll ? 'All' : filtered[0]?.category || cleanCat,
    page: safePage,
    pageSize: CATALOG_PAGE_SIZE,
    totalItems,
    totalPages,
    hasMore: safePage < totalPages,
    items: slice,
  };
  setBounded(pageCache, cacheKey, { expiresAt: now + CACHE_TTL_MS, data: payload });
  return { payload, source: 'catalog-fallback' };
}

function matchesQuery(
  item: { title?: string; category?: string; subtitle?: string; tags?: string[]; seriesTitle?: string },
  qLower: string
): boolean {
  if (!qLower) return true;
  if (typeof item.title === 'string' && item.title.toLowerCase().includes(qLower)) return true;
  if (typeof item.category === 'string' && item.category.toLowerCase().includes(qLower)) return true;
  if (typeof item.seriesTitle === 'string' && item.seriesTitle.toLowerCase().includes(qLower)) return true;
  if (typeof item.subtitle === 'string' && item.subtitle.toLowerCase().includes(qLower)) return true;
  if (Array.isArray(item.tags) && item.tags.some((t) => typeof t === 'string' && t.toLowerCase().includes(qLower))) return true;
  return false;
}

async function getSearchBucket(
  key: string,
  bypassCache: boolean,
  bucket?: R2Bucket
): Promise<SearchShardEntry[] | null> {
  const now = Date.now();
  if (!bypassCache) {
    const cached = searchCache.get(key);
    if (cached && now < cached.expiresAt) return cached.data;
  }
  const r2Entries = await readR2MetaJson<SearchShardEntry[]>(bucket, searchShardPath(key));
  if (Array.isArray(r2Entries)) {
    setBounded(searchCache, key, { expiresAt: now + CACHE_TTL_MS, data: r2Entries });
    return r2Entries;
  }
  const entries = await fetchRepoJson<SearchShardEntry[]>(searchShardPath(key), bypassCache);
  if (Array.isArray(entries)) {
    setBounded(searchCache, key, { expiresAt: now + CACHE_TTL_MS, data: entries });
    return entries;
  }
  return null;
}

async function handleSearch(
  query: string,
  categoryParam: string,
  pageNum: number,
  limitNum: number,
  bypassCache: boolean,
  bucket?: R2Bucket
): Promise<{ payload: CatalogSearchPayload; source: string } | null> {
  const qLower = query.trim().toLowerCase();
  const cleanCat = String(categoryParam || 'all').trim();
  const isAll = !cleanCat || cleanCat.toLowerCase() === 'all';
  const scopeKey = isAll ? 'all' : normalizeCategoryKey(cleanCat);
  const page = Math.max(1, Math.floor(pageNum) || 1);
  const limit = Math.min(50, Math.max(1, Math.floor(limitNum) || 24));

  const metaRes = await getMeta(bypassCache, bucket);
  const version = metaRes?.meta.version || '1.0.0';

  if (!qLower) {
    const pageRes = await getPage(cleanCat, page, bypassCache, bucket);
    if (!pageRes) return null;
    return {
      source: pageRes.source,
      payload: {
        version: pageRes.payload.version,
        query,
        category: cleanCat,
        page: pageRes.payload.page,
        limit: pageRes.payload.pageSize,
        totalMatches: pageRes.payload.totalItems,
        hasMore: pageRes.payload.hasMore,
        items: pageRes.payload.items,
      },
    };
  }

  let matchedItems: MediaItem[] = [];
  let usedBucket = false;
  let source = 'search-shard';

  // Fast O(1) bucket read when search starts with a letter/digit
  const bKey = searchBucketKey(qLower);
  const searchEntries = await getSearchBucket(bKey, bypassCache, bucket);
  if (searchEntries) {
    usedBucket = true;
    const bucketHits = searchEntries.filter(
      (e) =>
        (isAll || normalizeCategoryKey(e.category) === scopeKey) &&
        matchesQuery(e, qLower)
    );
    matchedItems = bucketHits.map(searchEntryToMediaItem);
  }

  // If bucket returned no hits or shards missing, scan fallback catalog for mid-word/tag search
  if (!usedBucket || matchedItems.length === 0) {
    const fallbackDb = await loadFallbackCatalog(bypassCache);
    if (fallbackDb) {
      source = 'catalog-fallback';
      const visible = (fallbackDb.items || []).filter((i) => i && i.slug && !i.hidden);
      matchedItems = visible.filter(
        (i) =>
          (isAll || normalizeCategoryKey(i.category) === scopeKey) &&
          matchesQuery(i, qLower)
      );
    }
  }

  const totalMatches = matchedItems.length;
  const start = (page - 1) * limit;
  const slice = matchedItems.slice(start, start + limit);
  return {
    source,
    payload: {
      version,
      query,
      category: cleanCat,
      page,
      limit,
      totalMatches,
      hasMore: start + slice.length < totalMatches,
      items: slice,
    },
  };
}

export interface CatalogEnv {
  PC_NODE_URL?: string;
  PC_NODE_KEY?: string;
  MEDIA_BUCKET?: R2Bucket;
}

const PC_NODE_TIMEOUT_MS = 1500;
let pcCooldownUntil = 0;

async function fetchFromPcNode<T>(
  env: CatalogEnv | undefined,
  pcPath: string
): Promise<T | null> {
  const base = env?.PC_NODE_URL?.trim().replace(/\/+$/, '');
  if (!base) return null;
  if (Date.now() < pcCooldownUntil) return null;
  const headers: Record<string, string> = {};
  if (env?.PC_NODE_KEY?.trim()) headers['X-Lumina-PC-Key'] = env.PC_NODE_KEY.trim();
  try {
    const res = await fetch(`${base}${pcPath}`, {
      headers,
      signal: AbortSignal.timeout(PC_NODE_TIMEOUT_MS),
    });
    if (!res.ok) {
      // Do not take the PC node offline for normal 404 item misses
      if (res.status >= 500 || res.status === 429) {
        pcCooldownUntil = Date.now() + 15_000;
      }
      await res.body?.cancel().catch(() => {});
      return null;
    }
    return (await res.json()) as T;
  } catch {
    // Power cut / offline / tunnel unreachable -> fast failover to Cloud mirror for 15s
    pcCooldownUntil = Date.now() + 15_000;
    return null;
  }
}

export async function handleCatalogApiRequest(
  request: Request,
  isDirectBrowserNav: (req: Request) => boolean,
  forbiddenResponse: () => Response,
  env?: CatalogEnv
): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/catalog/')) return null;
  if (request.method !== 'GET') return null;

  if (isDirectBrowserNav(request)) {
    return forbiddenResponse();
  }

  const bypassCache = url.searchParams.has('fresh');

  if (url.pathname === '/api/catalog/meta') {
    const pcMeta = await fetchFromPcNode<CatalogShardMeta>(env, '/meta');
    if (pcMeta && typeof pcMeta.totalItems === 'number') {
      return jsonPrivate(pcMeta, {
        'X-Catalog-Source': 'pc-node',
        'X-Catalog-Version': pcMeta.version || '1.0.0',
      });
    }
    const res = await getMeta(bypassCache, env?.MEDIA_BUCKET);
    if (!res) return jsonNotFound('Catalog metadata unavailable');
    return jsonPrivate(res.meta, {
      'X-Catalog-Source': res.source,
      'X-Catalog-Version': res.meta.version,
    });
  }

  if (url.pathname === '/api/catalog/page') {
    const category = url.searchParams.get('category') || 'all';
    const page = Math.max(1, Math.floor(Number(url.searchParams.get('page')) || 1));
    const pcPage = await fetchFromPcNode<CatalogPagePayload>(
      env,
      `/page?category=${encodeURIComponent(category)}&page=${page}`
    );
    if (pcPage && Array.isArray(pcPage.items)) {
      return jsonPrivate(pcPage, {
        'X-Catalog-Source': 'pc-node',
        'X-Catalog-Version': pcPage.version || '1.0.0',
      });
    }
    const res = await getPage(category, page, bypassCache, env?.MEDIA_BUCKET);
    if (!res) return jsonNotFound('Catalog page unavailable');
    return jsonPrivate(res.payload, {
      'X-Catalog-Source': res.source,
      'X-Catalog-Version': res.payload.version,
    });
  }

  if (url.pathname === '/api/catalog/search') {
    const q = url.searchParams.get('q') || '';
    const category = url.searchParams.get('category') || 'all';
    const page = Math.max(1, Math.floor(Number(url.searchParams.get('page')) || 1));
    const limit = Math.min(50, Math.max(1, Math.floor(Number(url.searchParams.get('limit')) || 24)));
    const pcSearch = await fetchFromPcNode<CatalogSearchPayload>(
      env,
      `/search?q=${encodeURIComponent(q)}&category=${encodeURIComponent(category)}&page=${page}&limit=${limit}`
    );
    if (pcSearch && Array.isArray(pcSearch.items)) {
      return jsonPrivate(pcSearch, {
        'X-Catalog-Source': 'pc-node',
        'X-Catalog-Version': pcSearch.version || '1.0.0',
      });
    }
    const res = await handleSearch(q, category, page, limit, bypassCache, env?.MEDIA_BUCKET);
    if (!res) return jsonNotFound('Search unavailable');
    return jsonPrivate(res.payload, {
      'X-Catalog-Source': res.source,
      'X-Catalog-Version': res.payload.version,
    });
  }

  if (url.pathname === '/api/catalog/item') {
    const slug = normalizeSlugSafe(url.searchParams.get('slug') || '');
    if (!slug) return jsonNotFound('Missing slug');

    const pcItem = await fetchFromPcNode<{ item?: MediaItem }>(
      env,
      `/item?slug=${encodeURIComponent(slug)}`
    );
    if (pcItem?.item) {
      return jsonPrivate({ item: pcItem.item, source: 'pc-node' });
    }

    // Check currently cached pages first
    for (const cached of pageCache.values()) {
      const hit = cached.data.items.find((i) => i.slug === slug);
      if (hit) return jsonPrivate({ item: hit, source: 'page-cache' });
    }

    // Fallback to catalog.json
    const db = await loadFallbackCatalog(bypassCache);
    const found = db?.items.find((i) => i.slug === slug);
    if (found) return jsonPrivate({ item: found, source: 'catalog-fallback' });
    return jsonNotFound('Item not found');
  }

  return jsonNotFound('Unknown catalog endpoint');
}
