// Draws the app icon (a floppy disk) with code and writes the PNG sizes iOS wants. No image files in the repo.
//   node tools/mkicon.mjs <output-folder> [android]
import { deflateSync, crc32 } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2] || 'dist/icons';
mkdirSync(out, { recursive: true });

// Rectangles in a 0..1 square: [x0, y0, x1, y1, colour]. Later ones paint over earlier ones.
const SHAPES = [
  [0, 0, 1, 1, [27, 31, 59]],                 // background
  [0.16, 0.14, 0.84, 0.86, [30, 166, 158]],   // disk body
  [0.16, 0.14, 0.84, 0.18, [58, 201, 190]],   // top highlight
  [0.30, 0.14, 0.72, 0.40, [224, 228, 236]],  // metal shutter
  [0.56, 0.18, 0.66, 0.36, [27, 31, 59]],     // shutter window
  [0.24, 0.50, 0.76, 0.86, [244, 239, 225]],  // label
  [0.30, 0.59, 0.70, 0.62, [230, 80, 70]],    // label lines
  [0.30, 0.68, 0.62, 0.71, [120, 126, 150]],
  [0.30, 0.77, 0.54, 0.80, [120, 126, 150]],
];
const colourAt = (u, v) => {
  let c = SHAPES[0][4];
  for (const [x0, y0, x1, y1, col] of SHAPES) if (u >= x0 && u < x1 && v >= y0 && v < y1) c = col;
  if (u > 0.76 && v < 0.22 && u - v > 0.62) c = SHAPES[0][4];   // the cut corner of a real floppy
  return c;
};
const chunk = (type, data) => {
  const b = Buffer.alloc(12 + data.length);
  b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8);
  b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)) >>> 0, 8 + data.length);
  return b;
};
function png(n) {
  const raw = Buffer.alloc(n * (1 + n * 3)), S = 3;   // 3x3 supersampling for smooth edges
  for (let y = 0; y < n; y++) {
    raw[y * (1 + n * 3)] = 0;
    for (let x = 0; x < n; x++) {
      let r = 0, g = 0, b = 0;
      for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) { const c = colourAt((x + (i + 0.5) / S) / n, (y + (j + 0.5) / S) / n); r += c[0]; g += c[1]; b += c[2]; }
      const o = y * (1 + n * 3) + 1 + x * 3;
      raw[o] = r / 9; raw[o + 1] = g / 9; raw[o + 2] = b / 9;
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(n, 0); head.writeUInt32BE(n, 4); head[8] = 8; head[9] = 2;   // 8-bit RGB, no alpha (iOS icons must be opaque)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
const FILES = process.argv[3] === 'android' ? { 'icon.png': 192 } : { 'AppIcon60x60@2x.png': 120, 'AppIcon60x60@3x.png': 180, 'AppIcon76x76~ipad.png': 76, 'AppIcon76x76@2x~ipad.png': 152, 'AppIcon83.5x83.5@2x~ipad.png': 167 };
for (const [name, size] of Object.entries(FILES)) writeFileSync(join(out, name), png(size));
console.log(`icons  ${Object.keys(FILES).length} PNG files in ${out}`);
