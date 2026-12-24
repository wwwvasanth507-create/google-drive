# LUMINA Free Telegram Stream Bridge (₹0 / No BotFather)

Streams full 1.6 GB+ videos directly from your **private Telegram channel** using HTTP `Range` (`206 Partial Content`) so Cloudflare Workers (`vk.720725115113.workers.dev`) can edge-cache and play them inside your custom **LUMINA CinemaPlayer & Android APK** on the **Cloudflare Free Plan**.

## Free 3-Minute Deploy (Choose Any Free Host)

### Option A: Hugging Face Spaces (Recommended — FREE, No Credit Card)
1. Create a free account at https://huggingface.co/spaces → **New Space** → SDK: **Docker** → Visibility: **Public** or **Private**.
2. Upload these 3 files from `tg-stream-server/`:
   - `Dockerfile`
   - `package.json`
   - `server.mjs`
3. Open Space **Settings → Variables and secrets** and add:
   - `TG_API_ID` → your `my.telegram.org` `api_id`
   - `TG_API_HASH` → your `my.telegram.org` `api_hash`
   - `TG_SESSION` → the `StringSession` copied from **LUMINA Studio → Telegram Storage**
   - `BRIDGE_KEY` → any random strong secret password you invent (e.g. `lumina_tg_9x7k2p...`)
4. Copy your Space direct URL (e.g. `https://yourname-lumina-tg.hf.space`).

### Option B: Render.com Free Web Service (Docker)
Same 3 files & same 4 env vars above!

---

## Connect to Cloudflare Worker (`vk`)

In **Cloudflare Dashboard → Workers & Pages → `vk` → Settings → Variables and Secrets**, add these 2 **Secrets**:
- `TG_BRIDGE_URL` → `https://yourname-lumina-tg.hf.space` *(no trailing slash)*
- `TG_BRIDGE_KEY` → exact same `BRIDGE_KEY` you set above

Now in **LUMINA Cloud Studio → Telegram Storage**, click **`Publish to Site`** next to any uploaded video (like `544 Tourist Famiily`). It will immediately stream straight from Telegram inside your website & Android APK — **₹0 cost, private channel, custom player, 4K filter, and offline downloads!**
