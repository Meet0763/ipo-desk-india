import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSnapshot, refreshIpoData, SNAPSHOT_KEY } from '../worker/index.mjs';

const NOW = new Date('2026-12-28T08:00:00.000Z');
const ipo = {
  id: 'oswal-cables', name: 'Oswal Cables Limited', symbol: 'OSWALCABLE', board: 'Mainboard', status: 'Open',
  openDate: '2026-12-28', closeDate: '2026-12-30', allotmentDate: '', listingDate: '2027-01-04',
  lowerPrice: 100, upperPrice: 106, lotSize: 141, issueSizeCr: 453,
  subscription: { qib: null, nii: null, bNii: null, sNii: null, retail: null, total: 0.231 },
  gmp: 5.47, gmpSource: 'alphave-unofficial', gmpUpdatedAt: '2026-12-28T07:30:00.000Z',
  subscriptionUpdatedAt: '2026-12-28T07:44:00.000Z', gmpHistory: [],
};

test('adds a new timestamped GMP observation and deduplicates the same timestamp', () => {
  const previous = { ipos: [{ ...ipo, gmp: 5, gmpHistory: [{ date: '2026-12-27', at: '2026-12-27T08:00:00.000Z', gmp: 5 }] }] };
  const first = buildSnapshot({ source: 'alphave', ipos: [ipo] }, previous, NOW);
  assert.deepEqual(first.ipos[0].gmpHistory.at(-1), {
    date: '2026-12-28', at: '2026-12-28T07:30:00.000Z', gmp: 5.47,
  });
  const second = buildSnapshot({ source: 'alphave', ipos: [ipo] }, first, new Date('2026-12-28T08:15:00.000Z'));
  assert.equal(second.ipos[0].gmpHistory.length, first.ipos[0].gmpHistory.length);
  assert.equal(second.ipos[0].gmp, 5.47);
});

test('does not replace a known GMP when the new source value has no source timestamp', () => {
  const previous = { ipos: [{ ...ipo, gmp: 5.47, gmpUpdatedAt: '2026-12-28T07:30:00.000Z',
    gmpHistory: [{ date: '2026-12-28', at: '2026-12-28T07:30:00.000Z', gmp: 5.47 }] }] };
  const untimed = { ...ipo, gmp: 6.24, gmpUpdatedAt: null };
  const snapshot = buildSnapshot({ source: 'alphave', ipos: [untimed] }, previous, NOW);
  assert.equal(snapshot.ipos[0].gmp, 5.47);
  assert.equal(snapshot.ipos[0].gmpUpdatedAt, '2026-12-28T07:30:00.000Z');
  assert.equal(snapshot.ipos[0].gmpHistory.length, 1);
});

test('records source-timestamped GMP observations even when the value is unchanged', () => {
  const previous = { ipos: [{ ...ipo, gmp: 5.47, gmpUpdatedAt: '2026-12-28T07:30:00.000Z',
    gmpHistory: [{ date: '2026-12-28', at: '2026-12-28T07:30:00.000Z', gmp: 5.47 }] }] };
  const later = { ...ipo, gmp: 5.47, gmpUpdatedAt: '2026-12-28T07:50:00.000Z' };
  const snapshot = buildSnapshot({ source: 'alphave', ipos: [later] }, previous, NOW);
  assert.equal(snapshot.ipos[0].gmpHistory.length, 2);
  assert.deepEqual(snapshot.ipos[0].gmpHistory.at(-1), {
    date: '2026-12-28', at: '2026-12-28T07:50:00.000Z', gmp: 5.47,
  });
});

test('treats malformed previous KV JSON as an empty prior snapshot', () => {
  const snapshot = buildSnapshot({ source: 'alphave', ipos: [ipo] }, '{not json}', NOW);
  assert.equal(snapshot.ipos[0].gmp, ipo.gmp);
  assert.equal(snapshot.ipos[0].gmpUpdatedAt, ipo.gmpUpdatedAt);
  assert.equal(snapshot.ipos[0].gmpHistory.length, 1);
});

test('filters malformed previous GMP history before merging fresh observations', () => {
  const previous = { ipos: [{ ...ipo, gmp: 5.47, gmpUpdatedAt: '2026-12-28T07:30:00.000Z',
    gmpHistory: [null, { date: '2026-12-28', at: '2026-12-28T07:30:00.000Z', gmp: 5.47 }, { date: 'bad', gmp: 'NaN' }] }] };
  const later = { ...ipo, gmp: 6.24, gmpUpdatedAt: '2026-12-28T07:50:00.000Z' };
  const snapshot = buildSnapshot({ source: 'alphave', ipos: [later] }, previous, NOW);
  assert.deepEqual(snapshot.ipos[0].gmpHistory, [
    { date: '2026-12-28', at: '2026-12-28T07:30:00.000Z', gmp: 5.47 },
    { date: '2026-12-28', at: '2026-12-28T07:50:00.000Z', gmp: 6.24 },
  ]);
});

test('recovers from structurally malformed previous KV IPO data', () => {
  const malformedPriorSnapshots = [
    { ipos: 'not-an-array' },
    { ipos: [null, 'bad-entry', { id: 42 }] },
    { ipos: [{ ...ipo, gmpUpdatedAt: null, gmpHistory: { malformed: true } }] },
  ];
  for (const previous of malformedPriorSnapshots) {
    const snapshot = buildSnapshot({ source: 'alphave', ipos: [ipo] }, previous, NOW);
    assert.equal(snapshot.ipos[0].gmp, ipo.gmp);
    assert.equal(snapshot.ipos[0].id, ipo.id);
  }
});

test('does not accept a GMP timestamp later than the Worker check time', () => {
  const previous = { ipos: [{ ...ipo, gmp: 5.47, gmpUpdatedAt: '2026-12-28T07:30:00.000Z',
    gmpHistory: [{ date: '2026-12-28', at: '2026-12-28T07:30:00.000Z', gmp: 5.47 }] }] };
  const future = { ...ipo, gmp: 6.24, gmpUpdatedAt: '2026-12-28T08:15:00.000Z' };
  const snapshot = buildSnapshot({ source: 'alphave', ipos: [future] }, previous, NOW);
  assert.equal(snapshot.ipos[0].gmp, 5.47);
  assert.equal(snapshot.ipos[0].gmpUpdatedAt, '2026-12-28T07:30:00.000Z');
});

test('uses the newest valid history timestamp when prior top-level GMP timestamp is invalid', () => {
  const previous = { ipos: [{ ...ipo, gmp: 6, gmpUpdatedAt: 'not-a-time',
    gmpHistory: [{ date: '2026-12-28', at: '2026-12-28T07:50:00.000Z', gmp: 6 }] }] };
  const stale = { ...ipo, gmp: 5.47, gmpUpdatedAt: '2026-12-28T07:30:00.000Z' };
  const snapshot = buildSnapshot({ source: 'alphave', ipos: [stale] }, previous, NOW);
  assert.equal(snapshot.ipos[0].gmp, 6);
  assert.equal(snapshot.ipos[0].gmpUpdatedAt, '2026-12-28T07:50:00.000Z');
  assert.equal(snapshot.ipos[0].gmpHistory.length, 1);
});

test('ignores a stale GMP timestamp instead of regressing the latest value', () => {
  const previous = { ipos: [{ ...ipo, gmp: 6, gmpUpdatedAt: '2026-12-28T07:50:00.000Z',
    gmpHistory: [{ date: '2026-12-28', at: '2026-12-28T07:50:00.000Z', gmp: 6 }] }] };
  const stale = { ...ipo, gmp: 5.47, gmpUpdatedAt: '2026-12-28T07:30:00.000Z' };
  const snapshot = buildSnapshot({ source: 'alphave', ipos: [stale] }, previous, NOW);
  assert.equal(snapshot.ipos[0].gmp, 6);
  assert.equal(snapshot.ipos[0].gmpUpdatedAt, '2026-12-28T07:50:00.000Z');
  assert.equal(snapshot.ipos[0].gmpHistory.length, 1);
});

test('does not overwrite KV if the source response is unavailable', async () => {
  let puts = 0;
  const env = { IPO_DATA: { get: async () => null, put: async () => { puts++; } } };
  await assert.rejects(() => refreshIpoData(env, async () => new Response('down', { status: 503 }), NOW), /HTTP 503/);
  assert.equal(puts, 0);
});

test('fails closed when the source table has no usable rows', async () => {
  let puts = 0;
  const html = '<table><tr><th>Company</th><th>Bidding dates</th><th>Price band</th><th>Min invest</th><th>Issue size</th><th>GMP</th><th>Subscription</th></tr></table>';
  const env = { IPO_DATA: { get: async () => null, put: async () => { puts++; } } };
  await assert.rejects(() => refreshIpoData(env, async () => new Response(html, { status: 200 }), NOW), /no usable IPO rows/);
  assert.equal(puts, 0);
});

test('fails closed when the previous KV snapshot cannot be read', async () => {
  let puts = 0;
  const html = `<!doctype html><table><tr><th>Company</th><th>Bidding dates</th><th>Price band</th><th>Min invest</th><th>Issue size</th><th>GMP</th><th>Subscription</th></tr>
    <tr><td><a href="/ipo/oswal-cables">Oswal Cables Limited</a><span>Mainboard OSWALCABLE</span></td><td>28 Dec – 30 Dec Lists 04 Jan</td><td>₹100–106</td><td>₹14,946 141 sh / lot</td><td>₹453 Cr</td><td><div class="ia-gmp" title="as of 01:00 PM"><span class="ia-gmp-v">₹5.47</span></div></td><td><div class="ia-sub" title="as of 01:14 PM"><span class="ia-sub-x">0.231×</span></div></td></tr></table>`;
  const env = { IPO_DATA: { get: async () => { throw new Error('KV read failed'); }, put: async () => { puts++; } } };
  await assert.rejects(() => refreshIpoData(env, async () => new Response(html, { status: 200 }), NOW), /KV read failed/);
  assert.equal(puts, 0);
});

test('writes a validated Alphave snapshot to the configured KV key', async () => {
  const html = `<!doctype html><table><tr><th>Company</th><th>Bidding dates</th><th>Price band</th><th>Min invest</th><th>Issue size</th><th>GMP</th><th>Subscription</th></tr>
    <tr><td><a href="/ipo/oswal-cables">Oswal Cables Limited</a><span>Mainboard OSWALCABLE</span></td><td>28 Dec – 30 Dec Lists 04 Jan</td><td>₹100–106</td><td>₹14,946 141 sh / lot</td><td>₹453 Cr</td><td><div class="ia-gmp" title="as of 01:00 PM"><span class="ia-gmp-v">₹5.47</span></div></td><td><div class="ia-sub" title="as of 01:14 PM"><span class="ia-sub-x">0.231×</span></div></td></tr></table>`;
  let savedKey = '';
  let savedValue = '';
  const env = { IPO_DATA: {
    get: async () => null,
    put: async (key, value) => { savedKey = key; savedValue = value; },
  } };
  const result = await refreshIpoData(env, async () => new Response(html, { status: 200, headers: { 'content-type': 'text/html' } }), NOW);
  assert.equal(savedKey, SNAPSHOT_KEY);
  assert.equal(JSON.parse(savedValue).ipos[0].gmp, 5.47);
  assert.equal(result.meta.source, 'alphave');
});

test('propagates KV write failure instead of reporting a successful refresh', async () => {
  const html = `<!doctype html><table><tr><th>Company</th><th>Bidding dates</th><th>Price band</th><th>Min invest</th><th>Issue size</th><th>GMP</th><th>Subscription</th></tr>
    <tr><td><a href="/ipo/oswal-cables">Oswal Cables Limited</a><span>Mainboard OSWALCABLE</span></td><td>28 Dec – 30 Dec Lists 04 Jan</td><td>₹100–106</td><td>₹14,946 141 sh / lot</td><td>₹453 Cr</td><td><div class="ia-gmp" title="as of 01:00 PM"><span class="ia-gmp-v">₹5.47</span></div></td><td><div class="ia-sub" title="as of 01:14 PM"><span class="ia-sub-x">0.231×</span></div></td></tr></table>`;
  const env = { IPO_DATA: { get: async () => null, put: async () => { throw new Error('KV write failed'); } } };
  await assert.rejects(() => refreshIpoData(env, async () => new Response(html, { status: 200 }), NOW), /KV write failed/);
});

test('stops consuming an oversized source body before buffering the complete HTML', async () => {
  let puts = 0;
  const response = new Response(new Uint8Array(1_500_001), { status: 200 });
  response.text = async () => { throw new Error('whole body was buffered'); };
  const env = { IPO_DATA: { get: async () => null, put: async () => { puts++; } } };
  await assert.rejects(() => refreshIpoData(env, async () => response, NOW), /exceeded the size limit/);
  assert.equal(puts, 0);
});

test('computes gmpPct on active IPOs and retains recent closed/listed IPOs without old or upcoming leftovers', () => {
  const recentListed = {
    ...ipo,
    id: 'recent-listed',
    name: 'Recent Listed Ltd',
    status: 'Closed',
    openDate: '2026-12-16',
    closeDate: '2026-12-18',
    listingDate: '2026-12-23',
    upperPrice: 200,
    gmp: 25,
    gmpHistory: [{ date: '2026-12-22', gmp: 25 }],
  };
  const tooOldListed = {
    ...recentListed,
    id: 'old-listed',
    listingDate: '2026-11-01',
    closeDate: '2026-10-25',
  };
  const droppedUpcoming = {
    ...recentListed,
    id: 'dropped-upcoming',
    status: 'Upcoming',
    openDate: '2027-01-05',
    closeDate: '2027-01-07',
    listingDate: '2027-01-12',
  };
  const snapshot = buildSnapshot(
    { source: 'alphave', ipos: [ipo] },
    { ipos: [recentListed, tooOldListed, droppedUpcoming] },
    NOW,
  );
  assert.equal(snapshot.ipos[0].gmpPct, 5.16);
  assert.deepEqual(snapshot.ipos.map(entry => entry.id), ['oswal-cables', 'recent-listed']);
  assert.equal(snapshot.ipos[1].gmpPct, 12.5);
});

test('merges multi-source GMP supplements gracefully when one source is unavailable', async () => {
  const alphaveHtml = `<!doctype html><table><tr><th>Company</th><th>Bidding dates</th><th>Price band</th><th>Min invest</th><th>Issue size</th><th>GMP</th><th>Subscription</th></tr>
    <tr><td><a href="/ipo/oswal-cables">Oswal Cables Limited</a><span>Mainboard OSWALCABLE</span></td><td>28 Dec – 30 Dec Lists 04 Jan</td><td>₹100–106</td><td>₹14,946 141 sh / lot</td><td>₹453 Cr</td><td><div class="ia-gmp" title="as of 01:00 PM"><span class="ia-gmp-v">₹4</span></div></td><td><div class="ia-sub" title="as of 01:14 PM"><span class="ia-sub-x">0.31×</span></div></td></tr></table>`;
  const ipoMasterHtml = `<table><thead><tr><th>IPO</th><th>GMP</th></tr></thead><tbody>
    <tr><th scope="row"><a href="/ipo/oswal-cables-ipo/gmp">Oswal Cables IPO</a></th><td>₹8</td></tr>
  </tbody></table>`;
  let saved = null;
  const env = { IPO_DATA: { get: async () => null, put: async (_k, v) => { saved = JSON.parse(v); } } };
  const fakeFetch = async url => {
    if (String(url).includes('alphave.in')) return new Response(alphaveHtml, { status: 200 });
    if (String(url).includes('ipomaster.net')) return new Response(ipoMasterHtml, { status: 200 });
    return new Response('unavailable', { status: 503 });
  };
  const snapshot = await refreshIpoData(env, fakeFetch, NOW);
  assert.equal(snapshot.ipos[0].gmp, 6);
  assert.equal(snapshot.ipos[0].gmpSource, 'consensus-2');
  assert.deepEqual(snapshot.meta.gmpSources, ['alphave', 'ipomaster']);
  assert.equal(snapshot.meta.warnings.length, 1);
  assert.equal(saved.ipos[0].gmpRange.min, 4);
  assert.equal(saved.ipos[0].gmpRange.max, 8);
});
