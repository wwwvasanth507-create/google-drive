# LUMINA — Live-Updating Web & Standalone Android Cinema Platform

A clean Light/Dark cinema streaming platform featuring:
- **Separate Desktop & Mobile Web UI** (`React + Vite + TypeScript + Cloudflare Workers` in `src/client/` & `src/worker/`)
- **100% Standalone Native Android App** (`android/` — Kotlin + Jetpack Compose + Media3 ExoPlayer; zero connection to Cloudflare Workers)
- **Live Zero-Rebuild Content Sync** (`public/data/catalog.json` + `src/worker/vault.json` + `public/posters/`)

---

## 1. How Live Updates Work (No App Reinstall, No Rebuild)

Once your Android APK is installed by users and your Cloudflare Worker is deployed once (`npm run deploy`):

- **Android App**: Automatically fetches `public/data/catalog.json`, `src/worker/vault.json`, and `/posters/*` live from GitHub (`raw.githubusercontent.com` / `cdn.jsdelivr.net`) every time the app opens and silently every 45 seconds while browsing. Users **never need to download a new APK** when you add new movies, YouTube links, Cloudflare R2 files, or anime episodes.
- **Website (Cloudflare Worker)**:
  - `GET /data/catalog.json` pulls the live catalog directly from GitHub (`main`) with instant asset fallback.
  - `GET /api/v/:slug` resolves `vault.json` dynamically from GitHub (`main`) if a newly added slug is not yet in the bundled build.
  - `GET /posters/*` proxies newly added posters from GitHub (`public/posters/`) automatically if they were pushed after the last deploy.

Result: **Run `npm run add-media` -> `git push origin main` -> both Website and installed Android Apps update live within ~30–60 seconds.**

---

## 2. Quick Start: Local Copy-Paste Studio (`npm run studio`) or CLI (`npm run add-media`)

### Local Copy-Paste Studio (Runs ONLY on Your PC)
Run this on your Windows PC whenever you want to add new YouTube / Google Drive / Cloudflare R2 links:

```bash
npm run studio
```

It opens **`http://127.0.0.1:4177`** locally (never deployed to your live website), lets you paste any link(s) + external R2 / Google Drive thumbnail URL, extracts title, duration, size, tags & thumbnail automatically without bloating your GitHub repo (`External URL` mode is default), shows **exact copy-paste snippets with where to paste them** (`public/data/catalog.json`, `src/worker/vault.json`), OR saves directly with one click.

### Fast Terminal Wizard (`npm run add-media`)

```bash
npm run add-media
```

Or pass flags directly in CLI for instant one-line additions (add `--dry-run` to preview before saving).

---

## 3. Step-by-Step Guides by Source

### A. Add a YouTube Video (Auto-Extracts Title, Duration, Description, Tags & HD Thumbnail)

You only need the YouTube URL (`youtube.com/watch?v=...`, `youtu.be/...`, `/shorts/...`, or `/live/...`). The script extracts all metadata automatically, downloads the HD thumbnail into `public/posters/<slug>.jpg`, hides the YouTube ID inside `src/worker/vault.json`, and keeps `public/data/catalog.json` clean so users never see YouTube links or branding.

```bash
node scripts/add-media.mjs --url "https://youtu.be/VIDEO_ID"
```

Optional overrides:
```bash
node scripts/add-media.mjs ^
  --url "https://youtu.be/VIDEO_ID" ^
  --title "Custom Display Title" ^
  --category "Music Cinema" ^
  --subtitle "Artist • 2025 Feature"
```

---

### B. Add a Google Drive Movie / Single Video

1. Make sure the file in Google Drive is shared as **Anyone with the link → Viewer**.
2. Run:

```bash
node scripts/add-media.mjs ^
  --url "https://drive.google.com/file/d/YOUR_FILE_ID/view?usp=sharing" ^
  --title "Leo" ^
  --subtitle "2023 • Tamil • Action Thriller" ^
  --category "Movies" ^
  --year "2023" ^
  --duration "2h 44m" ^
  --poster "https://image-url-or-local-path.jpg"
```

What the script does automatically:
- Probes Google Drive to detect exact file size (e.g., `1.85 GB`) and container/codec (`MP4` vs `MKV HEVC`).
- Downloads the poster into `public/posters/<slug>.jpg`.
- Stores the private Google Drive `sourceId` only inside `src/worker/vault.json`.

---

### C. Add an Anime / Series Season & Multiple Episodes (Like *Solo Leveling* S1 / S2)

All episodes sharing the same `--series` name (`seriesId`) automatically bundle into **one poster card** with a **Season Switcher (`S1`, `S2`, `S3`...)**, **Episode Picker**, and **Auto-Play Next Episode** on both Web and Android.

#### Create Season 1 (Episodes 1..N)
Put all Season 1 links in order (Google Drive, YouTube, or R2 — comma-separated or one URL per line inside a `.txt` file like `s1.txt`):

```bash
node scripts/add-media.mjs ^
  --mode series ^
  --series "Solo Leveling" ^
  --season 1 ^
  --start-ep 1 ^
  --subtitle "Tamil Dub • Action Fantasy Anime" ^
  --category "Anime Series" ^
  --year "2024" ^
  --duration "24m" ^
  --poster "https://example.com/solo-leveling-poster.jpg" ^
  --banner "https://example.com/solo-leveling-banner.jpg" ^
  --links-file "episodes-s1.txt"
```

#### Add Season 2 (or Season 3) Later
Just increment `--season 2` (or `--season 3`) using the same `--series "Solo Leveling"` name:

```bash
node scripts/add-media.mjs ^
  --mode series ^
  --series "Solo Leveling" ^
  --season 2 ^
  --start-ep 1 ^
  --subtitle "Arise from the Shadow • Tamil Dub" ^
  --poster "/posters/solo-leveling-poster.jpg" ^
  --banner "/posters/solo-leveling-banner.jpg" ^
  --links-file "episodes-s2.txt"
```

#### Append New Episodes to an Existing Season (e.g. Episode 14 & 15)
Set `--start-ep 14` with the new links:

```bash
node scripts/add-media.mjs ^
  --mode series ^
  --series "Solo Leveling" ^
  --season 2 ^
  --start-ep 14 ^
  --poster "/posters/solo-leveling-poster.jpg" ^
  --links "https://drive.google.com/file/d/EP14_ID/view,https://drive.google.com/file/d/EP15_ID/view"
```

---

### D. Add Content from Cloudflare R2 Bucket

You have two options with Cloudflare R2:

#### Option 1: Public R2 Custom Domain URL (Recommended for Huge Traffic — 0 Worker Bandwidth)
1. Upload your `.mp4` / `.mkv` into your R2 bucket and enable a public bucket domain (e.g., `https://media.yourdomain.com/anime/ep01.mp4`).
2. Add it via CLI:
   ```bash
   node scripts/add-media.mjs ^
     --url "https://media.yourdomain.com/movies/leo.mp4" ^
     --direct ^
     --title "Leo" ^
     --category "Movies" ^
     --poster "https://example.com/leo.jpg"
   ```
   *(Pass `--direct` to write into `directUrl` for zero Worker proxy load, or omit `--direct` to serve through `/api/v/:slug` edge caching via `r2Url` in `vault.json`.)*

#### Option 2: Private R2 Bucket Binding (`env.MEDIA_BUCKET`)
1. Create the R2 bucket once and attach it in `wrangler.jsonc`:
   ```bash
   npx wrangler r2 bucket create lumina-media
   ```
   Add to `wrangler.jsonc`:
   ```jsonc
   "r2_buckets": [{ "binding": "MEDIA_BUCKET", "bucket_name": "lumina-media" }]
   ```
2. Upload your video object cleanly:
   ```bash
   npx wrangler r2 object put lumina-media/my-movie.mp4 --file="C:\Videos\my-movie.mp4" --content-type="video/mp4"
   ```
3. Register its key in the catalog:
   ```bash
   node scripts/add-media.mjs ^
     --r2-key "my-movie.mp4" ^
     --title "My Movie" ^
     --category "Movies" ^
     --size "1.45 GB" ^
     --poster "C:\Images\my-movie.jpg"
   ```

---

## 4. Publish Live to Users (No Rebuild Needed)

After running `npm run add-media` (or editing JSON manually):

```bash
git add public/data/catalog.json public/posters src/worker/vault.json android/app/src/main/assets
git commit -m "Add new cinema content"
git push origin main
```

That's all users need — existing Android APKs and the live Cloudflare website automatically fetch the new catalog, vault, and posters on their next sync!

---

## 5. Customize Top Banner Live ("This Week Special" / "Top") — Zero Rebuild

In `public/data/catalog.json`, set your custom top banner title and list **only** the show IDs or video slugs you want featured in the Top Carousel:

```json
{
  "version": "2026.12.05.9",
  "heroTitle": "This Week Special",
  "heroSlugs": [
    "solo-leveling",
    "varisu-tamil",
    "enna-vilai-azhage-4k-video-song-kadhalar-dhinam-songs-kunal-sona"
  ]
}
```

Or open `npm run studio` → use **Live Top Banner Manager** to change `"heroTitle"` (e.g., `"This Week Special"`, `"Top"`, `"Trending"`) and pick featured items with one click, then push `public/data/catalog.json`.

---

## 6. Manual JSON Reference (Optional)

If you prefer editing JSON directly:

1. **`public/data/catalog.json`** (public metadata — **never put Google Drive / YouTube links here**):
   - Bump `"version"` (e.g., `"2026.12.06.1"`).
   - Add item(s) to `"items"`:
     - Required fields: `slug`, `title`, `subtitle`, `description`, `category`, `badge`, `year`, `durationLabel`, `quality`, `sizeLabel`, `poster` (`/posters/<slug>.jpg`), `directUrl` (`""` unless public R2 CDN), `tags`, `chapters`.
     - For Anime/Series episodes, include: `"seriesId"`, `"seriesTitle"`, `"season"`, `"episode"`, `"banner"`.
2. **`src/worker/vault.json`** (keyed by exact `slug`):
   - YouTube: `{ "r2Key": "<slug>.mp4", "r2Url": "", "youtubeId": "<11-char ID>", "sourceId": "", "mimeType": "video/mp4", "ext": "mp4" }`
   - Google Drive: `{ "r2Key": "<slug>.mp4", "r2Url": "", "sourceId": "<Drive File ID>", "mimeType": "video/mp4", "ext": "mp4" }` *(use `"video/x-matroska"` & `"mkv"` for MKV files)*
   - Cloudflare R2: `{ "r2Key": "<object-key>", "r2Url": "<optional public URL>", "sourceId": "", "mimeType": "video/mp4", "ext": "mp4" }`
3. **Posters**: Save images under `public/posters/<slug>.jpg`.

---

## 6. Developer Build & Deploy Commands

```bash
# Typecheck + Build Web + Deploy Cloudflare Worker
npm run typecheck
npm run deploy

# Preview CLI additions without writing files
node scripts/add-media.mjs --url "https://youtu.be/EKkzbbLYPuI" --dry-run

# Build Signed Android Release APK locally
cd android
./gradlew assembleRelease --no-daemon --console=plain
```

- Output APK path: `android/app/build/outputs/apk/release/LUMINA-v1.0.0-release.apk`
- Automated CI APK builds are also configured via GitHub Actions (`.github/workflows/android-apk.yml`).

---

## Playback Notes
- **Google Drive / R2**: Streams natively at full original quality (up to `1080p` / `HEVC`) on Android ExoPlayer and Chromium-based browsers. Make sure Drive files are shared as **Anyone with the link**.
- **YouTube Links (Dual HD Engine)**: Android tries direct adaptive streams (`1080p`/`4K`) via ExoPlayer `MergingMediaSource` first; when YouTube gates adaptive segments via HTTP 403/PoToken, LUMINA automatically engages its **Chromium SABR-HD Engine** (`LuminaWebYouTubeEngine`) locking top available `720p` / `1080p` / `1440p` / `4K` tiers in both Normal & Fullscreen View while preserving Picture Modes, PiP, SeekBar, and Previous / Up-Next without replays.
