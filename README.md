# LUMINA — Hybrid Web + Native Android Streaming Platform

A free, Google-clean Light/Dark cinema platform with:
- **Separate PC & Mobile Web Views** (`React + Vite + TypeScript + Cloudflare Workers`)
- **Native Android App** (`android/` — Kotlin + Jetpack Compose + Media3 ExoPlayer)
- **Live JSON Database** (`public/data/catalog.json` + server-only `src/worker/vault.json`)
- **Hybrid Google Drive + Cloudflare R2 Streaming**
- **Free Automated APK Builds** via GitHub Actions (`.github/workflows/android-apk.yml`)

## 1. Hybrid Streaming (Google Drive + Cloudflare R2)

The Worker (`src/worker/mediaEdge.ts`) and catalog (`public/data/catalog.json`) support **all 3 modes**:

1. **Direct R2 CDN (Best for Millions of Users — 0 Worker Requests)**:
   - Upload your MP4/MKV to a public Cloudflare R2 bucket / Custom Domain and paste the URL into `"directUrl"` inside `public/data/catalog.json`. Both Web and Android stream straight from R2 CDN.
2. **Private R2 Bucket Binding (`env.MEDIA_BUCKET`)**:
   - Create an R2 bucket (`npx wrangler r2 bucket create lumina-media`), upload `varisu-tamil.mkv` / `spark-goat.mp4`, and add `"r2_buckets": [{ "binding": "MEDIA_BUCKET", "bucket_name": "lumina-media" }]` to `wrangler.jsonc`. The Worker automatically serves R2 first and falls back to `r2Url` or `sourceId`.
3. **Edge-Cached Google Drive Fallback (`sourceId`)**:
   - Kept strictly server-side inside `src/worker/vault.json` with 4 MB 30-day edge caching (`caches.default`) and a 60s rate-limit cooldown shield.

## 2. Live JSON Catalog Updates (Web + Standalone Android)

- Edit `public/data/catalog.json` (and `src/worker/vault.json` for private source IDs) and push to `main`:
  - **Website** fetches `/data/catalog.json` with `cache: 'no-cache'`.
  - **Android App** runs **100% standalone** (does **not** connect to Cloudflare Workers): it fetches `catalog.json`, `vault.json`, and posters live from GitHub (`raw.githubusercontent.com`) and resolves Cloudflare R2 (`directUrl` / `r2Url`) or direct streams directly on the device with Media3 ExoPlayer.

## 3. Build Android APK (100% Free)

- **Via GitHub Actions**: Push to `main` (or click **Actions → Build Android APK → Run workflow**) and download `lumina-android-apks`.
- **Locally**:
  ```bash
  cd android
  ./gradlew assembleDebug
  ```
