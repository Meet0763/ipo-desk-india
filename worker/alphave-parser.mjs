import { parseFragment } from 'parse5';

const MONTHS = new Map([
  ['jan', 0], ['feb', 1], ['mar', 2], ['apr', 3], ['may', 4], ['jun', 5],
  ['jul', 6], ['aug', 7], ['sep', 8], ['oct', 9], ['nov', 10], ['dec', 11],
]);

function descendants(node, predicate) {
  const found = [];
  const stack = [...(node.childNodes || [])].reverse();
  while (stack.length) {
    const current = stack.pop();
    if (predicate(current)) found.push(current);
    const children = current.childNodes || [];
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  return found;
}

function textContent(node) {
  const parts = [];
  const stack = [node];
  while (stack.length) {
    const current = stack.pop();
    if (current.nodeName === '#text') {
      parts.push(current.value || '');
      continue;
    }
    const children = current.childNodes || [];
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function attr(node, name) {
  return node ? (node.attrs || []).find(item => item.name === name)?.value || '' : '';
}

function slugify(value) {
  return String(value || '').toLowerCase().replace(/\b(limited|ltd|india|ipo)\b/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function parseNumber(text, { allowNegative = true } = {}) {
  const clean = String(text || '').replace(/,/g, '').trim();
  if (!clean || /^(?:—|–|-+|n\/?a|tba)$/i.test(clean)) return null;
  const match = clean.match(/([+-]?)\s*₹?\s*(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const value = Number(match[2]);
  if (!Number.isFinite(value)) return null;
  return allowNegative && match[1] === '-' ? -value : value;
}

function istDateParts(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  return Object.fromEntries(parts.map(part => [part.type, part.value]));
}

function dateIso(year, monthIndex, day) {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseDateToken(day, monthText, year) {
  const month = MONTHS.get(String(monthText).slice(0, 3).toLowerCase());
  if (month === undefined) return null;
  return { day: Number(day), month, year: year ? Number(year) : null };
}

function parseIssueDates(text, now) {
  const match = String(text || '').match(/(\d{1,2})\s+([A-Za-z]{3,})(?:\s+(\d{4}))?\s*[–—-]\s*(\d{1,2})\s+([A-Za-z]{3,})(?:\s+(\d{4}))?/);
  if (!match) return { openDate: '', closeDate: '', listingDate: '' };
  const nowParts = istDateParts(now);
  const nowYear = Number(nowParts.year);
  const startToken = parseDateToken(match[1], match[2], match[3], nowYear);
  const endToken = parseDateToken(match[4], match[5], match[6], startToken?.year || nowYear);
  if (!startToken || !endToken || !Number.isInteger(startToken.day) || !Number.isInteger(endToken.day)) {
    return { openDate: '', closeDate: '', listingDate: '' };
  }

  const startYear = startToken.year || [nowYear - 1, nowYear, nowYear + 1]
    .sort((a, b) => Math.abs(Date.UTC(a, startToken.month, startToken.day) - now.getTime())
      - Math.abs(Date.UTC(b, startToken.month, startToken.day) - now.getTime()))[0];
  let endYear = endToken.year || startYear;
  if (endYear === startYear && (endToken.month < startToken.month
    || (endToken.month === startToken.month && endToken.day < startToken.day))) endYear++;

  const openDate = dateIso(startYear, startToken.month, startToken.day);
  const closeDate = dateIso(endYear, endToken.month, endToken.day);
  const listingMatch = String(text || '').match(/\bLists\s+(\d{1,2})\s+([A-Za-z]{3,})(?:\s+(\d{4}))?/i);
  let listingDate = '';
  if (listingMatch) {
    const listing = parseDateToken(listingMatch[1], listingMatch[2], listingMatch[3], endYear);
    if (listing) {
      let listingYear = listing.year || endYear;
      if (!listingMatch[3] && dateIso(listingYear, listing.month, listing.day) <= closeDate) listingYear++;
      listingDate = dateIso(listingYear, listing.month, listing.day);
    }
  }

  return { openDate, closeDate, listingDate };
}

function parseIstTime(title, now) {
  const match = String(title || '').match(/\bas of\s+(\d{1,2}):(\d{2})\s*(AM|PM)\b/i);
  if (!match) return null;
  let hour = Number(match[1]) % 12;
  if (match[3].toUpperCase() === 'PM') hour += 12;
  const minute = Number(match[2]);
  const parts = istDateParts(now);
  let timestamp = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), hour - 5, minute - 30);
  if (timestamp > now.getTime()) {
    const localHour = Number(new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23',
    }).format(now));
    if (localHour < 6 && hour >= 18) timestamp -= 24 * 60 * 60 * 1000;
    else return null;
  }
  return new Date(timestamp).toISOString();
}

function byClass(cell, className) {
  return descendants(cell, node => (node.attrs || []).some(item => item.name === 'class'
    && item.value.split(/\s+/).includes(className)))[0] || null;
}

function parseRow(cells, columns, now) {
  const companyCell = cells[columns.company];
  const companyLink = descendants(companyCell, node => node.tagName === 'a')[0];
  const name = textContent(companyLink || companyCell).replace(/\b(Mainboard|SME)\b.*$/i, '').trim();
  const href = companyLink ? attr(companyLink, 'href') : '';
  const id = href.match(/\/ipo\/([^/?#]+)/i)?.[1] || slugify(name);
  if (!id || !name) return null;

  const companyText = textContent(companyCell);
  const board = /\bSME\b/i.test(companyText) ? 'SME' : 'Mainboard';
  const symbol = companyText.match(/\b(?:Mainboard|SME)\s+([A-Z0-9.-]{2,24})\b/i)?.[1] || '';
  const dates = parseIssueDates(textContent(cells[columns.dates]), now);
  const priceNumbers = textContent(cells[columns.price]).replace(/,/g, '').match(/\d+(?:\.\d+)?/g)?.map(Number) || [];
  const minimumText = textContent(cells[columns.minimum]);
  const issueText = textContent(cells[columns.issueSize]);
  const gmpCell = cells[columns.gmp];
  const gmpNode = byClass(gmpCell, 'ia-gmp');
  const gmpValueNode = byClass(gmpCell, 'ia-gmp-v');
  const subscriptionCell = cells[columns.subscription];
  const subscriptionNode = byClass(subscriptionCell, 'ia-sub');
  const subscriptionValueNode = byClass(subscriptionCell, 'ia-sub-x');
  const openDate = dates.openDate;
  const closeDate = dates.closeDate;
  const todayParts = istDateParts(now);
  const today = `${todayParts.year}-${todayParts.month}-${todayParts.day}`;
  const status = !openDate || !closeDate ? 'Upcoming'
    : today < openDate ? 'Upcoming'
      : today <= closeDate ? 'Open' : 'Closed';

  const multiLotMatch = minimumText.match(/([\d,]+)\s*sh(?:ares?)?\s*[·•]\s*(\d+)\s*lots?\b/i);
  const lotMatch = minimumText.match(/([\d,]+)\s*sh(?:ares?)?\s*(?:\/\s*lot)?/i);
  let lotSize = lotMatch ? Number(lotMatch[1].replace(/,/g, '')) : 0;
  let minLots = 1;
  if (multiLotMatch) {
    const totalMinShares = Number(multiLotMatch[1].replace(/,/g, ''));
    const parsedMinLots = Number(multiLotMatch[2]);
    if (Number.isInteger(parsedMinLots) && parsedMinLots > 0 && totalMinShares > 0 && totalMinShares % parsedMinLots === 0) {
      lotSize = totalMinShares / parsedMinLots;
      minLots = parsedMinLots;
    }
  }
  const issueSizeCr = parseNumber(issueText, { allowNegative: false });
  const totalSubscription = parseNumber(textContent(subscriptionValueNode || subscriptionCell), { allowNegative: false });
  const gmp = parseNumber(textContent(gmpValueNode || gmpCell));

  return {
    id,
    name: name.slice(0, 120),
    symbol: symbol.slice(0, 24),
    board,
    status,
    openDate,
    closeDate,
    allotmentDate: '',
    listingDate: dates.listingDate,
    lowerPrice: priceNumbers[0] || 0,
    upperPrice: priceNumbers[1] || priceNumbers[0] || 0,
    lotSize,
    ...(minLots > 1 ? { minLots } : {}),
    issueSizeCr: issueSizeCr ?? 0,
    subscription: {
      qib: null,
      nii: null,
      bNii: null,
      sNii: null,
      retail: null,
      total: totalSubscription,
    },
    gmp,
    gmpSource: gmp === null ? 'alphave-unavailable' : 'alphave-unofficial',
    gmpUpdatedAt: gmp === null ? null : parseIstTime(attr(gmpNode, 'title'), now),
    subscriptionUpdatedAt: totalSubscription === null ? null : parseIstTime(attr(subscriptionNode, 'title'), now),
    gmpHistory: [],
  };
}

export function parseAlphaveIpoListing(html, now = new Date()) {
  const raw = String(html || '');
  const tableStart = raw.search(/<table\b/i);
  if (tableStart < 0) throw new Error('IPO table not found');
  const openTagEnd = raw.indexOf('>', tableStart);
  const tableEnd = raw.toLowerCase().indexOf('</table>', openTagEnd + 1);
  if (openTagEnd < 0 || tableEnd < 0) throw new Error('IPO table not found');
  const fragment = parseFragment(raw.slice(tableStart, tableEnd + 8));
  const table = descendants(fragment, node => node.tagName === 'table')[0];
  if (!table) throw new Error('IPO table not found');

  const rows = descendants(table, node => node.tagName === 'tr');
  const header = rows[0];
  const headers = descendants(header, node => node.tagName === 'th' || node.tagName === 'td')
    .map(cell => textContent(cell).toLowerCase());
  const findColumn = pattern => headers.findIndex(value => pattern.test(value));
  const columns = {
    company: findColumn(/company|ipo\s*name/),
    dates: findColumn(/bidding|issue\s*dates/),
    price: findColumn(/price\s*band|price/),
    minimum: findColumn(/min\s*invest|lot/),
    issueSize: findColumn(/issue\s*size/),
    gmp: findColumn(/\bgmp\b|grey\s*market|premium/),
    subscription: findColumn(/subscription/),
  };
  if (Object.values(columns).some(index => index < 0)) throw new Error('IPO table headers are incomplete');

  const ipos = rows.slice(1).map(row => {
    const cells = descendants(row, node => node.tagName === 'td');
    if (cells.length <= Math.max(...Object.values(columns))) return null;
    return parseRow(cells, columns, now);
  }).filter(Boolean);
  if (!ipos.length) throw new Error('IPO table contained no usable IPO rows');
  return { source: 'alphave', ipos };
}

const MAX_LISTED_DAYS = 30;
const MAX_LISTED_ITEMS = 60;

function daysBetweenIso(fromIso, toIso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fromIso || '')) || !/^\d{4}-\d{2}-\d{2}$/.test(String(toIso || ''))) {
    return null;
  }
  return Math.floor((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
}

function normalizeIsoTimestamp(value, now) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const raw = value.trim();
  const normalized = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(raw) ? `${raw}Z` : raw;
  const ms = Date.parse(normalized);
  if (!Number.isFinite(ms) || ms > now.getTime()) return null;
  return new Date(ms).toISOString();
}

function finiteOrNull(value, { positiveOnly = false, decimals = null } = {}) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  if (positiveOnly && n <= 0) return null;
  return decimals === null ? n : Number(n.toFixed(decimals));
}

function extractMultiLotInfoById(html) {
  const map = new Map();
  const tableStart = html.search(/<table\b/i);
  if (tableStart < 0) return map;
  const tableEnd = html.toLowerCase().indexOf('</table>', tableStart);
  if (tableEnd < 0) return map;
  const tableHtml = html.slice(tableStart, tableEnd + 8);
  const rows = tableHtml.match(/<tr\b[\s\S]*?<\/tr>/gi) || [];
  for (const row of rows) {
    const idMatch = row.match(/href="\/ipo\/([^"/?#]+)"/i);
    if (!idMatch) continue;
    const multiMatch = row.match(/([\d,]+)\s*sh(?:ares?)?\s*(?:·|&middot;|&#183;|•)\s*(\d+)\s*lots?\b/i);
    if (!multiMatch) continue;
    const totalShares = Number(multiMatch[1].replace(/,/g, ''));
    const minLots = Number(multiMatch[2]);
    if (Number.isInteger(minLots) && minLots > 1 && totalShares > 0 && totalShares % minLots === 0) {
      map.set(idMatch[1], { lotSize: totalShares / minLots, minLots });
    }
  }
  return map;
}

function findJsonArrayEnd(text, startIdx) {
  const quotesIdx = text.indexOf('],"quotes":', startIdx);
  if (quotesIdx > startIdx) return quotesIdx + 1;

  let depth = 0;
  let inString = false;
  for (let i = startIdx; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
    } else if (ch === '[') {
      depth++;
    } else if (ch === ']') {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

function extractRscIpoPayload(html) {
  const marker = 'self.__next_f.push([1,"';
  let pos = 0;
  while ((pos = html.indexOf(marker, pos)) >= 0) {
    const endTag = html.indexOf('])</script>', pos);
    if (endTag < 0) break;
    const rawChunk = html.slice(pos + marker.length, endTag - 1);
    if (rawChunk.includes('listingPrice') && rawChunk.includes('\\"slug\\"')) {
      const unescaped = JSON.parse(`"${rawChunk}"`);
      const arrStart = unescaped.indexOf('[{"slug":');
      if (arrStart < 0) {
        pos = endTag + 1;
        continue;
      }
      const arrEnd = findJsonArrayEnd(unescaped, arrStart);
      if (arrEnd <= arrStart) throw new Error('Alphave IPO JSON array boundary not found');
      const items = JSON.parse(unescaped.slice(arrStart, arrEnd));
      if (!Array.isArray(items)) throw new Error('Alphave IPO JSON payload is not an array');
      const tail = unescaped.slice(arrEnd, arrEnd + 200);
      const quoteTime = tail.match(/"quotes"\s*:\s*\{\s*"at"\s*:\s*"([^"]+)"/)?.[1] || null;
      return { items, quoteTime };
    }
    pos = endTag + 1;
  }
  throw new Error('Alphave IPO hub JSON payload not found');
}

function mapHubIpo(item, multiLotMap, priceUpdatedAt, now) {
  if (!item || typeof item !== 'object') return null;
  const id = typeof item.slug === 'string' && item.slug.trim() ? item.slug.trim() : slugify(item.name);
  const name = typeof item.name === 'string' ? item.name.trim().slice(0, 120) : '';
  if (!id || !name) return null;

  const board = String(item.type || '').toLowerCase() === 'sme' ? 'SME' : 'Mainboard';
  const rawStatus = String(item.status || '').toLowerCase();
  const openDate = /^\d{4}-\d{2}-\d{2}$/.test(String(item.openDate || '')) ? item.openDate : '';
  const closeDate = /^\d{4}-\d{2}-\d{2}$/.test(String(item.closeDate || '')) ? item.closeDate : '';
  const listingDate = /^\d{4}-\d{2}-\d{2}$/.test(String(item.listingDate || '')) ? item.listingDate : '';
  const todayParts = istDateParts(now);
  const todayIso = `${todayParts.year}-${todayParts.month}-${todayParts.day}`;
  const status = rawStatus === 'listed' ? 'Closed'
    : openDate && openDate > todayIso ? 'Upcoming'
      : rawStatus === 'open' ? 'Open'
        : ['upcoming', 'announced', 'scheduled'].includes(rawStatus) ? 'Upcoming' : 'Closed';
  const lowerPrice = finiteOrNull(item.priceLow, { positiveOnly: true, decimals: 2 }) ?? 0;
  const upperPrice = finiteOrNull(item.priceHigh, { positiveOnly: true, decimals: 2 }) ?? lowerPrice;
  const issueSizeCr = finiteOrNull(item.issueSizeCr, { positiveOnly: true, decimals: 2 }) ?? 0;

  let lotSize = finiteOrNull(item.lotSize, { positiveOnly: true, decimals: 0 }) ?? 0;
  let minLots = 1;
  const multi = multiLotMap.get(id);
  if (multi) {
    lotSize = multi.lotSize;
    minLots = multi.minLots;
  }

  const sub = item.subscription && typeof item.subscription === 'object' ? item.subscription : {};
  const totalSub = finiteOrNull(sub.total, { decimals: 3 });
  const gmp = finiteOrNull(item.gmp, { decimals: 2 });
  const listingPrice = finiteOrNull(item.listingPrice, { positiveOnly: true, decimals: 2 });
  const currentPrice = finiteOrNull(item.currentPrice, { positiveOnly: true, decimals: 2 });

  return {
    id,
    name,
    symbol: typeof item.symbol === 'string' ? item.symbol.trim().slice(0, 24) : '',
    board,
    status,
    openDate,
    closeDate,
    allotmentDate: '',
    listingDate,
    lowerPrice,
    upperPrice,
    lotSize,
    ...(minLots > 1 ? { minLots } : {}),
    issueSizeCr,
    subscription: {
      qib: finiteOrNull(sub.qib, { decimals: 3 }),
      nii: finiteOrNull(sub.nii, { decimals: 3 }),
      bNii: finiteOrNull(sub.bNii, { decimals: 3 }),
      sNii: finiteOrNull(sub.sNii, { decimals: 3 }),
      retail: finiteOrNull(sub.retail, { decimals: 3 }),
      total: totalSub,
    },
    gmp,
    gmpSource: gmp === null ? 'alphave-unavailable' : 'alphave-unofficial',
    gmpUpdatedAt: gmp === null ? null : normalizeIsoTimestamp(item.gmpAsOf, now),
    subscriptionUpdatedAt: totalSub === null ? null : normalizeIsoTimestamp(sub.asOf, now),
    listingPrice,
    currentPrice,
    priceUpdatedAt: currentPrice === null ? null : priceUpdatedAt,
    gmpHistory: [],
  };
}

export function parseAlphaveIpoHub(html, now = new Date()) {
  const raw = String(html || '');
  const { items, quoteTime } = extractRscIpoPayload(raw);
  const multiLotMap = extractMultiLotInfoById(raw);
  const priceUpdatedAt = normalizeIsoTimestamp(quoteTime, now);
  const todayParts = istDateParts(now);
  const todayIso = `${todayParts.year}-${todayParts.month}-${todayParts.day}`;

  const active = [];
  const listed = [];
  const seen = new Set();

  for (const item of items) {
    const rawStatus = String(item?.status || '').toLowerCase();
    const hasConfirmedFutureOpen = /^\d{4}-\d{2}-\d{2}$/.test(String(item?.openDate || ''))
      && item.openDate > todayIso
      && rawStatus !== 'withdrawn'
      && rawStatus !== 'listed';
    const isKnownStatus = ['open', 'upcoming', 'announced', 'scheduled', 'closed', 'listed'].includes(rawStatus);
    if (!isKnownStatus && !hasConfirmedFutureOpen) continue;
    if (rawStatus === 'listed') {
      const age = daysBetweenIso(item?.listingDate, todayIso);
      if (age === null || age < 0 || age > MAX_LISTED_DAYS) continue;
    }
    const mapped = mapHubIpo(item, multiLotMap, priceUpdatedAt, now);
    if (!mapped || seen.has(mapped.id)) continue;
    seen.add(mapped.id);
    if (rawStatus === 'listed') listed.push(mapped);
    else active.push(mapped);
  }

  listed.sort((a, b) => String(b.listingDate || b.closeDate).localeCompare(String(a.listingDate || a.closeDate)));
  const ipos = [...active, ...listed.slice(0, MAX_LISTED_ITEMS)];
  if (!ipos.length) throw new Error('Alphave IPO hub contained no usable IPO rows');
  return { source: 'alphave', ipos };
}
