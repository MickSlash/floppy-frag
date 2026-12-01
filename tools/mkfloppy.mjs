// Create and read back a standard 3.5" HD floppy image: 1,474,560 bytes, FAT12, 512-byte sectors,
// 1 sector per cluster, 2 FATs of 9 sectors, 224 root entries (the classic MS-DOS 1.44 MB format).
// No dependencies; the reader is deliberately separate code so it can verify the writer.

const SEC = 512, TOTAL = 2880, FATS = 2, FATSEC = 9, ROOTENT = 224, RESERVED = 1;
const ROOTSEC = (ROOTENT * 32) / SEC, DATA0 = RESERVED + FATS * FATSEC + ROOTSEC, CLUSTERS = TOTAL - DATA0;

function name83(n) {
  const [base, ext = ''] = n.toUpperCase().split('.');
  if (!/^[A-Z0-9_~-]{1,8}$/.test(base) || !/^[A-Z0-9]{0,3}$/.test(ext)) throw new Error('not an 8.3 name: ' + n);
  return Buffer.from(base.padEnd(8) + ext.padEnd(3), 'latin1');
}

/** files: [[name (8.3), Buffer], ...] -> Buffer of exactly 1,474,560 bytes. */
export function makeFloppy(files, label = 'FLOPPY') {
  const img = Buffer.alloc(TOTAL * SEC);
  // boot sector / BIOS parameter block
  img.set([0xeb, 0x3c, 0x90], 0);
  img.write('MSDOS5.0', 3, 'latin1');
  img.writeUInt16LE(SEC, 11); img[13] = 1; img.writeUInt16LE(RESERVED, 14); img[16] = FATS; img.writeUInt16LE(ROOTENT, 17);
  img.writeUInt16LE(TOTAL, 19); img[21] = 0xf0; img.writeUInt16LE(FATSEC, 22); img.writeUInt16LE(18, 24); img.writeUInt16LE(2, 26);
  img[36] = 0; img[38] = 0x29; img.writeUInt32LE(0xf10bb7f5, 39);
  img.write(label.toUpperCase().padEnd(11).slice(0, 11), 43, 'latin1'); img.write('FAT12   ', 54, 'latin1');
  // not bootable: a tiny stub that just halts, plus the 55 AA signature
  img.set([0xf4, 0xeb, 0xfd], 62);
  img[510] = 0x55; img[511] = 0xaa;

  const fat = new Uint16Array(CLUSTERS + 2);
  fat[0] = 0xff0; fat[1] = 0xfff;
  let next = 2, dir = (RESERVED + FATS * FATSEC) * SEC;
  const stamp = (d = new Date()) => [((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff, (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff];
  const [tm, dt] = stamp();
  // volume label entry
  img.write(label.toUpperCase().padEnd(11).slice(0, 11), dir, 'latin1'); img[dir + 11] = 0x08; img.writeUInt16LE(tm, dir + 22); img.writeUInt16LE(dt, dir + 24);
  dir += 32;
  for (const [name, data] of files) {
    const n = Math.ceil(data.length / SEC);
    if (next + n > CLUSTERS + 2) throw new Error(`floppy full: ${name} needs ${n} clusters, ${CLUSTERS + 2 - next} left`);
    const first = n ? next : 0;
    for (let i = 0; i < n; i++) { fat[next] = i === n - 1 ? 0xfff : next + 1; data.copy(img, (DATA0 + next - 2) * SEC, i * SEC, Math.min(data.length, (i + 1) * SEC)); next++; }
    name83(name).copy(img, dir);
    img[dir + 11] = 0x20;
    img.writeUInt16LE(tm, dir + 14); img.writeUInt16LE(dt, dir + 16); img.writeUInt16LE(dt, dir + 18);
    img.writeUInt16LE(tm, dir + 22); img.writeUInt16LE(dt, dir + 24);
    img.writeUInt16LE(first, dir + 26); img.writeUInt32LE(data.length, dir + 28);
    dir += 32;
  }
  // pack 12-bit FAT entries, write both copies
  const fb = Buffer.alloc(FATSEC * SEC);
  for (let i = 0; i < fat.length; i++) {
    const o = (i * 3) >> 1;
    if (i & 1) { fb[o] |= (fat[i] & 0xf) << 4; fb[o + 1] = fat[i] >> 4; } else { fb[o] = fat[i] & 0xff; fb[o + 1] |= fat[i] >> 8; }
  }
  for (let f = 0; f < FATS; f++) fb.copy(img, (RESERVED + f * FATSEC) * SEC);
  return img;
}

/** Parse a FAT12 image using only what is written in its boot sector. Returns {files:[{name,data}], freeBytes}. */
export function readFloppy(img) {
  if (img.length !== 1474560) throw new Error('image is not 1,474,560 bytes');
  if (img[510] !== 0x55 || img[511] !== 0xaa) throw new Error('missing boot signature');
  const bps = img.readUInt16LE(11), spc = img[13], res = img.readUInt16LE(14), nf = img[16], re = img.readUInt16LE(17), ts = img.readUInt16LE(19), spf = img.readUInt16LE(22);
  if (img.toString('latin1', 54, 59) !== 'FAT12') throw new Error('not FAT12');
  const fat0 = res * bps, root = (res + nf * spf) * bps, data = root + re * 32, clusters = Math.floor((ts * bps - data) / (bps * spc));
  if (Buffer.compare(img.subarray(fat0, fat0 + spf * bps), img.subarray(fat0 + spf * bps, fat0 + 2 * spf * bps))) throw new Error('FAT copies differ');
  const ent = (c) => { const o = fat0 + ((c * 3) >> 1), v = img.readUInt16LE(o); return c & 1 ? v >> 4 : v & 0xfff; };
  const files = [];
  for (let i = 0; i < re; i++) {
    const d = root + i * 32;
    if (img[d] === 0) break;
    if (img[d] === 0xe5 || img[d + 11] & 0x08) continue;
    const base = img.toString('latin1', d, d + 8).trim(), ext = img.toString('latin1', d + 8, d + 11).trim();
    let c = img.readUInt16LE(d + 26), left = img.readUInt32LE(d + 28);
    const out = Buffer.alloc(left);
    let o = 0, guard = 0;
    while (left > 0 && c >= 2 && c < 0xff8 && guard++ < clusters) {
      const n = Math.min(left, bps * spc);
      img.copy(out, o, data + (c - 2) * bps * spc, data + (c - 2) * bps * spc + n);
      o += n; left -= n; c = ent(c);
    }
    if (left) throw new Error('broken cluster chain in ' + base);
    files.push({ name: ext ? base + '.' + ext : base, data: out });
  }
  let free = 0;
  for (let c = 2; c < clusters + 2; c++) if (ent(c) === 0) free++;
  return { files, freeBytes: free * bps * spc };
}
