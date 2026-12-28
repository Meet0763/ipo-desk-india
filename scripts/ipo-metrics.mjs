export const STAGE_ORDER = ['Open', 'Upcoming', 'Pending', 'Listed'];
export const UPCOMING_WINDOW_DAYS = 7;

export const STAGE_META = {
  Open: { label: 'Open for Bidding', shortLabel: 'Open', css: 'open' },
  Upcoming: { label: 'Upcoming IPOs', shortLabel: 'Upcoming', css: 'upcoming' },
  Pending: { label: 'Allotment Pending', shortLabel: 'Pending', css: 'pending' },
  Listed: { label: 'Recently Listed (Past 30 Days)', shortLabel: 'Listed', css: 'listed' },
};

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function profitPerLot(gmp, lotSize, lots = 1) {
  if (gmp === null || gmp === undefined || gmp === '' || lotSize === null || lotSize === undefined || lotSize === '') return null;
  const premium = Number(gmp);
  const shares = Number(lotSize);
  const lotCount = Number(lots);
  if (!Number.isFinite(premium) || !Number.isFinite(shares) || shares <= 0
    || !Number.isInteger(lotCount) || lotCount <= 0) return null;
  return Number((premium * shares * lotCount).toFixed(2));
}

export function computeGmpPct(gmp, upperPrice, explicitPct = null) {
  if (gmp === null || gmp === undefined || gmp === '') return null;
  const premium = Number(gmp);
  if (!Number.isFinite(premium)) return null;
  if (explicitPct !== null && explicitPct !== undefined && explicitPct !== '') {
    const parsed = Number(explicitPct);
    if (Number.isFinite(parsed)) return parsed;
  }
  const upper = Number(upperPrice);
  if (!Number.isFinite(upper) || upper <= 0) return null;
  return Number(((premium / upper) * 100).toFixed(2));
}

export function computeReturnPct(price, basePrice) {
  if (price === null || price === undefined || price === '' || basePrice === null || basePrice === undefined || basePrice === '') {
    return null;
  }
  const current = Number(price);
  const base = Number(basePrice);
  if (!Number.isFinite(current) || !Number.isFinite(base) || base <= 0) return null;
  return Number((((current - base) / base) * 100).toFixed(2));
}

export function sparklinePoints(history, width = 88, height = 24) {
  if (!Array.isArray(history) || width <= 4 || height <= 4) return '';
  const values = history.map(point => Number(point?.gmp)).filter(Number.isFinite);
  if (!values.length) return '';
  const pad = 2;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min;
  return values.map((value, index) => {
    const x = values.length === 1 ? width / 2 : pad + index * (width - 2 * pad) / (values.length - 1);
    const y = range === 0 ? height / 2 : height - pad - ((value - min) / range) * (height - 2 * pad);
    return `${Number(x.toFixed(1))},${Number(y.toFixed(1))}`;
  }).join(' ');
}

export function getIstDate(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
}

export function formatShortDate(isoDate) {
  const match = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return 'TBA';
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  if (monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31) return 'TBA';
  return `${day} ${SHORT_MONTHS[monthIdx]}`;
}

export function addDaysIso(isoDate, days) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || ''))) return '';
  const ms = Date.parse(`${isoDate}T00:00:00Z`) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

export function isConfirmedNextWeek(ipo, todayIst = getIstDate(), daysAhead = UPCOMING_WINDOW_DAYS) {
  if (!ipo || deriveDisplayStage(ipo, todayIst) !== 'Upcoming') return false;
  const openDate = String(ipo.openDate || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(openDate)) return false;
  const maxDate = addDaysIso(todayIst, daysAhead);
  return openDate > todayIst && openDate <= maxDate;
}

export function deriveDisplayStage(ipo, todayIst = getIstDate()) {
  if (!ipo || typeof ipo !== 'object') return 'Pending';
  const openDate = /^\d{4}-\d{2}-\d{2}$/.test(String(ipo.openDate || '')) ? ipo.openDate : '';
  const closeDate = /^\d{4}-\d{2}-\d{2}$/.test(String(ipo.closeDate || '')) ? ipo.closeDate : '';
  const listingDate = /^\d{4}-\d{2}-\d{2}$/.test(String(ipo.listingDate || '')) ? ipo.listingDate : '';

  if (openDate && todayIst < openDate) return 'Upcoming';
  if (openDate && closeDate && todayIst >= openDate && todayIst <= closeDate) return 'Open';
  if (listingDate && todayIst >= listingDate) return 'Listed';
  if (closeDate && todayIst > closeDate) return 'Pending';

  if (ipo.status === 'Open') return 'Open';
  if (ipo.status === 'Upcoming') return 'Upcoming';
  return 'Pending';
}

export function countIposByStage(ipos, todayIst = getIstDate(), { showSme = true } = {}) {
  const counts = { Open: 0, Upcoming: 0, Pending: 0, Listed: 0, total: 0 };
  for (const ipo of Array.isArray(ipos) ? ipos : []) {
    if (!showSme && ipo.board === 'SME') continue;
    const stage = deriveDisplayStage(ipo, todayIst);
    counts[stage]++;
    counts.total++;
  }
  return counts;
}

export function filterIpos(ipos, { stageFilter = 'All', showSme = true, query = '', todayIst = getIstDate() } = {}) {
  const needle = String(query || '').trim().toLowerCase();
  return (Array.isArray(ipos) ? ipos : []).filter(ipo => {
    if (!showSme && ipo.board === 'SME') return false;
    const stage = deriveDisplayStage(ipo, todayIst);
    if (stageFilter !== 'All' && stage !== stageFilter) return false;
    if (needle) {
      const hay = `${ipo.name || ''} ${ipo.symbol || ''} ${ipo.board || ''}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
}

function numericOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function sortIposForStage(items, stage, sortBy = 'default') {
  const list = [...items];
  if (sortBy === 'gmpPct') {
    return list.sort((a, b) => {
      const av = computeGmpPct(a.gmp, a.upperPrice, a.gmpPct);
      const bv = computeGmpPct(b.gmp, b.upperPrice, b.gmpPct);
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      return bv - av;
    });
  }
  if (sortBy === 'subscription') {
    return list.sort((a, b) => {
      const av = numericOrNull(a.subscription?.total);
      const bv = numericOrNull(b.subscription?.total);
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      return bv - av;
    });
  }
  if (sortBy === 'issueSize') {
    return list.sort((a, b) => (numericOrNull(b.issueSizeCr) ?? -1) - (numericOrNull(a.issueSizeCr) ?? -1));
  }
  if (sortBy === 'profit') {
    return list.sort((a, b) => {
      const av = profitPerLot(a.gmp, a.lotSize);
      const bv = profitPerLot(b.gmp, b.lotSize);
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      return bv - av;
    });
  }
  if (sortBy === 'listingGain') {
    return list.sort((a, b) => {
      const av = computeReturnPct(a.listingPrice, a.upperPrice);
      const bv = computeReturnPct(b.listingPrice, b.upperPrice);
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      return bv - av;
    });
  }
  if (sortBy === 'currentReturn') {
    return list.sort((a, b) => {
      const av = computeReturnPct(a.currentPrice, a.upperPrice);
      const bv = computeReturnPct(b.currentPrice, b.upperPrice);
      if (av === null && bv === null) return 0;
      if (av === null) return 1;
      if (bv === null) return -1;
      return bv - av;
    });
  }
  if (stage === 'Listed') {
    return list.sort((a, b) => String(b.listingDate || b.closeDate || '').localeCompare(String(a.listingDate || a.closeDate || '')));
  }
  return list.sort((a, b) => String(a.closeDate || a.openDate || '').localeCompare(String(b.closeDate || b.openDate || '')));
}

export function groupIposByStage(ipos, { todayIst = getIstDate(), sortBy = 'default' } = {}) {
  const buckets = { Open: [], Upcoming: [], Pending: [], Listed: [] };
  for (const ipo of Array.isArray(ipos) ? ipos : []) {
    buckets[deriveDisplayStage(ipo, todayIst)].push(ipo);
  }
  return STAGE_ORDER
    .map(stage => ({
      stage,
      ...STAGE_META[stage],
      items: sortIposForStage(buckets[stage], stage, sortBy),
    }))
    .filter(group => group.items.length > 0);
}
