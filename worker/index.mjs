import { parseAlphaveIpoHub, parseAlphaveIpoListing } from './alphave-parser.mjs';

export const SOURCE_URL = 'https://alphave.in/ipo';
export const SNAPSHOT_KEY = 'ipo_snapshot_v1';
const MAX_SOURCE_BYTES = 1_500_000;
const SNAPSHOT_TTL_SECONDS = 14 * 24 * 60 * 60;
const RETAIN_LISTED_DAYS = 30;
const RETAIN_CLOSED_DAYS = 35;
const MAX_RETAINED_IPOS = 80;

function formatIst(date) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short',
  }).format(date) + ' IST';
}

function getIstDateIso(date) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
}

function computeGmpPct(gmp, upperPrice) {
  if (gmp === null || gmp === undefined || gmp === '') return null;
  const g = Number(gmp);
  const u = Number(upperPrice);
  if (!Number.isFinite(g) || !Number.isFinite(u) || u <= 0) return null;
  return Number(((g / u) * 100).toFixed(2));
}

function daysBetweenIso(fromIso, toIso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fromIso || '')) || !/^\d{4}-\d{2}-\d{2}$/.test(String(toIso || ''))) {
    return null;
  }
  return Math.floor((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
}

function isRetainableClosedIpo(ipo, todayIso) {
  if (!ipo || typeof ipo !== 'object' || Array.isArray(ipo)) return false;
  if (typeof ipo.id !== 'string' || !ipo.id.trim()) return false;
  if (typeof ipo.name !== 'string' || !ipo.name.trim()) return false;
  if (!['Mainboard', 'SME'].includes(ipo.board)) return false;
  if (!['Open', 'Upcoming', 'Closed'].includes(ipo.status)) return false;
  if (ipo.gmp !== null && ipo.gmp !== undefined && (typeof ipo.gmp !== 'number' || !Number.isFinite(ipo.gmp))) {
    return false;
  }
  const closeAge = daysBetweenIso(ipo.closeDate, todayIso);
  if (closeAge !== null && closeAge <= 0) return false;
  const listingAge = daysBetweenIso(ipo.listingDate, todayIso);
  if (listingAge !== null) return listingAge <= RETAIN_LISTED_DAYS;
  return closeAge !== null && closeAge <= RETAIN_CLOSED_DAYS;
}

function normalizePrevious(value) {
  if (!value) return null;
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return null; }
  }
  return value && typeof value === 'object' ? value : null;
}

function normalizeHistory(value) {
  if (!Array.isArray(value)) return [];
  return value.map(point => {
    if (!point || typeof point !== 'object' || Array.isArray(point)
      || point.gmp === null || point.gmp === undefined || point.gmp === '') return null;
    const gmp = Number(point.gmp);
    if (!Number.isFinite(gmp)) return null;
    const at = typeof point.at === 'string' && Number.isFinite(Date.parse(point.at)) ? point.at : null;
    const date = typeof point.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(point.date)
      ? point.date : at?.slice(0, 10);
    return date ? { date, ...(at ? { at } : {}), gmp } : null;
  }).filter(Boolean);
}

function latestHistoryTimestamp(previous, history) {
  const candidates = [previous?.gmpUpdatedAt, ...history.map(point => point.at)]
    .filter(value => typeof value === 'string' && Number.isFinite(Date.parse(value)));
  candidates.sort((a, b) => Date.parse(a) - Date.parse(b));
  return candidates.at(-1) || null;
}

function mergeHistory(previous, current) {
  const history = normalizeHistory(previous?.gmpHistory);
  if (current.gmp === null || current.gmp === undefined || !current.gmpUpdatedAt) return history.slice(-120);
  const currentAt = current.gmpUpdatedAt;
  const currentMs = Date.parse(currentAt);
  if (!Number.isFinite(currentMs)) return history.slice(-120);
  const priorAt = latestHistoryTimestamp(previous, history);
  const priorMs = priorAt ? Date.parse(priorAt) : NaN;
  if (Number.isFinite(priorMs) && currentMs < priorMs) return history.slice(-120);

  const existingIndex = history.findIndex(point => point.at === currentAt);
  if (existingIndex >= 0) {
    history[existingIndex] = { date: currentAt.slice(0, 10), at: currentAt, gmp: current.gmp };
  } else {
    history.push({ date: currentAt.slice(0, 10), at: currentAt, gmp: current.gmp });
  }
  return history.sort((a, b) => String(a.at || a.date).localeCompare(String(b.at || b.date))).slice(-120);
}

export function buildSnapshot(parsed, previousValue, checkedAt = new Date()) {
  const previous = normalizePrevious(previousValue);
  const previousIpos = Array.isArray(previous?.ipos)
    ? previous.ipos.filter(ipo => ipo && typeof ipo === 'object' && !Array.isArray(ipo) && typeof ipo.id === 'string')
    : [];
  const previousById = new Map(previousIpos.map(ipo => [ipo.id, ipo]));
  const currentIds = new Set();
  const todayIso = getIstDateIso(checkedAt);

  const ipos = parsed.ipos.map(current => {
    currentIds.add(current.id);
    const old = previousById.get(current.id);
    const oldHistory = normalizeHistory(old?.gmpHistory);
    const hasCurrentGmp = current.gmp !== null && current.gmp !== undefined;
    const sourceAt = typeof current.gmpUpdatedAt === 'string' && Number.isFinite(Date.parse(current.gmpUpdatedAt))
      ? current.gmpUpdatedAt : null;
    const oldAt = latestHistoryTimestamp(old, oldHistory) || '';
    const oldAtMs = oldAt ? Date.parse(oldAt) : NaN;
    const sourceAtMs = sourceAt ? Date.parse(sourceAt) : NaN;
    const currentIsFresh = hasCurrentGmp && sourceAt
      && sourceAtMs <= checkedAt.getTime()
      && (!Number.isFinite(oldAtMs) || sourceAtMs >= oldAtMs);
    const canSeedUntimed = hasCurrentGmp && !sourceAt && (old?.gmp === null || old?.gmp === undefined);
    const gmp = !hasCurrentGmp ? old?.gmp ?? null
      : currentIsFresh || canSeedUntimed ? current.gmp : old?.gmp ?? null;
    const gmpUpdatedAt = currentIsFresh ? sourceAt : oldAt || null;
    const gmpSource = currentIsFresh || canSeedUntimed ? current.gmpSource : old?.gmpSource || current.gmpSource;
    const upperPrice = current.upperPrice || old?.upperPrice || 0;
    const keepPriorMultiLot = !current.minLots
      && Number.isInteger(old?.minLots) && old.minLots > 1
      && old.lotSize > 0 && current.lotSize === old.lotSize * old.minLots;
    const lotSize = keepPriorMultiLot ? old.lotSize : current.lotSize;
    const minLots = keepPriorMultiLot ? old.minLots : current.minLots;
    const listingPrice = current.listingPrice ?? old?.listingPrice ?? null;
    const currentPrice = current.currentPrice ?? old?.currentPrice ?? null;
    const priceUpdatedAt = current.currentPrice !== null && current.currentPrice !== undefined
      ? current.priceUpdatedAt || null
      : old?.priceUpdatedAt || null;
    const historyInput = { ...current, gmp, gmpUpdatedAt };
    return {
      ...old,
      ...current,
      allotmentDate: current.allotmentDate || old?.allotmentDate || '',
      lotSize,
      ...(minLots > 1 ? { minLots } : {}),
      gmp,
      gmpPct: computeGmpPct(gmp, upperPrice),
      gmpUpdatedAt,
      gmpSource,
      listingPrice,
      currentPrice,
      priceUpdatedAt,
      gmpHistory: mergeHistory(old, historyInput),
    };
  });

  const retained = previousIpos
    .filter(old => !currentIds.has(old.id) && isRetainableClosedIpo(old, todayIso))
    .map(old => {
      const normalizedGmp = old.gmp === undefined ? null : old.gmp;
      return {
        ...old,
        status: 'Closed',
        gmp: normalizedGmp,
        gmpPct: computeGmpPct(normalizedGmp, old.upperPrice),
        gmpHistory: normalizeHistory(old.gmpHistory).slice(-120),
      };
    })
    .sort((a, b) => String(b.listingDate || b.closeDate || '').localeCompare(String(a.listingDate || a.closeDate || '')))
    .slice(0, MAX_RETAINED_IPOS);

  return {
    meta: {
      lastUpdatedIso: checkedAt.toISOString(),
      lastUpdatedIst: formatIst(checkedAt),
      source: 'alphave',
      sourceUrl: SOURCE_URL,
      warnings: [],
    },
    ipos: [...ipos, ...retained],
  };
}

async function readHtmlBounded(response) {
  const contentLength = Number(response.headers?.get('content-length') || 0);
  if (contentLength > MAX_SOURCE_BYTES) throw new Error('Alphave response exceeded the size limit');
  if (!response.body?.getReader) {
    const html = await response.text();
    if (new TextEncoder().encode(html).byteLength > MAX_SOURCE_BYTES) {
      throw new Error('Alphave response exceeded the size limit');
    }
    return html;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_SOURCE_BYTES) {
        await reader.cancel();
        throw new Error('Alphave response exceeded the size limit');
      }
      chunks.push(value);
    }
  } catch (error) {
    try { await reader.cancel(); } catch { /* The stream may already be closed. */ }
    throw error;
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export async function refreshIpoData(env, fetchImpl = fetch, checkedAt = new Date()) {
  if (!env?.IPO_DATA || typeof env.IPO_DATA.get !== 'function' || typeof env.IPO_DATA.put !== 'function') {
    throw new Error('Missing Cloudflare KV binding IPO_DATA');
  }
  const response = await fetchImpl(SOURCE_URL, {
    headers: {
      'Accept': 'text/html,application/xhtml+xml',
      'User-Agent': 'IPODeskPersonalTracker/1.0 (+https://alphave.in/ipo/gmp)',
    },
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`Alphave returned HTTP ${response.status}`);
  const html = await readHtmlBounded(response);
  let parsed;
  try {
    parsed = parseAlphaveIpoHub(html, checkedAt);
  } catch {
    parsed = parseAlphaveIpoListing(html, checkedAt);
  }
  const previous = await env.IPO_DATA.get(SNAPSHOT_KEY);
  const snapshot = buildSnapshot(parsed, previous, checkedAt);
  await env.IPO_DATA.put(SNAPSHOT_KEY, JSON.stringify(snapshot), {
    expirationTtl: SNAPSHOT_TTL_SECONDS,
    metadata: { source: 'alphave', updatedAt: checkedAt.toISOString() },
  });
  return snapshot;
}

export default {
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(refreshIpoData(env));
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/health') {
      const snapshot = await env.IPO_DATA?.get(SNAPSHOT_KEY, 'json');
      return Response.json({ ok: true, lastUpdatedIso: snapshot?.meta?.lastUpdatedIso || null });
    }
    return new Response('Not found', { status: 404 });
  },
};
