import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CatalogDatabase, MediaItem } from '../shared/catalog';
import { DesktopView } from './components/DesktopView';
import { MobileView } from './components/MobileView';
import {
  loadThemeMode,
  loadWatchProgress,
  saveThemeMode,
  saveWatchProgress,
  type ThemeMode,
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
  tags: ['Tamil', 'Movies'],
  chapters: [],
};

export function App() {
  const [items, setItems] = useState<MediaItem[]>([INITIAL_FALLBACK_ITEM]);
  const [activeSlug, setActiveSlug] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('watch') || 'varisu-tamil';
  });
  const [activeCategory, setActiveCategory] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [theme, setTheme] = useState<ThemeMode>(() => loadThemeMode());
  const [watchProgress, setWatchProgress] = useState<Record<string, WatchProgressEntry>>(() =>
    loadWatchProgress()
  );
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 960px)').matches : true
  );

  const [playRequestNonce, setPlayRequestNonce] = useState(0);
  const [requestedStartAt, setRequestedStartAt] = useState(0);

  // Sync light/dark theme attribute on <html>
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    saveThemeMode(theme);
  }, [theme]);

  // Separate PC vs Mobile viewport listener
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 960px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Load live JSON catalog database directly from Static Assets (0 Worker requests!)
  useEffect(() => {
    let cancelled = false;
    fetch('/data/catalog.json', { cache: 'no-cache' })
      .then((res) => (res.ok ? res.json() : null))
      .then((db: CatalogDatabase | null) => {
        if (!cancelled && db && Array.isArray(db.items) && db.items.length > 0) {
          setItems(db.items);
          setActiveSlug((curr) =>
            db.items.some((item) => item.slug === curr) ? curr : db.items[0].slug
          );
        }
      })
      .catch(() => {
        // Keep fallback item if offline
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      const catOk = activeCategory === 'All' || item.category === activeCategory;
      if (!catOk) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [items, activeCategory, searchQuery]);

  const activeItem = useMemo<MediaItem>(
    () => items.find((item) => item.slug === activeSlug) || items[0],
    [items, activeSlug]
  );

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  const handleStartPlayback = useCallback((slug: string, startAt = 0) => {
    setActiveSlug(slug);
    setRequestedStartAt(startAt);
    setPlayRequestNonce((n) => n + 1);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleProgressUpdate = useCallback(
    (slug: string, currentTime: number, duration: number) => {
      setWatchProgress(saveWatchProgress(slug, currentTime, duration));
    },
    []
  );

  const sharedProps = {
    items,
    filteredItems,
    activeItem,
    activeCategory,
    searchQuery,
    theme,
    watchProgress,
    playRequestNonce,
    requestedStartAt,
    onCategoryChange: setActiveCategory,
    onSearchChange: setSearchQuery,
    onToggleTheme: handleToggleTheme,
    onStartPlayback: handleStartPlayback,
    onProgressUpdate: handleProgressUpdate,
  };

  return isDesktop ? <DesktopView {...sharedProps} /> : <MobileView {...sharedProps} />;
}

export default App;
