# IPO Desk India — Cloudflare Worker + KV tracker

Private Indian IPO tracker hosted on Cloudflare Pages. A separate Cloudflare Worker refreshes the snapshot from Alphave's public IPO table every 15 minutes and writes it to KV; a same-origin Pages Function reads that KV snapshot for the browser. GitHub Actions no longer fetches data.

## Data and limitations

- Source page: `https://alphave.in/ipo/gmp` (public HTML page; this project does not call Alphave's disallowed `/api/` or `/backend/` paths).
- The public table contains IPO dates, board, price band, lot size, issue size, overall subscription and reported GMP. Category subscription splits are left unknown when the table does not publish them.
- GMP is unofficial and unregulated. Profit per lot is only `GMP × lot size` before fees and taxes, not a listing prediction.
- The Worker keeps the previous KV snapshot if the source is unavailable or its table structure cannot be parsed. Check Worker Cron Trigger logs if the UI reports a stale snapshot.

## Local verification

```bash
npm ci
npm run verify
npm run build:pages
```

The static Pages output is `dist/`; the `functions/` directory stays at the repository root because Cloudflare Pages discovers Functions there.

## Cloudflare setup

### 1. Create one KV namespace

In Cloudflare Dashboard, open **Workers & Pages → KV → Create namespace** and create a namespace such as `IPO_DATA`. Copy its namespace ID (it is an identifier, not a secret).

### 2. Configure and deploy the Cron Worker

1. Replace `REPLACE_WITH_THE_CREATED_KV_NAMESPACE_ID` in `wrangler.worker.jsonc` with the namespace ID.
2. In **Workers & Pages**, create a Worker connected to this private GitHub repository. Grant GitHub access only to `ipo-desk-india`.
3. Set the Worker build root to the repository root. Use `wrangler.worker.jsonc` and set the deploy command to `npx wrangler deploy --config wrangler.worker.jsonc`.
4. Confirm the Worker has the `IPO_DATA` KV binding and the Cron Trigger `*/15 * * * *`.

### 3. Bind the same KV namespace to Pages Functions

In the existing Pages project, open **Settings → Functions → KV namespace bindings**. Add binding name `IPO_DATA` and select the exact same namespace. Apply it to Production (and Preview if you use previews), then deploy the Pages changes. The browser reads `/api/ipos` from this same-origin Function, so no CORS or public Worker API is needed.

The first Cron run should seed KV within 15 minutes. Until then, `/api/ipos` returns 503 and the UI explicitly labels the bundled snapshot as a fallback.

### 4. Keep the site private

Keep the existing Cloudflare Access email-only policy on the production Pages hostname and preview hostnames. The `/api/ipos` route is same-origin and receives the same Access protection.

## UI

Use **Cards / Table** to change the overview. Cards and table rows include a GMP sparkline, latest overall subscription, estimated listing price, and gross profit per lot. The detail panel shows up to 120 source-timestamped GMP observations (not a promise of 15-minute source updates) and marks unavailable subscription categories as `—` rather than zero.
