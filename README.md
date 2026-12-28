# IPO Desk India

Zero-dependency Indian Mainboard & SME IPO tracker PWA powered by **Cloudflare Pages**, **Pages Functions**, **Workers KV**, and a scheduled **Cloudflare Worker**.

A Cron Worker (`ipo-desk-live-refresh`) refreshes the snapshot every 15 minutes from Alphave's public IPO hub and cross-checks unofficial GMP across **3 independent public sources** (`Alphave`, `IPOMaster`, `TheIPOList`), storing median GMP, range, and per-source quotes in KV (`IPO_DATA`). A same-origin Pages Function (`/api/ipos`) validates and serves that snapshot to the frontend with `no-store` caching.

## Features

- **Dashboard overview:** clickable KPI summary cards (`Open`, `Upcoming`, `Pending`, `Listed`) derived from IST dates.
- **Filtering & views:** **Cards / Table** toggle, live search (name/symbol/board), sort (`Dates`, `GMP %`, `Subscription`, `Profit / Lot`, `Issue Size`), and independent **Show SME** switch.
- **Grouped stages:** `Open for Bidding`, `Upcoming IPOs`, `Allotment Pending`, and `Recently Listed` (retained up to 30 days after listing).
- **Detail dialog:** subscription bars (marking unavailable category splits as `—`), up to 120 source-timestamped GMP observations in an inline SVG chart, and a **SEBI Category Minimums & Lot Matrix** (including the Dec 2026 ₹1L SME framework).
- **Multi-lot SME support:** separates Alphave's multi-lot minimum share totals (`3200 sh · 2 lots`) into true single-lot `lotSize` plus `minLots`, labeling 2-lot SME profits accurately.
- **Security hardening:** strict CSP (`default-src 'none'`, zero inline scripts/styles, zero external CDNs), `esc()` escaping on all dynamic `innerHTML`, `workers_dev: false` on the refresh Worker, 1.5 MB streaming cap, fail-closed KV writes, and same-origin `/api/ipos`.

## Data & disclaimers

- Source page: `https://alphave.in/ipo/gmp` (public HTML table only — does not call disallowed `/api/` or `/backend/` paths).
- GMP is unofficial and unregulated. Estimated profit figures are `GMP × shares` before fees and taxes and are not investment advice or listing predictions.
- The Worker retains the previous KV snapshot if the upstream page is unavailable or its table format changes.

## Local verification

```bash
npm ci
npm run verify
npm run build:pages
```

Static Pages assets build into `dist/`; `functions/` remains at the repository root for Cloudflare Pages Functions discovery.

## Self-hosting on Cloudflare

### 1. Create a KV namespace

In **Cloudflare Dashboard → Storage & databases → KV**, create a namespace named `IPO_DATA` and copy its namespace ID *(identifier, not a secret)*.

### 2. Deploy the Cron Worker

1. Put your KV namespace ID in `wrangler.worker.jsonc`.
2. In **Workers & Pages**, create a Worker connected to your fork/repository:
   - **Project name:** `ipo-desk-live-refresh`
   - **Build command:** *(empty)*
   - **Deploy command:** `npx wrangler deploy --config wrangler.worker.jsonc`
   - **Root directory:** `/`
3. Confirm `IPO_DATA` is bound and the `*/15 * * * *` Cron Trigger is listed under **Settings → Trigger events**.

### 3. Bind KV to Cloudflare Pages

1. In your Pages project, open **Settings → Bindings** *(or **Functions → KV namespace bindings**)* and add `IPO_DATA` → your `IPO_DATA` namespace for **Production**.
2. Retry/redeploy the latest Pages deployment so `/api/ipos` picks up the binding.
3. *(Recommended for private/invite-only use)* Enable **Cloudflare Access** with an email allowlist on both `<project>.pages.dev` and `*.<project>.pages.dev`.

## License

MIT — see [LICENSE](./LICENSE).
