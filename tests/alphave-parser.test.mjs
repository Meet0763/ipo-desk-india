import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAlphaveIpoHub, parseAlphaveIpoListing } from '../worker/alphave-parser.mjs';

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

test('parses active and past-30-day listed IPOs with listing price, current price, close date, and category splits', () => {
  const payload = JSON.stringify([
    '$',
    '$L3b',
    null,
    {
      initial: [
        {
          slug: 'conceptia-technologies',
          name: 'Conceptia Technologies Limited',
          symbol: 'CONCEPTIA',
          type: 'sme',
          status: 'open',
          openDate: '2026-12-28',
          closeDate: '2026-12-30',
          listingDate: '2027-01-04',
          priceLow: 77,
          priceHigh: 81,
          lotSize: 3200,
          issueSizeCr: 21.07,
          gmp: 47.5,
          gmpAsOf: '2026-12-28T07:00:00Z',
          subscription: { qib: 0.01, nii: 32.16, retail: 41.55, total: 28.03, asOf: '2026-12-28T07:10:00Z' },
        },
        {
          slug: 'anjali-labtech',
          name: 'Anjali Labtech Limited',
          symbol: 'ANJALILAB',
          type: 'mainboard',
          status: 'listed',
          openDate: '2026-12-18',
          closeDate: '2026-12-22',
          listingDate: '2026-12-28',
          priceLow: 512,
          priceHigh: 539,
          lotSize: 27,
          issueSizeCr: 1100,
          gmp: 258,
          gmpAsOf: '2026-12-28T04:10:00Z',
          subscription: { qib: 226.58, nii: 121.03, retail: 25.2, total: 103.27, asOf: '2026-12-22T18:07:00Z' },
          listingPrice: 805.4,
          currentPrice: 830,
        },
        {
          slug: 'older-than-30-days',
          name: 'Old Corp Limited',
          symbol: 'OLD',
          type: 'mainboard',
          status: 'listed',
          openDate: '2026-11-10',
          closeDate: '2026-11-12',
          listingDate: '2026-11-17',
          priceLow: 100,
          priceHigh: 100,
          lotSize: 100,
          issueSizeCr: 200,
          gmp: 5,
          listingPrice: 105,
          currentPrice: 110,
        },
        {
          slug: 'confirmed-upcoming',
          name: 'Confirmed Next Week Limited',
          symbol: 'CNWL',
          type: 'mainboard',
          status: 'filed',
          openDate: '2027-01-02',
          closeDate: '2027-01-05',
          listingDate: '2027-01-08',
          priceLow: 110,
          priceHigh: 120,
          lotSize: 125,
          issueSizeCr: 500,
          gmp: 18,
          gmpAsOf: '2026-12-28T07:05:00Z',
        },
        {
          slug: 'filed-only',
          name: 'Filed Corp',
          symbol: '',
          type: 'mainboard',
          status: 'filed',
        },
      ],
      quotes: { at: '2026-12-28T07:20:00', open: true, rows: {} },
    },
  ]);
  const escapedPayload = JSON.stringify(payload);
  const hubHtml = `<!doctype html><table><tr><td><a href="/ipo/conceptia-technologies">Conceptia</a><span>3200 sh · 2 lots</span></td></tr></table><script>self.__next_f.push([1,${escapedPayload}])</script>`;
  const result = parseAlphaveIpoHub(hubHtml, NOW);
  assert.deepEqual(result.ipos.map(i => i.id), ['conceptia-technologies', 'confirmed-upcoming', 'anjali-labtech']);
  assert.equal(result.ipos[0].lotSize, 1600);
  assert.equal(result.ipos[0].minLots, 2);
  assert.equal(result.ipos[0].subscription.qib, 0.01);
  assert.equal(result.ipos[1].status, 'Upcoming');
  assert.equal(result.ipos[1].openDate, '2027-01-02');
  assert.equal(result.ipos[1].gmp, 18);
  assert.equal(result.ipos[2].status, 'Closed');
  assert.equal(result.ipos[2].closeDate, '2026-12-22');
  assert.equal(result.ipos[2].gmp, 258);
  assert.equal(result.ipos[2].listingPrice, 805.4);
  assert.equal(result.ipos[2].currentPrice, 830);
  assert.equal(result.ipos[2].priceUpdatedAt, '2026-12-28T07:20:00.000Z');
});
