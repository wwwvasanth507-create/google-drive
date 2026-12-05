import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  findAdjacentEpisode,
  groupItemsIntoShows,
  type CatalogDatabase,
  type CatalogShow,
  type MediaItem,
} from '../shared/catalog';
import { DesktopView } from './components/DesktopView';
import { MobileView } from './components/MobileView';
import {
  getRecommendedUpNext,
  loadTasteProfile,
  loadThemeMode,
  loadWatchProgress,
  nextHeadingForCategory,
  recordPlaySignal,
  saveThemeMode,
  saveWatchProgress,
  type TasteProfile,
  type ThemeMode,
  type UpNextRecommendation,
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
  const [items, setItems] = useState<MediaItem[]>([INITIAL_FALLBACK_ITEM]);
  const [heroTitle, setHeroTitle] = useState<string>('This Week Special');
  const [heroSlugs, setHeroSlugs] = useState<string[]>([]);
  const [activeSlug, setActiveSlug] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('watch') || 'varisu-tamil';
  });
  const [playedSlugs, setPlayedSlugs] = useState<string[]>([]);
  const [playbackStack, setPlaybackStack] = useState<string[]>([]);
  const [stackIndex, setStackIndex] = useState<number>(-1);
  const [activeCategory, setActiveCategory] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [theme, setTheme] = useState<ThemeMode>(() => loadThemeMode());
  const [shuffleSeed, setShuffleSeed] = useState<number>(() => Date.now());
  const [autoPlayNext, setAutoPlayNext] = useState<boolean>(true);
  const [taste, setTaste] = useState<TasteProfile>(() => loadTasteProfile());
  const [watchProgress, setWatchProgress] = useState<Record<string, WatchProgressEntry>>(() =>
    loadWatchProgress()
  );
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 960px)').matches : true
  );

  const [playRequestNonce, setPlayRequestNonce] = useState(0);
  const [requestedStartAt, setRequestedStartAt] = useState(0);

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

  useEffect(() => {
    let cancelled = false;
    fetch('/data/catalog.json', { cache: 'no-cache' })
      .then((res) => (res.ok ? res.json() : null))
      .then((db: CatalogDatabase | null) => {
        if (!cancelled && db && Array.isArray(db.items) && db.items.length > 0) {
          setItems(db.items);
          setHeroTitle(db.heroTitle || 'This Week Special');
          setHeroSlugs(Array.isArray(db.heroSlugs) ? db.heroSlugs : []);
          setActiveSlug((curr) => {
            if (new URLSearchParams(window.location.search).has('watch')) {
              return db.items.some((item) => item.slug === curr) ? curr : db.items[0].slug;
            }
            const grouped = groupItemsIntoShows(db.items);
            const shuffled = shuffleWithSeed(grouped, shuffleSeed);
            return shuffled[0]?.primaryItem.slug || db.items[0].slug;
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const shows = useMemo(() => {
    const grouped = groupItemsIntoShows(items);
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
  }, [items, shuffleSeed, taste]);

  const filteredShows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return shows.filter((show) => {
      const catOk = activeCategory === 'All' || show.category === activeCategory;
      if (!catOk) return false;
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
  }, [shows, activeCategory, searchQuery]);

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
    return marked.length > 0 ? marked : shows.slice(0, 3);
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

  const handleStartPlayback = useCallback(
    (slug: string, startAt = 0, mode: 'root' | 'next' | 'prev' = 'root') => {
      const target = items.find((i) => i.slug === slug);
      if (target) {
        setTaste(recordPlaySignal(target));
      }
      setPlayedSlugs((prev) => {
        if (mode === 'next' && prev.includes(slug)) {
          return [slug];
        }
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
        setPlaybackStack((prev) => {
          const nextStack = [...prev.slice(0, Math.max(0, stackIndex + 1)), slug];
          setStackIndex(nextStack.length - 1);
          return nextStack;
        });
      } else {
        setPlaybackStack([slug]);
        setStackIndex(0);
      }
      setActiveSlug(slug);
      setRequestedStartAt(startAt);
      setPlayRequestNonce((n) => n + 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [items, playbackStack, stackIndex]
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
    (show: CatalogShow) => {
      if (!show.isSeries) {
        const resume = watchProgress[show.primaryItem.slug]?.currentTime || 0;
        handleStartPlayback(show.primaryItem.slug, resume);
        return;
      }
      const recent = show.episodes
        .filter((ep) => watchProgress[ep.slug]?.updatedAt)
        .sort((a, b) => (watchProgress[b.slug]?.updatedAt || 0) - (watchProgress[a.slug]?.updatedAt || 0))[0];
      const target = recent || show.primaryItem;
      const resume = watchProgress[target.slug]?.currentTime || 0;
      handleStartPlayback(target.slug, resume);
    },
    [handleStartPlayback, watchProgress]
  );

  const handleProgressUpdate = useCallback(
    (slug: string, currentTime: number, duration: number) => {
      setWatchProgress(saveWatchProgress(slug, currentTime, duration));
    },
    []
  );

  const sharedProps = {
    shows,
    heroTitle,
    featuredShows,
    filteredShows,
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
    watchProgress,
    playRequestNonce,
    requestedStartAt,
    onReshuffle: () => setShuffleSeed(Date.now()),
    onToggleAutoPlayNext: () => setAutoPlayNext((v) => !v),
    onCategoryChange: setActiveCategory,
    onSearchChange: setSearchQuery,
    onToggleTheme: handleToggleTheme,
    onStartPlayback: handleStartPlayback,
    onPlayShow: handlePlayShow,
    onProgressUpdate: handleProgressUpdate,
  };

  return isDesktop ? <DesktopView {...sharedProps} /> : <MobileView {...sharedProps} />;
}

export default App;
