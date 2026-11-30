// Shared helpers: math, seeded RNG, binary reader/writer, base64url.
// Everything in src/shared runs unchanged in the browser and in Node.

export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;

/** Shortest signed angle from a to b (radians). */
export function angDiff(a, b) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

/** mulberry32: tiny deterministic PRNG, returns a function yielding [0,1). */
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Growable little-endian binary writer. */
export class Writer {
  constructor(n = 256) {
    this.b = new Uint8Array(n);
    this.v = new DataView(this.b.buffer);
    this.p = 0;
  }
  need(n) {
    if (this.p + n <= this.b.length) return;
    const nb = new Uint8Array(Math.max(this.b.length * 2, this.p + n));
    nb.set(this.b);
    this.b = nb;
    this.v = new DataView(nb.buffer);
  }
  u8(x) { this.need(1); this.b[this.p++] = x & 255; return this; }
  i8(x) { return this.u8(x); }
  u16(x) { this.need(2); this.v.setUint16(this.p, x & 65535, true); this.p += 2; return this; }
  i16(x) { this.need(2); this.v.setInt16(this.p, clamp(Math.round(x), -32768, 32767), true); this.p += 2; return this; }
  u32(x) { this.need(4); this.v.setUint32(this.p, x >>> 0, true); this.p += 4; return this; }
  f32(x) { this.need(4); this.v.setFloat32(this.p, x, true); this.p += 4; return this; }
  bytes(a) { this.need(a.length); this.b.set(a, this.p); this.p += a.length; return this; }
  /** UTF-8 string with a u8 length prefix (max 255 bytes). */
  str(s) {
    const e = utf8enc(String(s)).subarray(0, 255);
    return this.u8(e.length).bytes(e);
  }
  /** Byte blob with a u16 length prefix. */
  blob(a) { return this.u16(a.length).bytes(a); }
  out() { return this.b.slice(0, this.p); }
}

/** Bounds-checked reader: any out-of-range read throws, callers treat that as "malformed". */
export class Reader {
  constructor(u8) {
    this.b = u8;
    this.v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    this.p = 0;
  }
  get left() { return this.b.length - this.p; }
  u8() { return this.v.getUint8(this.p++); }
  i8() { return this.v.getInt8(this.p++); }
  u16() { const x = this.v.getUint16(this.p, true); this.p += 2; return x; }
  i16() { const x = this.v.getInt16(this.p, true); this.p += 2; return x; }
  u32() { const x = this.v.getUint32(this.p, true); this.p += 4; return x; }
  f32() { const x = this.v.getFloat32(this.p, true); this.p += 4; return x; }
  bytes(n) {
    if (n < 0 || this.p + n > this.b.length) throw new RangeError('short read');
    const a = this.b.subarray(this.p, this.p + n);
    this.p += n;
    return a;
  }
  str() { return utf8dec(this.bytes(this.u8())); }
  blob() { return this.bytes(this.u16()); }
}

const TE = new TextEncoder(), TD = new TextDecoder();
export const utf8enc = (s) => TE.encode(s);
export const utf8dec = (b) => TD.decode(b);

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** base64url without padding: used for share codes (maps, weapons). */
export function b64enc(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 3) {
    const a = u8[i], b = u8[i + 1], c = u8[i + 2];
    s += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)];
    if (i + 1 < u8.length) s += B64[((b & 15) << 2) | (c >> 6)];
    if (i + 2 < u8.length) s += B64[c & 63];
  }
  return s;
}
export function b64dec(s) {
  s = String(s).replace(/[^A-Za-z0-9\-_]/g, '');
  const out = new Uint8Array((s.length * 3) >> 2);
  let o = 0, acc = 0, bits = 0;
  for (let i = 0; i < s.length; i++) {
    acc = (acc << 6) | B64.indexOf(s[i]);
    bits += 6;
    if (bits >= 8) { bits -= 8; out[o++] = (acc >> bits) & 255; }
  }
  return out.subarray(0, o);
}

/** Strip control characters and clamp length: used for nicknames and content names. */
export function cleanName(s, max = 16) {
  return String(s ?? '').replace(/[\u0000-\u001f\u007f<>&"']/g, '').trim().slice(0, max);
}
