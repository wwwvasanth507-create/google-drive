const WATCH_PROGRESS_KEY = 'lumina_watch_progress_v2';

export interface WatchProgressEntry {
  currentTime: number;
  duration: number;
  updatedAt: number;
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
    [slug]: {
      currentTime,
      duration,
      updatedAt: Date.now(),
    },
  };

  try {
    localStorage.setItem(WATCH_PROGRESS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }

  return next;
}
