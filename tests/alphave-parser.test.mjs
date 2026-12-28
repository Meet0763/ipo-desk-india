import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAlphaveIpoListing } from '../worker/alphave-parser.mjs';

const NOW = new Date('2026-12-28T07:45:00.000Z');

const fixture = `<!doctype html><table>
  <thead><tr><th>Company</th><th>Bidding dates</th><th>Price band</th><th>Min invest</th><th>Issue size</th><th>GMP</th><th>Subscription</th></tr></thead>
  <tbody><tr>
    <td><a class="ia-co-link" href="/ipo/oswal-cables">Oswal Cables Limited</a><span>Mainboard OSWALCABLE</span></td>
    <td>28 Dec – 30 Dec Lists 04 Jan</td>
    <td>₹100–106</td>
    <td>₹14,946 141 sh / lot</td>
    <td>₹453 Cr</td>
    <td><div class="ia-gmp" title="Grey-market premium — unofficial · as of 01:00 PM"><span class="ia-gmp-v">₹5.47</span></div></td>
    <td><div class="ia-sub" title="Exchange subscription · as of 01:14 PM"><span class="ia-sub-x">0.231×</span></div></td>
  </tr></tbody>
</table>`;

test('parses active IPO details, source timestamps, GMP and overall subscription from Alphave HTML', () => {
  const result = parseAlphaveIpoListing(fixture, NOW);
  assert.equal(result.source, 'alphave');
  assert.equal(result.ipos.length, 1);
  assert.deepEqual(result.ipos[0], {
    id: 'oswal-cables',
    name: 'Oswal Cables Limited',
    symbol: 'OSWALCABLE',
    board: 'Mainboard',
    status: 'Open',
    openDate: '2026-12-28',
    closeDate: '2026-12-30',
    allotmentDate: '',
    listingDate: '2027-01-04',
    lowerPrice: 100,
    upperPrice: 106,
    lotSize: 141,
    issueSizeCr: 453,
    subscription: { qib: null, nii: null, bNii: null, sNii: null, retail: null, total: 0.231 },
    gmp: 5.47,
    gmpSource: 'alphave-unofficial',
    gmpUpdatedAt: '2026-12-28T07:30:00.000Z',
    subscriptionUpdatedAt: '2026-12-28T07:44:00.000Z',
    gmpHistory: [],
  });
});

test('keeps GMP and subscription timestamps null when those source values are missing', () => {
  const html = `<table><tr><th>Company</th><th>Bidding dates</th><th>Price band</th><th>Min invest</th><th>Issue size</th><th>GMP</th><th>Subscription</th></tr>
    <tr><td><a href="/ipo/no-gmp-ipo">No GMP Limited</a><span>Mainboard NOGMP</span></td><td>28 Dec – 30 Dec Lists 04 Jan</td><td>₹100–106</td><td>₹14,946 141 sh / lot</td><td>₹100 Cr</td><td>—</td><td>—</td></tr></table>`;
  const result = parseAlphaveIpoListing(html, NOW).ipos[0];
  assert.equal(result.gmp, null);
  assert.equal(result.subscription.total, null);
  assert.equal(result.gmpSource, 'alphave-unavailable');
  assert.equal(result.gmpUpdatedAt, null);
  assert.equal(result.subscriptionUpdatedAt, null);
});

test('does not treat a future source clock reading as a current timestamp', () => {
  const future = parseAlphaveIpoListing(fixture, new Date('2026-12-28T07:30:00.000Z')).ipos[0];
  assert.equal(future.gmpUpdatedAt, '2026-12-28T07:30:00.000Z');
  assert.equal(future.subscriptionUpdatedAt, null);
});

test('assigns late-night source readings to the previous day after midnight IST', () => {
  const html = fixture.replaceAll('01:00 PM', '11:50 PM').replaceAll('01:14 PM', '11:55 PM');
  const result = parseAlphaveIpoListing(html, new Date('2026-12-28T19:00:00.000Z')).ipos[0];
  assert.equal(result.gmpUpdatedAt, '2026-12-28T18:20:00.000Z');
  assert.equal(result.subscriptionUpdatedAt, '2026-12-28T18:25:00.000Z');
});

test('assigns January bidding dates to the next year when the snapshot is late in December', () => {
  const html = fixture.replace('28 Dec – 30 Dec Lists 04 Jan', '02 Jan – 05 Jan Lists 09 Jan');
  const ipo = parseAlphaveIpoListing(html, NOW).ipos[0];
  assert.equal(ipo.openDate, '2027-01-02');
  assert.equal(ipo.closeDate, '2027-01-05');
  assert.equal(ipo.listingDate, '2027-01-09');
});

test('divides multi-lot SME minimum share totals into single-lot size and minLots', () => {
  const smeHtml = `<table>
    <thead><tr><th>Company</th><th>Bidding dates</th><th>Price band</th><th>Min invest</th><th>Issue size</th><th>GMP</th><th>Subscription</th></tr></thead>
    <tbody><tr>
      <td><a class="ia-co-link" href="/ipo/conceptia-technologies">Conceptia Technologies Limited</a><span class="ia-chip c-sme">SME</span><div>CONCEPTIA</div></td>
      <td>28 Dec – 30 Dec Lists 04 Jan</td>
      <td>₹77–81</td>
      <td><span>₹2,59,200</span><span>3200 sh · 2 lots</span></td>
      <td>₹21.07 Cr</td>
      <td><div class="ia-gmp" title="as of 01:00 PM"><span class="ia-gmp-v">₹47.50</span></div></td>
      <td><div class="ia-sub" title="as of 01:14 PM"><span class="ia-sub-x">22.14×</span></div></td>
    </tr></tbody>
  </table>`;
  const ipo = parseAlphaveIpoListing(smeHtml, NOW).ipos[0];
  assert.equal(ipo.board, 'SME');
  assert.equal(ipo.lotSize, 1600);
  assert.equal(ipo.minLots, 2);
});
