export const IPOMASTER_GMP_URL = 'https://ipomaster.net/ipo-gmp/';
export const THEIPOLIST_GMP_URL = 'https://theipolist.in/ipo-gmp';

const SOURCE_LABELS = {
  alphave: 'Alphave',
  ipomaster: 'IPOMaster',
  theipolist: 'TheIPOList',
};

export function normalizeIpoMatchKey(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/\b(limited|ltd|private|pvt|india|ipo)\b/g, '')
    .replace(/[^a-z0-9]+/g, '');
}

function stripHtmlCompact(html) {
  return String(html || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/(?:span|div|p|td|th|a)>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#8377;/g, '₹')
    .replace(/&minus;|&#8722;/gi, '-')
    .replace(/\u2212/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseSignedRupee(raw) {
  const clean = stripHtmlCompact(raw).replace(/,/g, '');
  if (!clean || /^(?:—|–|-+|n\/?a|tba|no\s*gmp)$/i.test(clean)) return null;
  const match = clean.match(/^([+-]?)\s*₹?\s*(\d+(?:\.\d+)?)(?:\s|$|%)/i);
  if (!match) return null;
  const value = Number(match[2]);
  if (!Number.isFinite(value)) return null;
  return match[1] === '-' ? (value === 0 ? 0 : -value) : value;
}

function parseRounded(value, decimals = 2) {
  const n = Number(value);
  return Number.isFinite(n) ? Number(n.toFixed(decimals)) : null;
}

export function parseIpoMasterGmp(html) {
  const raw = String(html || '');
  const tableMatch = raw.match(/<table\b[\s\S]*?<\/table>/i);
  if (!tableMatch) throw new Error('IPOMaster GMP table not found');
  const tbodyMatch = tableMatch[0].match(/<tbody\b[\s\S]*?<\/tbody>/i);
  const bodyHtml = tbodyMatch ? tbodyMatch[0] : tableMatch[0];
  const theadMatch = tableMatch[0].match(/<thead\b[\s\S]*?<\/thead>/i);
  const headerCells = theadMatch
    ? [...theadMatch[0].matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map(m => stripHtmlCompact(m[1]).toLowerCase())
    : [];
  const gmpColHeaderIdx = headerCells.findIndex(h => h === 'gmp' || /\bgmp\b/.test(h));
  // First column in each body row is <th scope="row">, so td index is headerIndex - 1 (default 0).
  const gmpTdIndex = gmpColHeaderIdx > 0 ? gmpColHeaderIdx - 1 : 0;

  const entries = [];
  const rows = bodyHtml.match(/<tr\b[\s\S]*?<\/tr>/gi) || [];
  for (const row of rows) {
    const linkMatch = row.match(/<a\b[^>]*>([\s\S]*?)<\/a>/i);
    const thMatch = row.match(/<th\b[^>]*>([\s\S]*?)<\/th>/i);
    const name = stripHtmlCompact(linkMatch ? linkMatch[1] : thMatch ? thMatch[1] : '');
    const matchKey = normalizeIpoMatchKey(name);
    if (!matchKey) continue;
    const tds = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(m => m[1]);
    if (tds.length <= gmpTdIndex) continue;
    const gmp = parseSignedRupee(tds[gmpTdIndex]);
    if (gmp === null) continue;
    entries.push({ source: 'ipomaster', matchKey, name, gmp: parseRounded(gmp) });
  }
  if (!entries.length) throw new Error('IPOMaster GMP table contained no usable rows');
  return entries;
}

export function parseTheIpoListGmp(html) {
  const raw = String(html || '');
  const tables = [...raw.matchAll(/<table\b[\s\S]*?<\/table>/gi)].map(m => m[0]);
  if (!tables.length) throw new Error('TheIPOList GMP tables not found');

  const entries = [];
  const seen = new Set();
  for (const table of tables) {
    const theadMatch = table.match(/<thead\b[\s\S]*?<\/thead>/i);
    const headers = theadMatch
      ? [...theadMatch[0].matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map(m => stripHtmlCompact(m[1]).toLowerCase())
      : [];
    const gmpHeaderIdx = headers.findIndex(h => h === 'gmp' || /\bgmp\b/.test(h));
    if (gmpHeaderIdx < 0) continue;
    const gmpTdIndex = gmpHeaderIdx - 1;
    if (gmpTdIndex < 0) continue;

    const tbodyMatch = table.match(/<tbody\b[\s\S]*?<\/tbody>/i);
    const rows = (tbodyMatch ? tbodyMatch[0] : table).match(/<tr\b[\s\S]*?<\/tr>/gi) || [];
    for (const row of rows) {
      const linkMatch = row.match(/<a\b[^>]*href="\/ipo-details\/([^"/?#]+)[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
      const anyLink = linkMatch || row.match(/<a\b[^>]*>([\s\S]*?)<\/a>/i);
      const name = stripHtmlCompact(linkMatch ? linkMatch[2] : anyLink ? anyLink[1] : '');
      const slug = linkMatch ? linkMatch[1] : '';
      const matchKey = normalizeIpoMatchKey(name || slug);
      if (!matchKey || seen.has(matchKey)) continue;
      const tds = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(m => m[1]);
      if (tds.length <= gmpTdIndex) continue;
      const gmp = parseSignedRupee(tds[gmpTdIndex]);
      if (gmp === null) continue;
      seen.add(matchKey);
      entries.push({ source: 'theipolist', matchKey, name, gmp: parseRounded(gmp) });
    }
  }
  if (!entries.length) throw new Error('TheIPOList GMP tables contained no usable rows');
  return entries;
}

export function computeMedian(values) {
  const sorted = values.filter(v => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  const raw = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Number(raw.toFixed(2));
}

export function buildGmpConsensus(observations, upperPrice) {
  const valid = Array.isArray(observations)
    ? observations.filter(obs => obs && typeof obs.source === 'string' && typeof obs.gmp === 'number' && Number.isFinite(obs.gmp))
    : [];
  if (!valid.length) {
    return {
      gmp: null,
      gmpSource: 'alphave-unavailable',
      gmpSources: [],
      gmpRange: null,
      gmpUpdatedAt: null,
    };
  }

  const values = valid.map(obs => obs.gmp);
  const median = computeMedian(values);
  const min = Number(Math.min(...values).toFixed(2));
  const max = Number(Math.max(...values).toFixed(2));
  const upper = Number(upperPrice);
  const spreadPct = valid.length >= 2 && Number.isFinite(upper) && upper > 0
    ? Number((((max - min) / upper) * 100).toFixed(2))
    : null;

  const timestamps = valid
    .map(obs => obs.updatedAt)
    .filter(value => typeof value === 'string' && Number.isFinite(Date.parse(value)))
    .sort((a, b) => Date.parse(a) - Date.parse(b));

  const gmpSource = valid.length >= 2
    ? `consensus-${valid.length}`
    : `${valid[0].source}-unofficial`;

  return {
    gmp: median,
    gmpSource,
    gmpSources: valid.map(obs => ({
      source: obs.source,
      label: SOURCE_LABELS[obs.source] || obs.source,
      gmp: Number(obs.gmp.toFixed(2)),
      ...(obs.updatedAt ? { updatedAt: obs.updatedAt } : {}),
    })),
    gmpRange: {
      min,
      max,
      count: valid.length,
      ...(spreadPct !== null ? { spreadPct } : {}),
    },
    gmpUpdatedAt: timestamps.at(-1) || null,
  };
}
