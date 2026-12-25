'use strict';

const INR = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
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

const state = { ipos: [], filter: 'All', selectedId: null };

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

/**
 * Zero-dependency inline SVG GMP trend chart (no external CDN required)
 */
function renderGmpChartSvg(rawHistory) {
  const history = Array.isArray(rawHistory)
    ? rawHistory.filter(h => h && typeof h.date === 'string' && Number.isFinite(Number(h.gmp)))
    : [];

  if (!history.length) {
    return '<p class="sub-text">No historical GMP snapshots recorded yet.</p>';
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
    <svg class="chart-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="Day-by-day GMP trend">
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

function renderGrid() {
  const grid = document.getElementById('ipoGrid');
  const filtered = state.ipos.filter(ipo => {
    if (state.filter === 'All') return true;
    if (state.filter === 'Mainboard' || state.filter === 'SME') return ipo.board === state.filter;
    return ipo.status === state.filter;
  });

  if (!filtered.length) {
    grid.innerHTML = '<div class="card"><p class="sub-text">No IPOs match this filter in data/ipos.json.</p></div>';
    return;
  }

  grid.innerHTML = filtered.map(ipo => {
    const lowerPrice = safeNum(ipo.lowerPrice, 0);
    const upperPrice = safeNum(ipo.upperPrice, 0);
    const hasGmp = ipo.gmp !== null && ipo.gmp !== undefined && Number.isFinite(Number(ipo.gmp));
    const gmpVal = hasGmp ? safeNum(ipo.gmp, 0) : null;
    const gmpPct = hasGmp && Number.isFinite(Number(ipo.gmpPct)) ? safeNum(ipo.gmpPct, 0) : null;

    const gmpText = !hasGmp
      ? 'N/A'
      : `₹${gmpVal}${gmpPct !== null ? ` (${gmpPct >= 0 ? '+' : ''}${gmpPct}%)` : ''}`;
    const gmpClass = hasGmp ? (gmpVal > 0 ? 'pos' : gmpVal < 0 ? 'neg' : '') : '';
    const estList = hasGmp && upperPrice > 0 ? `₹${(upperPrice + gmpVal).toFixed(1)}` : '—';
    const totalSub = safeNum(ipo.subscription?.total, 0);
    const statusClass = ['open', 'upcoming', 'closed'].includes(String(ipo.status || '').toLowerCase())
      ? String(ipo.status).toLowerCase()
      : 'closed';

    return `
      <article class="card ${state.selectedId === ipo.id ? 'selected' : ''}" data-ipo-id="${esc(ipo.id)}">
        <div class="card-top">
          <div>
            <div class="ipo-name">${esc(ipo.name)}</div>
            <div class="ipo-dates">
              ${esc(ipo.openDate || 'TBA')} → ${esc(ipo.closeDate || 'TBA')} · ₹${lowerPrice}–₹${upperPrice}
            </div>
          </div>
          <div>
            <span class="tag ${statusClass}">${esc(ipo.status)}</span>
            <span class="tag board">${esc(ipo.board)}</span>
          </div>
        </div>
        <div class="metrics">
          <div class="metric">
            <div class="metric-label">GMP (Unofficial)</div>
            <div class="metric-val ${gmpClass}">${esc(gmpText)}</div>
          </div>
          <div class="metric">
            <div class="metric-label">Total Sub</div>
            <div class="metric-val">${totalSub.toFixed(2)}x</div>
          </div>
          <div class="metric">
            <div class="metric-label">Est. Listing</div>
            <div class="metric-val">${esc(estList)}</div>
          </div>
        </div>
      </article>
    `;
  }).join('');
}

function selectIpo(id) {
  state.selectedId = id;
  renderGrid();
  const ipo = state.ipos.find(i => i.id === id);
  const panel = document.getElementById('detailPanel');
  if (!ipo) {
    panel.hidden = true;
    return;
  }

  const lowerPrice = safeNum(ipo.lowerPrice, 0);
  const upperPrice = safeNum(ipo.upperPrice, 0);
  const lotSize = Math.round(safeNum(ipo.lotSize, 0));
  const issueSizeCr = safeNum(ipo.issueSizeCr, 0);
  const sub = ipo.subscription || {};

  const qib = safeNum(sub.qib, 0);
  const nii = safeNum(sub.nii, 0);
  const bNii = safeNum(sub.bNii, 0);
  const sNii = safeNum(sub.sNii, 0);
  const retail = safeNum(sub.retail, 0);
  const total = safeNum(sub.total, 0);

  const maxSub = Math.max(1, qib, nii, bNii, sNii, retail, total);
  const hasSplits = qib + nii + retail > 0;
  const rows = [
    ['QIB (Institutions)', qib],
    ['NII Total (HNI)', nii],
    ['  ↳ Big HNI (bNII > ₹10L)', bNii],
    ['  ↳ Small HNI (sNII ₹2L–₹10L)', sNii],
    ['Retail (RII)', retail],
    ['Overall Total', total],
  ];

  panel.hidden = false;
  panel.innerHTML = `
    <h2>${esc(ipo.name)} <span class="tag board">${esc(ipo.board)}</span></h2>
    <p class="sub-text">
      Price Band: ₹${lowerPrice}–₹${upperPrice} · Lot: ${lotSize} shares · Issue Size: ${issueSizeCr > 0 ? `₹${issueSizeCr} Cr` : 'TBA'} · Allotment: ${esc(ipo.allotmentDate || 'TBA')} · Listing: ${esc(ipo.listingDate || 'TBA')}
    </p>

    <div class="two-col">
      <div>
        <h3 class="section-title">Live Subscription Breakdown</h3>
        ${rows.map(([label, val]) => `
          <div class="bar-row">
            <div class="bar-head"><span>${esc(label)}</span><strong>${val.toFixed(2)}x</strong></div>
            <progress class="sub-progress" value="${val}" max="${maxSub}"></progress>
          </div>
        `).join('')}
        ${!hasSplits && total > 0 ? '<p class="hint">Free API reports overall subscription only. Add QIB/bNII/sNII/Retail splits in data/gmp-overrides.json if needed.</p>' : ''}
      </div>
      <div>
        <h3 class="section-title">Day-by-Day GMP Trend (${esc(ipo.gmpSource || 'unofficial')})</h3>
        <div class="chart-box">${renderGmpChartSvg(ipo.gmpHistory)}</div>
      </div>
    </div>

    <h3 class="section-title">SEBI Category Minimums & Lot Matrix</h3>
    <div class="table-wrap">${renderCategoryTable(computeSebiCategories(ipo.board, upperPrice, lotSize))}</div>
  `;

  panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

async function loadLiveFeed() {
  const statusEl = document.getElementById('syncStatus');
  clearBanner();

  try {
    const res = await fetch(`./data/ipos.json?t=${Date.now()}`, {
      cache: 'no-store',
      credentials: 'same-origin',
      redirect: 'manual',
    });

    if (res.type === 'opaqueredirect' || res.status === 401 || res.status === 403) {
      statusEl.textContent = 'Session Expired';
      showBanner('warn', 'Your private Cloudflare Access session expired. Sign in again to refresh live data.', { showReloadAuth: true });
      return;
    }

    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      statusEl.textContent = 'Auth Required';
      showBanner('warn', 'Received a non-JSON response (likely an expired login session). Tap Sign In Again.', { showReloadAuth: true });
      return;
    }

    const payload = await res.json();
    state.ipos = Array.isArray(payload.ipos) ? payload.ipos : [];
    const meta = payload.meta || {};
    statusEl.textContent = `Updated: ${meta.lastUpdatedIst || 'Unknown'}`;

    if (meta.lastUpdatedIso) {
      const ageHrs = (Date.now() - new Date(meta.lastUpdatedIso).getTime()) / 36e5;
      if (Number.isFinite(ageHrs) && ageHrs > 24) {
        showBanner('warn', `Heads up: Feed was last updated ${Math.round(ageHrs)} hours ago (source: ${meta.source || 'unknown'}). Check GitHub Actions logs.`);
      }
    }
    if (Array.isArray(meta.warnings) && meta.warnings.length) {
      showBanner('warn', `Pipeline notice: ${meta.warnings[0]}`);
    }

    renderGrid();
    if (state.ipos.length) {
      const keepSelected = state.ipos.some(i => i.id === state.selectedId);
      selectIpo(keepSelected ? state.selectedId : state.ipos[0].id);
    }
  } catch (err) {
    statusEl.textContent = 'Feed Error';
    showBanner('err', `Could not load data/ipos.json (${err.message}). If opening locally via file://, run "npm run serve" instead.`);
  }
}

function updateCalculator() {
  const board = document.getElementById('calcBoard').value;
  const price = parseFloat(document.getElementById('calcPrice').value) || 0;
  const lot = parseInt(document.getElementById('calcLot').value, 10) || 0;
  document.getElementById('calcTableWrap').innerHTML = renderCategoryTable(computeSebiCategories(board, price, lot));
}

document.getElementById('ipoGrid').addEventListener('click', e => {
  const card = e.target.closest('.card[data-ipo-id]');
  if (card) selectIpo(card.dataset.ipoId);
});

document.querySelectorAll('.btn[data-filter]').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.btn[data-filter]').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.filter = btn.dataset.filter;
    renderGrid();
  });
});

document.getElementById('refreshBtn').addEventListener('click', loadLiveFeed);
['calcBoard', 'calcPrice', 'calcLot'].forEach(id =>
  document.getElementById(id).addEventListener('input', updateCalculator)
);

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

updateCalculator();
loadLiveFeed();
