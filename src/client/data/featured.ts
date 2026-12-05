import type { CatalogVideo } from '../../shared/drive';

export const DEFAULT_DRIVE_ID = '1Rv39SjFcuMJikoyrNas4se1nOB2IN_70';

export const FEATURED_CATALOG: CatalogVideo[] = [
  {
    id: DEFAULT_DRIVE_ID,
    title: 'Spark — The Greatest Of All Time',
    subtitle: 'Thalapathy Vijay • Venkat Prabhu • Yuvan Shankar Raja',
    description:
      'Full theatrical video stream delivered directly from Google Drive over Cloudflare Workers edge range-proxy. Instant byte-range scrubbing, custom cinematic controls, and zero download walls.',
    badge: 'FEATURED STREAM',
    tags: ['Music Video', 'Direct MP4', 'Edge Stream', 'GOAT'],
    year: '2024',
    quality: 'Direct MP4',
    sizeFormatted: '14.7 MB',
    driveUrl:
      'https://drive.google.com/file/d/1Rv39SjFcuMJikoyrNas4se1nOB2IN_70/view?usp=sharing',
    isFeatured: true,
    chapters: [
      {
        label: 'Opening Sequence',
        timeSeconds: 0,
        description: 'Title card & opening synth groove',
      },
      {
        label: 'First Verse & Beat Drop',
        timeSeconds: 38,
        description: 'High-tempo vocal entry and choreography',
      },
      {
        label: 'Main Spark Hook',
        timeSeconds: 88,
        description: 'Signature chorus & stage lighting sequence',
      },
      {
        label: 'Finale Showcase',
        timeSeconds: 145,
        description: 'Full-cast closing dance sequence',
      },
    ],
  },
];

const CUSTOM_LIBRARY_KEY = 'cinedrive_custom_library_v1';
const WATCH_PROGRESS_KEY = 'cinedrive_watch_progress_v1';

export interface WatchProgressEntry {
  currentTime: number;
  duration: number;
  updatedAt: number;
}

export function loadCustomLibrary(): CatalogVideo[] {
  try {
    const raw = localStorage.getItem(CUSTOM_LIBRARY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveCustomLibrary(items: CatalogVideo[]): void {
  try {
    localStorage.setItem(CUSTOM_LIBRARY_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota issues
  }
}

export function loadWatchProgress(): Record<string, WatchProgressEntry> {
  try {
    const raw = localStorage.getItem(WATCH_PROGRESS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveWatchProgress(
  videoId: string,
  currentTime: number,
  duration: number
): Record<string, WatchProgressEntry> {
  const existing = loadWatchProgress();
  if (!Number.isFinite(duration) || duration <= 0) {
    return existing;
  }

  const next: Record<string, WatchProgressEntry> = {
    ...existing,
    [videoId]: {
      currentTime,
      duration,
      updatedAt: Date.now(),
    },
  };

  try {
    localStorage.setItem(WATCH_PROGRESS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota issues
  }

  return next;
}
