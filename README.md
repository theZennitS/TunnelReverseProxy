# Tunnel Reverse Proxy

Zero-delay reverse proxy for local tunnel URLs (`cloudflared`, `ngrok`, `localtunnel`, Pinggy, Dev Tunnels, Tailscale Funnel, Serveo, or any custom HTTPS tunnel) hosted on Vercel (`bom1` Mumbai region).

## Architecture

- **`/admin`** (`public/admin/index.html`) — Protected Admin Dashboard (username + password login) to load, switch, probe, or disconnect the active tunnel URL with **zero redeploys**.
- **`proxy.ts`** — Vercel Routing Middleware that reads `active_tunnel` from Vercel Global Config (`@vercel/global-config`, ≤ 5 ms) and uses:
  - **Tier 1 (Default):** Native CDN `rewrite()` for zero-buffer streaming (`trycloudflare.com`, Pinggy, Dev Tunnels, Tailscale Funnel, Serveo, custom HTTPS).
  - **Tier 2 (Auto-Fallback):** `/api/rp-proxy` (`ReadableStream` pass-through) for `ngrok` and `localtunnel` (injects interstitial bypass headers and rewrites `Location` redirects).

## Vercel Deployment Setup

1. Deploy this folder to Vercel (`vercel` or connect via Git).
2. In **Vercel Dashboard → Storage**, create a **Global Config** (Edge Config) store and link it to the project (this auto-sets `EDGE_CONFIG`).
3. In **Project Settings → Environment Variables**, add:
   - `EDGE_CONFIG_ID` — your Global Config store ID (`ecfg_...`)
   - `RP_VERCEL_TOKEN` — a Vercel API token with write access to Global Config
   - `ADMIN_USERNAME` — admin login username (defaults to `admin` if omitted)
   - `ADMIN_PASSWORD` — admin login password
   - `ADMIN_COOKIE_SECRET` — random 32+ character string for HMAC session signing
   - `RP_VERCEL_TEAM_ID` — *(optional)* only if deploying under a Vercel Team
4. Open `https://<your-vercel-domain>/admin`, sign in, and paste your tunnel URL.
