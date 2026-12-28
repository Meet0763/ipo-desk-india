import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet } from '../functions/api/ipos.js';

const context = value => ({ env: { IPO_DATA: { get: async () => value } } });
const snapshot = { meta: { source: 'alphave', lastUpdatedIso: '2026-12-28T08:00:00.000Z' },
  ipos: [{ id: 'oswal-cables', name: 'Oswal Cables Limited', status: 'Open', board: 'Mainboard', gmp: 5.47, gmpHistory: [] }] };

test('returns the KV snapshot as same-origin JSON with no-store caching', async () => {
  const response = await onRequestGet(context(JSON.stringify(snapshot)));
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/json/);
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.deepEqual(await response.json(), snapshot);
});

test('returns a clear service-unavailable response before KV has been seeded', async () => {
  const response = await onRequestGet(context(null));
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, 'Live IPO snapshot is not initialized yet.');
});

test('returns service unavailable when KV JSON is malformed', async () => {
  const response = await onRequestGet(context('{malformed'));
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, 'Live IPO snapshot could not be read.');
});

test('returns service unavailable when the KV binding read fails', async () => {
  const response = await onRequestGet({ env: { IPO_DATA: { get: async () => { throw new Error('read failed'); } } } });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, 'Live IPO snapshot could not be read.');
});

test('rejects malformed or empty IPO snapshot structures', async () => {
  const malformed = [
    { ...snapshot, ipos: [] },
    { ...snapshot, ipos: [{ id: 'oswal-cables', name: '', status: 'Open', board: 'Mainboard' }] },
    { ...snapshot, meta: { source: 'alphave', lastUpdatedIso: 'not-a-time' } },
  ];
  for (const value of malformed) {
    const response = await onRequestGet(context(JSON.stringify(value)));
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error, 'Live IPO snapshot is invalid.');
  }
});

test('does not expose data if the KV binding was not configured', async () => {
  const response = await onRequestGet({ env: {} });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, 'Live IPO data binding is unavailable.');
});
