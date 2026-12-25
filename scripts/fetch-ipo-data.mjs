import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import * as cheerio from 'cheerio';

const DATA_PATH = path.resolve('data/ipos.json');
const OVERRIDES_PATH = path.resolve('data/gmp-overrides.json');

const API_KEY = process.env.IPOALERTS_API_KEY?.trim() || '';
const IS_PRO = process.env.IPOALERTS_TIER?.trim().toLowerCase() === 'pro';
const GMP_SOURCE_URL = process.env.GMP_SOURCE_URL?.trim() || '';
const GMP_DEBUG = process.env.GMP_DEBUG === '1' || process.env.GMP_DEBUG === 'true';
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID?.trim() || '';

const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB hard response cap
const MAX_REDIRECTS = 3;

const sleep = ms => new Promise(r => setTimeout(r, ms));

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"]/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
  }[ch]));
}

function isPrivateOrBlockedHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }

  const ipType = net.isIP(host);
  if (ipType === 4) {
    const parts = host.split('.').map(Number);
    const [a, b] = parts;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }

  if (ipType === 6) {
    // Reject loopback, link-local, unique-local, and IPv4-mapped IPv6 addresses
    return (
      host === '::' ||
      host === '::1' ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('fe80:') ||
      host.includes('::ffff:')
    );
  }

  return false;
}

function validateHttpsUrl(rawUrl) {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (isPrivateOrBlockedHost(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Hardened fetch wrapper: validates every redirect hop against HTTPS/SSRF rules
 * and enforces a strict 2 MB maximum response size.
 */
async function safeFetch(url, options = {}) {
  let currentUrl = validateHttpsUrl(url);
  if (!currentUrl) {
    throw new Error('Rejected invalid or non-HTTPS URL');
  }

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await fetch(currentUrl, {
      ...options,
      redirect: 'manual',
      signal: options.signal ?? AbortSignal.timeout(15000),
    });

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.get('location');
      if (!location || hop === MAX_REDIRECTS) {
        throw new Error('Blocked excessive or invalid redirect');
      }
      const nextUrl = validateHttpsUrl(new URL(location, currentUrl).toString());
      if (!nextUrl) {
        throw new Error('Blocked unsafe redirect target');
      }
      currentUrl = nextUrl;
      continue;
    }

    return res;
  }

  throw new Error('Redirect limit exceeded');
}

async function readTextBounded(res, maxBytes = MAX_BODY_BYTES) {
  const contentLength = Number(res.headers.get('content-length') || 0);
  if (contentLength > maxBytes) {
    throw new Error(`Response exceeded ${maxBytes} byte cap`);
  }
  const reader = res.body?.getReader();
  if (!reader) return '';

  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error(`Response exceeded ${maxBytes} byte cap`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map(c => Buffer.from(c))).toString('utf8');
}

async function readJsonBounded(res, maxBytes = MAX_BODY_BYTES) {
  const text = await readTextBounded(res, maxBytes);
  return JSON.parse(text);
}

function getIstDate() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function getIstTimestamp() {
  return new Date().toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  }) + ' IST';
}

function slugify(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/\b(limited|ltd|india|ipo)\b/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function num(val, fallback = 0) {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val === null || val === undefined || typeof val === 'object') return fallback;
  const parsed = parseFloat(String(val).replace(/,/g, '').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parsePriceRange(item) {
  if (typeof item.priceRange === 'string') {
    const nums = item.priceRange.replace(/,/g, '').match(/\d+(\.\d+)?/g)?.map(Number) || [];
    if (nums.length >= 2) return { lowerPrice: nums[0], upperPrice: nums[1] };
    if (nums.length === 1) return { lowerPrice: nums[0], upperPrice: nums[0] };
  }
  const lower = num(item.priceRange?.min ?? item.minPrice ?? item.priceBandMin);
  const upper = num(item.priceRange?.max ?? item.maxPrice ?? item.priceBandMax ?? item.issuePrice) || lower;
  return { lowerPrice: lower, upperPrice: upper };
}

function parseGmpObject(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'object') {
    const agg = raw.aggregations || {};
    const candidate = agg.median ?? agg.mean ?? agg.mode ?? raw.sources?.[0]?.gmpPrice;
    return typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : null;
  }
  return num(raw, null);
}

function parseSubscription(sub) {
  if (!sub || typeof sub !== 'object') {
    return { qib: 0, nii: 0, bNii: 0, sNii: 0, retail: 0, total: 0 };
  }
  let total = num(sub.total ?? sub.timesSubscribed ?? sub.times);
  if (!total && num(sub.noOfSharesOffered) > 0 && num(sub.noOfsharesBid ?? sub.noOfSharesBid) > 0) {
    total = Number((num(sub.noOfsharesBid ?? sub.noOfSharesBid) / num(sub.noOfSharesOffered)).toFixed(2));
  }
  return {
    qib: num(sub.qib),
    nii: num(sub.nii ?? sub.hni),
    bNii: num(sub.bNii ?? sub.bhni),
    sNii: num(sub.sNii ?? sub.shni),
    retail: num(sub.retail ?? sub.rii),
    total,
  };
}

function daysSince(isoDate, todayIst) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return null;
  return Math.floor((new Date(todayIst) - new Date(isoDate)) / 86400000);
}

async function readJsonSafe(filePath, fallback) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

/**
 * Clean IPO name noise appended inside table cells on sites like InvestorGain / IPO Watch
 */
function cleanIpoNameForSlug(raw) {
  return String(raw || '')
    .replace(/\b(mainboard|mainline|bse\s*sme|nse\s*emerge|sme|open|upcoming|closed|ipo|ltd|limited|india)\b/gi, ' ')
    .replace(/L@[\d.,]+.*$/i, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parse GMP value from formats like: "₹12 (8.45%)", "+₹15", "-3", "₹ 10.5", "--", "N/A"
 */
function parseGmpCell(text) {
  const cleaned = String(text || '').replace(/,/g, '').trim();
  if (!cleaned || /^(-+|--|n\/a|na|tba)$/i.test(cleaned)) {
    return null;
  }
  if (/^0(?:\.0+)?$/.test(cleaned)) return 0;
  const beforeParen = cleaned.split('(')[0];
  const match = beforeParen.match(/[-+]?\s*₹?\s*(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const val = parseFloat(match[1]);
  if (!Number.isFinite(val)) return null;
  return /-\s*₹?\s*\d/.test(beforeParen) ? -val : val;
}

/**
 * Primary Official Feed: IPOAlerts.in
 * Free tier: status=open only, max limit=1/request, 6 req/min, 25 req/day.
 * Pro tier (IPOALERTS_TIER=pro): open + upcoming, limit=3/request.
 */
async function fetchFromIpoAlerts() {
  if (!API_KEY) return null;

  const statuses = IS_PRO ? ['open', 'upcoming'] : ['open'];
  const pageLimit = IS_PRO ? 3 : 1;
  const maxRequestsPerRun = IS_PRO ? 10 : 6;
  const combined = [];
  let requestsMade = 0;

  for (const status of statuses) {
    let page = 1;
    let totalPages = 1;

    while (page <= totalPages && requestsMade < maxRequestsPerRun) {
      if (requestsMade > 0) await sleep(1500);
      const qs = new URLSearchParams({
        status,
        type: 'EQ,SME',
        limit: String(pageLimit),
        page: String(page),
      });
      if (IS_PRO) qs.set('includeGmp', 'true');

      const res = await safeFetch(`https://api.ipoalerts.in/ipos?${qs}`, {
        headers: { 'x-api-key': API_KEY, 'Accept': 'application/json' },
      });
      requestsMade++;

      if (!res.ok) {
        throw new Error(`IPOAlerts HTTP ${res.status} (status=${status}, page=${page})`);
      }

      const payload = await readJsonBounded(res);
      totalPages = Math.max(1, num(payload.meta?.totalPages, 1));
      const list = Array.isArray(payload.ipos) ? payload.ipos : [];

      for (const item of list) {
        const { lowerPrice, upperPrice } = parsePriceRange(item);
        const lotSize = Math.round(num(item.minQty ?? item.lotSize ?? item.marketLot));
        const board = String(item.type || '').toUpperCase() === 'SME' ? 'SME' : 'Mainboard';
        const parsedGmp = parseGmpObject(item.gmp);

        combined.push({
          id: item.slug || slugify(item.name),
          name: String(item.name || '').slice(0, 120),
          symbol: String(item.symbol || '').slice(0, 24),
          board,
          status: status === 'open' ? 'Open' : 'Upcoming',
          openDate: String(item.startDate || '').slice(0, 10),
          closeDate: String(item.endDate || '').slice(0, 10),
          allotmentDate: String(item.allotmentDate || '').slice(0, 10),
          listingDate: String(item.listingDate || '').slice(0, 10),
          lowerPrice,
          upperPrice,
          lotSize,
          issueSizeCr: num(item.issueSizeCr ?? item.issueSize),
          subscription: parseSubscription(item.subscription),
          gmp: parsedGmp,
          gmpSource: parsedGmp !== null ? 'ipoalerts' : null,
        });
      }

      if (list.length === 0) break;
      page++;
    }
  }

  return combined;
}

/**
 * Fallback Official Feed: Direct NSE India public JSON
 * Works reliably on Indian residential IPs; datacenter IPs typically get 403.
 */
async function fetchFromNseDirect() {
  const headers = {
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'en-IN,en;q=0.9',
    'Referer': 'https://www.nseindia.com/market-data/all-upcoming-issues-ipo',
  };

  const homeRes = await safeFetch('https://www.nseindia.com/market-data/all-upcoming-issues-ipo', { headers });
  const cookies = homeRes.headers.getSetCookie?.().map(c => c.split(';')[0]).join('; ') || '';

  const apiRes = await safeFetch('https://www.nseindia.com/api/ipo-current-issue', {
    headers: { ...headers, Cookie: cookies },
  });
  if (!apiRes.ok) {
    throw new Error(`NSE API returned HTTP ${apiRes.status}`);
  }

  const rows = await readJsonBounded(apiRes);
  if (!Array.isArray(rows)) return [];

  return rows
    .filter(r => r.series === 'EQ' || r.series === 'SME')
    .map(r => {
      const prices = String(r.issuePrice || '').replace(/,/g, '').match(/\d+(\.\d+)?/g)?.map(Number) || [];
      return {
        id: slugify(r.companyName || r.symbol),
        name: String(r.companyName || r.symbol || '').slice(0, 120),
        symbol: String(r.symbol || '').slice(0, 24),
        board: r.series === 'SME' ? 'SME' : 'Mainboard',
        status: String(r.status || '').toLowerCase() === 'active' ? 'Open' : 'Upcoming',
        openDate: String(r.issueStartDate || '').slice(0, 20),
        closeDate: String(r.issueEndDate || '').slice(0, 20),
        allotmentDate: '',
        listingDate: '',
        lowerPrice: prices[0] || 0,
        upperPrice: prices[1] || prices[0] || 0,
        lotSize: Math.round(num(r.minBidQuantity)),
        issueSizeCr: 0,
        subscription: { qib: 0, nii: 0, bNii: 0, sNii: 0, retail: 0, total: num(r.noOfTime) },
        gmp: null,
        gmpSource: null,
      };
    });
}

/**
 * Header-aware Cheerio parser for Indian GMP HTML tables (or JSON feeds)
 */
async function fetchExternalGmpMap({ debug = false } = {}) {
  const gmpMap = new Map();
  if (!GMP_SOURCE_URL) return gmpMap;

  try {
    const res = await safeFetch(GMP_SOURCE_URL, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/json;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-IN,en;q=0.9',
      },
    });

    if (!res.ok) {
      console.warn(`[GMP] Upstream returned HTTP ${res.status}`);
      return gmpMap;
    }

    const contentType = res.headers.get('content-type') || '';

    if (contentType.includes('application/json')) {
      const json = await readJsonBounded(res);
      const rows = Array.isArray(json) ? json : (json.data || json.ipos || json.reportTableData || []);
      for (const row of rows) {
        const rawName = row.name || row.companyName || row.ipo || row.IPO || '';
        const key = slugify(cleanIpoNameForSlug(rawName));
        const val = parseGmpCell(row.gmp ?? row.currentGmp ?? row.GMP);
        if (key && val !== null) gmpMap.set(key, val);
      }
      console.log(`[GMP] Parsed ${gmpMap.size} JSON entries`);
      return gmpMap;
    }

    const html = await readTextBounded(res);
    const $ = cheerio.load(html);

    $('table').each((tableIdx, table) => {
      const headerRow = $(table).find('thead tr').first().length
        ? $(table).find('thead tr').first()
        : $(table).find('tr').first();

      const headers = headerRow
        .find('th, td')
        .map((_, el) => $(el).text().replace(/\s+/g, ' ').trim().toLowerCase())
        .get();

      if (headers.length < 2) return;

      const nameCol = headers.findIndex(h => /name|company|ipo/i.test(h));
      const gmpCol = headers.findIndex(h => /\bgmp\b|grey\s*market|premium/i.test(h));

      if (nameCol === -1 || gmpCol === -1) return;

      const bodyRows = $(table).find('tbody tr').length
        ? $(table).find('tbody tr')
        : $(table).find('tr').slice(1);

      let matchedInTable = 0;
      bodyRows.each((_, tr) => {
        const cells = $(tr).find('td');
        if (cells.length <= Math.max(nameCol, gmpCol)) return;

        const nameCell = cells.eq(nameCol).clone();
        nameCell.find('span, small, .badge, sup, sub').remove();
        const linkText = nameCell.find('a').first().text().replace(/\s+/g, ' ').trim();
        const rawName = linkText || nameCell.text().replace(/\s+/g, ' ').trim();
        const key = slugify(cleanIpoNameForSlug(rawName));
        if (!key) return;

        const rawGmp = cells.eq(gmpCol).text().replace(/\s+/g, ' ').trim();
        const gmpVal = parseGmpCell(rawGmp);

        if (gmpVal !== null && !gmpMap.has(key)) {
          gmpMap.set(key, gmpVal);
          matchedInTable++;
        }

        if (debug && matchedInTable <= 8) {
          console.log(`  [table ${tableIdx}] "${rawName}" -> slug="${key}" | gmpCell="${rawGmp}" -> ${gmpVal}`);
        }
      });

      if (debug) {
        console.log(`[GMP] Table #${tableIdx}: headers=${JSON.stringify(headers)} | matched=${matchedInTable}`);
      }
    });

    console.log(`[GMP] Parsed ${gmpMap.size} HTML entries`);
  } catch (err) {
    console.warn(`[GMP] Scraper skipped: ${err.message || err.name || 'Error'}`);
  }

  return gmpMap;
}

async function sendTelegramAlert(htmlMessage) {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) return;
  try {
    const res = await safeFetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: TELEGRAM_CHAT_ID,
        text: htmlMessage,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      console.warn(`[Telegram] HTTP ${res.status}`);
    }
  } catch (err) {
    console.warn(`[Telegram] Alert failed: ${err.name || 'Error'}`);
  }
}

/**
 * Date-aware status reconciliation so Upcoming IPOs aren't accidentally marked Closed
 * on market holidays or weekends when the free API returns 0 active Open IPOs.
 */
function resolveRetainedStatus(prev, todayIst) {
  if (prev.openDate && /^\d{4}-\d{2}-\d{2}$/.test(prev.openDate) && prev.openDate > todayIst) {
    return 'Upcoming';
  }
  if (prev.closeDate && /^\d{4}-\d{2}-\d{2}$/.test(prev.closeDate) && prev.closeDate < todayIst) {
    return 'Closed';
  }
  return prev.status === 'Upcoming' ? 'Upcoming' : 'Closed';
}

async function main() {
  const todayIst = getIstDate();
  const existing = await readJsonSafe(DATA_PATH, { meta: {}, ipos: [] });
  const rawOverrides = await readJsonSafe(OVERRIDES_PATH, {});
  const overrides = rawOverrides && typeof rawOverrides === 'object' ? rawOverrides : {};
  const existingById = new Map((existing.ipos || []).map(ipo => [ipo.id, ipo]));

  let fetchedIpos = null;
  let sourceUsed = existing.meta?.source || 'seed';
  const warnings = [];

  if (API_KEY) {
    try {
      fetchedIpos = await fetchFromIpoAlerts();
      sourceUsed = IS_PRO ? 'ipoalerts-pro' : 'ipoalerts-free';
      console.log(`[Primary] Fetched ${fetchedIpos.length} IPOs from IPOAlerts.in`);
    } catch (err) {
      warnings.push(err.message);
      console.error(`[Primary] ${err.message}`);
    }
  } else {
    warnings.push('IPOALERTS_API_KEY secret not set; attempting NSE direct fallback.');
  }

  if (!fetchedIpos) {
    try {
      const nseIpos = await fetchFromNseDirect();
      if (nseIpos.length > 0) {
        fetchedIpos = nseIpos;
        sourceUsed = 'nse-direct';
        console.log(`[Fallback] Fetched ${nseIpos.length} IPOs directly from NSE`);
      }
    } catch (err) {
      warnings.push(err.message);
      console.warn(`[Fallback] ${err.message}`);
    }
  }

  const fetchedIds = new Set((fetchedIpos || []).map(i => i.id));
  const retainedPrevious = [];

  if (fetchedIpos) {
    for (const prev of existing.ipos || []) {
      if (fetchedIds.has(prev.id)) continue;
      const nextStatus = resolveRetainedStatus(prev, todayIst);

      if (nextStatus === 'Upcoming') {
        retainedPrevious.push({ ...prev, status: 'Upcoming' });
        continue;
      }

      const daysAfterList = daysSince(prev.listingDate, todayIst);
      const daysAfterClose = daysSince(prev.closeDate, todayIst);
      const stillRelevant =
        (daysAfterList !== null && daysAfterList <= 3) ||
        (daysAfterList === null && (daysAfterClose === null || daysAfterClose <= 10));

      if (stillRelevant) {
        retainedPrevious.push({ ...prev, status: 'Closed' });
      }
    }
  }

  const workingList = fetchedIpos
    ? [...fetchedIpos, ...retainedPrevious]
    : (existing.ipos || []).map(prev => ({ ...prev, status: resolveRetainedStatus(prev, todayIst) === 'Closed' && prev.closeDate && prev.closeDate < todayIst ? 'Closed' : prev.status }));

  const externalGmpMap = await fetchExternalGmpMap({ debug: GMP_DEBUG });
  const alertsToSend = [];

  const mergedIpos = workingList.map(ipo => {
    const prev = existingById.get(ipo.id);
    const history = Array.isArray(prev?.gmpHistory) ? [...prev.gmpHistory] : [];
    const ov = Object.hasOwn(overrides, ipo.id) ? overrides[ipo.id] : undefined;

    let resolvedGmp = prev?.gmp ?? null;
    let gmpSource = prev?.gmpSource ?? 'unavailable';

    if (ipo.gmp !== null && ipo.gmp !== undefined) {
      resolvedGmp = ipo.gmp;
      gmpSource = ipo.gmpSource || sourceUsed;
    }
    if (externalGmpMap.has(ipo.id)) {
      const scraped = externalGmpMap.get(ipo.id);
      const plausible = !ipo.upperPrice || Math.abs(scraped) <= ipo.upperPrice * 5;
      if (plausible) {
        resolvedGmp = scraped;
        gmpSource = 'external-gmp-feed';
      } else {
        console.warn(`[GMP] Ignored implausible value (${scraped}) for ${ipo.id}`);
      }
    }
    if (ov !== undefined && ov !== null) {
      const ovGmp = typeof ov === 'object' ? (ov.gmp !== undefined ? num(ov.gmp, null) : null) : num(ov, null);
      if (ovGmp !== null) {
        resolvedGmp = ovGmp;
        gmpSource = 'manual-override';
      }
    }

    if (resolvedGmp !== null) {
      const idx = history.findIndex(pt => pt.date === todayIst);
      if (idx >= 0) history[idx] = { date: todayIst, gmp: resolvedGmp };
      else history.push({ date: todayIst, gmp: resolvedGmp });
      history.sort((a, b) => a.date.localeCompare(b.date));
    }

    const ovSub = typeof ov === 'object' && ov?.subscription ? ov.subscription : {};
    const mergedSub = {
      qib: num(ovSub.qib) || ipo.subscription?.qib || prev?.subscription?.qib || 0,
      nii: num(ovSub.nii) || ipo.subscription?.nii || prev?.subscription?.nii || 0,
      bNii: num(ovSub.bNii) || ipo.subscription?.bNii || prev?.subscription?.bNii || 0,
      sNii: num(ovSub.sNii) || ipo.subscription?.sNii || prev?.subscription?.sNii || 0,
      retail: num(ovSub.retail) || ipo.subscription?.retail || prev?.subscription?.retail || 0,
      total: num(ovSub.total) || ipo.subscription?.total || prev?.subscription?.total || 0,
    };

    const gmpPct = ipo.upperPrice > 0 && resolvedGmp !== null
      ? Number(((resolvedGmp / ipo.upperPrice) * 100).toFixed(2))
      : null;

    let lastAlertedDate = prev?.lastAlertedDate || null;
    let lastAlertedGmpPct = prev?.lastAlertedGmpPct ?? null;
    const shouldAlert =
      ipo.status === 'Open' &&
      gmpPct !== null &&
      gmpPct >= 25 &&
      (lastAlertedDate !== todayIst || (lastAlertedGmpPct !== null && gmpPct - lastAlertedGmpPct >= 5));

    if (shouldAlert) {
      alertsToSend.push(
        `• <b>${escapeHtml(ipo.name)}</b> (${escapeHtml(ipo.board)}): GMP ₹${resolvedGmp} (+${gmpPct}%), Sub ${mergedSub.total}x`
      );
      lastAlertedDate = todayIst;
      lastAlertedGmpPct = gmpPct;
    }

    return {
      ...ipo,
      subscription: mergedSub,
      gmp: resolvedGmp,
      gmpPct,
      gmpSource,
      gmpHistory: history.slice(-15),
      lastAlertedDate,
      lastAlertedGmpPct,
    };
  });

  const order = { Open: 0, Upcoming: 1, Closed: 2 };
  mergedIpos.sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9));

  const output = {
    meta: {
      lastUpdatedIso: new Date().toISOString(),
      lastUpdatedIst: getIstTimestamp(),
      source: sourceUsed,
      warnings,
    },
    ipos: mergedIpos,
  };

  await fs.mkdir(path.dirname(DATA_PATH), { recursive: true });
  await fs.writeFile(DATA_PATH, JSON.stringify(output, null, 2) + '\n', 'utf8');
  console.log(`[Done] Wrote ${mergedIpos.length} IPOs to data/ipos.json`);

  if (alertsToSend.length > 0) {
    await sendTelegramAlert(`🚀 <b>High GMP Open IPOs (${escapeHtml(todayIst)})</b>\n${alertsToSend.join('\n')}`);
  }
}

main().catch(err => {
  console.error(err.message || err);
  process.exit(1);
});
