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
  poster: string;
  accentFrom: string;
  accentTo: string;
  tags: string[];
  chapters: MediaChapter[];
}

/**
 * Owner-managed media catalog.
 * Only titles listed here (and mapped in src/worker/vault.ts) can be streamed.
 */
export const MEDIA_CATALOG: MediaItem[] = [
  {
    slug: 'spark-goat',
    title: 'Spark',
    subtitle: 'The Greatest Of All Time • Thalapathy Vijay • Yuvan Shankar Raja',
    description:
      'High-octane theatrical music showcase directed by Venkat Prabhu. Streamed smoothly in vibrant clarity with instant scene jumping and adaptive edge delivery.',
    category: 'Music Cinema',
    badge: 'FEATURED PREMIERE',
    year: '2024',
    durationLabel: '3m 45s',
    quality: 'HD MP4',
    sizeLabel: '14.7 MB',
    poster: '/posters/spark-goat.jpg',
    accentFrom: '#ff4d79',
    accentTo: '#06b6d4',
    tags: ['Music Video', 'Theatrical', 'Dance', '2024'],
    chapters: [
      {
        label: 'Opening Groove',
        timeSeconds: 0,
        description: 'Neon intro & rhythmic synth build-up',
        tint: '#ff4d79',
      },
      {
        label: 'First Verse Drop',
        timeSeconds: 38,
        description: 'Lead entry & high-tempo choreography',
        tint: '#8b5cf6',
      },
      {
        label: 'Main Spark Chorus',
        timeSeconds: 88,
        description: 'Signature hook & full stage visuals',
        tint: '#06b6d4',
      },
      {
        label: 'Grand Finale',
        timeSeconds: 145,
        description: 'Ensemble dance climax sequence',
        tint: '#f59e0b',
      },
    ],
  },
];

export const DEFAULT_MEDIA_SLUG = MEDIA_CATALOG[0].slug;
