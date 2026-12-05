# LUMINA — Dual-View Cinema Stream on Cloudflare Workers

A clean, Google-inspired Light/Dark streaming web app with dedicated **PC/Laptop** and **Mobile** interfaces, JSON-driven catalog database, studio Web Audio EQ/compressor, picture clarity presets, and 4 MB edge-cached delivery.

## JSON Database Structure

- **Public Catalog (`public/data/catalog.json`)**: Stores titles, categories, descriptions, posters, durations, and scene timestamps. Served as a Cloudflare Static Asset (**0 Worker requests**).
- **Private Vault (`src/worker/vault.json`)**: Server-only mapping from opaque slugs (`varisu-tamil`, `spark-goat`) to private upstream media IDs. Never included in the frontend bundle.

### Adding a New Movie / Video

1. Save a thumbnail image in `public/posters/<slug>.jpg`.
2. Add the item object to `public/data/catalog.json`.
3. Add `"<slug>": { "sourceId": "...", "mimeType": "video/mp4", "ext": "mp4" }` to `src/worker/vault.json`.
4. Commit and push to GitHub to update all users automatically.

## Scaling Note (Cloudflare Requests & High Traffic)

- Static pages, `catalog.json`, JS, CSS, and `posters/*` do **not** invoke the Worker (`0` Worker requests).
- Video routes `/api/v/:slug` invoke the Worker on `*.workers.dev` and cache 4 MB blocks in `caches.default` with a rate-limit cooldown shield.
- For **millions of concurrent viewers** with **0 Worker requests** and **0 personal Drive quota risk**, upload MP4 (H.264/AAC) media to **Cloudflare R2** behind a Custom Domain and set `"directUrl"` on each entry in `public/data/catalog.json`.
