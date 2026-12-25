import { parse } from 'parse5';

const DECORATIVE_TAGS = new Set(['small', 'sup', 'sub']);

function descendants(node, predicate, skipNestedTables = false) {
  const found = [];
  const stack = [...(node.childNodes || [])].reverse();
  while (stack.length) {
    const current = stack.pop();
    if (skipNestedTables && current.tagName === 'table') continue;
    if (predicate(current)) found.push(current);
    const children = current.childNodes || [];
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  return found;
}

function textContent(node, { stripDecorative = false } = {}) {
  const parts = [];
  const stack = [node];
  while (stack.length) {
    const current = stack.pop();
    if (current.nodeName === '#text') {
      parts.push(current.value || '');
      continue;
    }
    if (stripDecorative && current.tagName) {
      if (DECORATIVE_TAGS.has(current.tagName)) continue;
      if ((current.attrs || []).some(attr => attr.name === 'class' && attr.value.split(/\s+/).includes('badge'))) continue;
    }
    const children = current.childNodes || [];
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  return parts.join('').replace(/\s+/g, ' ').trim();
}

function cleanIpoNameForSlug(raw) {
  return String(raw || '')
    .replace(/\b(mainboard|mainline|bse\s*sme|nse\s*emerge|sme|open|upcoming|closed|ipo|ltd|limited|india)\b/gi, ' ')
    .replace(/L@[\d.,]+.*$/i, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function slugify(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/\b(limited|ltd|india|ipo)\b/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function parseGmpCell(text) {
  const cleaned = String(text || '').replace(/,/g, '').trim();
  if (!cleaned || /^(-+|--|n\/a|na|tba)$/i.test(cleaned)) return null;
  if (/^0(?:\.0+)?$/.test(cleaned)) return 0;
  const beforeParen = cleaned.split('(')[0];
  const match = beforeParen.match(/[-+]?\s*₹?\s*(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value)) return null;
  return /-\s*₹?\s*\d/.test(beforeParen) ? -value : value;
}

function cellText(cell) {
  const link = descendants(cell, node => node.tagName === 'a')[0];
  return textContent(link || cell, { stripDecorative: true });
}

export function parseGmpHtmlTable(html, { debug = false, logger = console } = {}) {
  const document = parse(String(html || ''));
  const tables = descendants(document, node => node.tagName === 'table');
  const gmpMap = new Map();

  tables.forEach((table, tableIndex) => {
    const rows = descendants(table, node => node.tagName === 'tr', true);
    const headRows = descendants(table, node => node.tagName === 'thead', true)
      .flatMap(section => descendants(section, node => node.tagName === 'tr', true));
    const headerRow = headRows[0] || rows[0];
    if (!headerRow) return;

    const headers = descendants(headerRow, node => node.tagName === 'th' || node.tagName === 'td', true)
      .map(cell => textContent(cell).toLowerCase());
    if (headers.length < 2) return;

    const nameColumn = headers.findIndex(value => /name|company|ipo/i.test(value));
    const gmpColumn = headers.findIndex(value => /\bgmp\b|grey\s*market|premium/i.test(value));
    if (nameColumn < 0 || gmpColumn < 0) return;

    const bodyRows = descendants(table, node => node.tagName === 'tbody', true)
      .flatMap(section => descendants(section, node => node.tagName === 'tr', true));
    const dataRows = bodyRows.length ? bodyRows : rows.slice(1);
    let matchedInTable = 0;

    for (const row of dataRows) {
      const cells = descendants(row, node => node.tagName === 'td', true);
      if (cells.length <= Math.max(nameColumn, gmpColumn)) continue;

      const rawName = cellText(cells[nameColumn]);
      const key = slugify(cleanIpoNameForSlug(rawName));
      if (!key) continue;

      const rawGmp = textContent(cells[gmpColumn]);
      const gmpValue = parseGmpCell(rawGmp);
      if (gmpValue !== null && !gmpMap.has(key)) {
        gmpMap.set(key, gmpValue);
        matchedInTable++;
      }

      if (debug && matchedInTable <= 8) {
        logger.log(`  [table ${tableIndex}] "${rawName}" -> slug="${key}" | gmpCell="${rawGmp}" -> ${gmpValue}`);
      }
    }

    if (debug) logger.log(`[GMP] Table #${tableIndex}: headers=${JSON.stringify(headers)} | matched=${matchedInTable}`);
  });

  return gmpMap;
}
