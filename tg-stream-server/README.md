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

## Connect Unlimited Render Machines (Auto Speed-Based Switching!)

The Cloudflare Worker (`vk`) supports **any number** of Render bridges (1, 2, 5, 10+) and **automatically switches to the fastest healthy node** based on live EWMA latency, measured MB/s throughput, active load, and instant failover on errors/timeouts. The Cron trigger keeps **all** configured Render services awake 24/7.

> **CRITICAL RULE:** **NEVER** paste the exact same `TG_SESSION` string into 2 different Render services! Telegram throws `AUTH_KEY_DUPLICATED` (406). Generate a **separate `TG_SESSION`** for each Render machine (same Telegram account logged in again, or a 2nd account added to your private channel).
>
> **Note on Render Free Bandwidth:** The 100 GB/month free bandwidth limit applies **per Render workspace/account**, so to multiply monthly bandwidth you need separate Render accounts/workspaces (one service per workspace).

In **Cloudflare Dashboard → Workers & Pages → `vk` → Settings → Variables and Secrets**, pick **ONE** of these easy formats:

### Option A — Recommended: `TG_BRIDGES_JSON` (unlimited nodes, separate keys)
```json
[
  { "name": "render-1", "url": "https://lumina-tg-1.onrender.com", "key": "secret-key-1" },
  { "name": "render-2", "url": "https://lumina-tg-2.onrender.com", "key": "secret-key-2" },
  { "name": "render-3", "url": "https://lumina-tg-3.onrender.com", "key": "secret-key-3" }
]
```

### Option B — Quick List: `TG_BRIDGE_URLS` (all share same `BRIDGE_KEY`)
- `TG_BRIDGE_URLS` → `https://lumina-tg-1.onrender.com,https://lumina-tg-2.onrender.com,https://lumina-tg-3.onrender.com`
- `TG_BRIDGE_KEY` → shared `BRIDGE_KEY` set on every Render service

### Option C — Numbered Secrets (`TG_BRIDGE_URL_1`, `TG_BRIDGE_URL_2`, ...)
- `TG_BRIDGE_URL_1` / `TG_BRIDGE_KEY_1`
- `TG_BRIDGE_URL_2` / `TG_BRIDGE_KEY_2`
- `TG_BRIDGE_URL_3` / `TG_BRIDGE_KEY_3` (add as many as you want!)

### Legacy Single Bridge (Still Works)
- `TG_BRIDGE_URL` → `https://lumina-tg-bridge.onrender.com` *(no trailing slash)*
- `TG_BRIDGE_KEY` → exact same `BRIDGE_KEY` you set on Render

Now in **LUMINA Cloud Studio → Telegram Storage**, click **`Publish to Site`** next to any uploaded video. It streams automatically from the **fastest healthy Render machine** inside your website & Android APK — and your Home PC stays **100% database-only** (no Telegram bridge needed on PC!).

Monitor every connected Render node live (latency, Mbps speed, active/standby/cooldown) at **`/architecture.html`**.
