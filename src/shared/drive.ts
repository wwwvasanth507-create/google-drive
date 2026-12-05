export interface DriveVideoMeta {
  id: string;
  title: string;
  rawFilename: string;
  mimeType: string;
  sizeBytes: number | null;
  sizeFormatted: string;
  streamable: boolean;
  streamUrl: string;
  thumbUrl: string;
  previewUrl: string;
  driveUrl: string;
  error?: string;
}

export interface VideoChapter {
  label: string;
  timeSeconds: number;
  description: string;
}

export interface CatalogVideo {
  id: string;
  title: string;
  subtitle?: string;
  description: string;
  badge: string;
  tags: string[];
  year?: string;
  quality?: string;
  sizeFormatted?: string;
  driveUrl: string;
  chapters?: VideoChapter[];
  isFeatured?: boolean;
  isCustom?: boolean;
  addedAt?: number;
}

const DRIVE_ID_REGEX = /^[a-zA-Z0-9_-]{10,120}$/;

/**
 * Extracts a Google Drive file ID from common share/view/download URLs or raw IDs.
 */
export function extractDriveFileId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (DRIVE_ID_REGEX.test(trimmed)) {
    return trimmed;
  }

  try {
    const url = new URL(trimmed);
    const pathMatch = url.pathname.match(/\/(?:file\/d|d)\/([a-zA-Z0-9_-]{10,120})/);
    if (pathMatch?.[1]) {
      return pathMatch[1];
    }

    const idParam = url.searchParams.get('id');
    if (idParam && DRIVE_ID_REGEX.test(idParam)) {
      return idParam;
    }
  } catch {
    // Fallback regex when user pastes partial URL without protocol
    const fallbackMatch = trimmed.match(/(?:\/d\/|[?&]id=)([a-zA-Z0-9_-]{10,120})/);
    if (fallbackMatch?.[1]) {
      return fallbackMatch[1];
    }
  }

  return null;
}

export function isValidDriveId(id: string): boolean {
  return DRIVE_ID_REGEX.test(id);
}

export function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes <= 0) {
    return 'Unknown size';
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value >= 100 || unitIndex === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`;
}

export function cleanDriveFilename(raw: string): string {
  const withoutExt = raw
    .replace(/\s*-\s*Google Drive$/i, '')
    .replace(/\.(mp4|mkv|webm|mov|m4v|avi)$/i, '')
    .replace(/^videos_/i, '')
    .replace(/^Full Video_\s*/i, '')
    .replace(/\(\d{3,4}P\)$/i, '')
    .trim();

  const segments = withoutExt
    .split(/\s*_\s*/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length >= 2) {
    return `${segments[0]} — ${segments[1]}`;
  }
  return withoutExt || 'Google Drive Stream';
}
