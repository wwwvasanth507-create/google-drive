import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  findAdjacentEpisode,
  groupItemsIntoShows,
  type CatalogDatabase,
  type CatalogShow,
  type MediaItem,
  type SiteConfig,
} from '../shared/catalog';
import {
  normalizeCategoryKey,
  type CatalogPagePayload,
  type CatalogSearchPayload,
  type CatalogShardMeta,
} from '../shared/sharding';
import { AppToast } from './components/AppToast';
import { DesktopView, type AppTab, type SortMode } from './components/DesktopView';
import { InstallAppGate, isRunningAsInstalledApp } from './components/InstallAppGate';
import { MobileView } from './components/MobileView';
import { SearchModal } from './components/SearchModal';
import { ShowDetailModal } from './components/ShowDetailModal';
import {
  deleteOfflineVideo,
  downloadOfflineVideo,
  getOfflineVideoBlobUrl,
  listOfflineVideos,
  type OfflineDownloadProgress,
  type OfflineVideoMeta,
  type QuotaBlockedError,
} from './data/offlineStore';
import {
  buildWatchShareUrl,
  clearWatchHistory,
  getRecommendedUpNext,
  isResumableProgress,
  loadTasteProfile,
  loadThemeMode,
  loadWatchHistory,
  loadWatchlist,
  loadWatchProgress,
  nextHeadingForCategory,
  pushWatchHistory,
  recordPlaySignal,
  removeWatchProgress,
  saveThemeMode,
  saveWatchProgress,
  toggleWatchlistId,
  type TasteProfile,
  type ThemeMode,
  type UpNextRecommendation,
  type WatchHistoryEntry,
  type WatchProgressEntry,
} from './data/preferences';

const INITIAL_FALLBACK_ITEM: MediaItem = {
  slug: 'varisu-tamil',
  title: 'Varisu',
  subtitle: '2023 • Tamil • Thalapathy Vijay',
  description: 'Loading catalog...',
  category: 'Movies',
  badge: 'TAMIL FULL MOVIE',
  year: '2023',
  durationLabel: '2h 49m',
  quality: '1080p HDRip',
  sizeLabel: '1.61 GB',
  poster: 'https://pub-81be97fe7a844c4f96a3d374cde663a0.r2.dev/posters/varisu-tamil.jpg',
  banner: 'https://pub-81be97fe7a844c4f96a3d374cde663a0.r2.dev/posters/varisu-tamil.jpg',
  tags: ['Tamil', 'Movies'],
  chapters: [],
};

function shuffleWithSeed<T>(list: T[], seed: number): T[] {
  const arr = [...list];
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  for (let i = arr.length - 1; i > 0; i--) {
    s = (s * 16807) % 2147483647;
    const j = s % (i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function App() {
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState<MediaItem[]>([INITIAL_FALLBACK_ITEM]);
  const [heroTitle, setHeroTitle] = useState<string>('Today Special');
  const [heroSlugs, setHeroSlugs] = useState<string[]>([]);
  const [streamBaseUrl, setStreamBaseUrl] = useState<string>('');
  const [siteConfig, setSiteConfig] = useState<SiteConfig>({});
  const [catalogMeta, setCatalogMeta] = useState<CatalogShardMeta | null>(null);
  const [pageState, setPageState] = useState<Record<string, { page: number; hasMore: boolean; totalItems: number }>>({});
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const shardedModeRef = useRef<boolean>(false);

  const initialWatchParam = useMemo(() => {
    if (typeof window === 'undefined') return { slug: '', t: 0, tab: '' };
    const params = new URLSearchParams(window.location.search);
    return {
      slug: params.get('watch') || '',
      t: Math.max(0, Number(params.get('t') || 0) || 0),
      tab: params.get('tab') || '',
    };
  }, []);

  const [activeTab, setActiveTab] = useState<AppTab>(() => {
    if (initialWatchParam.slug) return 'watch';
    if (initialWatchParam.tab === 'mylist') return 'mylist';
    if (initialWatchParam.tab === 'history') return 'history';
    return 'discover';
  });
  const [isInstalledApp, setIsInstalledApp] = useState<boolean>(() => isRunningAsInstalledApp());
  const [activeSlug, setActiveSlug] = useState<string>(initialWatchParam.slug || 'varisu-tamil');
  const [playedSlugs, setPlayedSlugs] = useState<string[]>([]);
  const [playbackStack, setPlaybackStack] = useState<string[]>([]);
  const [stackIndex, setStackIndex] = useState<number>(-1);
  const [activeCategory, setActiveCategory] = useState<string>('All');
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<SortMode>('for-you');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [detailShow, setDetailShow] = useState<CatalogShow | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [theme, setTheme] = useState<ThemeMode>(() => loadThemeMode());
  const [shuffleSeed, setShuffleSeed] = useState<number>(() => Date.now());
  const [autoPlayNext, setAutoPlayNext] = useState<boolean>(true);
  const [taste, setTaste] = useState<TasteProfile>(() => loadTasteProfile());
  const [watchlist, setWatchlist] = useState<string[]>(() => loadWatchlist());
  const [history, setHistory] = useState<WatchHistoryEntry[]>(() => loadWatchHistory());
  const [watchProgress, setWatchProgress] = useState<Record<string, WatchProgressEntry>>(() =>
    loadWatchProgress()
  );
  const [offlineVideos, setOfflineVideos] = useState<OfflineVideoMeta[]>([]);
  const [activeOfflineBlobUrl, setActiveOfflineBlobUrl] = useState<string | null>(null);
  const [activeSourceInfo, setActiveSourceInfo] = useState<{
    slug: string;
    sourceKind: 'r2' | 'drive' | 'youtube' | 'telegram' | 'hls';
    downloadable: boolean;
  } | null>(null);
  const [activeDownloadProgress, setActiveDownloadProgress] =
    useState<OfflineDownloadProgress | null>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 960px)').matches : true
  );

  const [playRequestNonce, setPlayRequestNonce] = useState(0);
  const [requestedStartAt, setRequestedStartAt] = useState(initialWatchParam.t);
  const initialSeedRef = useRef(shuffleSeed);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
      toastTimerRef.current = null;
    }, 2400);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      downloadAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    saveThemeMode(theme);
  }, [theme]);

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 960px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Track installed standalone display-mode dynamically
  useEffect(() => {
    const mq = window.matchMedia('(display-mode: standalone)');
    const sync = () => setIsInstalledApp(isRunningAsInstalledApp());
    sync();
    mq.addEventListener('change', sync);
    window.addEventListener('lumina:app-installed', sync);
    return () => {
      mq.removeEventListener('change', sync);
      window.removeEventListener('lumina:app-installed', sync);
    };
  }, []);

  // Global search shortcut: "/" or Ctrl/Cmd+K
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      } else if (e.key === '/' && !typing && !detailShow) {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [detailShow]);

  const applyCatalogDatabase = useCallback((db: CatalogDatabase, isInitial: boolean) => {
    if (!Array.isArray(db.items) || db.items.length === 0) return;
    const visibleItems = db.items.filter((item) => !item.hidden);
    const nextItems = visibleItems.length > 0 ? visibleItems : db.items;
    const cfg = db.siteConfig || {};

    setItems(nextItems);
    setHeroTitle(db.heroTitle || 'Today Special');
    setHeroSlugs(Array.isArray(db.heroSlugs) ? db.heroSlugs : []);
    setStreamBaseUrl(typeof db.streamBaseUrl === 'string' ? db.streamBaseUrl : '');
    setSiteConfig(cfg);

    if (isInitial) {
      if (typeof cfg.autoPlayNextDefault === 'boolean') {
        setAutoPlayNext(cfg.autoPlayNextDefault);
      }
      try {
        const savedTheme = localStorage.getItem('lumina_theme_v3');
        if (!savedTheme && (cfg.defaultTheme === 'dark' || cfg.defaultTheme === 'light')) {
          setTheme(cfg.defaultTheme);
        }
      } catch {
        // Ignore storage errors
      }
    }

    setActiveSlug((curr) => {
      if (isInitial && !new URLSearchParams(window.location.search).has('watch')) {
        const grouped = groupItemsIntoShows(nextItems);
        const shuffled = shuffleWithSeed(grouped, initialSeedRef.current);
        return shuffled[0]?.primaryItem.slug || nextItems[0].slug;
      }
      return nextItems.some((item) => item.slug === curr) ? curr : nextItems[0].slug;
    });
  }, []);

  useEffect(() => {
    const brand = (siteConfig.brandName || 'LUMINA').trim();
    const tagline = (siteConfig.tagline || 'Cinema Stream').trim();
    document.title = tagline ? `${brand} — ${tagline}` : brand;
  }, [siteConfig.brandName, siteConfig.tagline]);

  const mergeCatalogItems = useCallback((incoming: MediaItem[], replace = false) => {
    const visibleIncoming = incoming.filter((item) => item && item.slug && !item.hidden);
    if (visibleIncoming.length === 0) return;
    setItems((prev) => {
      if (replace) return visibleIncoming;
      const bySlug = new Map<string, MediaItem>();
      // Keep real loaded items, drop initial fallback placeholder
      for (const it of prev) {
        if (it.description !== 'Loading catalog...') bySlug.set(it.slug, it);
      }
      for (const it of visibleIncoming) {
        bySlug.set(it.slug, it);
      }
      return Array.from(bySlug.values());
    });
  }, []);

  const applyMetaConfig = useCallback((meta: CatalogShardMeta, isInitial: boolean) => {
    const cfg = meta.siteConfig || {};
    setCatalogMeta(meta);
    setHeroTitle(meta.heroTitle || 'Today Special');
    setHeroSlugs(Array.isArray(meta.heroSlugs) ? meta.heroSlugs : []);
    setStreamBaseUrl(typeof meta.streamBaseUrl === 'string' ? meta.streamBaseUrl : '');
    setSiteConfig(cfg);

    if (isInitial) {
      if (typeof cfg.autoPlayNextDefault === 'boolean') {
        setAutoPlayNext(cfg.autoPlayNextDefault);
      }
      try {
        const savedTheme = localStorage.getItem('lumina_theme_v3');
        if (!savedTheme && (cfg.defaultTheme === 'dark' || cfg.defaultTheme === 'light')) {
          setTheme(cfg.defaultTheme);
        }
      } catch {
        // Ignore storage errors
      }
    }
  }, []);

  const fetchCatalogPage = useCallback(
    async (categoryLabel: string, pageNum: number, replaceIfPageOne = false): Promise<boolean> => {
      const scopeKey =
        !categoryLabel || categoryLabel === 'All' ? 'all' : normalizeCategoryKey(categoryLabel);
      try {
        const res = await fetch(
          `/api/catalog/page?category=${encodeURIComponent(scopeKey)}&page=${pageNum}`,
          { cache: 'no-cache', headers: { 'X-Lumina-Client': 'web' } }
        );
        if (!res.ok) return false;
        const payload = (await res.json()) as CatalogPagePayload;
        if (!Array.isArray(payload.items)) return false;
        shardedModeRef.current = true;
        mergeCatalogItems(payload.items, replaceIfPageOne && scopeKey === 'all' && pageNum === 1);
        setPageState((prev) => ({
          ...prev,
          [scopeKey]: {
            page: payload.page,
            hasMore: Boolean(payload.hasMore),
            totalItems: payload.totalItems,
          },
        }));
        return true;
      } catch {
        return false;
      }
    },
    [mergeCatalogItems]
  );

  useEffect(() => {
    let cancelled = false;
    let lastFetchedAt = 0;

    const loadCatalog = async (isInitial: boolean) => {
      lastFetchedAt = Date.now();
      const headers = { 'X-Lumina-Client': 'web' };

      // Preferred O(1) paginated mode: tiny meta.json (~2 KB) + Page 1 (~40 KB)
      try {
        const [metaRes, pageRes] = await Promise.all([
          fetch('/api/catalog/meta', { cache: 'no-cache', headers }),
          fetch('/api/catalog/page?category=all&page=1', { cache: 'no-cache', headers }),
        ]);
        if (metaRes.ok && pageRes.ok) {
          const meta = (await metaRes.json()) as CatalogShardMeta;
          const page1 = (await pageRes.json()) as CatalogPagePayload;
          if (!cancelled && meta && Array.isArray(page1.items) && page1.items.length > 0) {
            shardedModeRef.current = true;
            applyMetaConfig(meta, isInitial);
            const visiblePage1 = page1.items.filter((i) => i && i.slug && !i.hidden);
            mergeCatalogItems(visiblePage1, false);
            setPageState((prev) => ({
              ...prev,
              all: { page: page1.page, hasMore: Boolean(page1.hasMore), totalItems: page1.totalItems },
            }));

            // Ensure deep-linked ?watch=<slug> loads even if it lives on a later page
            const deepSlug = new URLSearchParams(window.location.search).get('watch') || '';
            if (isInitial && deepSlug && !visiblePage1.some((i) => i.slug === deepSlug)) {
              fetch(`/api/catalog/item?slug=${encodeURIComponent(deepSlug)}`, {
                cache: 'no-cache',
                headers,
              })
                .then((r) => (r.ok ? r.json() : null))
                .then((data: { item?: MediaItem } | null) => {
                  if (!cancelled && data?.item) {
                    mergeCatalogItems([data.item], false);
                    setActiveSlug(data.item.slug);
                  }
                })
                .catch(() => {});
            } else if (isInitial && visiblePage1.length > 0) {
              setActiveSlug((curr) => {
                if (new URLSearchParams(window.location.search).has('watch')) return curr;
                const grouped = groupItemsIntoShows(visiblePage1);
                const shuffled = shuffleWithSeed(grouped, initialSeedRef.current);
                return shuffled[0]?.primaryItem.slug || visiblePage1[0].slug;
              });
            }
            if (isInitial) setLoading(false);
            return;
          }
        }
      } catch {
        // Fallback cleanly to legacy monolithic /data/catalog.json
      }

      fetch('/data/catalog.json', { cache: 'no-cache', headers })
        .then((res) => (res.ok ? res.json() : null))
        .then((db: CatalogDatabase | null) => {
          if (!cancelled && db) applyCatalogDatabase(db, isInitial);
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled && isInitial) setLoading(false);
        });
    };

    void loadCatalog(true);

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastFetchedAt > 30000) {
        void loadCatalog(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [applyCatalogDatabase, applyMetaConfig, mergeCatalogItems]);

  // Fetch category Page 1 on demand when switching tabs in paginated mode
  useEffect(() => {
    if (!shardedModeRef.current || activeCategory === 'All') return;
    const scopeKey = normalizeCategoryKey(activeCategory);
    if (pageState[scopeKey]) return;
    void fetchCatalogPage(activeCategory, 1, false);
  }, [activeCategory, pageState, fetchCatalogPage]);

  // Debounced server-side search across sharded search buckets
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q || !shardedModeRef.current) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      fetch(
        `/api/catalog/search?q=${encodeURIComponent(q)}&category=${encodeURIComponent(activeCategory)}&page=1&limit=30`,
        { cache: 'no-cache', headers: { 'X-Lumina-Client': 'web' } }
      )
        .then((r) => (r.ok ? r.json() : null))
        .then((res: CatalogSearchPayload | null) => {
          if (!cancelled && res && Array.isArray(res.items) && res.items.length > 0) {
            mergeCatalogItems(res.items, false);
          }
        })
        .catch(() => {});
    }, 240);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchQuery, activeCategory, mergeCatalogItems]);

  const handleLoadMore = useCallback(() => {
    if (!shardedModeRef.current || loadingMore) return;
    const scopeKey = activeCategory === 'All' ? 'all' : normalizeCategoryKey(activeCategory);
    const current = pageState[scopeKey];
    if (!current || !current.hasMore) return;
    setLoadingMore(true);
    void fetchCatalogPage(activeCategory, current.page + 1, false).finally(() => {
      setLoadingMore(false);
    });
  }, [activeCategory, loadingMore, pageState, fetchCatalogPage]);

  useEffect(() => {
    const configured = siteConfig.liveSyncSeconds;
    const intervalSec =
      typeof configured === 'number' && Number.isFinite(configured)
        ? configured <= 0
          ? 0
          : Math.max(30, configured)
        : 60;
    if (intervalSec <= 0) return;

    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      const headers = { 'X-Lumina-Client': 'web' };
      if (shardedModeRef.current) {
        fetch('/api/catalog/meta', { cache: 'no-cache', headers })
          .then((res) => (res.ok ? res.json() : null))
          .then((meta: CatalogShardMeta | null) => {
            if (meta && typeof meta.totalItems === 'number') applyMetaConfig(meta, false);
          })
          .catch(() => {});
        return;
      }
      fetch('/data/catalog.json', { cache: 'no-cache', headers })
        .then((res) => (res.ok ? res.json() : null))
        .then((db: CatalogDatabase | null) => {
          if (db) applyCatalogDatabase(db, false);
        })
        .catch(() => {});
    }, intervalSec * 1000);

    return () => window.clearInterval(timer);
  }, [siteConfig.liveSyncSeconds, applyCatalogDatabase, applyMetaConfig]);

  const hiddenCategorySet = useMemo(
    () =>
      new Set(
        (siteConfig.hiddenCategories || []).map((c) => c.trim().toLowerCase()).filter(Boolean)
      ),
    [siteConfig.hiddenCategories]
  );

  const orderedCategories = useMemo(() => {
    const metaLabels = catalogMeta
      ? Object.values(catalogMeta.categories || {}).map((c) => c.label)
      : [];
    const present = Array.from(
      new Set(
        [...metaLabels, ...items.map((i) => i.category)].filter(
          (c) => c && !hiddenCategorySet.has(c.trim().toLowerCase())
        )
      )
    );
    const customOrder = siteConfig.categoryOrder || [];
    const sorted = [...present].sort((a, b) => {
      const ia = customOrder.findIndex((x) => x.trim().toLowerCase() === a.trim().toLowerCase());
      const ib = customOrder.findIndex((x) => x.trim().toLowerCase() === b.trim().toLowerCase());
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return a.localeCompare(b);
    });
    return ['All', ...sorted];
  }, [catalogMeta, items, hiddenCategorySet, siteConfig.categoryOrder]);

  const activeScopeKey =
    activeCategory === 'All' ? 'all' : normalizeCategoryKey(activeCategory);
  const activePageInfo = pageState[activeScopeKey];
  const totalCatalogItems =
    activeCategory === 'All'
      ? catalogMeta?.totalItems ?? activePageInfo?.totalItems
      : catalogMeta?.categories?.[activeScopeKey]?.totalItems ?? activePageInfo?.totalItems;

  useEffect(() => {
    if (activeCategory !== 'All' && !orderedCategories.includes(activeCategory)) {
      setActiveCategory('All');
    }
  }, [activeCategory, orderedCategories]);

  const shows = useMemo(() => {
    const visibleByCategory = items.filter(
      (i) => !hiddenCategorySet.has((i.category || '').trim().toLowerCase())
    );
    const grouped = groupItemsIntoShows(visibleByCategory.length > 0 ? visibleByCategory : items);
    const shuffled = shuffleWithSeed(grouped, shuffleSeed);
    return [...shuffled].sort((a, b) => {
      const aScore =
        (taste.categoryWeights[a.category] || 0) * 1.4 +
        (a.primaryItem.tags || []).reduce((acc, t) => acc + (taste.tagWeights[t] || 0), 0);
      const bScore =
        (taste.categoryWeights[b.category] || 0) * 1.4 +
        (b.primaryItem.tags || []).reduce((acc, t) => acc + (taste.tagWeights[t] || 0), 0);
      return bScore - aScore;
    });
  }, [items, hiddenCategorySet, shuffleSeed, taste]);

  const availableTags = useMemo(() => {
    const counts = new Map<string, number>();
    const pool = activeCategory === 'All' ? shows : shows.filter((s) => s.category === activeCategory);
    for (const s of pool) {
      for (const t of s.primaryItem.tags || []) {
        const clean = t.trim();
        if (!clean || clean.toLowerCase() === s.category.toLowerCase()) continue;
        counts.set(clean, (counts.get(clean) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([tag]) => tag);
  }, [shows, activeCategory]);

  const filteredShows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = shows.filter((show) => {
      if (activeCategory !== 'All' && show.category !== activeCategory) return false;
      if (activeTag) {
        const hasTag = show.episodes.some((ep) =>
          (ep.tags || []).some((t) => t.trim().toLowerCase() === activeTag.toLowerCase())
        );
        if (!hasTag) return false;
      }
      if (!q) return true;
      return (
        show.title.toLowerCase().includes(q) ||
        show.category.toLowerCase().includes(q) ||
        show.episodes.some(
          (ep) =>
            ep.title.toLowerCase().includes(q) ||
            ep.subtitle.toLowerCase().includes(q) ||
            ep.tags.some((t) => t.toLowerCase().includes(q))
        )
      );
    });

    if (sortMode === 'title-asc') {
      return [...list].sort((a, b) => a.title.localeCompare(b.title));
    }
    if (sortMode === 'newest') {
      return [...list].sort((a, b) =>
        String(b.primaryItem.year || '').localeCompare(String(a.primaryItem.year || ''))
      );
    }
    if (sortMode === 'shuffle') {
      return shuffleWithSeed(list, shuffleSeed);
    }
    return list;
  }, [shows, activeCategory, activeTag, searchQuery, sortMode, shuffleSeed]);

  const watchlistIds = useMemo(() => new Set(watchlist), [watchlist]);
  const watchlistShows = useMemo(
    () =>
      watchlist
        .map((id) => shows.find((s) => s.id === id))
        .filter((s): s is CatalogShow => Boolean(s)),
    [watchlist, shows]
  );

  const resumeEnabled = siteConfig.resumePlaybackEnabled !== false;

  const continueWatching = useMemo(() => {
    if (!resumeEnabled) return [];
    return Object.entries(watchProgress)
      .filter(([, entry]) => isResumableProgress(entry))
      .sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0))
      .map(([slug, entry]) => {
        const item = items.find((i) => i.slug === slug);
        if (!item) return null;
        const show = shows.find((s) => s.episodes.some((e) => e.slug === slug));
        if (!show) return null;
        return { show, item, entry };
      })
      .filter(
        (x): x is { show: CatalogShow; item: MediaItem; entry: WatchProgressEntry } => x !== null
      )
      .slice(0, 12);
  }, [watchProgress, items, shows, resumeEnabled]);

  const activeItem = useMemo<MediaItem>(
    () => items.find((item) => item.slug === activeSlug) || items[0],
    [items, activeSlug]
  );

  const activeShow = useMemo<CatalogShow | null>(
    () => shows.find((s) => s.episodes.some((e) => e.slug === activeItem.slug)) || null,
    [shows, activeItem]
  );

  const playedSet = useMemo(() => new Set(playedSlugs), [playedSlugs]);

  const featuredShows = useMemo(() => {
    if (heroSlugs.length > 0) {
      const result: CatalogShow[] = [];
      for (const idOrSlug of heroSlugs) {
        const match = shows.find(
          (s) => s.id === idOrSlug || s.episodes.some((e) => e.slug === idOrSlug)
        );
        if (match && !result.some((r) => r.id === match.id)) {
          result.push(match);
        }
      }
      if (result.length > 0) return result;
    }
    const marked = shows.filter((s) => s.primaryItem.featured);
    return marked.length > 0 ? marked : shows.slice(0, 4);
  }, [shows, heroSlugs]);

  const prevEpisode = useMemo(() => {
    if (stackIndex > 0) {
      const prevSlug = playbackStack[stackIndex - 1];
      const found = items.find((i) => i.slug === prevSlug);
      if (found) return found;
    }
    return findAdjacentEpisode(items, activeItem, -1);
  }, [items, activeItem, playbackStack, stackIndex]);

  const nextEpisode = useMemo(() => {
    if (activeShow?.isSeries) {
      const eps = items
        .filter((i) => i.seriesId === activeItem.seriesId)
        .sort((a, b) => (a.season || 0) - (b.season || 0) || (a.episode || 0) - (b.episode || 0));
      const idx = eps.findIndex((e) => e.slug === activeItem.slug);
      if (idx >= 0) {
        const unplayedEp = eps.slice(idx + 1).find((e) => !playedSet.has(e.slug));
        if (unplayedEp) return unplayedEp;
      }
    }
    return null;
  }, [items, activeItem, activeShow, playedSet]);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  const syncBrowserUrl = useCallback((tab: AppTab, slug?: string) => {
    if (typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      if (tab === 'watch' && slug) {
        url.searchParams.set('watch', slug);
        url.searchParams.delete('t');
      } else {
        url.searchParams.delete('watch');
        url.searchParams.delete('t');
      }
      window.history.replaceState({}, '', url.toString());
    } catch {
      // Ignore history API issues
    }
  }, []);

  const handleTabChange = useCallback(
    (tab: AppTab) => {
      setActiveTab(tab);
      syncBrowserUrl(tab, tab === 'watch' ? activeSlug : undefined);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [activeSlug, syncBrowserUrl]
  );

  const handleStartPlayback = useCallback(
    (slug: string, startAt = 0, mode: 'root' | 'next' | 'prev' = 'root') => {
      const target = items.find((i) => i.slug === slug);
      if (target) {
        setTaste(recordPlaySignal(target));
        setHistory(pushWatchHistory(target));
      } else {
        void fetch(`/api/catalog/item?slug=${encodeURIComponent(slug)}`, {
          headers: { 'X-Lumina-Client': 'web' },
          cache: 'no-store',
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((data: { item?: MediaItem } | null) => {
            const loaded = data?.item;
            if (!loaded) return;
            setItems((prev) => (prev.some((i) => i.slug === loaded.slug) ? prev : [...prev, loaded]));
            setTaste(recordPlaySignal(loaded));
            setHistory(pushWatchHistory(loaded));
          })
          .catch(() => {});
      }
      setPlayedSlugs((prev) => {
        if (mode === 'next' && prev.includes(slug)) return [slug];
        return prev.includes(slug) ? prev : [...prev, slug];
      });
      if (mode === 'prev') {
        if (stackIndex > 0 && playbackStack[stackIndex - 1] === slug) {
          setStackIndex((i) => i - 1);
        } else {
          setPlaybackStack((prev) => [slug, ...prev]);
          setStackIndex(0);
        }
      } else if (mode === 'next') {
        const nextStack = [...playbackStack.slice(0, Math.max(0, stackIndex + 1)), slug];
        setPlaybackStack(nextStack);
        setStackIndex(nextStack.length - 1);
      } else {
        setPlaybackStack([slug]);
        setStackIndex(0);
      }
      setActiveSlug(slug);
      setActiveTab('watch');
      setRequestedStartAt(startAt);
      setPlayRequestNonce((n) => n + 1);
      syncBrowserUrl('watch', slug);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [items, playbackStack, stackIndex, syncBrowserUrl]
  );

  const unplayedRecommendedNext = useMemo<UpNextRecommendation[]>(
    () => getRecommendedUpNext(shows, activeItem, taste, 10, playedSet),
    [shows, activeItem, taste, playedSet]
  );

  const recommendedNext = useMemo<UpNextRecommendation[]>(() => {
    if (unplayedRecommendedNext.length > 0) return unplayedRecommendedNext;
    const bucket = activeItem.category;
    const pool = shows.filter(
      (s) => s.category === bucket && s.episodes.some((e) => e.slug !== activeItem.slug)
    );
    return shuffleWithSeed(pool, shuffleSeed + playedSlugs.length)
      .slice(0, 10)
      .map((show) => ({ show, reason: 'Reshuffled' }));
  }, [unplayedRecommendedNext, shows, activeItem.category, activeItem.slug, shuffleSeed, playedSlugs.length]);

  const upNextTitle = useMemo(
    () => nextHeadingForCategory(activeItem.category),
    [activeItem.category]
  );

  const effectiveNextItem = useMemo(() => {
    if (nextEpisode) return nextEpisode;
    const firstShow = recommendedNext[0]?.show;
    if (!firstShow) return null;
    return firstShow.episodes.find((ep) => !playedSet.has(ep.slug)) || firstShow.primaryItem;
  }, [nextEpisode, recommendedNext, playedSet]);

  const handlePlayShow = useCallback(
    (show: CatalogShow, resume = true) => {
      const allowResume = resume && resumeEnabled;
      if (!show.isSeries) {
        const entry = watchProgress[show.primaryItem.slug];
        const start = allowResume && isResumableProgress(entry) ? entry.currentTime : 0;
        handleStartPlayback(show.primaryItem.slug, start);
        return;
      }
      const recent = show.episodes
        .filter((ep) => watchProgress[ep.slug]?.updatedAt)
        .sort((a, b) => (watchProgress[b.slug]?.updatedAt || 0) - (watchProgress[a.slug]?.updatedAt || 0))[0];
      const target = recent || show.primaryItem;
      const entry = watchProgress[target.slug];
      const start = allowResume && isResumableProgress(entry) ? entry.currentTime : 0;
      handleStartPlayback(target.slug, start);
    },
    [handleStartPlayback, watchProgress, resumeEnabled]
  );

  const handleToggleBookmark = useCallback(
    (show: CatalogShow) => {
      const { list, added } = toggleWatchlistId(show.id);
      setWatchlist(list);
      showToast(added ? `Saved "${show.title}" to My List` : `Removed "${show.title}" from My List`);
    },
    [showToast]
  );

  const handleShare = useCallback(
    (item: MediaItem, currentTime = 0) => {
      const shareUrl = buildWatchShareUrl(item.slug, currentTime);
      if (navigator.clipboard?.writeText) {
        navigator.clipboard
          .writeText(shareUrl)
          .then(() => showToast('Link copied to clipboard'))
          .catch(() => showToast('Share link ready: ' + shareUrl));
      } else {
        showToast('Share link: ' + shareUrl);
      }
    },
    [showToast]
  );

  const handleProgressUpdate = useCallback(
    (slug: string, currentTime: number, duration: number) => {
      if (!resumeEnabled) return;
      setWatchProgress(saveWatchProgress(slug, currentTime, duration));
    },
    [resumeEnabled]
  );

  const handleRemoveContinue = useCallback(
    (slug: string) => {
      setWatchProgress(removeWatchProgress(slug));
      showToast('Removed from Continue Watching');
    },
    [showToast]
  );

  const handleClearHistory = useCallback(() => {
    setHistory(clearWatchHistory());
    showToast('Watch history cleared');
  }, [showToast]);

  // Load offline downloads list on Mobile ONLY (completely disabled on Desktop!)
  useEffect(() => {
    if (isDesktop) {
      setOfflineVideos([]);
      setActiveSourceInfo(null);
      return;
    }
    listOfflineVideos()
      .then((list) => setOfflineVideos(list))
      .catch(() => {});
  }, [isDesktop]);

  // Resolve whether current video is downloadable (R2 / Google Drive ONLY, never YouTube!) on Mobile
  useEffect(() => {
    if (isDesktop || !activeItem?.slug) {
      setActiveSourceInfo(null);
      return;
    }
    let cancelled = false;
    const base = streamBaseUrl.trim().replace(/\/+$/, '');
    fetch(`${base}/api/source-info/${encodeURIComponent(activeItem.slug)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { sourceKind?: 'r2' | 'drive' | 'youtube' | 'telegram' | 'hls'; downloadable?: boolean } | null) => {
        if (!cancelled && data?.sourceKind) {
          setActiveSourceInfo({
            slug: activeItem.slug,
            sourceKind: data.sourceKind,
            downloadable: Boolean(data.downloadable) && (data.sourceKind === 'r2' || data.sourceKind === 'drive'),
          });
        }
      })
      .catch(() => {
        if (!cancelled) setActiveSourceInfo(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isDesktop, activeItem?.slug, streamBaseUrl]);

  // Resolve internal in-app IndexedDB blob URL when active video is downloaded offline
  useEffect(() => {
    if (isDesktop || !activeItem?.slug) {
      setActiveOfflineBlobUrl(null);
      return;
    }
    const isSaved = offlineVideos.some((v) => v.slug === activeItem.slug);
    if (!isSaved) {
      setActiveOfflineBlobUrl(null);
      return;
    }
    let revoked = false;
    let createdUrl: string | null = null;
    getOfflineVideoBlobUrl(activeItem.slug)
      .then((url) => {
        if (!revoked) {
          createdUrl = url;
          setActiveOfflineBlobUrl(url);
        } else if (url) {
          URL.revokeObjectURL(url);
        }
      })
      .catch(() => {
        if (!revoked) setActiveOfflineBlobUrl(null);
      });
    return () => {
      revoked = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [isDesktop, activeItem?.slug, offlineVideos]);

  const handleStartDownload = useCallback(
    (item: MediaItem) => {
      if (isDesktop) return;
      if (!activeSourceInfo || activeSourceInfo.slug !== item.slug || !activeSourceInfo.downloadable) {
        showToast('Downloads are only available for R2 & Google Drive videos.');
        return;
      }
      if (
        item.streamType === 'hls' ||
        activeSourceInfo.sourceKind === 'youtube' ||
        activeSourceInfo.sourceKind === 'telegram' ||
        activeSourceInfo.sourceKind === 'hls'
      ) {
        showToast('Downloads are disabled for Telegram, HLS, and YouTube videos.');
        return;
      }
      downloadAbortRef.current?.abort();
      const ctrl = new AbortController();
      downloadAbortRef.current = ctrl;
      setActiveDownloadProgress({ slug: item.slug, loadedBytes: 0, totalBytes: 1, percent: 1 });
      showToast(`Saving "${item.title}" offline in app...`);

      void downloadOfflineVideo({
        item,
        sourceKind: activeSourceInfo.sourceKind,
        streamBaseUrl,
        signal: ctrl.signal,
        onProgress: (p) => setActiveDownloadProgress(p),
      })
        .then(async (meta) => {
          const list = await listOfflineVideos();
          setOfflineVideos(list);
          showToast(`Saved "${meta.title}" for offline in-app playback!`);
        })
        .catch((err) => {
          const e = err as Partial<QuotaBlockedError> & { name?: string; message?: string };
          if (e?.name === 'AbortError') {
            showToast('Download cancelled');
          } else if (e?.code === 'QUOTA_EXCEEDED') {
            showToast('Monthly request limit reached — try after reset.');
          } else {
            showToast(e?.message || 'Download failed');
          }
        })
        .finally(() => {
          downloadAbortRef.current = null;
          setActiveDownloadProgress(null);
        });
    },
    [isDesktop, activeSourceInfo, streamBaseUrl, showToast]
  );

  const handleCancelDownload = useCallback(() => {
    downloadAbortRef.current?.abort();
  }, []);

  const handleDeleteOffline = useCallback(
    (slug: string) => {
      void deleteOfflineVideo(slug)
        .then(async () => {
          setOfflineVideos(await listOfflineVideos());
          if (activeItem.slug === slug) setActiveOfflineBlobUrl(null);
          showToast('Offline copy removed');
        })
        .catch(() => showToast('Failed to delete offline copy'));
    },
    [activeItem.slug, showToast]
  );

  const sharedProps = {
    loading,
    activeTab,
    shows,
    categories: orderedCategories,
    heroTitle,
    featuredShows: siteConfig.showHeroSection === false ? [] : featuredShows,
    continueWatching,
    filteredShows,
    watchlistShows,
    watchlistIds,
    history,
    availableTags,
    activeTag,
    sortMode,
    recommendedNext,
    upNextTitle,
    activeItem,
    activeShow,
    prevEpisode,
    nextEpisode: effectiveNextItem,
    autoPlayNext,
    activeCategory,
    searchQuery,
    theme,
    siteConfig,
    streamBaseUrl,
    watchProgress,
    playRequestNonce,
    requestedStartAt,
    offlineVideos,
    activeOfflineBlobUrl,
    activeDownloadable: Boolean(
      !isDesktop &&
        activeSourceInfo &&
        activeSourceInfo.slug === activeItem.slug &&
        activeSourceInfo.downloadable
    ),
    activeDownloadProgress,
    onStartDownload: handleStartDownload,
    onCancelDownload: handleCancelDownload,
    onDeleteOffline: handleDeleteOffline,
    onTabChange: handleTabChange,
    onReshuffle: () => {
      setShuffleSeed(Date.now());
      showToast('Shuffled catalog');
    },
    onToggleAutoPlayNext: () => setAutoPlayNext((v) => !v),
    onCategoryChange: setActiveCategory,
    onTagChange: setActiveTag,
    onSortChange: setSortMode,
    onSearchChange: setSearchQuery,
    onOpenSearch: () => setSearchOpen(true),
    onToggleTheme: handleToggleTheme,
    onStartPlayback: handleStartPlayback,
    onPlayShow: handlePlayShow,
    onOpenInfo: setDetailShow,
    onToggleBookmark: handleToggleBookmark,
    onShare: handleShare,
    onProgressUpdate: handleProgressUpdate,
    onRemoveContinue: handleRemoveContinue,
    onClearHistory: handleClearHistory,
    totalCatalogItems,
    hasMorePages: Boolean(activePageInfo?.hasMore),
    loadingMore,
    onLoadMore: handleLoadMore,
  };

  if (siteConfig.maintenanceMode) {
    return (
      <div className="lm-maintenance">
        <div className="lm-maintenance-card">
          <img
            src={siteConfig.logoUrl || '/logo.jpg'}
            alt={siteConfig.brandName || 'LUMINA'}
            className="lm-brand-logo"
          />
          <h1>{siteConfig.brandName || 'LUMINA'}</h1>
          <p>{siteConfig.maintenanceMessage || 'We are updating the library. Please check back shortly.'}</p>
        </div>
      </div>
    );
  }

  const mustInstallApp =
    !isDesktop && siteConfig.forceInstallApp === true && !isInstalledApp;
  if (mustInstallApp) {
    return (
      <InstallAppGate
        brandName={siteConfig.brandName || 'LUMINA'}
        logoUrl={siteConfig.logoUrl || '/icons/icon-192.png'}
        onInstalled={() => {
          setIsInstalledApp(true);
          showToast('Welcome to the installed LUMINA App!');
        }}
      />
    );
  }

  return (
    <>
      {isDesktop ? <DesktopView {...sharedProps} /> : <MobileView {...sharedProps} />}

      <SearchModal
        open={searchOpen}
        query={searchQuery}
        placeholder={siteConfig.searchPlaceholder || 'Search movies, series, songs...'}
        shows={shows}
        categories={orderedCategories}
        onQueryChange={setSearchQuery}
        onSelectCategory={(cat) => {
          setActiveCategory(cat);
          setActiveTab('discover');
        }}
        onPlayShow={handlePlayShow}
        onClose={() => setSearchOpen(false)}
      />

      <ShowDetailModal
        show={detailShow}
        isBookmarked={detailShow ? watchlistIds.has(detailShow.id) : false}
        watchProgress={watchProgress}
        onClose={() => setDetailShow(null)}
        onPlayItem={(item, startAt = 0) => handleStartPlayback(item.slug, startAt)}
        onToggleBookmark={handleToggleBookmark}
        onShare={(item) => handleShare(item, 0)}
        onSelectTag={(tag) => {
          setActiveTag(tag);
          setActiveTab('discover');
        }}
      />

      <AppToast message={toastMsg} />
    </>
  );
}

export default App;
