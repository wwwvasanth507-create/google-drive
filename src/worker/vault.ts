/**
 * Server-only private source registry.
 * NEVER import this file from src/client/.
 * To add a new video, add its metadata in src/shared/catalog.ts
 * and map its opaque slug to the upstream file ID here.
 */
export interface VaultMediaSource {
  sourceId: string;
  mimeType: string;
}

export const MEDIA_VAULT: Record<string, VaultMediaSource> = {
  'spark-goat': {
    sourceId: '1Rv39SjFcuMJikoyrNas4se1nOB2IN_70',
    mimeType: 'video/mp4',
  },
};
