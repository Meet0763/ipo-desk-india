import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function buildPng(size) {
  const raw = Buffer.alloc(size * (1 + size * 3));
  const stroke = size * 0.045;
  const pts = [
    [0.20 * size, 0.72 * size],
    [0.42 * size, 0.50 * size],
    [0.58 * size, 0.60 * size],
    [0.80 * size, 0.28 * size],
  ];

  for (let y = 0; y < size; y++) {
    const row = y * (1 + size * 3);
    raw[row] = 0;
    for (let x = 0; x < size; x++) {
      let r = 11, g = 17, b = 32;

      const pad = size * 0.08;
      if (x > pad && x < size - pad && y > pad && y < size - pad) {
        r = 17; g = 24; b = 39;
      }

      let hit = Math.hypot(x - pts[3][0], y - pts[3][1]) <= size * 0.07;
      for (let i = 0; i < pts.length - 1 && !hit; i++) {
        if (distToSegment(x, y, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]) <= stroke) {
          hit = true;
        }
      }
      if (hit) { r = 16; g = 185; b = 129; }

      const idx = row + 1 + x * 3;
      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

await fs.mkdir(path.resolve('icons'), { recursive: true });
for (const size of [192, 512]) {
  await fs.writeFile(path.resolve(`icons/icon-${size}.png`), buildPng(size));
}
console.log('Generated icons/icon-192.png and icons/icon-512.png');
