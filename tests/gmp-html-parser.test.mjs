import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGmpHtmlTable } from '../scripts/gmp-html-parser.mjs';

test('maps GMP values by table headers and removes display-only name noise', () => {
  const html = `<!doctype html><table>
    <thead><tr><th>IPO Name</th><th>GMP</th></tr></thead>
    <tbody>
      <tr><td><a>Acme Industries Limited<span class="badge"> BADNAME </span></a><span class="badge">SME</span></td><td>₹12 (8.45%)</td></tr>
      <tr><td>Beta Foods</td><td>-₹3</td></tr>
      <tr><td>Gamma Tech</td><td>--</td></tr>
    </tbody>
  </table>`;

  assert.deepEqual([...parseGmpHtmlTable(html)], [
    ['acme-industries', 12],
    ['beta-foods', -3],
  ]);
});

test('finds header and data rows when a table has no thead or tbody', () => {
  const html = `<table>
    <tr><th>Company</th><th>Grey Market Premium</th></tr>
    <tr><td>Delta Ltd</td><td>+₹7.5</td></tr>
  </table>`;

  assert.deepEqual([...parseGmpHtmlTable(html)], [['delta', 7.5]]);
});

test('handles deeply nested input without overflowing the JavaScript call stack', () => {
  const nested = '<span>'.repeat(6000) + '₹9' + '</span>'.repeat(6000);
  const html = `<table><tr><th>Company</th><th>GMP</th></tr><tr><td>Foxtrot Ltd</td><td>${nested}</td></tr></table>`;
  assert.deepEqual([...parseGmpHtmlTable(html)], [['foxtrot', 9]]);
});
test('preserves ordinary span text when an IPO name is not linked', () => {
  const html = '<table><tr><th>Company</th><th>GMP</th></tr><tr><td><span>Foxtrot Limited</span></td><td>₹9</td></tr></table>';
  assert.deepEqual([...parseGmpHtmlTable(html)], [['foxtrot', 9]]);
});
test('ignores tables without both a name and GMP column', () => {
  const html = '<table><tr><th>IPO Name</th><th>Price</th></tr><tr><td>Echo</td><td>₹20</td></tr></table>';
  assert.deepEqual([...parseGmpHtmlTable(html)], []);
});
