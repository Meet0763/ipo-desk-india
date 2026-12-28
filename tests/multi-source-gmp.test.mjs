import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeIpoMatchKey,
  parseIpoMasterGmp,
  parseTheIpoListGmp,
  computeMedian,
  buildGmpConsensus,
} from '../worker/multi-source-gmp.mjs';

test('normalizes equivalent IPO names across different websites to the same key', () => {
  assert.equal(normalizeIpoMatchKey('Eco Fuel Systems (India) Limited'), 'ecofuelsystems');
  assert.equal(normalizeIpoMatchKey('Ecofuel Systems India IPO'), 'ecofuelsystems');
  assert.equal(normalizeIpoMatchKey('eco-fuel-systems-india'), 'ecofuelsystems');
  assert.equal(normalizeIpoMatchKey('Anjali LabTech'), 'anjalilabtech');
  assert.equal(normalizeIpoMatchKey('Anjali Labtech Limited'), 'anjalilabtech');
});

test('parses IPOMaster GMP table including decimals, zero, and negative values', () => {
  const html = `<table>
    <thead><tr><th>IPO</th><th>GMP</th><th>GMP %</th><th>Est. listing</th><th>Gain / lot</th><th>Subs.</th></tr></thead>
    <tbody>
      <tr><th scope="row"><a href="/ipo/transline-ipo/gmp">Transline Technologies IPO</a></th><td>₹14.25</td><td>+5.38%</td><td>₹279.25</td><td>+₹798</td><td>1.63x</td></tr>
      <tr><th scope="row"><a href="/ipo/shriram-ipo/gmp">Shriram Food Industry IPO</a></th><td>₹0</td><td>0.00%</td><td>₹57</td><td>₹0</td><td>2.82x</td></tr>
      <tr><th scope="row"><a href="/ipo/neg-ipo/gmp">Negative Demo IPO</a></th><td>−₹5</td><td>-5%</td><td>₹95</td><td>-₹500</td><td>0.5x</td></tr>
      <tr><th scope="row"><a href="/ipo/na-ipo/gmp">Missing Demo IPO</a></th><td>—</td><td>—</td><td>—</td><td>—</td><td>—</td></tr>
    </tbody>
  </table>`;
  const rows = parseIpoMasterGmp(html);
  assert.deepEqual(rows.map(r => [r.matchKey, r.gmp]), [
    ['translinetechnologies', 14.25],
    ['shriramfoodindustry', 0],
    ['negativedemo', -5],
  ]);
});

test('parses TheIPOList GMP tables without concatenating percentage spans and skips No GMP', () => {
  const html = `
    <table>
      <thead><tr><th>IPO</th><th>Status</th><th>Price band</th><th>GMP</th><th>Implied listing</th><th>Subscribed</th></tr></thead>
      <tbody>
        <tr>
          <th scope="row"><a href="/ipo-details/oswal-cables/gmp">Oswal Cables</a></th>
          <td>Open</td><td>₹100–106</td>
          <td><span>+<!-- -->₹<!-- -->8</span><span>7.5<!-- -->% of price</span></td>
          <td>₹114</td><td>–</td>
        </tr>
        <tr>
          <th scope="row"><a href="/ipo-details/utazzo-services/gmp">Utazzo Services</a></th>
          <td>Open</td><td>₹63</td>
          <td><span>No GMP</span></td>
          <td>–</td><td>–</td>
        </tr>
      </tbody>
    </table>
    <table>
      <thead><tr><th>IPO</th><th>Listed</th><th>Price band</th><th>GMP</th><th>Gain</th></tr></thead>
      <tbody>
        <tr>
          <th scope="row"><a href="/ipo-details/anjali-labtech/gmp">Anjali LabTech</a></th>
          <td>28 Dec 2026</td><td>₹512–539</td>
          <td><span>₹250</span><span>46.4<!-- -->% of price</span></td>
          <td>–</td>
        </tr>
      </tbody>
    </table>`;
  const rows = parseTheIpoListGmp(html);
  assert.deepEqual(rows.map(r => [r.matchKey, r.gmp]), [
    ['oswalcables', 8],
    ['anjalilabtech', 250],
  ]);
});

test('computes median, range, and spreadPct across multiple GMP sources', () => {
  assert.equal(computeMedian([5, 14.25, 12]), 12);
  assert.equal(computeMedian([4, 8]), 6);
  assert.equal(computeMedian([]), null);

  const consensus = buildGmpConsensus([
    { source: 'alphave', gmp: 5, updatedAt: '2026-12-28T09:00:00.000Z' },
    { source: 'ipomaster', gmp: 14.25, updatedAt: null },
    { source: 'theipolist', gmp: 12, updatedAt: null },
  ], 265);
  assert.equal(consensus.gmp, 12);
  assert.equal(consensus.gmpSource, 'consensus-3');
  assert.deepEqual(consensus.gmpRange, { min: 5, max: 14.25, count: 3, spreadPct: 3.49 });
  assert.equal(consensus.gmpSources.length, 3);
  assert.equal(consensus.gmpUpdatedAt, '2026-12-28T09:00:00.000Z');
});
