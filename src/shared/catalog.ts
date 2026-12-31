export interface MediaChapter {
  label: string;
  timeSeconds: number;
  description: string;
  tint: string;
}

export interface MediaItem {
  slug: string;
  title: string;
  subtitle: string;
  description: string;
  category: string;
  badge: string;
  year: string;
  durationLabel: string;
  quality: string;
  sizeLabel: string;
  formatNote?: string;
  poster: string;
  banner?: string;
  directUrl?: string;
  streamType?: 'mp4' | 'hls';
  seriesId?: string;
  seriesTitle?: string;
  season?: number;
  episode?: number;
  featured?: boolean;
  heroBadge?: string;
  hidden?: boolean;
  tags: string[];
  chapters: MediaChapter[];
}

export interface SiteConfig {
  siteUrl?: string;
  brandName?: string;
  tagline?: string;
  logoUrl?: string;
  announcementText?: string;
  announcementEnabled?: boolean;
  announcementColor?: 'blue' | 'amber' | 'rose' | 'green';
  defaultTheme?: 'light' | 'dark';
  autoPlayNextDefault?: boolean;
  resumePlaybackEnabled?: boolean;
  showHeroSection?: boolean;
  exploreHeading?: string;
  searchPlaceholder?: string;
  footerText?: string;
  categoryOrder?: string[];
  hiddenCategories?: string[];
  maintenanceMode?: boolean;
  maintenanceMessage?: string;
  liveSyncSeconds?: number;
  forceInstallApp?: boolean;
  r2QuotaEnabled?: boolean;
  r2MonthlyLimit?: number;
  r2QuotaMessage?: string;
}

export interface R2QuotaStatus {
  ok: boolean;
  enabled: boolean;
  blocked: boolean;
  used: number;
  limit: number;
  remaining: number;
  percentUsed: number;
  month: string;
  resetAt: string;
  retryAfterSeconds: number;
  message?: string;
  storage: 'durable-object' | 'memory-fallback';
}

export interface CatalogShow {
  id: string;
  title: string;
  subtitle: string;
  category: string;
  poster: string;
  banner: string;
  quality: string;
  primaryItem: MediaItem;
  episodes: MediaItem[];
  seasons: Record<number, MediaItem[]>;
  isSeries: boolean;
}

export interface CatalogDatabase {
  version: string;
  streamBaseUrl?: string;
  heroTitle?: string;
  heroSlugs?: string[];
  siteConfig?: SiteConfig;
  items: MediaItem[];
}

export function groupItemsIntoShows(items: MediaItem[]): CatalogShow[] {
  const map = new Map<string, MediaItem[]>();
  for (const item of items) {
    const key = item.seriesId || item.slug;
    const list = map.get(key) || [];
    list.push(item);
    map.set(key, list);
  }

  const shows: CatalogShow[] = [];
  for (const [id, rawEps] of map.entries()) {
    const sorted = [...rawEps].sort(
      (a, b) => (a.season || 0) - (b.season || 0) || (a.episode || 0) - (b.episode || 0)
    );
    const first = sorted[0];
    const isSeries = sorted.length > 1 || Boolean(first.seriesId);
    const seasons: Record<number, MediaItem[]> = {};
    for (const ep of sorted) {
      const s = ep.season || 1;
      seasons[s] = seasons[s] || [];
      seasons[s].push(ep);
    }
    shows.push({
      id,
      title: first.seriesTitle || first.title,
      subtitle: isSeries
        ? `${Object.keys(seasons).length} ${Object.keys(seasons).length === 1 ? 'Season' : 'Seasons'} • ${sorted.length} ${sorted.length === 1 ? 'Episode' : 'Episodes'}`
        : first.subtitle,
      category: first.category,
      poster: first.poster,
      banner: first.banner || first.poster,
      quality: first.quality,
      primaryItem: first,
      episodes: sorted,
      seasons,
      isSeries,
    });
  }
  return shows;
}

export function findAdjacentEpisode(
  items: MediaItem[],
  current: MediaItem,
  offset: number
): MediaItem | null {
  if (!current.seriesId) return null;
  const eps = items
    .filter((i) => i.seriesId === current.seriesId)
    .sort((a, b) => (a.season || 0) - (b.season || 0) || (a.episode || 0) - (b.episode || 0));
  const idx = eps.findIndex((e) => e.slug === current.slug);
  if (idx === -1) return null;
  return eps[idx + offset] || null;
}
