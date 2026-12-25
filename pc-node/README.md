# LUMINA Home PC Metadata Node (Power-Cut Safe + Zero-Downtime Failover)

Your Windows PC acts as an **optional `150 GB` local SQLite metadata node** (`WAL` + `synchronous=FULL` so sudden power cuts do **not** corrupt data).

If electricity goes out, Cloudflare Worker (`vk`) detects the timeout in **1.5 seconds** and automatically serves from the **24/7 Cloud Shards** — **zero errors, zero downtime** for users!

## Quick Setup (Windows, ₹0 Free)

1. Install **Node.js 22+** (built-in `node:sqlite`, zero npm install required!).
2. Open PowerShell in `pc-node/`:
   ```powershell
   $env:PC_NODE_KEY = "change-this-to-a-long-random-secret"
   .\start-pc-node.ps1
   ```
3. *(Optional)* Expose safely via **free Cloudflare Tunnel** (no router port-forwarding needed):
   - Install `cloudflared`: `winget install Cloudflare.cloudflared`
   - Create a free tunnel in Cloudflare Zero Trust → Tunnels pointing to `http://127.0.0.1:8788`
   - Add two secrets on Cloudflare Worker **`vk`**:
     - `PC_NODE_URL` = `https://your-pc-tunnel-url`
     - `PC_NODE_KEY` = same secret as above
4. Auto-start after power cut (Windows Task Scheduler):
   - Create Task → Trigger: **At startup** → Action: `powershell.exe -ExecutionPolicy Bypass -File C:\githubrepos\google-drive\pc-node\start-pc-node.ps1`
5. Watch everything live at: **`https://vk.720725115113.workers.dev/architecture.html`**!

---

## Optional: Dual Telegram Stream Bridge (Home PC Primary + Render Auto-Failover!)

Run a **second** Telegram stream bridge on your Home PC so streams use your **unlimited home broadband first** (saving Render's `100 GB/month`!) and **automatically switch to Render** whenever your PC is off/slow — or back to Home PC if Render runs out of bandwidth or sleeps!

> **CRITICAL:** **NEVER** reuse the exact same `TG_SESSION` string on both Home PC and Render! Telegram throws `AUTH_KEY_DUPLICATED` (406) if two IPs share one session.
> Generate a **2nd separate login session** (same Telegram account or a second account in the same private channel!).

1. Start `tg-stream-server/server.mjs` locally on port `8790`:
   ```powershell
   cd ..\tg-stream-server
   npm install
   $env:PORT = "8790"
   $env:TG_API_ID = "<your_api_id>"
   $env:TG_API_HASH = "<your_api_hash>"
   $env:TG_SESSION = "<SEPARATE_2ND_SESSION_STRING>"
   $env:BRIDGE_KEY = "<strong-random-key>"
   node server.mjs
   ```
2. Add a Cloudflare Tunnel route pointing to `http://127.0.0.1:8790`.
3. Add two optional secrets on Cloudflare Worker **`vk`**:
   - `TG_BRIDGE_PC_URL` = `https://your-pc-tg-tunnel-url`
   - `TG_BRIDGE_PC_KEY` = same `<strong-random-key>`

