'use strict';

import {
  profitPerLot,
  sparklinePoints,
  computeGmpPct,
  computeReturnPct,
  deriveDisplayStage,
  countIposByStage,
  filterIpos,
  groupIposByStage,
  formatShortDate,
  addDaysIso,
  isConfirmedNextWeek,
  getIstDate,
  STAGE_META,
  UPCOMING_WINDOW_DAYS,
} from './scripts/ipo-metrics.mjs';

const INR = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const INR_PRECISE = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const NUM = new Intl.NumberFormat('en-IN');

const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}[m]));

const safeNum = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const INITIAL_PAGE = (() => {
  const hash = String(location.hash || '').replace(/^#/, '');
  return ['overview', 'upcoming', 'listed'].includes(hash) ? hash : 'overview';
})();

const state = {
  ipos: [],
  activeGmpSources: [],
  page: INITIAL_PAGE,
  stageFilter: INITIAL_PAGE === 'upcoming' ? 'Upcoming' : INITIAL_PAGE === 'listed' ? 'Listed' : 'All',
  showSme: true,
  query: '',
  sortBy: 'default',
  view: 'cards',
  selectedId: null,
};

const detailDialog = document.getElementById('detailDialog');
const detailPanel = document.getElementById('detailPanel');

function computeSebiCategories(boardMode, rawPrice, rawLot) {
  const upperPrice = safeNum(rawPrice, 0);
  const lotSize = Math.round(safeNum(rawLot, 0));
  if (upperPrice <= 0 || lotSize <= 0) return [];
  const lotCost = upperPrice * lotSize;

  if (boardMode === 'SME-1L') {
    const indLots = Math.max(4, Math.ceil(100000 / lotCost));
    const hniMinLots = Math.floor(200000 / lotCost) + 1;
    const bHniMinLots = Math.floor(1000000 / lotCost) + 1;
    return [
      { category: 'SME Retail (Min ~₹1L, 4 Lots)', lots: indLots, shares: indLots * lotSize, amount: indLots * lotCost, payment: 'UPI / ASBA', cutoff: 'No (SME)' },
      { category: 'SME Small HNI (Min > ₹2L)', lots: hniMinLots, shares: hniMinLots * lotSize, amount: hniMinLots * lotCost, payment: hniMinLots * lotCost <= 500000 ? 'UPI / ASBA' : 'Bank ASBA', cutoff: 'No' },
      { category: 'SME Big HNI (Min > ₹10L)', lots: bHniMinLots, shares: bHniMinLots * lotSize, amount: bHniMinLots * lotCost, payment: 'Bank ASBA', cutoff: 'No' },
    ];
  }

  if (boardMode === 'SME' || boardMode === 'SME-2L') {
    const indLots = Math.max(2, Math.ceil(200001 / lotCost));
    const hniMinLots = indLots + 1;
    const bHniMinLots = Math.floor(1000000 / lotCost) + 1;
    return [
      { category: 'SME Individual (Min 2 Lots > ₹2L)', lots: indLots, shares: indLots * lotSize, amount: indLots * lotCost, payment: indLots * lotCost <= 500000 ? 'UPI / ASBA' : 'Bank ASBA', cutoff: 'No (SME)' },
      { category: 'SME HNI / sNII (Min)', lots: hniMinLots, shares: hniMinLots * lotSize, amount: hniMinLots * lotCost, payment: hniMinLots * lotCost <= 500000 ? 'UPI / ASBA' : 'Bank ASBA', cutoff: 'No' },
      { category: 'SME Big HNI (Min > ₹10L)', lots: bHniMinLots, shares: bHniMinLots * lotSize, amount: bHniMinLots * lotCost, payment: 'Bank ASBA', cutoff: 'No' },
    ];
  }

  const retailMaxLots = Math.max(1, Math.floor(200000 / lotCost));
  const sNiiMinLots = retailMaxLots + 1;
  const sNiiMaxLots = Math.floor(1000000 / lotCost);
  const bNiiMinLots = sNiiMaxLots + 1;

  return [
    { category: 'Retail (Min)', lots: 1, shares: lotSize, amount: lotCost, payment: 'UPI / ASBA', cutoff: 'Yes' },
    { category: 'Retail (Max ≤ ₹2L)', lots: retailMaxLots, shares: retailMaxLots * lotSize, amount: retailMaxLots * lotCost, payment: 'UPI / ASBA', cutoff: 'Yes' },
    { category: 'Small HNI / sNII (Min)', lots: sNiiMinLots, shares: sNiiMinLots * lotSize, amount: sNiiMinLots * lotCost, payment: sNiiMinLots * lotCost <= 500000 ? 'UPI (≤₹5L) / ASBA' : 'Bank ASBA', cutoff: 'No' },
    { category: 'Small HNI / sNII (Max)', lots: sNiiMaxLots, shares: sNiiMaxLots * lotSize, amount: sNiiMaxLots * lotCost, payment: 'Bank ASBA', cutoff: 'No' },
    { category: 'Big HNI / bNII (Min > ₹10L)', lots: bNiiMinLots, shares: bNiiMinLots * lotSize, amount: bNiiMinLots * lotCost, payment: 'Bank ASBA', cutoff: 'No' },
  ];
}

function renderCategoryTable(rows) {
  if (!rows.length) return '<p class="sub-text">Price band or lot size not announced yet.</p>';
  return `
    <table>
      <thead>
        <tr>
          <th>Category</th>
          <th>Lots</th>
          <th>Shares</th>
          <th>Capital (Upper Band)</th>
          <th>Payment</th>
          <th>Cut-off</th>
        </tr>
      </thead>
      <tbody>
        ${rows.map(r => `
          <tr>
            <td><strong>${esc(r.category)}</strong></td>
            <td>${NUM.format(r.lots)}</td>
            <td>${NUM.format(r.shares)}</td>
            <td>${INR.format(r.amount)}</td>
            <td>${esc(r.payment)}</td>
            <td>${esc(r.cutoff)}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function renderGmpChartSvg(rawHistory) {
  const history = Array.isArray(rawHistory)
    ? rawHistory.filter(h => h && typeof h.date === 'string' && Number.isFinite(Number(h.gmp)))
    : [];

  if (!history.length) {
    return '<p class="sub-text">No GMP observations recorded yet.</p>';
  }

  const w = 440;
  const h = 190;
  const padL = 44;
  const padR = 20;
  const padT = 22;
  const padB = 30;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const vals = history.map(pt => safeNum(pt.gmp, 0));
  const minVal = Math.min(0, ...vals);
  const maxVal = Math.max(...vals, minVal + 1);
  const range = maxVal - minVal || 1;

  const coords = history.map((pt, idx) => {
    const x = history.length === 1
      ? padL + plotW / 2
      : padL + (idx / (history.length - 1)) * plotW;
    const y = padT + plotH - ((safeNum(pt.gmp, 0) - minVal) / range) * plotH;
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), date: pt.date.slice(5), gmp: safeNum(pt.gmp, 0) };
  });

  const yTicks = [0, 0.5, 1].map(frac => {
    const val = minVal + range * frac;
    const y = Number((padT + plotH - frac * plotH).toFixed(1));
    return { y, label: `₹${Math.round(val)}` };
  });

  const linePoints = coords.map(c => `${c.x},${c.y}`).join(' ');
  const baseY = Number((padT + plotH).toFixed(1));
  const areaPoints = coords.length > 1
    ? `${coords[0].x},${baseY} ${linePoints} ${coords[coords.length - 1].x},${baseY}`
    : '';

  const labelStep = Math.max(1, Math.ceil(coords.length / 6));

  return `
    <svg class="chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Reported GMP observations">
      ${yTicks.map(t => `
        <line class="chart-grid" x1="${padL}" y1="${t.y}" x2="${w - padR}" y2="${t.y}" />
        <text class="chart-axis-text" x="${padL - 8}" y="${t.y + 4}" text-anchor="end">${esc(t.label)}</text>
      `).join('')}

      ${areaPoints ? `<polygon class="chart-area" points="${areaPoints}" />` : ''}
      ${coords.length > 1 ? `<polyline class="chart-line" points="${linePoints}" />` : ''}

      ${coords.map((c, idx) => `
        <g>
          <circle class="chart-dot" cx="${c.x}" cy="${c.y}" r="4.5">
            <title>${esc(c.date)}: ₹${c.gmp}</title>
          </circle>
          <text class="chart-value-label" x="${c.x}" y="${Math.max(12, c.y - 9)}" text-anchor="middle">₹${c.gmp}</text>
          ${(idx % labelStep === 0 || idx === coords.length - 1)
            ? `<text class="chart-axis-text" x="${c.x}" y="${h - 8}" text-anchor="middle">${esc(c.date)}</text>`
            : ''}
        </g>
      `).join('')}
    </svg>
  `;
}

function showBanner(type, message, { showReloadAuth = false } = {}) {
  const banner = document.getElementById('statusBanner');
  banner.className = `banner ${type}`;
  banner.hidden = false;
  banner.textContent = '';

  const span = document.createElement('span');
  span.textContent = message;
  banner.appendChild(span);

  if (showReloadAuth) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn auth-btn';
    btn.textContent = 'Sign In Again';
    btn.addEventListener('click', () => window.location.reload());
    banner.appendChild(btn);
  }
}

function clearBanner() {
  const banner = document.getElementById('statusBanner');
  banner.hidden = true;
  banner.textContent = '';
}

function formatSourceTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit',
  }).format(date) + ' IST';
}

function formatGmpValue(gmpVal) {
  if (gmpVal === null) return 'N/A';
  return Number.isInteger(gmpVal) ? `₹${gmpVal}` : `₹${gmpVal.toFixed(2)}`;
}

function formatPct(gmpPct) {
  if (gmpPct === null) return '';
  return `${gmpPct > 0 ? '+' : ''}${gmpPct.toFixed(2)}%`;
}

function gmpToneClass(val) {
  if (val === null) return 'muted-val';
  if (val > 0) return 'pos';
  if (val < 0) return 'neg';
  return 'flat';
}

function formatIssueSize(issueSizeCr) {
  return issueSizeCr > 0 ? `₹${issueSizeCr >= 100 ? Math.round(issueSizeCr) : issueSizeCr.toFixed(1)} Cr` : 'TBA';
}

function formatPriceBand(lowerPrice, upperPrice) {
  if (upperPrice <= 0) return 'TBA';
  if (lowerPrice > 0 && lowerPrice !== upperPrice) return `₹${lowerPrice}–${upperPrice}`;
  return `₹${upperPrice}`;
}

function formatSub(totalSub) {
  if (totalSub === null) return '—';
  return `${totalSub >= 100 ? totalSub.toFixed(1) : totalSub.toFixed(2)}x`;
}

function renderSparklineSvg(history, name, latestGmp) {
  const points = sparklinePoints(history, 96, 26);
  if (!points) return '<span class="sparkline-empty">No history yet</span>';
  const negClass = latestGmp !== null && latestGmp < 0 ? ' neg' : '';
  return `<svg class="sparkline${negClass}" viewBox="0 0 96 26" role="img" aria-label="Reported GMP observations for ${esc(name)}"><polyline points="${points}" /></svg>`;
}

function formatConsensusMeta(ipo) {
  const range = ipo?.gmpRange;
  if (!range || !Number.isFinite(Number(range.count)) || range.count < 2) return null;
  const min = safeNum(range.min, 0);
  const max = safeNum(range.max, 0);
  const spreadPct = Number.isFinite(Number(range.spreadPct)) ? safeNum(range.spreadPct, 0) : 0;
  const isWide = spreadPct >= 3.5 && (max - min) >= 3;
  const rangeText = min === max
    ? `${formatGmpValue(min)} agreed`
    : `${formatGmpValue(min)}–${formatGmpValue(max)}`;
  return {
    count: range.count,
    text: `${range.count} src · ${rangeText}`,
    isWide,
  };
}

function renderSpreadChip(consensus) {
  return consensus?.isWide ? '<span class="spread-chip" title="Sources disagree noticeably">Wide spread</span>' : '';
}

function renderGmpSourcesSection(ipo, upperPrice, medianGmp) {
  const sources = Array.isArray(ipo?.gmpSources) ? ipo.gmpSources.filter(s => s && Number.isFinite(Number(s.gmp))) : [];
  if (!sources.length) return '';
  const consensus = formatConsensusMeta(ipo);
  return `
    <h3 class="section-title">GMP Across Sources${consensus ? ` <span class="hint">(${esc(consensus.text)})</span>` : ''}${renderSpreadChip(consensus)}</h3>
    <div class="source-grid">
      ${sources.map(src => {
        const val = safeNum(src.gmp, 0);
        const pct = computeGmpPct(val, upperPrice);
        const delta = medianGmp !== null ? Number((val - medianGmp).toFixed(2)) : null;
        const deltaText = delta === null ? ''
          : delta === 0 ? 'At median'
            : `${delta > 0 ? '+' : '−'}₹${Math.abs(delta)} vs med`;
        return `
          <div class="source-card">
            <div class="source-card-name">${esc(src.label || src.source)}</div>
            <div class="source-card-val ${gmpToneClass(val)}">
              ${esc(formatGmpValue(val))}${pct !== null ? ` <small>(${esc(formatPct(pct))})</small>` : ''}
              ${deltaText ? `<span class="source-card-delta">${esc(deltaText)}</span>` : ''}
            </div>
          </div>`;
      }).join('')}
    </div>`;
}

function enrichIpo(ipo, todayIst) {
  const lowerPrice = safeNum(ipo.lowerPrice, 0);
  const upperPrice = safeNum(ipo.upperPrice, 0);
  const lotSize = Math.round(safeNum(ipo.lotSize, 0));
  const rawMinLots = Number(ipo.minLots);
  const minLots = Number.isInteger(rawMinLots) && rawMinLots > 1 ? rawMinLots : 1;
  const issueSizeCr = safeNum(ipo.issueSizeCr, 0);
  const hasGmp = ipo.gmp !== null && ipo.gmp !== undefined && Number.isFinite(Number(ipo.gmp));
  const gmpVal = hasGmp ? safeNum(ipo.gmp, 0) : null;
  const gmpPct = hasGmp ? computeGmpPct(gmpVal, upperPrice, ipo.gmpPct) : null;
  const consensus = hasGmp ? formatConsensusMeta(ipo) : null;
  const estList = hasGmp && upperPrice > 0 ? INR_PRECISE.format(upperPrice + gmpVal) : '—';
  const listingPrice = ipo.listingPrice !== null && ipo.listingPrice !== undefined && Number.isFinite(Number(ipo.listingPrice)) && Number(ipo.listingPrice) > 0
    ? safeNum(ipo.listingPrice, null) : null;
  const currentPrice = ipo.currentPrice !== null && ipo.currentPrice !== undefined && Number.isFinite(Number(ipo.currentPrice)) && Number(ipo.currentPrice) > 0
    ? safeNum(ipo.currentPrice, null) : null;
  const listingGainPct = computeReturnPct(listingPrice, upperPrice);
  const currentReturnPct = computeReturnPct(currentPrice, upperPrice);
  const sinceListingPct = computeReturnPct(currentPrice, listingPrice);
  const totalSub = ipo.subscription?.total === null || ipo.subscription?.total === undefined
    ? null : safeNum(ipo.subscription.total, null);
  const lotProfit = hasGmp ? profitPerLot(gmpVal, lotSize, 1) : null;
  const minAppProfit = hasGmp ? profitPerLot(gmpVal, lotSize, minLots) : null;
  const stage = deriveDisplayStage(ipo, todayIst);
  const stageMeta = STAGE_META[stage];
  const sourceTime = formatSourceTime(ipo.gmpUpdatedAt);
  const priceTime = formatSourceTime(ipo.priceUpdatedAt);
  const obsCount = Array.isArray(ipo.gmpHistory)
    ? ipo.gmpHistory.filter(h => h && Number.isFinite(Number(h.gmp))).length
    : 0;
  return {
    ipo,
    lowerPrice,
    upperPrice,
    lotSize,
    minLots,
    issueSizeCr,
    hasGmp,
    gmpVal,
    gmpPct,
    consensus,
    estList,
    listingPrice,
    currentPrice,
    listingGainPct,
    currentReturnPct,
    sinceListingPct,
    totalSub,
    lotProfit,
    minAppProfit,
    stage,
    stageMeta,
    sourceTime,
    priceTime,
    obsCount,
  };
}

function renderListedCard(row) {
  const { ipo, upperPrice, gmpVal, gmpPct, consensus, listingPrice, currentPrice, listingGainPct, currentReturnPct, sinceListingPct, totalSub, stageMeta, priceTime, obsCount } = row;
  const isSme = ipo.board === 'SME';
  const badgeVal = currentPrice !== null ? currentPrice : listingPrice;
  const badgePct = currentReturnPct !== null ? currentReturnPct : listingGainPct;
  const badgeClass = gmpToneClass(badgePct);
  const listClass = gmpToneClass(listingGainPct);
  const curClass = gmpToneClass(currentReturnPct);
  const gmpClass = gmpToneClass(gmpVal);
  const sinceClass = gmpToneClass(sinceListingPct);
  const trendSub = [
    consensus ? consensus.text : '',
    obsCount > 0 ? `${obsCount} obs` : '',
    priceTime ? `Quote ${priceTime}` : '',
  ].filter(Boolean).join(' · ');

  return `
    <article class="card ${state.selectedId === ipo.id ? 'selected' : ''}" data-ipo-id="${esc(ipo.id)}" tabindex="0" role="button" aria-label="View details for ${esc(ipo.name)}">
      <div class="card-top">
        <div class="card-heading">
          <div class="ipo-title-row">
            <span class="status-dot ${stageMeta.css}" title="${esc(stageMeta.label)}"></span>
            <h3 class="ipo-name">${esc(ipo.name)}</h3>
          </div>
          <div class="card-sub">
            <span class="tag ${isSme ? 'sme' : 'board'}">${esc(ipo.board)}</span>
            ${ipo.symbol ? `<span>${esc(ipo.symbol)}</span>` : ''}
          </div>
        </div>
        <div class="gmp-badge ${badgeClass}">
          ${badgeVal !== null ? esc(INR_PRECISE.format(badgeVal)) : '—'}
          ${badgePct !== null ? `<small>${esc(formatPct(badgePct))} vs issue</small>` : ''}
        </div>
      </div>

      <div class="card-metrics">
        <div class="kv"><span class="kv-k">Issue Price</span><span class="kv-v">${upperPrice > 0 ? esc(INR.format(upperPrice)) : 'TBA'}</span></div>
        <div class="kv"><span class="kv-k">Last Apply</span><span class="kv-v">${esc(formatShortDate(ipo.closeDate))}</span></div>
        <div class="kv"><span class="kv-k">Final GMP</span><span class="kv-v ${gmpClass}">${esc(formatGmpValue(gmpVal))}${gmpPct !== null ? ` <span class="inline-pct">(${esc(formatPct(gmpPct))})</span>` : ''}</span></div>
        <div class="kv"><span class="kv-k">Total Sub</span><span class="kv-v">${totalSub === null ? '—' : esc(formatSub(totalSub))}</span></div>
        <div class="kv"><span class="kv-k">Listing Price</span><span class="kv-v ${listClass}">${listingPrice === null ? '—' : esc(INR_PRECISE.format(listingPrice))}${listingGainPct !== null ? ` <span class="inline-pct">(${esc(formatPct(listingGainPct))})</span>` : ''}</span></div>
        <div class="kv"><span class="kv-k">Current Price</span><span class="kv-v ${curClass}">${currentPrice === null ? '—' : esc(INR_PRECISE.format(currentPrice))}${currentReturnPct !== null ? ` <span class="inline-pct">(${esc(formatPct(currentReturnPct))})</span>` : ''}</span></div>
      </div>

      <div class="card-dates">
        <span>Listed: ${esc(formatShortDate(ipo.listingDate))}</span>
        ${sinceListingPct !== null ? `<span class="${sinceClass}">Since list: ${esc(formatPct(sinceListingPct))}</span>` : ''}
      </div>

      <div class="card-trend">
        <div class="trend-meta">
          <span class="metric-label">${consensus ? 'GMP consensus' : obsCount > 0 ? 'GMP trend' : 'Price snapshot'}${renderSpreadChip(consensus)}</span>
          ${trendSub ? `<span class="source-time">${esc(trendSub)}</span>` : ''}
        </div>
        ${obsCount > 0 ? renderSparklineSvg(ipo.gmpHistory, ipo.name, gmpVal) : '<span class="sparkline-empty">Archived</span>'}
      </div>
    </article>`;
}

function renderCard(row) {
  if (row.stage === 'Listed') return renderListedCard(row);
  const { ipo, lowerPrice, upperPrice, lotSize, minLots, issueSizeCr, gmpVal, gmpPct, consensus, estList, totalSub, minAppProfit, stage, stageMeta, sourceTime, obsCount } = row;
  const gmpClass = gmpToneClass(gmpVal);
  const profitClass = minAppProfit === null ? 'muted-val' : minAppProfit < 0 ? 'neg' : minAppProfit > 0 ? 'pos' : '';
  const profitLabel = minLots > 1 ? `Profit (${minLots}L min)` : 'Profit / Lot';
  const isSme = ipo.board === 'SME';
  const bidWindow = `${formatShortDate(ipo.openDate)} – ${formatShortDate(ipo.closeDate)}`;
  const milestone = stage === 'Pending' && ipo.allotmentDate
    ? `Allot: ${formatShortDate(ipo.allotmentDate)}`
    : ipo.listingDate
      ? `Lists: ${formatShortDate(ipo.listingDate)}`
      : '';
  const trendSub = [
    consensus ? consensus.text : '',
    obsCount > 0 ? `${obsCount} obs` : '',
    sourceTime || '',
  ].filter(Boolean).join(' · ');

  return `
    <article class="card ${state.selectedId === ipo.id ? 'selected' : ''}" data-ipo-id="${esc(ipo.id)}" tabindex="0" role="button" aria-label="View details for ${esc(ipo.name)}">
      <div class="card-top">
        <div class="card-heading">
          <div class="ipo-title-row">
            <span class="status-dot ${stageMeta.css}" title="${esc(stageMeta.label)}"></span>
            <h3 class="ipo-name">${esc(ipo.name)}</h3>
          </div>
          <div class="card-sub">
            <span class="tag ${isSme ? 'sme' : 'board'}">${esc(ipo.board)}</span>
            ${ipo.symbol ? `<span>${esc(ipo.symbol)}</span>` : ''}
          </div>
        </div>
        <div class="gmp-badge ${gmpClass}">
          ${esc(formatGmpValue(gmpVal))}
          ${gmpPct !== null ? `<small>${esc(formatPct(gmpPct))}</small>` : ''}
        </div>
      </div>

      <div class="card-metrics">
        <div class="kv"><span class="kv-k">Price</span><span class="kv-v">${esc(formatPriceBand(lowerPrice, upperPrice))}</span></div>
        <div class="kv"><span class="kv-k">Issue Size</span><span class="kv-v">${esc(formatIssueSize(issueSizeCr))}</span></div>
        <div class="kv"><span class="kv-k">Lot Size</span><span class="kv-v">${lotSize > 0 ? `${NUM.format(lotSize)} sh` : 'TBA'}</span></div>
        <div class="kv"><span class="kv-k">Total Sub</span><span class="kv-v">${totalSub === null ? '—' : esc(formatSub(totalSub))}</span></div>
        <div class="kv"><span class="kv-k">Est. Listing</span><span class="kv-v">${esc(estList)}</span></div>
        <div class="kv"><span class="kv-k">${esc(profitLabel)}</span><span class="kv-v ${profitClass}">${minAppProfit === null ? '—' : esc(INR.format(minAppProfit))}</span></div>
      </div>

      <div class="card-dates">
        <span>Bid: ${esc(bidWindow)}</span>
        ${milestone ? `<span>${esc(milestone)}</span>` : ''}
      </div>

      <div class="card-trend">
        <div class="trend-meta">
          <span class="metric-label">${consensus ? 'GMP consensus' : 'GMP trend'}${renderSpreadChip(consensus)}</span>
          ${trendSub ? `<span class="source-time">${esc(trendSub)}</span>` : ''}
        </div>
        ${renderSparklineSvg(ipo.gmpHistory, ipo.name, gmpVal)}
      </div>
    </article>`;
}

function renderListedTable(rows) {
  return `
    <div class="table-card">
      <div class="table-wrap">
        <table class="ipo-table">
          <thead>
            <tr>
              <th>IPO</th>
              <th>Board</th>
              <th>Issue</th>
              <th>Last Apply</th>
              <th>Final GMP</th>
              <th>Listing Price</th>
              <th>Current Price</th>
              <th>Since List</th>
              <th>Sub</th>
              <th>Listed On</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map(row => {
              const { ipo, upperPrice, gmpVal, gmpPct, listingPrice, currentPrice, listingGainPct, currentReturnPct, sinceListingPct, totalSub } = row;
              const isSme = ipo.board === 'SME';
              return `
                <tr class="${state.selectedId === ipo.id ? 'selected' : ''}" data-ipo-id="${esc(ipo.id)}" tabindex="0" role="button" aria-label="View details for ${esc(ipo.name)}">
                  <td>
                    <span class="table-name">${esc(ipo.name)}</span>
                    ${ipo.symbol ? `<span class="table-sub">${esc(ipo.symbol)}</span>` : ''}
                  </td>
                  <td><span class="tag ${isSme ? 'sme' : 'board'}">${esc(ipo.board)}</span></td>
                  <td>${upperPrice > 0 ? esc(INR.format(upperPrice)) : '—'}</td>
                  <td>${esc(formatShortDate(ipo.closeDate))}</td>
                  <td class="${gmpToneClass(gmpVal)}">
                    <strong>${esc(formatGmpValue(gmpVal))}</strong>
                    ${gmpPct !== null ? `<span class="table-sub">${esc(formatPct(gmpPct))}</span>` : ''}
                    ${row.consensus ? `<span class="table-sub">${esc(row.consensus.text)}${renderSpreadChip(row.consensus)}</span>` : ''}
                  </td>
                  <td class="${gmpToneClass(listingGainPct)}">
                    <strong>${listingPrice === null ? '—' : esc(INR_PRECISE.format(listingPrice))}</strong>
                    ${listingGainPct !== null ? `<span class="table-sub">${esc(formatPct(listingGainPct))} vs issue</span>` : ''}
                  </td>
                  <td class="${gmpToneClass(currentReturnPct)}">
                    <strong>${currentPrice === null ? '—' : esc(INR_PRECISE.format(currentPrice))}</strong>
                    ${currentReturnPct !== null ? `<span class="table-sub">${esc(formatPct(currentReturnPct))} vs issue</span>` : ''}
                  </td>
                  <td class="${gmpToneClass(sinceListingPct)}">${sinceListingPct === null ? '—' : esc(formatPct(sinceListingPct))}</td>
                  <td>${totalSub === null ? '—' : esc(formatSub(totalSub))}</td>
                  <td>${esc(formatShortDate(ipo.listingDate))}</td>
                </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>`;
}

function renderTable(rows, stage) {
  if (stage === 'Listed') return renderListedTable(rows);
  return `
    <div class="table-card">
      <div class="table-wrap">
        <table class="ipo-table">
          <thead>
            <tr>
              <th>IPO</th>
              <th>Board</th>
              <th>Price</th>
              <th>Issue Size</th>
              <th>Lot</th>
              <th>GMP (Unofficial)</th>
              <th>Sub</th>
              <th>Est. Listing</th>
              <th>Profit / Lot</th>
              <th>Dates</th>
              <th>Trend</th>
            </tr>
          </thead>
          <tbody>
            ${rows.map(row => {
              const { ipo, lowerPrice, upperPrice, lotSize, minLots, issueSizeCr, gmpVal, gmpPct, estList, totalSub, minAppProfit, sourceTime } = row;
              const gmpClass = gmpToneClass(gmpVal);
              const profitClass = minAppProfit === null ? 'muted-val' : minAppProfit < 0 ? 'neg' : minAppProfit > 0 ? 'pos' : '';
              const isSme = ipo.board === 'SME';
              return `
                <tr class="${state.selectedId === ipo.id ? 'selected' : ''}" data-ipo-id="${esc(ipo.id)}" tabindex="0" role="button" aria-label="View details for ${esc(ipo.name)}">
                  <td>
                    <span class="table-name">${esc(ipo.name)}</span>
                    <span class="table-sub">${ipo.symbol ? esc(ipo.symbol) : esc(formatShortDate(ipo.listingDate))}</span>
                  </td>
                  <td><span class="tag ${isSme ? 'sme' : 'board'}">${esc(ipo.board)}</span></td>
                  <td>${esc(formatPriceBand(lowerPrice, upperPrice))}</td>
                  <td>${esc(formatIssueSize(issueSizeCr))}</td>
                  <td>${lotSize > 0 ? `${NUM.format(lotSize)}${minLots > 1 ? `<span class="table-sub">min ${minLots} lots</span>` : ''}` : '—'}</td>
                  <td class="${gmpClass}">
                    <strong>${esc(formatGmpValue(gmpVal))}</strong>${gmpPct !== null ? ` <small>(${esc(formatPct(gmpPct))})</small>` : ''}
                    ${row.consensus ? `<span class="source-time">${esc(row.consensus.text)}${renderSpreadChip(row.consensus)}</span>` : sourceTime ? `<span class="source-time">${esc(sourceTime)}</span>` : ''}
                  </td>
                  <td>${totalSub === null ? '—' : esc(formatSub(totalSub))}</td>
                  <td>${esc(estList)}</td>
                  <td class="${profitClass}">${minAppProfit === null ? '—' : `${esc(INR.format(minAppProfit))}${minLots > 1 ? `<span class="table-sub">min ${minLots}L</span>` : ''}`}</td>
                  <td>
                    <span>${esc(formatShortDate(ipo.openDate))} – ${esc(formatShortDate(ipo.closeDate))}</span>
                    ${ipo.listingDate ? `<span class="table-sub">Lists ${esc(formatShortDate(ipo.listingDate))}</span>` : ''}
                  </td>
                  <td>${renderSparklineSvg(ipo.gmpHistory, ipo.name, gmpVal)}</td>
                </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>`;
}

function setPage(page, { updateHash = true } = {}) {
  const normalized = ['overview', 'upcoming', 'listed'].includes(page) ? page : 'overview';
  state.page = normalized;
  state.stageFilter = normalized === 'upcoming' ? 'Upcoming' : normalized === 'listed' ? 'Listed' : 'All';
  if (updateHash) {
    const targetHash = normalized === 'overview' ? '' : `#${normalized}`;
    if (location.hash !== targetHash) {
      history.replaceState(null, '', targetHash || location.pathname + location.search);
    }
  }
  renderDashboard();
}

function updateSummary(todayIst) {
  const counts = countIposByStage(state.ipos, todayIst, { showSme: state.showSme });
  const upcomingWeekCount = state.ipos.filter(ipo =>
    (state.showSme || ipo.board !== 'SME') && isConfirmedNextWeek(ipo, todayIst, UPCOMING_WINDOW_DAYS)
  ).length;
  document.getElementById('kpiOpen').textContent = String(counts.Open);
  document.getElementById('kpiUpcoming').textContent = String(upcomingWeekCount);
  document.getElementById('kpiPending').textContent = String(counts.Pending);
  document.getElementById('kpiListed').textContent = String(counts.Listed);
  document.getElementById('tabUpcomingCount').textContent = String(upcomingWeekCount);
  document.getElementById('tabListedCount').textContent = String(counts.Listed);

  document.querySelectorAll('.page-tab[data-page]').forEach(tab => {
    const isActive = state.page === tab.dataset.page;
    tab.classList.toggle('active', isActive);
    if (isActive) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  });

  const heroTitle = document.getElementById('heroTitle');
  const heroSummary = document.getElementById('heroSummary');
  const scope = state.showSme ? 'Mainboard & SME' : 'Mainboard';
  const windowStart = formatShortDate(addDaysIso(todayIst, 1));
  const windowEnd = formatShortDate(addDaysIso(todayIst, UPCOMING_WINDOW_DAYS));
  if (state.page === 'upcoming') {
    heroTitle.textContent = 'Upcoming IPOs (Next 7 Days)';
    heroSummary.textContent = `Confirmed ${scope} IPOs opening ${windowStart} – ${windowEnd} with live GMP, price band, lot size, and estimated listing.`;
  } else if (state.page === 'listed') {
    heroTitle.textContent = 'Past 30 Days — Listed IPOs';
    heroSummary.textContent = `Tracking ${counts.Listed} ${scope} IPO${counts.Listed === 1 ? '' : 's'} listed in the last 30 days with final GMP, last apply date, listing price, and current price.`;
  } else {
    heroTitle.textContent = 'Live IPO GMP Dashboard';
    if (state.ipos.length) {
      const srcNote = state.activeGmpSources.length > 1 ? ` across ${state.activeGmpSources.length} GMP sources` : '';
      heroSummary.textContent = `Tracking ${counts.total} ${scope} IPO${counts.total === 1 ? '' : 's'}${srcNote} — ${counts.Open} open for bidding right now.`;
    }
  }

  document.querySelectorAll('.kpi-card[data-stage]').forEach(btn => {
    const isActive = state.stageFilter === btn.dataset.stage;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', String(isActive));
  });

  const activeBar = document.getElementById('activeFilterBar');
  const activeText = document.getElementById('activeFilterText');
  const parts = [];
  if (state.page === 'overview' && state.stageFilter !== 'All') {
    parts.push(`Stage: ${STAGE_META[state.stageFilter]?.label || state.stageFilter}`);
  }
  if (!state.showSme) parts.push('SME hidden');
  if (state.query.trim()) parts.push(`Search: “${state.query.trim()}”`);
  if (parts.length) {
    activeBar.hidden = false;
    activeText.textContent = `Active filters — ${parts.join(' · ')}`;
  } else {
    activeBar.hidden = true;
    activeText.textContent = '';
  }
}

function renderDashboard() {
  const todayIst = getIstDate();
  updateSummary(todayIst);

  const container = document.getElementById('ipoSections');
  let filtered = filterIpos(state.ipos, {
    stageFilter: state.stageFilter,
    showSme: state.showSme,
    query: state.query,
    todayIst,
  });

  let laterConfirmed = [];
  if (state.page === 'upcoming') {
    const nextWeek = filtered.filter(ipo => isConfirmedNextWeek(ipo, todayIst, UPCOMING_WINDOW_DAYS));
    laterConfirmed = filtered.filter(ipo => !isConfirmedNextWeek(ipo, todayIst, UPCOMING_WINDOW_DAYS));
    filtered = nextWeek;
  }

  if (!filtered.length) {
    if (state.page === 'upcoming') {
      const windowStart = formatShortDate(addDaysIso(todayIst, 1));
      const windowEnd = formatShortDate(addDaysIso(todayIst, UPCOMING_WINDOW_DAYS));
      const openCount = countIposByStage(state.ipos, todayIst, { showSme: state.showSme }).Open;
      const hasSearchOrSme = !state.showSme || state.query.trim().length > 0;
      const laterSection = laterConfirmed.length
        ? `<div class="empty-meta">Confirmed later (beyond 7 days): ${laterConfirmed.length} IPO${laterConfirmed.length === 1 ? '' : 's'}.</div>`
        : '';
      container.innerHTML = `
        <div class="empty-state">
          <p>${hasSearchOrSme ? 'No confirmed upcoming IPOs match your current filters.' : `No confirmed IPOs opening in the next 7 days (${esc(windowStart)} – ${esc(windowEnd)}).`}</p>
          <p class="empty-meta">Confirmed issues with announced open dates appear here automatically with live GMP, price band, lot size, issue size, and estimated listing.</p>
          ${laterSection}
          <button type="button" class="btn active" id="emptyBackOpenBtn">${hasSearchOrSme ? 'Reset filters' : `View Open IPOs (${openCount})`}</button>
        </div>`;
      const actionBtn = document.getElementById('emptyBackOpenBtn');
      if (actionBtn) {
        actionBtn.addEventListener('click', () => {
          if (hasSearchOrSme) resetFilters();
          else setPage('overview');
        });
      }
      return;
    }

    container.innerHTML = `
      <div class="empty-state">
        <p>${state.ipos.length ? 'No IPOs match your current filters.' : 'No IPO records are available yet.'}</p>
        ${state.ipos.length ? '<button type="button" class="btn active" id="emptyResetBtn">Reset filters</button>' : ''}
      </div>`;
    const resetBtn = document.getElementById('emptyResetBtn');
    if (resetBtn) resetBtn.addEventListener('click', resetFilters);
    return;
  }

  const groups = groupIposByStage(filtered, { todayIst, sortBy: state.sortBy });
  container.innerHTML = groups.map(group => {
    const enriched = group.items.map(ipo => enrichIpo(ipo, todayIst));
    const countLabel = `${enriched.length} IPO${enriched.length === 1 ? '' : 's'}`;
    let statsHtml = '';
    if (group.stage === 'Listed') {
      const withGain = enriched.filter(r => r.listingGainPct !== null);
      if (withGain.length) {
        const avgGain = withGain.reduce((sum, r) => sum + r.listingGainPct, 0) / withGain.length;
        const positiveCount = withGain.filter(r => r.listingGainPct > 0).length;
        const avgClass = avgGain > 0 ? 'pos' : avgGain < 0 ? 'neg' : '';
        statsHtml = `<span class="stage-stats">Avg listing: <strong class="${avgClass}">${esc(formatPct(avgGain))}</strong> · ${positiveCount}/${withGain.length} positive</span>`;
      }
    }
    const label = group.stage === 'Upcoming' && state.page === 'upcoming'
      ? `Confirmed Upcoming (${formatShortDate(addDaysIso(todayIst, 1))} – ${formatShortDate(addDaysIso(todayIst, UPCOMING_WINDOW_DAYS))})`
      : group.label;
    const body = state.view === 'table'
      ? renderTable(enriched, group.stage)
      : `<div class="grid">${enriched.map(renderCard).join('')}</div>`;
    return `
      <section class="stage-section stage-${group.css}" aria-label="${esc(label)}">
        <div class="stage-header">
          <div class="stage-title-wrap">
            <h2>${esc(label)}</h2>
            <span class="stage-count">${esc(countLabel)}</span>
          </div>
          ${statsHtml}
        </div>
        ${body}
      </section>`;
  }).join('');
}

function renderDetailContent(ipo) {
  const todayIst = getIstDate();
  const { lowerPrice, upperPrice, lotSize, minLots, issueSizeCr, gmpVal, gmpPct, estList, listingPrice, currentPrice, listingGainPct, currentReturnPct, totalSub, lotProfit, minAppProfit, stage, stageMeta, sourceTime, priceTime } = enrichIpo(ipo, todayIst);
  const sub = ipo.subscription || {};

  const qib = sub.qib === null || sub.qib === undefined ? null : safeNum(sub.qib, null);
  const nii = sub.nii === null || sub.nii === undefined ? null : safeNum(sub.nii, null);
  const bNii = sub.bNii === null || sub.bNii === undefined ? null : safeNum(sub.bNii, null);
  const sNii = sub.sNii === null || sub.sNii === undefined ? null : safeNum(sub.sNii, null);
  const retail = sub.retail === null || sub.retail === undefined ? null : safeNum(sub.retail, null);

  const maxSub = Math.max(1, ...[qib, nii, bNii, sNii, retail, totalSub].filter(v => v !== null));
  const hasSplits = [qib, nii, retail].some(v => v !== null);
  const subRows = [
    ['QIB (Institutions)', qib],
    ['NII Total (HNI)', nii],
    ...(bNii !== null ? [['  ↳ Big HNI (bNII > ₹10L)', bNii]] : []),
    ...(sNii !== null ? [['  ↳ Small HNI (sNII ₹2L–₹10L)', sNii]] : []),
    ['Retail (RII)', retail],
    ['Overall Total', totalSub],
  ];

  const gmpClass = gmpToneClass(gmpVal);
  const profitClass = lotProfit === null ? 'muted-val' : lotProfit < 0 ? 'neg' : lotProfit > 0 ? 'pos' : '';
  const isSme = ipo.board === 'SME';

  const metaBits = [
    ipo.symbol ? `Symbol: ${ipo.symbol}` : '',
    sourceTime ? `GMP updated ${sourceTime}` : '',
    priceTime && currentPrice !== null ? `Quote ${priceTime}` : '',
  ].filter(Boolean);

  const statTiles = stage === 'Listed' || listingPrice !== null || currentPrice !== null
    ? `
      <div class="detail-stat">
        <div class="metric-label">Final GMP</div>
        <div class="metric-val ${gmpClass}">${esc(formatGmpValue(gmpVal))}${gmpPct !== null ? ` (${esc(formatPct(gmpPct))})` : ''}</div>
      </div>
      <div class="detail-stat">
        <div class="metric-label">Listing Price</div>
        <div class="metric-val ${gmpToneClass(listingGainPct)}">${listingPrice === null ? '—' : esc(INR_PRECISE.format(listingPrice))}${listingGainPct !== null ? ` (${esc(formatPct(listingGainPct))})` : ''}</div>
      </div>
      <div class="detail-stat">
        <div class="metric-label">Current Price</div>
        <div class="metric-val ${gmpToneClass(currentReturnPct)}">${currentPrice === null ? '—' : esc(INR_PRECISE.format(currentPrice))}${currentReturnPct !== null ? ` (${esc(formatPct(currentReturnPct))})` : ''}</div>
      </div>
      <div class="detail-stat">
        <div class="metric-label">Total Subscription</div>
        <div class="metric-val">${totalSub === null ? '—' : esc(formatSub(totalSub))}</div>
      </div>`
    : `
      <div class="detail-stat">
        <div class="metric-label">GMP (Unofficial)</div>
        <div class="metric-val ${gmpClass}">${esc(formatGmpValue(gmpVal))}${gmpPct !== null ? ` (${esc(formatPct(gmpPct))})` : ''}</div>
      </div>
      <div class="detail-stat">
        <div class="metric-label">Est. Listing</div>
        <div class="metric-val">${esc(estList)}</div>
      </div>
      <div class="detail-stat">
        <div class="metric-label">${minLots > 1 ? `Min App Profit (${minLots}L)` : 'Profit / Lot (Gross)'}</div>
        <div class="metric-val ${profitClass}">${minAppProfit === null ? '—' : esc(INR_PRECISE.format(minAppProfit))}</div>
      </div>
      <div class="detail-stat">
        <div class="metric-label">Total Subscription</div>
        <div class="metric-val">${totalSub === null ? '—' : esc(formatSub(totalSub))}</div>
      </div>`;

  detailPanel.innerHTML = `
    <div class="detail-header">
      <div>
        <h2 id="detailTitle">
          ${esc(ipo.name)}
          <span class="tag ${stageMeta.css}">${esc(stageMeta.shortLabel)}</span>
          <span class="tag ${isSme ? 'sme' : 'board'}">${esc(ipo.board)}</span>
        </h2>
        ${metaBits.length ? `<p class="hint">${esc(metaBits.join(' · '))}</p>` : ''}
      </div>
      <button type="button" class="close-btn" id="closeDetailBtn" aria-label="Close detail dialog">×</button>
    </div>

    <div class="detail-stats">${statTiles}</div>
    ${renderGmpSourcesSection(ipo, upperPrice, gmpVal)}

    <div class="detail-dates">
      <span>Price Band: <strong>${esc(formatPriceBand(lowerPrice, upperPrice))}</strong></span>
      <span>Lot: <strong>${lotSize > 0 ? `${NUM.format(lotSize)} shares${minLots > 1 ? ` (min ${minLots} lots)` : ''}` : 'TBA'}</strong></span>
      <span>Issue Size: <strong>${esc(formatIssueSize(issueSizeCr))}</strong></span>
      <span>Open: <strong>${esc(formatShortDate(ipo.openDate))}</strong></span>
      <span>Close: <strong>${esc(formatShortDate(ipo.closeDate))}</strong></span>
      <span>Allotment: <strong>${esc(formatShortDate(ipo.allotmentDate))}</strong></span>
      <span>Listing: <strong>${esc(formatShortDate(ipo.listingDate))}</strong></span>
    </div>

    <div class="two-col">
      <div>
        <h3 class="section-title">Subscription Breakdown</h3>
        ${subRows.map(([label, val]) => `
          <div class="bar-row">
            <div class="bar-head"><span>${esc(label)}</span><strong>${val === null ? '—' : `${val.toFixed(2)}x`}</strong></div>
            ${val === null ? '' : `<progress class="sub-progress" value="${val}" max="${maxSub}"></progress>`}
          </div>
        `).join('')}
        ${!hasSplits && totalSub !== null ? '<p class="hint">The source reports overall subscription only; category breakdown is unavailable.</p>' : ''}
        <p class="hint">Gross estimated profit per single lot = <strong>${lotProfit === null ? '—' : esc(INR_PRECISE.format(lotProfit))}</strong>${minLots > 1 && minAppProfit !== null ? ` · Min ${minLots}-lot application = <strong>${esc(INR_PRECISE.format(minAppProfit))}</strong>` : ''} (<code>GMP × shares</code>; excludes fees and taxes).</p>
      </div>
      <div>
        <h3 class="section-title">Reported GMP Observations (${esc(ipo.gmpSource || 'unofficial')})</h3>
        <div class="chart-box">${renderGmpChartSvg(ipo.gmpHistory)}</div>
      </div>
    </div>

    <h3 class="section-title">SEBI Category Minimums &amp; Lot Matrix</h3>
    <div class="table-wrap">${renderCategoryTable(computeSebiCategories(ipo.board, upperPrice, lotSize))}</div>
  `;

  document.getElementById('closeDetailBtn').addEventListener('click', closeDetail);
}

function openIpoDetail(id) {
  const ipo = state.ipos.find(i => i.id === id);
  if (!ipo) return;
  state.selectedId = id;
  renderDashboard();
  renderDetailContent(ipo);
  if (!detailDialog.open && typeof detailDialog.showModal === 'function') {
    detailDialog.showModal();
  }
}

function closeDetail() {
  if (detailDialog.open) detailDialog.close();
}

function resetFilters() {
  state.showSme = true;
  state.query = '';
  state.sortBy = 'default';
  if (state.page === 'overview') state.stageFilter = 'All';
  document.getElementById('searchInput').value = '';
  document.getElementById('sortSelect').value = 'default';
  const smeBtn = document.getElementById('smeToggle');
  smeBtn.classList.add('on');
  smeBtn.setAttribute('aria-checked', 'true');
  renderDashboard();
}

async function fetchSnapshot(url) {
  const res = await fetch(`${url}?t=${Date.now()}`, {
    cache: 'no-store', credentials: 'same-origin', redirect: 'manual',
  });
  if (res.type === 'opaqueredirect' || res.status === 401 || res.status === 403) {
    throw new Error('Access sign-in is required');
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (!(res.headers.get('content-type') || '').includes('application/json')) {
    throw new Error('The endpoint did not return JSON');
  }
  return res.json();
}

async function loadLiveFeed() {
  const statusEl = document.getElementById('syncStatus');
  clearBanner();
  let payload;
  let liveError = null;
  let isLive = true;

  try {
    payload = await fetchSnapshot('./api/ipos');
  } catch (err) {
    if (err.message === 'Access sign-in is required') {
      statusEl.textContent = 'Session expired';
      showBanner('warn', 'Your Cloudflare Access session expired. Sign in again to load live data.', { showReloadAuth: true });
      return;
    }
    liveError = err;
    isLive = false;
    try {
      payload = await fetchSnapshot('./data/ipos.json');
    } catch (fallbackError) {
      statusEl.textContent = 'Feed unavailable';
      showBanner('err', `Could not load live or bundled IPO data (${fallbackError.message}).`);
      return;
    }
  }

  state.ipos = Array.isArray(payload.ipos) ? payload.ipos : [];
  const meta = payload.meta || {};
  state.activeGmpSources = Array.isArray(meta.gmpSources) ? meta.gmpSources : [];
  statusEl.textContent = `${isLive ? 'Live' : 'Fallback'}: ${meta.lastUpdatedIst || 'Unknown'}`;
  if (!isLive) {
    showBanner('warn', `Live Worker data unavailable (${liveError?.message || 'unknown error'}); showing bundled fallback snapshot.`);
  } else if (meta.lastUpdatedIso) {
    const ageMins = (Date.now() - new Date(meta.lastUpdatedIso).getTime()) / 60000;
    if (Number.isFinite(ageMins) && ageMins > 45) {
      showBanner('warn', `Worker snapshot is ${Math.round(ageMins)} minutes old. Check the Cloudflare Worker Cron Trigger.`);
    }
  }
  if (Array.isArray(meta.warnings) && meta.warnings.length) {
    showBanner('warn', `Live feed notice: ${meta.warnings[0]}`);
  }

  renderDashboard();
  if (detailDialog.open && state.selectedId) {
    const refreshed = state.ipos.find(i => i.id === state.selectedId);
    if (refreshed) renderDetailContent(refreshed);
  }
}

function updateCalculator() {
  const board = document.getElementById('calcBoard').value;
  const price = parseFloat(document.getElementById('calcPrice').value) || 0;
  const lot = parseInt(document.getElementById('calcLot').value, 10) || 0;
  document.getElementById('calcTableWrap').innerHTML = renderCategoryTable(computeSebiCategories(board, price, lot));
}

// Delegated click + keyboard events for cards and table rows
const sectionsEl = document.getElementById('ipoSections');
sectionsEl.addEventListener('click', e => {
  const target = e.target.closest('[data-ipo-id]');
  if (target) openIpoDetail(target.dataset.ipoId);
});
sectionsEl.addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const target = e.target.closest('[data-ipo-id]');
  if (!target) return;
  e.preventDefault();
  openIpoDetail(target.dataset.ipoId);
});

// Close dialog on backdrop click or Esc
detailDialog.addEventListener('click', e => {
  if (e.target === detailDialog) closeDetail();
});
detailDialog.addEventListener('close', () => {
  state.selectedId = null;
  renderDashboard();
});

// Page tabs
document.querySelectorAll('.page-tab[data-page]').forEach(tab => {
  tab.addEventListener('click', () => setPage(tab.dataset.page));
});

window.addEventListener('hashchange', () => {
  const hash = String(location.hash || '').replace(/^#/, '');
  const nextPage = ['overview', 'upcoming', 'listed'].includes(hash) ? hash : 'overview';
  if (nextPage !== state.page) setPage(nextPage, { updateHash: false });
});

// KPI stage cards
document.querySelectorAll('.kpi-card[data-stage]').forEach(btn => {
  btn.addEventListener('click', () => {
    const stage = btn.dataset.stage;
    if (stage === 'Upcoming') {
      setPage(state.page === 'upcoming' ? 'overview' : 'upcoming');
      return;
    }
    if (stage === 'Listed') {
      setPage(state.page === 'listed' ? 'overview' : 'listed');
      return;
    }
    state.page = 'overview';
    history.replaceState(null, '', location.pathname + location.search);
    state.stageFilter = state.stageFilter === stage ? 'All' : stage;
    renderDashboard();
  });
});

// View toggle
document.querySelectorAll('.btn[data-view]').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.btn[data-view]').forEach(item => {
      item.classList.toggle('active', item === btn);
      item.setAttribute('aria-pressed', String(item === btn));
    });
    state.view = btn.dataset.view;
    renderDashboard();
  });
});

// Search, sort, SME switch, reset, refresh
document.getElementById('searchInput').addEventListener('input', e => {
  state.query = e.target.value;
  renderDashboard();
});
document.getElementById('sortSelect').addEventListener('change', e => {
  state.sortBy = e.target.value;
  renderDashboard();
});
document.getElementById('smeToggle').addEventListener('click', e => {
  state.showSme = !state.showSme;
  e.currentTarget.classList.toggle('on', state.showSme);
  e.currentTarget.setAttribute('aria-checked', String(state.showSme));
  renderDashboard();
});
document.getElementById('clearFiltersBtn').addEventListener('click', resetFilters);
document.getElementById('refreshBtn').addEventListener('click', loadLiveFeed);
['calcBoard', 'calcPrice', 'calcLot'].forEach(id =>
  document.getElementById(id).addEventListener('input', updateCalculator)
);

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

updateCalculator();
loadLiveFeed();
window.setInterval(loadLiveFeed, 5 * 60 * 1000);
