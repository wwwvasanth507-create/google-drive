# LUMINA Cloud Studio (Cloudflare Workers / Pages)

Deployable web Control Center for controlling the **entire LUMINA Website** live from Cloudflare — zero rebuilds required.

## Features
- **+ Add Media**: Single videos or batch series/anime episodes from YouTube, Google Drive, Cloudflare R2 URLs, or R2 bucket keys. Includes full metadata, custom banner, poster upload, custom chapters/scenes, featured/hidden draft flags, and editable JSON preview before publishing.
- **Manage Catalog**: Search, filter by category/source/status (`Visible`, `Hidden`, `In Hero`, `Featured`, `Missing Vault`, `Missing Poster`, `Series`), sort, quick inline **Hide/Show**, **Hero**, **Test Source**, **Duplicate**, **Bulk Edit**, and **Bulk Delete**.
- **Full Item Edit Modal** (5 tabs):
  - `Details`: Title, slug (with duplicate protection), subtitle, category, description, badge, hero badge, year, duration, quality, size, format note, tags, direct URL, series/season/episode, hidden/featured flags, and series apply checkboxes.
  - `Artwork`: Live poster & banner previews, copy poster → banner, YouTube HD thumbnail auto-fetch, and direct image upload to `public/posters/`.
  - `Source / Vault`: Paste any YouTube / Drive / R2 URL to auto-probe and fill vault fields (`youtubeId`, `sourceId`, `r2Url`, `r2Key`, MIME type, extension).
  - `Chapters / Scenes`: Add, edit (label, seconds with clock readout, description, color tint), sort by time, and remove chapters.
  - `Item JSON`: Direct raw JSON editing with bidirectional sync to form fields.
- **Series & Categories**: Bulk edit whole series or single season (title, ID, category, year, quality, poster, banner, tags, description prefix, visibility, featured, hero badge), delete individual seasons or entire series, reorder website category pills, hide categories, and rename/merge categories atomically.
- **Top Banner**: Customize hero heading, toggle hero section visibility, reorder carousel items (`Top`/`Up`/`Down`/`Remove`), set per-item hero badges, and live preview strip.
- **Site Settings**: Live-control brand name, tagline, logo URL, announcement bar (text/color/toggle), default theme (`light`/`dark`), autoplay default, explore heading, search placeholder, live auto-sync interval, `streamBaseUrl`, footer text, and maintenance mode.
- **Raw JSON & History**: Directly edit `catalog.json` / `vault.json` with validation (`Ctrl+S` to save) and view recent GitHub commits.
- **Health & Backup**: Diagnostics dashboard (source breakdown, orphan vault keys, missing vault keys, broken hero slugs, duplicate slugs, legacy format notes), live `lumina-stream` Worker `/api/health` ping, one-click cleanup, JSON backup export, and atomic restore.

## 1. Deploy on Cloudflare (Git Integration)
Works out of the box with Cloudflare **Workers & Pages → Connect to Git**:
- **Production branch**: `main`
- **Root directory**: `/studio-pages`
- **Build command**: `npm run build`
- **Deploy command**: `npx wrangler deploy`

*(If using classic Cloudflare Pages instead, set Build output directory to `public` and leave Build command empty.)*

## Live URLs
- **LUMINA Website**: `https://vk.720725115113.workers.dev/`
- **LUMINA Cloud Studio**: `https://lumina.www-vasanth2025.workers.dev/`

## 2. Set Required Environment Variables (Secrets)
In your `lumina-studio` Cloudflare project → **Settings → Variables and Secrets**, add:

| Variable | Type | Value |
| --- | --- | --- |
| `GITHUB_TOKEN` | Secret | Fine-grained GitHub PAT with **Contents: Read and Write** permission on `wwwvasanth507-create/google-drive` |
| `STUDIO_PASSCODE` | Secret | Your chosen admin login password/PIN |
| `GITHUB_OWNER` | Text (optional) | `wwwvasanth507-create` (default) |
| `GITHUB_REPO` | Text (optional) | `google-drive` (default) |
| `GITHUB_BRANCH` | Text (optional) | `main` (default) |
| `SITE_URL` | Text (optional) | `https://vk.720725115113.workers.dev` (pre-set in `wrangler.jsonc` & editable in **Site Settings**) |

After adding secrets, click **Retry deployment** (or push to `main`).
