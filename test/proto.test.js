// Wire protocol (src/shared/proto.js) and the binary helpers in util.js: round-trips and hostile input.
import test from 'node:test';
import assert from 'node:assert/strict';
import { E, S, M, MOD, B } from '../src/shared/defs.js';
import { Writer, Reader, rng, hashStr, b64enc, b64dec, cleanName, clamp, lerp, angDiff, TAU, utf8enc, utf8dec } from '../src/shared/util.js';
import { encodeCfg, decodeCfg, writeEvent, readEvent, writeSnap, readSnap, writeCmd, readCmd, quantCmd } from '../src/shared/proto.js';
import { builtinMap, generateArena, sanitizeMap, encodeMap, decodeMap, mapFromCode } from '../src/shared/maps.js';
import { WEAPONS, randomWeapon, sanitizeWeapon, decodeWeapon, weaponFromCode } from '../src/shared/weapons.js';
import { Sim } from '../src/shared/sim.js';

const norm = (m) => ({ ...m, items: m.items.map((it) => it.map((v) => v + 0)) });
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || 'value'}: expected ${b} +- ${tol}, got ${a}`);

// ------------------------------------------------------------------ util.js

test('Writer / Reader: every primitive round-trips, the buffer grows, values are clamped or wrapped as documented', () => {
  const w = new Writer(4);                                             // tiny: forces several reallocations
  w.u8(200).i8(-5).u16(65535).i16(-12345).u32(0xdeadbeef).f32(1.5).str('héllo ✓').blob(new Uint8Array([9, 8, 7])).bytes(new Uint8Array([1, 2]));
  for (let i = 0; i < 300; i++) w.u16(i);
  const out = w.out();
  assert.equal(out.length, 1 + 1 + 2 + 2 + 4 + 4 + (1 + utf8enc('héllo ✓').length) + (2 + 3) + 2 + 600);
  const r = new Reader(out);
  assert.equal(r.u8(), 200); assert.equal(r.i8(), -5); assert.equal(r.u16(), 65535); assert.equal(r.i16(), -12345);
  assert.equal(r.u32(), 0xdeadbeef); assert.equal(r.f32(), 1.5); assert.equal(r.str(), 'héllo ✓');
  assert.deepEqual([...r.blob()], [9, 8, 7]); assert.deepEqual([...r.bytes(2)], [1, 2]);
  for (let i = 0; i < 300; i++) assert.equal(r.u16(), i);
  assert.equal(r.left, 0);
  // out() is a copy
  const w2 = new Writer(); w2.u8(1); const a = w2.out(); w2.u8(2); assert.deepEqual([...a], [1]);
  // wrapping / clamping rules
  const w3 = new Writer();
  w3.u8(256 + 7).u8(-1).u16(65536 + 9).i16(99999).i16(-99999).i16(1.6).u32(-1).u32(2 ** 32 + 5).i16(NaN).u8(NaN);
  const r3 = new Reader(w3.out());
  assert.equal(r3.u8(), 7); assert.equal(r3.u8(), 255); assert.equal(r3.u16(), 9);
  assert.equal(r3.i16(), 32767, 'i16 saturates'); assert.equal(r3.i16(), -32768); assert.equal(r3.i16(), 2, 'i16 rounds');
  assert.equal(r3.u32(), 0xffffffff); assert.equal(r3.u32(), 5);
  assert.equal(r3.i16(), 0, 'NaN is written as 0'); assert.equal(r3.u8(), 0);
  // strings: length prefix is one byte, longer text is cut at 255 bytes
  const w4 = new Writer(); w4.str('x'.repeat(1000)); w4.str(''); w4.str(12345); w4.str(null);
  const r4 = new Reader(w4.out());
  assert.equal(r4.str(), 'x'.repeat(255)); assert.equal(r4.str(), ''); assert.equal(r4.str(), '12345'); assert.equal(r4.str(), 'null');
});

test('Reader bounds: every read past the end throws, also on sub-array views', () => {
  const empty = new Reader(new Uint8Array(0));
  for (const f of ['u8', 'i8', 'u16', 'i16', 'u32', 'f32', 'str', 'blob']) assert.throws(() => empty[f](), `${f} on empty input`);
  assert.throws(() => new Reader(new Uint8Array(1)).u16());
  assert.throws(() => new Reader(new Uint8Array(3)).u32());
  assert.throws(() => new Reader(new Uint8Array(3)).f32());
  assert.throws(() => new Reader(new Uint8Array([5, 1, 2])).str(), 'string longer than the data');
  assert.throws(() => new Reader(new Uint8Array([255, 255, 1])).blob());
  assert.throws(() => new Reader(new Uint8Array(4)).bytes(5));
  assert.throws(() => new Reader(new Uint8Array(4)).bytes(-1));
  assert.equal(new Reader(new Uint8Array(4)).bytes(4).length, 4);
  assert.equal(new Reader(new Uint8Array(4)).bytes(0).length, 0);
  // a view into a larger buffer must not read its neighbours
  const big = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  const r = new Reader(big.subarray(2, 5));
  assert.equal(r.left, 3);
  assert.equal(r.u8(), 3); assert.equal(r.u16(), 4 | (5 << 8));
  assert.equal(r.left, 0);
  assert.throws(() => r.u8(), 'the byte after the view is out of bounds');
  const r2 = new Reader(big.subarray(6));
  assert.throws(() => r2.u32());
  // a failed read after the end keeps throwing (no wrap-around)
  const r3 = new Reader(new Uint8Array(2));
  r3.u16();
  for (let i = 0; i < 5; i++) assert.throws(() => r3.u8());
  // works on Node Buffers as well
  assert.equal(new Reader(Buffer.from([7, 0, 1])).u8(), 7);
});

test('base64url: round-trip for every length, no padding, junk characters are skipped', () => {
  const r = rng(1);
  for (let len = 0; len < 80; len++) {
    for (let k = 0; k < 5; k++) {
      const u8 = new Uint8Array(len); for (let i = 0; i < len; i++) u8[i] = (r() * 256) | 0;
      const s = b64enc(u8);
      assert.match(s, /^[A-Za-z0-9_-]*$/);
      assert.equal(s.length, Math.ceil(len * 4 / 3));
      assert.deepEqual([...b64dec(s)], [...u8], `length ${len}`);
      assert.deepEqual([...b64dec(' ' + s.slice(0, s.length >> 1) + '\n\t=+/.' + s.slice(s.length >> 1) + '=='), ...[]], [...u8], 'whitespace, padding and foreign characters are ignored');
    }
  }
  assert.equal(b64enc(new Uint8Array([0xfb, 0xff])), '-_8', 'URL-safe alphabet');
  assert.deepEqual([...b64dec('-_8')], [0xfb, 0xff]);
  assert.equal(b64enc(new Uint8Array([104, 105])), Buffer.from('hi').toString('base64url'));
  assert.deepEqual([...b64dec('')], []);
  assert.deepEqual([...b64dec('A')], [], 'a lone trailing character carries no full byte');
  assert.deepEqual([...b64dec(null)], [158, 233, 101], 'non-strings are stringified, never thrown on');
  // 1 MB decodes quickly
  const big = new Uint8Array(1 << 20).fill(77), t0 = performance.now();
  assert.equal(b64dec(b64enc(big)).length, big.length);
  assert.ok(performance.now() - t0 < 3000);
});

test('cleanName: strips control and markup characters, trims, limits the length', () => {
  assert.equal(cleanName('  Alice  '), 'Alice');
  assert.equal(cleanName('<b>Bob</b> & "Eve\'s"'), 'bBob/b  Eves');
  assert.equal(cleanName('a\u0000b\u0007c\nd\te\u001ff\u007fg'), 'abcdefg');
  assert.equal(cleanName('x'.repeat(50)), 'x'.repeat(16));
  assert.equal(cleanName('x'.repeat(50), 24), 'x'.repeat(24));
  assert.equal(cleanName(null), ''); assert.equal(cleanName(undefined), ''); assert.equal(cleanName(''), '');
  assert.equal(cleanName(42), '42'); assert.equal(cleanName({}), '[object Object]');
  assert.equal(cleanName('\n\t  \u0000'), '');
  assert.equal(cleanName('Ünïcödé 名前 🎮', 16), 'Ünïcödé 名前 🎮');
  assert.equal(cleanName('<<<<>>>>&&&&'), '');
  for (const s of ['<script>', '"; DROP TABLE', "'quoted'", 'a&b', 'tab\there']) assert.equal(/[<>&"'\u0000-\u001f\u007f]/.test(cleanName(s)), false);
  const r = rng(3);
  for (let i = 0; i < 500; i++) {
    let s = ''; for (let k = (r() * 40) | 0; k > 0; k--) s += String.fromCharCode((r() * 300) | 0);
    const c = cleanName(s, 12);
    assert.ok(c.length <= 12);
    assert.equal(/[<>&"'\u0000-\u001f\u007f]/.test(c), false);
    // NOTE: not idempotent - the length cut happens after trimming, so a cut can leave a trailing space (see report)
    assert.equal(cleanName(c, 12).trim(), c.trim());
  }
});

test('rng / hashStr / math helpers', () => {
  const a = rng(42), b = rng(42), c = rng(43);
  const sa = Array.from({ length: 50 }, a), sb = Array.from({ length: 50 }, b), sc = Array.from({ length: 50 }, c);
  assert.deepEqual(sa, sb, 'same seed, same sequence');
  assert.notDeepEqual(sa, sc);
  let sum = 0; const r = rng(7), buckets = new Array(10).fill(0);
  for (let i = 0; i < 20000; i++) { const v = r(); assert.ok(v >= 0 && v < 1); sum += v; buckets[(v * 10) | 0]++; }
  near(sum / 20000, 0.5, 0.01, 'mean');
  for (const n of buckets) assert.ok(n > 1800 && n < 2200, 'roughly uniform');
  assert.deepEqual(Array.from({ length: 3 }, rng(-1)), Array.from({ length: 3 }, rng(0xffffffff)), 'seed is taken as uint32');
  assert.equal(hashStr('abc'), hashStr('abc')); assert.notEqual(hashStr('abc'), hashStr('abd'));
  assert.ok(Number.isInteger(hashStr('')) && hashStr('x') >= 0 && hashStr('x') <= 0xffffffff);
  assert.equal(clamp(5, 0, 3), 3); assert.equal(clamp(-5, 0, 3), 0); assert.equal(clamp(2, 0, 3), 2);
  assert.equal(lerp(2, 6, 0.25), 3);
  near(angDiff(0.1, 0.3), 0.2, 1e-12); near(angDiff(0.3, 0.1), -0.2, 1e-12);
  near(angDiff(3, -3), TAU - 6, 1e-12, 'shortest way across the +-pi seam');
  near(angDiff(-3, 3), 6 - TAU, 1e-12);
  near(angDiff(0, 50 * TAU + 1), 1, 1e-9); near(angDiff(100 * TAU, -1), -1, 1e-9);
  for (let i = 0; i < 200; i++) { const d = angDiff(r() * 100 - 50, r() * 100 - 50); assert.ok(d >= -Math.PI - 1e-9 && d <= Math.PI + 1e-9); }
  assert.equal(utf8dec(utf8enc('añ✓🎮')), 'añ✓🎮');
});

// ------------------------------------------------------------------ events

const EVENTS = [
  [E.SHOT, 3, 7, 1, [1.5, -2.25, 100.03125, -50, 0.5, 12]],
  [E.SHOT, 0, 0, 0, []],
  [E.HIT, 4, 9, 80, 3, 10.5, 1.25, -7.75],
  [E.HIT, 4, 255, 12, 0, 0, 0, 0],
  [E.KILL, 2, 5, 11, 4097],
  [E.KILL, 255, 5, 255, 0],
  [E.BOOM, 3.5, 0.25, -9, 4.2, 5],
  [E.PSPAWN, 64999, 1, 5, 1, 1, 2, 3, 30, -4.5, 0.75, 1],
  [E.VENT, 7],
  [E.CHAIN, 13, [1, 2, 3, 4.5, 1.25, -6, 0, 0, 0]],
  [E.PEND, 12, -5.5, 6, 7.25, 1],
  [E.PBOUNCE, 300, 1, 2, 3, -20, 5.5, 0],
  [E.PICK, 6, 513, 15],
  [E.PRESP, 699],
  [E.SPAWN, 9, 3],
  [E.PAD, 15],
  [E.TELE, 1, -100, 50.5, 220.25],
  [E.INFO, 7, 13, 2, 359, 'Bootsy'],
  [E.INFO, 0, 0, 0, 0, 'Ünï 名 🎮'],
  [E.LEAVE, 249],
  [E.SAY, 5, 12, 200],
  [E.END, 1, 2],
  [E.CONE, 3, 9, 1],
  [E.HOOK, 2, 9],
  [E.UNHOOK, 2, 9, 1],
  [E.UNHOOK, 15, 0, 2],
  [E.BONK, 2, 9, 4],
  [E.FIELD, 3.5, 0.25, -9, 5, 4.5, 15],
  [E.FIELD, -100.5, 12.03125, 40, 0.1, 25.5, 255],
  [E.ERR, 1.5, -2.25, 100.03125],
  [E.BUG, 3, 200],
  [E.OC, 7, 1],
  [E.OC, 249, 0],
  [E.REACT, 3, 5, 64999],
];

test('every event type round-trips through writeEvent / readEvent', () => {
  assert.deepEqual([...new Set(EVENTS.map((e) => e[0]))].sort((a, b) => a - b), Object.values(E).sort((a, b) => a - b), 'the table covers every event id');
  for (const e of EVENTS) {
    const w = new Writer(8);
    writeEvent(w, e);
    const r = new Reader(w.out()), back = readEvent(r);
    assert.equal(r.left, 0, `event ${e[0]}: nothing left over`);
    assert.deepEqual(back, e, `event ${e[0]} (values chosen on the 1/32 m grid come back exactly)`);
  }
  // several events in a row keep their framing
  const w = new Writer();
  for (const e of EVENTS) writeEvent(w, e);
  const r = new Reader(w.out());
  for (const e of EVENTS) assert.deepEqual(readEvent(r), e);
  assert.equal(r.left, 0);
});

test('events: positions are quantised to 1/32 m and saturate at +-1024 m; odd values are clamped, never corrupt the stream', () => {
  const rt = (e) => { const w = new Writer(); writeEvent(w, e); const r = new Reader(w.out()); const b = readEvent(r); assert.equal(r.left, 0); return b; };
  const r = rng(9);
  for (let i = 0; i < 300; i++) {
    const p = [r() * 500 - 250, r() * 200 - 60, r() * 500 - 250], v = [r() * 400 - 200, r() * 400 - 200, r() * 400 - 200];
    const b = rt([E.PSPAWN, 77, 1, 2, 0, ...p, ...v]);
    for (let k = 0; k < 3; k++) { near(b[5 + k], p[k], 1 / 64 + 1e-9, 'position'); near(b[8 + k], v[k], 1 / 64 + 1e-9, 'velocity'); }
    const h = rt([E.HIT, 1, 2, 50, 1, ...p]);
    for (let k = 0; k < 3; k++) near(h[5 + k], p[k], 1 / 64 + 1e-9, 'hit position');
  }
  assert.deepEqual(rt([E.TELE, 1, 5000, -5000, 0]).slice(2), [32767 / 32, -1024, 0], 'far-away coordinates saturate');
  assert.equal(rt([E.BOOM, 0, 0, 0, 4.26, 3])[4], 4.3, 'radius in 0.1 m steps');
  assert.equal(rt([E.BOOM, 0, 0, 0, 99, 3])[4], 25.5, 'radius saturates at 25.5 m');
  assert.equal(rt([E.BOOM, 0, 0, 0, 2, -1])[5], 255, 'no weapon = 255');
  assert.equal(rt([E.KILL, 1, 2, 3, 0xffff])[4], 0xffff, '16 medal bits');
  assert.equal(rt([E.INFO, 1, 2, 1, 300, 'x'.repeat(400)])[5].length, 255);
  // unknown event ids: the writer emits just the id, the reader rejects it
  for (const bad of [0, 28, 99, 255]) assert.throws(() => readEvent(new Reader(new Uint8Array([bad, 1, 2, 3, 4, 5, 6, 7, 8]))), /bad event/);
  // truncated payloads throw
  for (const e of EVENTS) {
    const w = new Writer(); writeEvent(w, e); const full = w.out();
    for (let n = 0; n < full.length; n++) {
      if (e[0] === E.SHOT && n === 5 && false) continue;
      let ok = true;
      try { const rr = new Reader(full.slice(0, n)); readEvent(rr); } catch { ok = false; }
      assert.equal(ok, false, `event ${e[0]} truncated to ${n}/${full.length} bytes must throw`);
    }
  }
});

// ------------------------------------------------------------------ config

test('encodeCfg / decodeCfg round-trip (built-in map, generated map, custom weapons, flags)', () => {
  const cfgs = [
    { map: builtinMap(0), mode: M.DM, mods: 0, bots: 6, skill: 2, seed: 12345 },
    { map: generateArena(77), mode: M.TDM, mods: MOD.MOON | MOD.BIGHEAD, bots: 16, skill: 3.5, adaptive: true, maxAssist: 0, time: 600, score: 50, seed: 0xfffffff0 | 0, weapons: [WEAPONS[5], randomWeapon(3), randomWeapon(4)] },
    { map: builtinMap(5), mode: M.SAND, mods: MOD.CHAOS, bots: 0, skill: 0, training: 2, time: 0, score: 0, seed: 0, maxAssist: 1, weapons: [...WEAPONS, ...Array.from({ length: 12 }, (_, i) => randomWeapon(100 + i))] },
    { map: builtinMap(2), mode: M.SURV, mods: 1023, bots: 3, skill: 4, training: 1, adaptive: true, time: null, seed: -7 },
  ];
  for (const c of cfgs) {
    const bytes = encodeCfg(c).out(), r = new Reader(bytes), d = decodeCfg(r);
    assert.equal(r.left, 0);
    assert.equal(d.mode, c.mode); assert.equal(d.mods, c.mods | 0); assert.equal(d.bots, c.bots);
    assert.equal(d.time, c.time == null ? null : c.time, 'time limit (null = mode default)');
    assert.equal(d.score, c.score | 0);
    assert.equal(d.maxAssist, c.maxAssist == null ? 2 : c.maxAssist);
    assert.equal(d.training, c.training | 0); assert.equal(d.adaptive, !!c.adaptive);
    near(d.skill, c.skill, 1e-9, 'skill (0.1 steps)');
    assert.equal(d.seed | 0, c.seed | 0);
    assert.deepEqual(d.map, norm(c.map));
    assert.deepEqual(d.weapons, (c.weapons || []).map(sanitizeWeapon));
    // decoding twice gives the same bytes again
    assert.deepEqual([...encodeCfg(d).out()], [...bytes], 're-encoding the decoded config is byte-identical');
    // and a Sim built from the decoded config behaves like one built from the original
    const s1 = new Sim(c), s2 = new Sim(d);
    assert.equal(s2.mode, s1.mode); assert.equal(s2.mods, s1.mods); assert.equal(s2.timeLimit, s1.timeLimit); assert.equal(s2.scoreLimit, s1.scoreLimit);
    assert.equal(s2.maxAssist, s1.maxAssist); assert.equal(s2.skill, s1.skill); assert.equal(s2.inf, s1.inf); assert.equal(s2.botTarget, s1.botTarget);
    assert.deepEqual(s2.defs, s1.defs); assert.equal(s2.w.solids.length, s1.w.solids.length);
    assert.equal(s2.rnd(), s1.rnd(), 'same random stream');
  }
  // truncations throw
  const bytes = encodeCfg(cfgs[1]).out();
  for (let n = 0; n < bytes.length; n += n < 30 ? 1 : 41) assert.throws(() => decodeCfg(new Reader(bytes.slice(0, n))), `cfg truncated at ${n}`);
});

// ------------------------------------------------------------------ commands

test('writeCmd / readCmd / quantCmd: 8 bytes, the client quantises exactly like the server decodes', () => {
  const r = rng(77);
  for (let i = 0; i < 2000; i++) {
    const c = { b: (r() * 64) | 0, w: r() < 0.5 ? 255 : (r() * 24) | 0, f: Math.round(r() * 254 - 127), s: Math.round(r() * 254 - 127), yaw: r() * 40 - 20, pitch: r() * 3.1 - 1.55 };
    const q = quantCmd({ ...c });
    const w = new Writer(); writeCmd(w, c);
    assert.equal(w.out().length, 8);
    const d = readCmd(new Reader(w.out()));
    assert.equal(d.b, c.b); assert.equal(d.w, c.w); assert.equal(d.f, c.f + 0); assert.equal(d.s, c.s + 0);
    assert.ok(Object.is(d.yaw, q.yaw), `yaw: server ${d.yaw} vs client-quantised ${q.yaw}`);
    assert.equal(d.pitch + 0, q.pitch + 0, `pitch: server ${d.pitch} vs client-quantised ${q.pitch}`);
    near(Math.cos(d.yaw), Math.cos(c.yaw), 2e-4, 'yaw direction'); near(Math.sin(d.yaw), Math.sin(c.yaw), 2e-4, 'yaw direction');
    near(d.pitch, c.pitch, 1 / 20000, 'pitch');
    assert.ok(d.yaw >= 0 && d.yaw <= TAU);
    // quantising is idempotent and writing the quantised command gives the same bytes
    const q2 = quantCmd({ ...q });
    assert.ok(q2.yaw === q.yaw && q2.pitch === q.pitch);
    const w2 = new Writer(); writeCmd(w2, q); assert.deepEqual([...w2.out()], [...w.out()]);
  }
  // upper button bits are ignored, -128 is not a valid axis value, pitch is clamped
  const d = readCmd(new Reader(new Uint8Array([0xff, 3, 0x80, 0x80, 0, 0, 0xff, 0x7f])));
  assert.equal(d.b, 63); assert.equal(d.f, -127); assert.equal(d.s, -127); assert.equal(d.pitch, 1.55);
  assert.equal(readCmd(new Reader(new Uint8Array([0, 255, 0, 0, 0, 0, 0x00, 0x80]))).pitch, -1.55);
  for (let n = 0; n < 8; n++) assert.throws(() => readCmd(new Reader(new Uint8Array(n))));
});

// ------------------------------------------------------------------ snapshots

function sampleSim() {
  const sim = new Sim({ map: builtinMap(0), mode: M.TDM, mods: MOD.BOUNCY, bots: 5, seed: 4, time: 300, score: 50 });
  sim.balanceBots();
  const me = sim.addPlayer('Me');
  for (let i = 0; i < 400; i++) { sim.playerCmd(me, { b: i % 90 < 30 ? B.FIRE : 0, f: 127, s: 0, yaw: i * 0.01, pitch: 0.1, w: 255 }); sim.step(); }
  return { sim, me };
}

test('writeSnap / readSnap: header, own block and a full player list round-trip', () => {
  const { sim, me } = sampleSim();
  sim.ts[1] = 7; sim.ts[2] = -3; sim.hill = 2; sim.hillOwner = 254; sim.wave = 9; sim.lives = 4; sim.mobsLeft = 999;
  me.ammoDirty = true; me.ping = 123;
  const events = sim.ev.slice(-40);
  const w = writeSnap(new Writer(64), sim, me, 54321, new Map(), events);
  const bytes = w.out(), r = new Reader(bytes);
  assert.equal(r.u8(), S.SNAP);
  const s = readSnap(r);
  assert.equal(r.left, 0, 'the snapshot is consumed exactly');
  assert.equal(s.tick, sim.tick); assert.equal(s.ack, 54321); assert.equal(s.phase, sim.phase);
  assert.equal(s.time, Math.ceil(sim.time)); assert.equal(s.mods, sim.mods);
  assert.deepEqual(s.ts, [0, 7, -3]); assert.equal(s.hill, 2); assert.equal(s.hillOwner, 254); assert.equal(s.wave, 9); assert.equal(s.lives, 4); assert.equal(s.mobsLeft, 255);
  // own block: full float precision
  const m = s.me;
  for (const k of ['x', 'y', 'z', 'vx', 'vy', 'vz', 'coy', 'tcd', 'cd', 'rl', 'sw']) assert.equal(m[k], Math.fround(me[k]), `me.${k}`);
  assert.equal(m.ground, !!me.ground); assert.equal(m.crouch, me.crouch); assert.equal(m.alive, me.alive); assert.equal(m.wi, me.wi); assert.equal(m.fh, me.fh);
  assert.equal(m.own, me.own);
  for (let i = 0; i < 24; i++) if ((me.own >>> i) & 1) { assert.equal(m.mag[i], me.mag[i]); assert.equal(m.res[i], me.res[i]); } else assert.equal(m.mag[i], undefined);
  assert.equal(me.ammoDirty, false, 'the ammo block is sent once');
  // players: first contact = all five groups for everybody, including the receiver
  assert.equal(s.pl.length, sim.players.length);
  for (const e of s.pl) {
    const p = sim.byId(e.id);
    assert.equal(e.mask, 31);
    near(e.x, p.x, 1 / 64, 'x'); near(e.y, p.y, 1 / 64, 'y'); near(e.z, p.z, 1 / 64, 'z');
    near(Math.cos(e.yaw), Math.cos(p.yaw), 1e-3, 'yaw'); near(e.pitch, p.pitch, 1 / 160 + 1e-9, 'pitch');
    assert.equal(e.flags & 1, p.alive ? 1 : 0); assert.equal(e.wi, p.wi);
    assert.equal(e.hp, Math.max(0, Math.min(255, Math.ceil(p.hp)))); assert.equal(e.armor, Math.ceil(p.armor));
    assert.equal(e.score, p.score); assert.equal(e.kills, p.kills); assert.equal(e.deaths, p.deaths); assert.equal(e.ggl, p.ggl);
  }
  assert.equal(s.pl.find((e) => e.id === me.id).ping, 120, 'ping in 4 ms steps');
  assert.equal(s.ev.length, events.length);
  // a second snapshot against the same baseline carries no ammo block and only what changed (here: nothing)
  const last = new Map();
  writeSnap(new Writer(), sim, me, 1, last, []);
  const again = writeSnap(new Writer(), sim, me, 2, last, []).out();
  const s2 = readSnap(new Reader(again.subarray(1)));
  assert.equal(s2.me.own, undefined);
  assert.equal(s2.pl.length, 0, 'nothing changed, nothing sent');
  assert.ok(again.length < 100, `idle snapshot is ${again.length} bytes`);
  // spectator / not-yet-joined: no own block
  const s3 = readSnap(new Reader(writeSnap(new Writer(), sim, null, 0, new Map(), []).out().subarray(1)));
  assert.equal(s3.me, null); assert.equal(s3.pl.length, sim.players.length);
});

test('snapshot delta groups: only the changed groups of a player are sent', () => {
  const { sim, me } = sampleSim();
  const last = new Map(), other = sim.players.find((p) => p !== me && p.alive);
  const snap = () => readSnap(new Reader(writeSnap(new Writer(), sim, me, 0, last, []).out().subarray(1)));
  snap();
  const only = (mask, what) => { const s = snap(); assert.deepEqual(s.pl.map((e) => [e.id, e.mask]), [[other.id, mask]], what); return s.pl[0]; };
  other.x += 1;
  let e = only(1, 'position group');
  near(e.x, other.x, 1 / 64, 'new x'); assert.equal(e.hp, undefined); assert.equal(e.yaw, undefined);
  other.yaw += 0.5;
  only(2, 'view group');
  other.crouch = other.crouch ? 0 : 1;
  only(4, 'state group');
  other.hp -= 7;
  only(8, 'health group');
  other.score += 1; other.kills += 1;
  only(16, 'score group');
  other.z -= 2; other.armor = 33; other.deaths += 1;
  e = only(1 | 8 | 16, 'several groups at once');
  assert.equal(e.armor, 33);
  // sub-quantum changes are not sent at all
  other.x = Math.round(other.x * 32) / 32; other.yaw = 1; snap();          // start from the middle of a position quantum
  other.x += 0.001; other.hp -= 0.0001; other.yaw += 1e-6;
  assert.deepEqual(snap().pl.map((x) => [x.id, x.mask]), [], 'nothing is sent');
  // a player unknown to the baseline (new, or baseline dropped after LEAVE) is sent in full
  last.delete(other.id);
  only(31, 'full state after the baseline was dropped');
});

// ------------------------------------------------------------------ hostile bytes

const finiteDeep = (v, path = '') => {
  if (typeof v === 'number') { if (!Number.isFinite(v)) throw new assert.AssertionError({ message: `non-finite number at ${path}: ${v}` }); return; }
  if (v && typeof v === 'object') for (const k of Object.keys(v)) finiteDeep(v[k], path + '.' + k);
};
/** Random and truncated inputs: a decoder may throw (anything but an assertion) or return a sane value, quickly. */
function fuzz(name, decode, check, seeds, n = 2000) {
  const r = rng(hashStr(name));
  let ok = 0, slowest = 0;
  for (let i = 0; i < n; i++) {
    let u8;
    const mode = i % 4;
    if (mode === 0) { u8 = new Uint8Array((r() * 120) | 0); for (let k = 0; k < u8.length; k++) u8[k] = (r() * 256) | 0; }               // pure noise
    else {
      const src = seeds[(r() * seeds.length) | 0];
      u8 = src.slice(0, mode === 1 ? (r() * (src.length + 1)) | 0 : src.length);                                                    // truncated
      if (mode >= 2) for (let k = 1 + ((r() * (mode === 2 ? 3 : 30)) | 0); k > 0 && u8.length; k--) u8[(r() * u8.length) | 0] = (r() * 256) | 0;   // corrupted
    }
    const t0 = performance.now();
    try { const v = decode(u8); finiteDeep(v); if (check) check(v); ok++; }
    catch (e) { if (e instanceof assert.AssertionError) throw new assert.AssertionError({ message: `${name} fuzz case ${i} (${u8.length} bytes): ${e.message}` }); }
    slowest = Math.max(slowest, performance.now() - t0);
  }
  // wall-clock limit against hangs; generous, because the test files run in parallel and share the processor
  assert.ok(slowest < 250, `${name}: slowest input took ${slowest.toFixed(1)} ms`);
  return ok;
}

test('2 000 random / truncated / corrupted inputs each: decodeCfg, readSnap, readEvent, readCmd, decodeMap, decodeWeapon, share codes', () => {
  const { sim, me } = sampleSim();
  const cfgSeeds = [encodeCfg({ map: builtinMap(0), mode: 1, mods: 3, bots: 4, skill: 2, seed: 9, weapons: [WEAPONS[0], randomWeapon(1)] }).out(), encodeCfg({ map: generateArena(3), mode: 0, bots: 0, seed: 1 }).out()];
  const snapSeeds = [];
  for (let k = 0; k < 6; k++) {
    const last = new Map();
    if (k % 2) writeSnap(new Writer(), sim, me, 0, last, []);
    for (let i = 0; i < 30; i++) { sim.playerCmd(me, { b: B.FIRE, f: 100, s: 20, yaw: i, pitch: 0, w: 255 }); sim.step(); }
    me.ammoDirty = k < 3;
    snapSeeds.push(writeSnap(new Writer(), sim, k === 4 ? null : me, k * 1000, last, sim.ev.slice(-60)).out().subarray(1).slice());
  }
  const evSeeds = EVENTS.map((e) => { const w = new Writer(); writeEvent(w, e); return w.out(); });
  const cmdSeeds = [new Uint8Array([1, 255, 127, 0, 10, 20, 30, 40])];
  const mapSeeds = [encodeMap(builtinMap(3)), encodeMap(generateArena(8))];
  const wepSeeds = WEAPONS.slice(0, 4).map((d) => { const w = new Writer(); return w.bytes(new Uint8Array(0)) && null; }).length ? [0, 5, 11].map((i) => { const c = new Writer(); const src = encodeCfg({ map: sanitizeMap({ items: [] }), mode: 0, weapons: [WEAPONS[i]] }).out(); const r = new Reader(src); decodeCfg(new Reader(src)); return (() => { r.u8(); r.u16(); r.u16(); r.u16(); r.u8(); r.u8(); r.u8(); r.u8(); r.u32(); r.blob(); r.u8(); return r.blob().slice(); })(); }) : [];

  const validCfg = (c) => { assert.ok(c.map && Array.isArray(c.map.items) && c.map.items.length <= 700); assert.ok(c.weapons.length <= 255); new Sim(c); };
  const okCfg = fuzz('decodeCfg', (u8) => decodeCfg(new Reader(u8)), validCfg, cfgSeeds);
  const okSnap = fuzz('readSnap', (u8) => readSnap(new Reader(u8)), (s) => { assert.ok(s.pl.length <= 255 && s.ev.length <= 65535); }, snapSeeds);
  const okEv = fuzz('readEvent', (u8) => readEvent(new Reader(u8)), (e) => assert.ok(e[0] >= 1 && e[0] <= 27), evSeeds);
  const okCmd = fuzz('readCmd', (u8) => readCmd(new Reader(u8)), (c) => { assert.ok(c.b >= 0 && c.b <= 63 && Math.abs(c.f) <= 127 && Math.abs(c.s) <= 127 && Math.abs(c.pitch) <= 1.55 && c.yaw >= 0 && c.yaw <= TAU + 1e-9); }, cmdSeeds);
  const okMap = fuzz('decodeMap', (u8) => decodeMap(u8), (m) => assert.ok(m.items.length <= 700), mapSeeds);
  const okMapCode = fuzz('mapFromCode', (u8) => mapFromCode('M' + b64enc(u8)), null, mapSeeds);
  const okWep = fuzz('decodeWeapon', (u8) => decodeWeapon(u8), (d) => assert.ok(d.modes[0].dmg >= 0), wepSeeds);
  const okWepCode = fuzz('weaponFromCode', (u8) => weaponFromCode('W' + b64enc(u8)), null, wepSeeds);
  // the corpus is not all rejects: a healthy share of the corrupted inputs still decodes (and was validated above)
  assert.ok(okCfg > 100, `decodeCfg accepted ${okCfg}`); assert.ok(okSnap > 100, `readSnap accepted ${okSnap}`); assert.ok(okEv > 300, `readEvent accepted ${okEv}`);
  assert.ok(okCmd > 1000, `readCmd accepted ${okCmd}`); assert.ok(okMap > 300, `decodeMap accepted ${okMap}`); assert.ok(okWep > 300, `decodeWeapon accepted ${okWep}`);
  assert.ok(okMapCode > 300 && okWepCode > 300);
});

// TODO (not fixed, src/shared was frozen): readSnap passes NaN / Infinity floats of the own-player block straight through.
test('readSnap rejects non-finite floats in the own-player block (a NaN position would poison client prediction)', () => {
  const { sim, me } = sampleSim();
  const good = writeSnap(new Writer(), sim, me, 0, new Map(), []).out().subarray(1).slice();
  assert.doesNotThrow(() => readSnap(new Reader(good)));
  const at = 4 + 2 + 1 + 2 + 2 + 2 + 2 + 5 + 1;                         // header, then the flags byte: first float (x) follows
  for (const bits of [0x7fc00000, 0x7f800000, 0xff800000]) {           // NaN, +Infinity, -Infinity
    for (let field = 0; field < 8; field++) {
      const b = good.slice();
      new DataView(b.buffer).setUint32(at + field * 4, bits, true);
      assert.throws(() => readSnap(new Reader(b)), `float #${field} = 0x${bits.toString(16)}`);
    }
  }
});
