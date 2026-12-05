export type ThemeMode = 'light' | 'dark';
export type VisualPreset = 'natural' | 'crisp' | 'vivid' | 'comfort';

export interface WatchProgressEntry {
  currentTime: number;
  duration: number;
  updatedAt: number;
}

const PROGRESS_KEY = 'lumina_progress_v3';
const THEME_KEY = 'lumina_theme_v3';

export function loadThemeMode(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    return saved === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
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
