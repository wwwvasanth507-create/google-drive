# LUMINA Free Telegram Stream Bridge (₹0 / No BotFather / No Credit Card)

Streams full 1.6 GB+ videos directly from your **private Telegram channel** using HTTP `Range` (`206 Partial Content`) so Cloudflare Workers (`vk.720725115113.workers.dev`) can edge-cache and play them inside your custom **LUMINA CinemaPlayer & Android APK** on the **Cloudflare Free Plan**.

## Free Deploy — Render.com (Native Node.js, ₹0, No Credit Card)

1. Go to https://dashboard.render.com → **New +** → **Web Service**.
2. Connect your GitHub repo: **`wwwvasanth507-create/google-drive`**.
3. Configure:
   - **Name:** `lumina-tg-bridge`
   - **Language / Runtime:** **`Node`**
   - **Root Directory:** **`tg-stream-server`**
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Instance Type:** **`Free` ($0/month)**
4. Scroll to **Environment Variables** and add these 4:
   - `TG_API_ID` → your `my.telegram.org` `api_id`
   - `TG_API_HASH` → your `my.telegram.org` `api_hash`
   - `TG_SESSION` → the `StringSession` copied from **LUMINA Studio → Telegram Storage**
   - `BRIDGE_KEY` → any random strong secret password you invent (e.g. `lumina_tg_9x7k2p...`)
5. Click **Create Web Service** and wait ~1–2 minutes until it says **Live**.
6. Copy your Render URL (e.g. `https://lumina-tg-bridge.onrender.com`).

---

## Connect to Cloudflare Worker (`vk`)

In **Cloudflare Dashboard → Workers & Pages → `vk` → Settings → Variables and Secrets**, add these 2 **Secrets**:
- `TG_BRIDGE_URL` → `https://lumina-tg-bridge.onrender.com` *(no trailing slash)*
- `TG_BRIDGE_KEY` → exact same `BRIDGE_KEY` you set above

Now in **LUMINA Cloud Studio → Telegram Storage**, click **`Publish to Site`** next to any uploaded video (like `544 Tourist Famiily`). It streams straight from your private Telegram channel inside your website & Android APK — **₹0 cost!**

> **Tip:** Render Free spins down after 15 min idle (~30s wake-up on the first play). Once Cloudflare edge-caches the 4 MB blocks, repeat plays are instant. You can also ping `https://lumina-tg-bridge.onrender.com/health` every 14 min with a free UptimeRobot monitor to keep it warm 24/7!
