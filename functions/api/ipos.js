const SNAPSHOT_KEY = 'ipo_snapshot_v1';
const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, max-age=0',
  'X-Content-Type-Options': 'nosniff',
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: JSON_HEADERS });
}

function isValidSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return false;
  if (!snapshot.meta || typeof snapshot.meta !== 'object' || snapshot.meta.source !== 'alphave'
    || typeof snapshot.meta.lastUpdatedIso !== 'string' || !Number.isFinite(Date.parse(snapshot.meta.lastUpdatedIso))) return false;
  if (!Array.isArray(snapshot.ipos) || snapshot.ipos.length === 0) return false;
  return snapshot.ipos.every(ipo => ipo && typeof ipo === 'object' && !Array.isArray(ipo)
    && typeof ipo.id === 'string' && ipo.id.trim().length > 0
    && typeof ipo.name === 'string' && ipo.name.trim().length > 0
    && ['Open', 'Upcoming', 'Closed'].includes(ipo.status)
    && ['Mainboard', 'SME'].includes(ipo.board)
    && (ipo.gmp === null || (typeof ipo.gmp === 'number' && Number.isFinite(ipo.gmp)))
    && (ipo.listingPrice === undefined || ipo.listingPrice === null
      || (typeof ipo.listingPrice === 'number' && Number.isFinite(ipo.listingPrice)))
    && (ipo.currentPrice === undefined || ipo.currentPrice === null
      || (typeof ipo.currentPrice === 'number' && Number.isFinite(ipo.currentPrice)))
    && (ipo.gmpSources === undefined || Array.isArray(ipo.gmpSources))
    && Array.isArray(ipo.gmpHistory));
}

export async function onRequestGet({ env }) {
  if (!env?.IPO_DATA || typeof env.IPO_DATA.get !== 'function') {
    return jsonResponse({ error: 'Live IPO data binding is unavailable.' }, 503);
  }

  let snapshot;
  try {
    snapshot = await env.IPO_DATA.get(SNAPSHOT_KEY, 'json');
    if (typeof snapshot === 'string') snapshot = JSON.parse(snapshot);
  } catch {
    return jsonResponse({ error: 'Live IPO snapshot could not be read.' }, 503);
  }
  if (!snapshot) return jsonResponse({ error: 'Live IPO snapshot is not initialized yet.' }, 503);
  if (!isValidSnapshot(snapshot)) return jsonResponse({ error: 'Live IPO snapshot is invalid.' }, 503);
  return jsonResponse(snapshot);
}
