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
  directUrl?: string;
  tags: string[];
  chapters: MediaChapter[];
}

export interface CatalogDatabase {
  version: string;
  streamBaseUrl?: string;
  items: MediaItem[];
}
