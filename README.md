# LUMINA — Curated Cinema Stream on Cloudflare Workers

A colorful, smooth, mobile-first streaming web application built with **React + Vite + TypeScript** and backed by **Cloudflare Workers** with 8 MB edge block caching.

## Key Architecture

- **Owner-Only Curated Catalog**: Visitors cannot upload or paste external URLs. Only videos defined in code (`src/shared/catalog.ts` + `src/worker/vault.ts`) are streamable.
- **Zero Source Leaks**: Private media source IDs live strictly on the server inside `src/worker/vault.ts` (never bundled into `dist/`). Clients only see opaque slugs (`/api/v/spark-goat`) and static poster assets (`/posters/spark-goat.jpg`).
- **Low Cloudflare Request & Upstream Load**:
  - HTML, JS, CSS, metadata, and posters are served as **Cloudflare Static Assets** (0 Worker requests).
  - Video `<video>` uses `preload="none"` until Play is pressed.
  - `/api/v/:slug` caches **8 MB aligned blocks** in Cloudflare's Edge Cache (`caches.default`) for 30 days with in-flight request coalescing and 24h browser caching, preventing upstream quota spikes under high concurrent traffic.

## Adding a New Video (Owner Only)

1. Place a poster image in `public/posters/<slug>.jpg`.
2. Add the public display entry in `src/shared/catalog.ts`.
3. Map `<slug>` to its private source ID in `src/worker/vault.ts`.
4. Commit and push to GitHub to redeploy.

## Deploy on Cloudflare Workers

1. Go to **Cloudflare Dashboard → Workers & Pages → Create → Import a repository**.
2. Set:
   - **Build command**: `npm run build`
   - **Deploy command**: `npx wrangler deploy`
3. Click **Save and Deploy**.
