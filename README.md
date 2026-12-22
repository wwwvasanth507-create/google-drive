# LUMINA — Cloudflare Workers Web Cinema Platform

A clean Light/Dark cinema streaming website controlled live from **LUMINA Cloud Studio** on Cloudflare Workers / Pages — zero rebuilds required.

- **Website & Media Edge Worker** (`src/client/`, `src/shared/`, `src/worker/`, `functions/`)
- **Cloud Control Center** (`studio-pages/` — **LUMINA Cloud Studio**)
- **Live Zero-Rebuild Content & Site Config** (`public/data/catalog.json` + `src/worker/vault.json` + `public/posters/`)

---

## 1. Live URLs & Architecture

- **LUMINA Website**: `https://vk.720725115113.workers.dev/`
- **LUMINA Cloud Studio**: `https://lumina.www-vasanth2025.workers.dev/`

1. **Main Website Worker (`lumina-stream`, root `wrangler.jsonc`)**
   - Serves the React + Vite responsive Desktop & Mobile web UI (`dist/`).
   - `GET /data/catalog.json` pulls the live catalog directly from GitHub (`main`) with a 30s edge cache (use `?fresh=1` to bypass cache) and falls back to bundled `ASSETS`.
   - `GET /api/v/:slug` resolves `src/worker/vault.json` live from GitHub (`main`) and streams via Cloudflare R2 binding (`MEDIA_BUCKET`), R2 public URL, YouTube InnerTube progressive HD, or Google Drive edge-cached 4 MB blocks.
   - **Global Monthly R2 Request Cap (NO D1 database)**: Uses a Cloudflare Free-plan **SQLite-backed Durable Object** (`R2QuotaCounter`, bound as `R2_QUOTA` in `wrangler.jsonc`) with smart isolate batching to enforce **1,000,000 R2 requests/month** combined across all R2 videos. Once exhausted, R2 requests return **HTTP 429** and the player shows **"Sorry, Request Limit Completed"** with the exact reset date/time & live countdown (`00:00 UTC` on the 1st of next month).
   - `GET /api/quota` returns live monthly usage & reset countdown (`?fresh=1` forces fresh read).
   - `GET /api/health` returns Worker health, R2 binding status, and quota summary.
   - `GET /posters/*` proxies newly added posters from GitHub (`public/posters/`) automatically if pushed after the last deploy.

2. **LUMINA Cloud Studio (`lumina-studio`, `studio-pages/`)**
   - Password-protected Cloudflare Workers / Pages CMS connected to GitHub via `GITHUB_TOKEN` + `STUDIO_PASSCODE`.
   - Every change commits atomically to `public/data/catalog.json`, `src/worker/vault.json`, and (optionally) `public/posters/*`.
   - The website automatically reflects updates on load, tab focus, and silent live-sync polling (configurable in **Site Settings**).

---

## 2. Managing Everything from LUMINA Cloud Studio

Deploy `studio-pages/` on Cloudflare Workers / Pages (see [studio-pages/README.md](studio-pages/README.md)). Once unlocked, you can control:

- **+ Add Media**: Add single videos or batch anime/series episodes (YouTube, Google Drive, Cloudflare R2 URL, or R2 bucket key) with full metadata, poster/banner URL or image upload, custom chapters, featured/hidden draft flags, and editable JSON preview.
- **Manage Catalog**: Search, filter (category, source, status), sort, quick-toggle **Hide/Show** & **Hero**, test upstream sources, duplicate items, bulk edit, and bulk delete.
- **Full Item Editor**: 5-tab modal covering `Details`, `Artwork` (live previews + upload), `Source / Vault` (paste any link to auto-probe & fill), `Chapters / Scenes` (dynamic add/edit/sort/color), and `Item JSON`.
- **Series & Categories**: Bulk-update an entire series or single season, delete individual seasons/series, reorder website category pills, hide categories, and rename/merge categories.
- **Top Banner**: Set hero heading, toggle hero rail visibility, reorder carousel items, set per-item hero badges, and preview cards live.
- **Site Settings**: Control `brandName`, `tagline`, `logoUrl`, announcement banner, default theme (`light`/`dark`), autoplay default, explore heading, search placeholder, `liveSyncSeconds`, `streamBaseUrl`, footer text, and maintenance mode.
- **Raw JSON & History**: Directly validate & edit `catalog.json` / `vault.json` (`Ctrl+S` to save) and inspect recent GitHub commits.
- **Health & Backup**: View catalog/vault diagnostics, ping `lumina-stream` `/api/health`, clean orphan vault entries or legacy format notes, download JSON backups, and restore atomically.

---

## 3. Local CLI Tools (Optional)

```bash
# Local copy-paste studio (PC only)
npm run studio

# CLI wizard / flags
npm run add-media
node scripts/add-media.mjs --url "https://youtu.be/VIDEO_ID" --dry-run
```

---

## 4. One-Push Automatic Deploy to Cloudflare Workers

A GitHub Actions workflow is configured at [.github/workflows/deploy-cloudflare.yml](.github/workflows/deploy-cloudflare.yml). Every push to `main` (except `[skip ci]` content commits from Studio) automatically runs **typecheck → Vite build → Cloudflare Workers deploy**.

### One-Time GitHub Secrets Setup
Go to **GitHub Repo → Settings → Secrets and variables → Actions → New repository secret**:

| Secret Name | Required | Purpose |
| --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | Yes | Cloudflare API Token with **Edit Cloudflare Workers** permission |
| `CLOUDFLARE_ACCOUNT_ID` | Yes | Cloudflare Account ID hosting `vk` (`https://vk.720725115113.workers.dev`) |
| `CLOUDFLARE_STUDIO_API_TOKEN` | Optional | Separate Cloudflare API Token if Studio (`lumina-studio`) is in a different account |
| `CLOUDFLARE_STUDIO_ACCOUNT_ID` | Optional | Cloudflare Account ID hosting `lumina-studio` (`https://lumina.www-vasanth2025.workers.dev`) |

After adding those secrets once, just run:
```powershell
git add -A
git commit -m "Your update message"
git push origin main
```
And Cloudflare deploys automatically!

---

## 5. Developer Build & Deploy Commands

```bash
# Typecheck + Build + Deploy main Website Worker
npm run typecheck
npm run deploy

# Deploy LUMINA Cloud Studio Worker
npm run studio:pages:deploy
```

---

## 5. Playback Notes
- **Google Drive / R2**: Share Drive files as **Anyone with the link → Viewer**. MKV / HEVC streams best in Chrome / Edge.
- **Public R2 URLs**: Set `directUrl` (or check direct R2 mode in Studio) to bypass Worker proxy bandwidth.
- **Private R2 Binding**: Configure `r2_buckets` (`MEDIA_BUCKET`) in `wrangler.jsonc` and reference object keys in `vault.json`.
