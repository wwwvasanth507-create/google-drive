# LUMINA Cloud Studio (Cloudflare Pages)

Deployable web Control Center for managing **LUMINA Website** and **LUMINA Android App** live from anywhere — zero rebuilds required.

## 1. Deploy Separately on Cloudflare Pages (via GitHub)
1. Go to **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**.
2. Select repository: `wwwvasanth507-create/google-drive`.
3. Configure Build Settings:
   - **Production branch**: `main`
   - **Root directory**: `studio-pages`
   - **Build command**: *(leave empty)*
   - **Build output directory**: `public`
4. Click **Save and Deploy**.

## 2. Set Required Environment Variables (Secrets)
In your `lumina-studio` Cloudflare Pages project → **Settings → Variables and Secrets** (for Production & Preview), add:

| Variable | Type | Value |
| --- | --- | --- |
| `GITHUB_TOKEN` | Secret | Fine-grained GitHub PAT with **Contents: Read and Write** permission on `wwwvasanth507-create/google-drive` |
| `STUDIO_PASSCODE` | Secret | Your chosen admin login password/PIN |
| `GITHUB_OWNER` | Text (optional) | `wwwvasanth507-create` (default) |
| `GITHUB_REPO` | Text (optional) | `google-drive` (default) |
| `GITHUB_BRANCH` | Text (optional) | `main` (default) |

After saving the environment variables, click **Retry deployment** (or trigger a new deploy) so Pages picks up the secrets.

## 3. Deploy via CLI (Alternative)
```bash
cd studio-pages
npm install
npm run deploy
```

## 4. How Live Sync Works
Every **Add**, **Edit**, **Delete**, **Poster Upload**, or **Top Banner** update in LUMINA Cloud Studio creates one atomic commit on `main` (`public/data/catalog.json`, `src/worker/vault.json`, `android/app/src/main/assets/*`, and optional `public/posters/*`) with `[skip ci]`:
- **LUMINA Website** fetches updated `catalog.json` & `vault.json` live from GitHub within ~30s.
- **LUMINA Android App** syncs live on launch and every 20s automatically.
