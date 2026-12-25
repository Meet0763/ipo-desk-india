# IPO Desk India v3 (Hardened + Private Cloudflare Pages)

Private, zero-cost Indian Mainboard & SME IPO tracker powered by GitHub Actions (on a **Private** GitHub repository), Cloudflare Pages, and Cloudflare Zero Trust Access.

## Security & Reliability Hardening in v3
- **Node 24-native, SHA-pinned GitHub Actions:** `actions/checkout@v7.0.1` and `actions/setup-node@v7.0.0` (Node 22 LTS) with `persist-credentials: false`, `package-manager-cache: false`, and `npm ci --ignore-scripts`.
- **Token isolation without CLI arg leaks:** `GITHUB_TOKEN` is passed only to the final Git push step via `GIT_CONFIG_*` environment variables (never `.git/config`, never CLI args).
- **SSRF & OOM protection in fetcher:** `safeFetch()` validates every redirect hop (HTTPS-only, blocks private/loopback/link-local IPv4 & IPv6 addresses) and caps response bodies at 2 MB.
- **Holiday-safe IPO retention:** Upcoming IPOs stay `Upcoming` on market holidays/weekends instead of being flipped to `Closed`.
- **Strictest CSP (zero `'unsafe-inline'`, zero `data:`, zero external CDNs):** External `styles.css` + `app.js`, native inline SVG charts, and Cloudflare Pages `_headers`.
- **Automated syntax gate:** `npm run verify` runs `node --check` on every JS file in CI before execution.

## Quick Local Verification

```bash
cd ipo-desk-india
npm install
npm run verify
npm run build:pages
npm run serve
```

> **Important:** Commit the generated `package-lock.json` before pushing so GitHub Actions enforces strict `npm ci --ignore-scripts`.

## Deploy Privately on Cloudflare Pages (₹0/month)

1. Push to a **Private** GitHub repository (`main` branch), including `package-lock.json`.
2. In GitHub: **Settings → Actions → General → Workflow permissions → Read and write permissions**, and add `IPOALERTS_API_KEY` (plus optional `GMP_SOURCE_URL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`) under **Settings → Secrets and variables → Actions**.
3. In Cloudflare Dashboard: **Workers & Pages → Create → Pages → Import an existing Git repository** → select your private repo:
   - **Build command:** `npm run build:pages`
   - **Build output directory:** `dist`
   - **Environment variable:** `SKIP_DEPENDENCY_INSTALL` = `true`
4. Lock both `<your-project>.pages.dev` and `*.<your-project>.pages.dev` with **Cloudflare Access** (email-only Allow policy, 1-month session duration).
