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
  poster: '/posters/varisu-tamil.jpg',
  banner: '/posters/varisu-tamil.jpg',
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
  const [activeSlug, setActiveSlug] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('watch') || 'varisu-tamil';
  });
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
    return shuffleWithSeed(grouped, shuffleSeed);
  }, [items, shuffleSeed]);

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

  const prevEpisode = useMemo(
    () => findAdjacentEpisode(items, activeItem, -1),
    [items, activeItem]
  );

  const nextEpisode = useMemo(
    () => findAdjacentEpisode(items, activeItem, 1),
    [items, activeItem]
  );

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  const handleStartPlayback = useCallback(
    (slug: string, startAt = 0) => {
      const target = items.find((i) => i.slug === slug);
      if (target) {
        setTaste(recordPlaySignal(target));
      }
      setActiveSlug(slug);
      setRequestedStartAt(startAt);
      setPlayRequestNonce((n) => n + 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [items]
  );

  const recommendedNext = useMemo<UpNextRecommendation[]>(
    () => getRecommendedUpNext(shows, activeItem, taste, 10),
    [shows, activeItem, taste]
  );
  const upNextTitle = useMemo(
    () => nextHeadingForCategory(activeItem.category),
    [activeItem.category]
  );
  const effectiveNextItem = useMemo(
    () => nextEpisode || recommendedNext[0]?.show.primaryItem || null,
    [nextEpisode, recommendedNext]
  );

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
