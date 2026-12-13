# LUMINA Cloud Studio (Cloudflare Workers / Pages)

Deployable web Control Center for managing **LUMINA Website** and **LUMINA Android App** live from anywhere — zero rebuilds required.

## 1. Deploy on Cloudflare (Git Integration)
Works out of the box with Cloudflare **Workers & Pages → Connect to Git**:
- **Production branch**: `main`
- **Root directory**: `/studio-pages`
- **Build command**: `npm run build`
- **Deploy command**: `npx wrangler deploy`

*(If using classic Cloudflare Pages instead, set Build output directory to `public` and leave Build command empty.)*

## 2. Set Required Environment Variables (Secrets)
In your `lumina-studio` Cloudflare project → **Settings → Variables and Secrets**, add:

| Variable | Type | Value |
| --- | --- | --- |
| `GITHUB_TOKEN` | Secret | Fine-grained GitHub PAT with **Contents: Read and Write** permission on `wwwvasanth507-create/google-drive` |
| `STUDIO_PASSCODE` | Secret | Your chosen admin login password/PIN |
| `GITHUB_OWNER` | Text (optional) | `wwwvasanth507-create` (default) |
| `GITHUB_REPO` | Text (optional) | `google-drive` (default) |
| `GITHUB_BRANCH` | Text (optional) | `main` (default) |

After adding secrets, click **Retry deployment** (or push to `main`).
