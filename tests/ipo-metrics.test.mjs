import test from 'node:test';
import assert from 'node:assert/strict';
import {
  profitPerLot,
  sparklinePoints,
  computeGmpPct,
  computeReturnPct,
  formatShortDate,
  addDaysIso,
  isConfirmedNextWeek,
  deriveDisplayStage,
  countIposByStage,
  filterIpos,
  groupIposByStage,
} from '../scripts/ipo-metrics.mjs';

test('calculates gross GMP profit for exactly one lot', () => {
  assert.equal(profitPerLot(5.47, 141), 771.27);
});

test('returns no profit estimate when GMP or lot size is missing or invalid', () => {
  assert.equal(profitPerLot(null, 141), null);
  assert.equal(profitPerLot(5.47, 0), null);
  assert.equal(profitPerLot('unknown', 141), null);
});

test('creates a normalized sparkline path and handles a single point', () => {
  assert.equal(sparklinePoints([{ gmp: 1 }, { gmp: 3 }], 100, 24), '2,22 98,2');
  assert.equal(sparklinePoints([{ gmp: 2 }], 100, 24), '50,12');
  assert.equal(sparklinePoints([], 100, 24), '');
});

test('computes GMP percentage from upper price and prefers valid explicit values', () => {
  assert.equal(computeGmpPct(10, 200), 5);
  assert.equal(computeGmpPct(10, 200, 6.25), 6.25);
  assert.equal(computeGmpPct(null, 200), null);
  assert.equal(computeGmpPct(10, 0), null);
});

test('formats short ISO dates safely', () => {
  assert.equal(formatShortDate('2026-12-28'), '28 Dec');
  assert.equal(formatShortDate('2027-01-04'), '4 Jan');
  assert.equal(formatShortDate(''), 'TBA');
});

test('derives Open, Upcoming, Pending, and Listed display stages from IST dates', () => {
  const today = '2026-12-28';
  assert.equal(deriveDisplayStage({ openDate: '2026-12-28', closeDate: '2026-12-30', listingDate: '2027-01-04', status: 'Upcoming' }, today), 'Open');
  assert.equal(deriveDisplayStage({ openDate: '2026-12-30', closeDate: '2027-01-02', listingDate: '2027-01-06', status: 'Upcoming' }, today), 'Upcoming');
  assert.equal(deriveDisplayStage({ openDate: '2026-12-22', closeDate: '2026-12-24', listingDate: '2026-12-30', status: 'Closed' }, today), 'Pending');
  assert.equal(deriveDisplayStage({ openDate: '2026-12-18', closeDate: '2026-12-22', listingDate: '2026-12-28', status: 'Closed' }, today), 'Listed');
});

test('counts, filters by SME/search/stage, and groups IPOs in stage order', () => {
  const today = '2026-12-28';
  const ipos = [
    { id: 'a', name: 'Alpha Tech', symbol: 'ALPHA', board: 'Mainboard', status: 'Open', openDate: '2026-12-28', closeDate: '2026-12-30', listingDate: '2027-01-04', upperPrice: 100, lotSize: 100, gmp: 10 },
    { id: 'b', name: 'Beta SME', symbol: 'BETASME', board: 'SME', status: 'Open', openDate: '2026-12-28', closeDate: '2026-12-30', listingDate: '2027-01-04', upperPrice: 100, lotSize: 1000, gmp: 40 },
    { id: 'c', name: 'Gamma Corp', symbol: 'GAMMA', board: 'Mainboard', status: 'Closed', openDate: '2026-12-22', closeDate: '2026-12-24', listingDate: '2026-12-30', upperPrice: 100, lotSize: 100, gmp: 5 },
  ];
  assert.deepEqual(countIposByStage(ipos, today, { showSme: false }), { Open: 1, Upcoming: 0, Pending: 1, Listed: 0, total: 2 });
  assert.deepEqual(filterIpos(ipos, { stageFilter: 'Open', showSme: false, query: 'alpha', todayIst: today }).map(i => i.id), ['a']);
  const groups = groupIposByStage(ipos, { todayIst: today, sortBy: 'gmpPct' });
  assert.deepEqual(groups.map(g => g.stage), ['Open', 'Pending']);
  assert.deepEqual(groups[0].items.map(i => i.id), ['b', 'a']);
});

test('computes listing/current return percentages and sorts listed IPOs by return', () => {
  assert.equal(computeReturnPct(805.4, 539), 49.42);
  assert.equal(computeReturnPct(109.5, 120), -8.75);
  assert.equal(computeReturnPct(null, 100), null);
  const listed = [
    { id: 'low', board: 'Mainboard', status: 'Closed', openDate: '2026-12-16', closeDate: '2026-12-18', listingDate: '2026-12-23', upperPrice: 100, listingPrice: 102, currentPrice: 95 },
    { id: 'high', board: 'Mainboard', status: 'Closed', openDate: '2026-12-17', closeDate: '2026-12-21', listingDate: '2026-12-24', upperPrice: 100, listingPrice: 150, currentPrice: 160 },
  ];
  assert.deepEqual(groupIposByStage(listed, { todayIst: '2026-12-28', sortBy: 'listingGain' })[0].items.map(i => i.id), ['high', 'low']);
  assert.deepEqual(groupIposByStage(listed, { todayIst: '2026-12-28', sortBy: 'currentReturn' })[0].items.map(i => i.id), ['high', 'low']);
});

test('identifies confirmed upcoming IPOs opening within the next 7 days', () => {
  const today = '2026-12-28';
  assert.equal(addDaysIso(today, 7), '2027-01-04');
  assert.equal(isConfirmedNextWeek({ openDate: '2026-12-29', closeDate: '2026-12-31', status: 'Upcoming' }, today), true);
  assert.equal(isConfirmedNextWeek({ openDate: '2027-01-04', closeDate: '2027-01-06', status: 'Upcoming' }, today), true);
  assert.equal(isConfirmedNextWeek({ openDate: '2027-01-05', closeDate: '2027-01-07', status: 'Upcoming' }, today), false);
  assert.equal(isConfirmedNextWeek({ openDate: '2026-12-28', closeDate: '2026-12-30', status: 'Open' }, today), false);
  assert.equal(isConfirmedNextWeek({ openDate: '', closeDate: '', status: 'Upcoming' }, today), false);
});
