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
