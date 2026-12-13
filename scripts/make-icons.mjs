// Generates placeholder app icons (a steering wheel on brand teal) into each app's public/ folder.
// Replace them with real artwork later. Usage: node scripts/make-icons.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';

const BRAND = [15, 118, 110];
const WHITE = [255, 255, 255];

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** Full-bleed square (safe for maskable icons): ring, hub and three spokes. */
function pixel(x, y, size) {
  const c = size / 2;
  const dx = x - c, dy = y - c;
  const r = Math.hypot(dx, dy) / size;
  if (r > 0.25 && r < 0.31) return WHITE; // rim
  if (r < 0.06) return WHITE; // hub
  if (r < 0.26) {
    const a = Math.atan2(dy, dx);
    for (const s of [Math.PI, 0, Math.PI / 2]) {
      let d = Math.abs(a - s);
      d = Math.min(d, 2 * Math.PI - d);
      if (d * r * size < size * 0.028) return WHITE;
    }
  }
  return BRAND;
}

function png(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b] = pixel(x + 0.5, y + 0.5, size);
      const o = y * (size * 3 + 1) + 1 + x * 3;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
<rect width="100" height="100" rx="22" fill="#0f766e"/>
<circle cx="50" cy="50" r="28" fill="none" stroke="#fff" stroke-width="6"/>
<circle cx="50" cy="50" r="6" fill="#fff"/>
<path d="M22 50h56M50 50v28" stroke="#fff" stroke-width="5.5"/>
</svg>`;

const root = path.resolve(import.meta.dirname, '..');
for (const app of ['customer', 'driver', 'admin']) {
  const dir = path.join(root, 'apps', app, 'public');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'icon.svg'), svg);
  writeFileSync(path.join(dir, 'icon-192.png'), png(192));
  writeFileSync(path.join(dir, 'icon-512.png'), png(512));
  writeFileSync(path.join(dir, 'apple-touch-icon.png'), png(180));
}
console.log('Icons written.');
