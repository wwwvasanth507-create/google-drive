# CINEDRIVE — Modern Google Drive Streaming on Cloudflare Workers

A modern, Netflix-inspired streaming web app built with **React + Vite + TypeScript** and a **Cloudflare Workers** edge proxy that streams public Google Drive videos directly in a custom HTML5 player with HTTP `206` byte-range seeking.

## Features

- **Direct HTML5 Video Streaming (`/api/stream/:id`)**: Proxies Google Drive media with `Content-Disposition: inline`, `Accept-Ranges: bytes`, and automatic large-file confirmation handling so videos play directly inside the custom player instead of triggering download prompts.
- **Custom Netflix-Style Cinema Player**: Progress scrubber with hover timestamp preview, buffered bar, Play/Pause (`Space`/`K`), ±10s skip (`J`/`L`/Arrows), volume & mute (`M`), playback speed (`0.75x`–`2x`), Picture-in-Picture, Theater mode, Fullscreen (`F`), and automatic resume tracking.
- **Drive Embed Fallback**: One-click switch to Google Drive `/preview` embed if a pasted file has restricted direct-download permissions.
- **Instant Link Streaming & Personal Catalog**: Paste any public Google Drive link or File ID to fetch live metadata (`/api/meta/:id`), generate thumbnails (`/api/thumb/:id`), and save it to your local library.
- **Works on Both Cloudflare Workers & Cloudflare Pages**:
  - `src/worker/index.ts` + `wrangler.jsonc` (Cloudflare Workers with Static Assets)
  - `functions/api/[[path]].ts` (Cloudflare Pages Functions compatibility)

## Deploy on Cloudflare Workers (Recommended)

1. Go to **Cloudflare Dashboard → Workers & Pages → Create → Import a repository**.
2. Select this GitHub repository.
3. Use these build settings:
   - **Build command**: `npm run build`
   - **Deploy command**: `npx wrangler deploy`
4. Click **Save and Deploy**.

### Or Deploy via CLI

```bash
npm install
npm run deploy
```

### Local Development

```bash
npm run dev:worker
```
