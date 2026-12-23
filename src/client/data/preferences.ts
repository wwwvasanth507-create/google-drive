import type { CatalogShow, MediaItem } from '../../shared/catalog';

export type ThemeMode = 'light' | 'dark';
export type VisualPreset = 'natural' | 'crisp' | 'ultra4k' | 'vivid' | 'comfort';

export interface WatchProgressEntry {
  currentTime: number;
  duration: number;
  updatedAt: number;
}

export interface WatchHistoryEntry {
  slug: string;
  showId: string;
  title: string;
  subtitle: string;
  poster: string;
  category: string;
  watchedAt: number;
}

export interface TasteProfile {
  watchCounts: Record<string, number>;
  lastWatchedAt: Record<string, number>;
  categoryWeights: Record<string, number>;
  tagWeights: Record<string, number>;
}

export interface UpNextRecommendation {
  show: CatalogShow;
  reason: string;
}

const PROGRESS_KEY = 'lumina_progress_v3';
const THEME_KEY = 'lumina_theme_v3';
const TASTE_KEY = 'lumina_taste_v1';
const WATCHLIST_KEY = 'lumina_watchlist_v1';
const HISTORY_KEY = 'lumina_history_v1';
const MAX_HISTORY_ITEMS = 60;

export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function getProgressPercent(entry?: WatchProgressEntry): number {
  if (!entry || !Number.isFinite(entry.duration) || entry.duration <= 0) return 0;
  return Math.max(0, Math.min(100, (entry.currentTime / entry.duration) * 100));
}

export function isResumableProgress(entry?: WatchProgressEntry): boolean {
  if (!entry || !Number.isFinite(entry.duration) || entry.duration <= 0) return false;
  const pct = getProgressPercent(entry);
  return entry.currentTime >= 10 && pct < 94;
}

export function loadTasteProfile(): TasteProfile {
  try {
    const raw = localStorage.getItem(TASTE_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<TasteProfile>;
      return {
        watchCounts: p.watchCounts || {},
        lastWatchedAt: p.lastWatchedAt || {},
        categoryWeights: p.categoryWeights || {},
        tagWeights: p.tagWeights || {},
      };
    }
  } catch {
    // Ignore parse error
  }
  return { watchCounts: {}, lastWatchedAt: {}, categoryWeights: {}, tagWeights: {} };
}

export function recordPlaySignal(item: MediaItem, weight = 1): TasteProfile {
  const taste = loadTasteProfile();
  const next: TasteProfile = {
    watchCounts: {
      ...taste.watchCounts,
      [item.slug]: (taste.watchCounts[item.slug] || 0) + 1,
    },
    lastWatchedAt: {
      ...taste.lastWatchedAt,
      [item.slug]: Date.now(),
    },
    categoryWeights: {
      ...taste.categoryWeights,
      [item.category]: (taste.categoryWeights[item.category] || 0) + 3 * weight,
    },
    tagWeights: { ...taste.tagWeights },
  };
  for (const tag of item.tags || []) {
    next.tagWeights[tag] = (next.tagWeights[tag] || 0) + 2 * weight;
  }
  try {
    localStorage.setItem(TASTE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
  return next;
}

export function categoryBucket(category: string): string {
  const c = (category || '').trim().toLowerCase();
  if (c.includes('music') || c.includes('song')) return 'songs';
  if (c.includes('comedy') || c.includes('funny')) return 'comedy';
  if (c.includes('anime')) return 'anime';
  if (c.includes('kid') || c.includes('cartoon')) return 'kids';
  if (c.includes('series') || c.includes('show') || c.includes('drama')) return 'series';
  if (c.includes('movie') || c.includes('film')) return 'movies';
  return c;
}

export function nextHeadingForCategory(category: string): string {
  switch (categoryBucket(category)) {
    case 'songs':
      return 'Up Next • Songs';
    case 'comedy':
      return 'Up Next • Comedy';
    case 'movies':
      return 'Up Next • Movies';
    case 'series':
      return 'Up Next • Series';
    case 'anime':
      return 'Up Next • Anime';
    case 'kids':
      return 'Up Next • Kids';
    default:
      return `Up Next • ${category}`;
  }
}

export function getRecommendedUpNext(
  shows: CatalogShow[],
  activeItem: MediaItem,
  taste: TasteProfile,
  limit = 10,
  excludedSlugs: Set<string> = new Set()
): UpNextRecommendation[] {
  const targetBucket = categoryBucket(activeItem.category);
  const activeTagsLower = new Set((activeItem.tags || []).map((t) => t.trim().toLowerCase()));
  const now = Date.now();
  const blocked = new Set(excludedSlugs);
  blocked.add(activeItem.slug);

  return shows
    .filter((show) => {
      if (categoryBucket(show.category) !== targetBucket) return false;
      if (show.isSeries) {
        return show.episodes.some((ep) => !blocked.has(ep.slug));
      }
      return !blocked.has(show.primaryItem.slug);
    })
    .map((show) => {
      const rep = show.primaryItem;
      let score = (taste.categoryWeights[show.category] || 0) * 0.5;

      const sharedTags = (rep.tags || []).filter((t) =>
        activeTagsLower.has(t.trim().toLowerCase())
      );
      score += sharedTags.length * 3.5;

      const learnedTags = (rep.tags || [])
        .map((t) => ({ tag: t, w: taste.tagWeights[t] || 0 }))
        .filter((x) => x.w > 0)
        .sort((a, b) => b.w - a.w);
      score += learnedTags.reduce((acc, x) => acc + x.w * 1.3, 0);

      const totalWatches = show.episodes.reduce(
        (acc, ep) => acc + (taste.watchCounts[ep.slug] || 0),
        0
      );
      score += totalWatches === 0 ? 5.0 : -totalWatches * 2.5;

      const lastPlayed = show.episodes.reduce(
        (acc, ep) => Math.max(acc, taste.lastWatchedAt[ep.slug] || 0),
        0
      );
      if (lastPlayed > 0 && now - lastPlayed < 30 * 60 * 1000) {
        score -= 4.0;
      }

      const reason = sharedTags[0] || learnedTags[0]?.tag || rep.quality || 'For You';
      return { show, score, reason };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ show, reason }) => ({ show, reason }));
}

export function loadThemeMode(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    return saved === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function saveThemeMode(mode: ThemeMode): void {
  try {
    localStorage.setItem(THEME_KEY, mode);
  } catch {
    // Ignore storage quota errors
  }
}

export function loadWatchProgress(): Record<string, WatchProgressEntry> {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveWatchProgress(
  slug: string,
  currentTime: number,
  duration: number
): Record<string, WatchProgressEntry> {
  const existing = loadWatchProgress();
  if (!Number.isFinite(duration) || duration <= 0) {
    return existing;
  }

  const next: Record<string, WatchProgressEntry> = {
    ...existing,
    [slug]: { currentTime, duration, updatedAt: Date.now() },
  };

  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }

  return next;
}

export function removeWatchProgress(slug: string): Record<string, WatchProgressEntry> {
  const existing = { ...loadWatchProgress() };
  delete existing[slug];
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(existing));
  } catch {
    // Ignore
  }
  return existing;
}

export function loadWatchlist(): string[] {
  try {
    const raw = localStorage.getItem(WATCHLIST_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function toggleWatchlistId(showId: string): { list: string[]; added: boolean } {
  const current = loadWatchlist();
  const exists = current.includes(showId);
  const next = exists ? current.filter((id) => id !== showId) : [showId, ...current];
  try {
    localStorage.setItem(WATCHLIST_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
  return { list: next, added: !exists };
}

export function loadWatchHistory(): WatchHistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function pushWatchHistory(item: MediaItem): WatchHistoryEntry[] {
  const entry: WatchHistoryEntry = {
    slug: item.slug,
    showId: item.seriesId || item.slug,
    title: item.title,
    subtitle: item.subtitle,
    poster: item.poster,
    category: item.category,
    watchedAt: Date.now(),
  };
  const filtered = loadWatchHistory().filter((h) => h.slug !== item.slug);
  const next = [entry, ...filtered].slice(0, MAX_HISTORY_ITEMS);
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
  return next;
}

export function clearWatchHistory(): WatchHistoryEntry[] {
  try {
    localStorage.removeItem(HISTORY_KEY);
  } catch {
    // Ignore
  }
  return [];
}

export function buildWatchShareUrl(slug: string, timeSeconds = 0): string {
  if (typeof window === 'undefined') return `/?watch=${encodeURIComponent(slug)}`;
  const url = new URL(window.location.href);
  url.search = '';
  url.searchParams.set('watch', slug);
  if (Number.isFinite(timeSeconds) && timeSeconds >= 5) {
    url.searchParams.set('t', String(Math.floor(timeSeconds)));
  }
  return url.toString();
}
