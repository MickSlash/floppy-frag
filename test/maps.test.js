// Map content: built-ins, generator, sanitiser, binary format and share codes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { T, PK } from '../src/shared/defs.js';
import { rng, b64enc, Writer } from '../src/shared/util.js';
import {
  THEMES, MAP_NAMES, builtinMap, rangeMap, generateArena, sanitizeMap, encodeMap, decodeMap, mapCode, mapFromCode,
} from '../src/shared/maps.js';
import { buildWorld } from '../src/shared/world.js';

const POINT = new Set([T.SPAWN, T.PICK, T.LIGHT]);
/** The built-in recipes contain a few -0 coordinates (from rot90); JSON and the binary format turn them into +0. */
const norm = (m) => ({ ...m, items: m.items.map((it) => it.map((v) => v + 0)) });
function assertValidMap(m, what = 'map') {
  assert.equal(typeof m.name, 'string');
  assert.ok(m.name.length >= 1 && m.name.length <= 24, `${what}: name length ${m.name.length}`);
  assert.equal(/[<>&"'\u0000-\u001f\u007f]/.test(m.name), false, `${what}: clean name`);
  assert.ok(Number.isInteger(m.theme) && m.theme >= 0 && m.theme < THEMES.length, `${what}: theme ${m.theme}`);
  assert.ok(Number.isInteger(m.seed) && m.seed >= 0 && m.seed <= 0xffffffff, `${what}: seed ${m.seed}`);
  assert.ok(Array.isArray(m.items) && m.items.length <= 700, `${what}: item count`);
  const int = Number.isInteger;
  for (const it of m.items) {
    const bad = (why) => assert.fail(`${what}: ${why} (${it})`);       // messages are only built on failure (this runs in fuzz loops)
    if (it.length !== 10) bad('item length');
    for (const v of it) if (typeof v !== 'number' || !Number.isFinite(v)) bad('finite numbers only');
    const [t, x, y, z, sx, sy, sz, rot, col, arg] = it;
    if (!int(t) || t < 0 || t > T.DECO) bad('type');
    if (Math.abs(x) > 250 || Math.abs(z) > 250 || y < -60 || y > 120) bad('position in range');
    if (!int(x * 2) || !int(y * 2) || !int(z * 2) || !int(sx * 2) || !int(sz * 2)) bad('on the 0.5 m grid');
    if (POINT.has(t)) { if (sx !== 1 || sy !== 1 || sz !== 1) bad('point items have unit size'); }
    else {
      if (sx < 0.5 || sx > 120 || sz < 0.5 || sz > 120 || sy < 0.2 || sy > 120) bad('size in range');
      if (t === T.PAD ? sy !== 0.2 : !(sy === 0.2 || int(sy * 2))) bad('height: pads are 0.2 m, everything else on the grid or a 0.2 m plate');
    }
    if (!int(rot) || rot < 0 || rot > 3 || !int(col) || col < 0 || col > 15 || !int(arg) || arg < 0 || arg > 255) bad('rot / colour / arg range');
  }
}

test('six built-in maps: valid, cached, fixed points of sanitizeMap, with spawns/pickups/hill', () => {
  assert.equal(MAP_NAMES.length, 6);
  for (let i = 0; i < 6; i++) {
    const m = builtinMap(i);
    assert.equal(m.name, MAP_NAMES[i]);
    assertValidMap(m, m.name);
    assert.equal(builtinMap(i), m, 'cached');
    assert.deepEqual(sanitizeMap(m), m, `${m.name} is a fixed point`);
    assert.deepEqual(sanitizeMap(JSON.parse(JSON.stringify(m))), norm(m), 'survives JSON');
    const w = buildWorld(m);
    assert.ok(w.spawns.length >= 8, `${m.name}: ${w.spawns.length} spawns`);
    assert.ok(w.picks.length >= 10, `${m.name}: ${w.picks.length} pickups`);
    assert.ok(w.hills.length >= 1, `${m.name}: has a hill`);
    assert.ok(w.picks.some((p) => p.kind >= PK.WEAPON) && w.picks.some((p) => p.kind === PK.HP), `${m.name}: weapons and health`);
    for (const p of w.picks) assert.ok(p.kind <= PK.AMMO || (p.kind >= PK.WEAPON && p.kind < PK.WEAPON + 18), `${m.name}: pickup kind ${p.kind} exists`);
    for (const t of w.teles) assert.ok(t.dest >= 0, `${m.name}: every teleporter leads somewhere`);
    assert.ok(m.items.length < 400);
  }
  assert.equal(builtinMap(-5), builtinMap(0), 'index is clamped');
  assert.equal(builtinMap(99), builtinMap(5));
  assert.equal(builtinMap('x'), builtinMap(0));
  const r = sanitizeMap(rangeMap());
  assertValidMap(r, 'range');
  assert.ok(buildWorld(r).spawns.length >= 2);
});

test('team modes: the maps with team spawns offer both teams the same number', () => {
  for (let i = 0; i < 6; i++) {
    const w = buildWorld(builtinMap(i));
    const t1 = w.spawns.filter((s) => s.team === 1).length, t2 = w.spawns.filter((s) => s.team === 2).length;
    assert.equal(t1, t2, `${MAP_NAMES[i]}: team spawn counts ${t1} / ${t2}`);
  }
});

test('decodeMap(encodeMap(m)) deep-equals for built-ins and generated maps; codes round-trip', () => {
  const maps = [0, 1, 2, 3, 4, 5].map(builtinMap).concat([sanitizeMap(rangeMap())]);
  for (let s = 0; s < 40; s++) maps.push(generateArena(s * 977 + 3));
  for (const m of maps) {
    const bytes = encodeMap(m);
    assert.equal(bytes.length, 1 + 1 + 1 + Buffer.byteLength(m.name) + 4 + 2 + 12 * m.items.length, 'header + 12 bytes per item');
    assert.deepEqual(decodeMap(bytes), norm(m), m.name);
    const code = mapCode(m);
    assert.match(code, /^M[A-Za-z0-9_-]+$/);
    assert.deepEqual(mapFromCode(code), norm(m));
    assert.deepEqual(mapFromCode(' ' + code + '\r\n'), norm(m), 'whitespace around a pasted code');
    assert.deepEqual(mapFromCode(code.replace(/(.{60})/g, '$1\n')), norm(m), 'line-wrapped code');
  }
});

test('sanitizeMap output always survives the binary format unchanged (random maps)', () => {
  const r = rng(31337);
  for (let i = 0; i < 300; i++) {
    const items = [];
    for (let k = (r() * 40) | 0; k >= 0; k--) {
      items.push([(r() * 11) | 0, r() * 600 - 300, r() * 250 - 80, r() * 600 - 300, r() * 140, r() * 140, r() * 140, (r() * 9) | 0, (r() * 20) | 0, (r() * 300) | 0]);
    }
    const m = sanitizeMap({ name: 'Rnd ' + i, theme: (r() * 9) | 0, seed: (r() * 2 ** 33) - 5, items });
    assertValidMap(m, 'random ' + i);
    assert.deepEqual(sanitizeMap(m), m, `random ${i}: idempotent`);
    assert.deepEqual(decodeMap(encodeMap(m)), norm(m), `random ${i}: binary round-trip`);
    assert.deepEqual(mapFromCode(mapCode(m)), norm(m));
  }
});

test('jump pads of any authored thickness survive sharing (pad height is not on the wire)', () => {
  const m = sanitizeMap({ name: 'Pads', items: [[T.BOX, 0, -1, 0, 10, 1, 10, 0, 0, 0], [T.PAD, 1, 0, 1, 2, 1, 2, 1, 3, 0x45], [T.PAD, 5, 0, 5, 2, 0.4, 2, 0, 3, 5], [T.PAD, 7, 0, 7, 2, NaN, 2, 0, 3, 5]] });
  assertValidMap(m);
  assert.deepEqual(decodeMap(encodeMap(m)), m, 'what the author sees is what everyone else gets');
  const a = buildWorld(m).pads, b = buildWorld(mapFromCode(mapCode(m))).pads;
  assert.deepEqual(a, b, 'identical pad trigger volumes on both sides');
});

test('a full-size map (700 items) still fits in a share code', () => {
  const items = [[T.BOX, -50, -1, -50, 100, 1, 100, 0, 0, 0], [T.SPAWN, 0, 0, 0, 1, 1, 1, 0, 0, 0]];
  for (let i = 0; items.length < 700; i++) items.push([T.BOX, -40 + (i % 40) * 2, 0, -40 + Math.floor(i / 40) * 2, 1, 1 + (i % 3), 1, i & 3, i & 15, i & 255]);
  const m = sanitizeMap({ name: 'W'.repeat(24), theme: 5, seed: 0xffffffff, items });
  assert.equal(m.items.length, 700);
  const code = mapCode(m);
  assert.ok(code.length <= 12000, `code length ${code.length}`);
  assert.deepEqual(mapFromCode(code), m);
});

test('sanitizeMap survives garbage', () => {
  const junk = [null, undefined, 0, 7, NaN, 'map', '', true, [], [1, 2], () => 0, new Date(), { items: null }, { items: 'abc' }, { items: 5 }, { items: {} }, { items: { length: 3, 0: [0, 0, 0, 0, 1, 1, 1, 0, 0, 0] } },
    { items: [null, undefined, 5, 'x', {}, [], [NaN], ['a', 'b'], [[]], [{}], () => 1] }, { name: {}, theme: {}, seed: {}, items: [[{}, [], '', null, undefined, NaN, Infinity, -Infinity, 1e308, -1e308]] },
    JSON.parse('{"__proto__":{"items":[[0,0,0,0,1,1,1,0,0,0]]},"name":"__proto__"}')];
  junk.forEach((j, i) => {
    let m;
    assert.doesNotThrow(() => { m = sanitizeMap(j); }, `junk ${i}`);
    assertValidMap(m, 'junk ' + i);
    assert.deepEqual(decodeMap(encodeMap(j)), norm(m));
  });
  assert.deepEqual(sanitizeMap(null), { name: 'Untitled', theme: 0, seed: 0, items: [] });
  assert.equal(sanitizeMap({ items: [[], [0], ['1', '2', '3', '4', '5', '6', '7', '1', '2', '3']] }).items.length, 3, 'short and string items are coerced');
  assert.deepEqual(sanitizeMap({ items: [['1', '2', '3', '4', '5', '6', '7', '1', '2', '3']] }).items[0], [1, 2, 3, 4, 5, 6, 7, 1, 2, 3]);
  assert.deepEqual(sanitizeMap({ items: [[0]] }).items[0], [0, 0, 0, 0, 0.5, 0.2, 0.5, 0, 0, 0], 'missing numbers default to 0, sizes to the minimum');
  // unknown item types are dropped, not turned into something else
  assert.equal(sanitizeMap({ items: [[-1, 0, 0, 0, 1, 1, 1, 0, 0, 0], [11, 0, 0, 0, 1, 1, 1, 0, 0, 0], [999, 0, 0, 0, 1, 1, 1, 0, 0, 0], [T.DECO, 0, 0, 0, 1, 1, 1, 0, 0, 0]] }).items.length, 1);
  // out-of-range values are clamped
  const c = sanitizeMap({ name: '  <b>Evil</b>\u0000 name that is far too long for the limit ', theme: 77, seed: -1, items: [[T.BOX, 1e9, -1e9, -1e9, 1e9, 1e9, -5, 7, 99, 999], [T.RAMP, 0.26, 0.24, -0.26, 0.1, 0.1, 0.1, -1, -4, -9], [T.SPAWN, 3.3, 0, 0, 50, 50, 50, 5, 0, 300]] });
  assert.equal(c.name, 'bEvil/b name that is far');
  assert.equal(c.theme, THEMES.length - 1);
  assert.equal(c.seed, 0xffffffff);
  assert.deepEqual(c.items[0], [T.BOX, 250, -60, -250, 120, 120, 0.5, 3, 15, 255]);
  assert.deepEqual(c.items[1].map((v) => v + 0), [T.RAMP, 0.5, 0, -0.5, 0.5, 0.2, 0.5, 3, 0, 0]);
  assert.deepEqual(c.items[2], [T.SPAWN, 3.5, 0, 0, 1, 1, 1, 1, 0, 255]);
  assert.equal(sanitizeMap({ theme: -3 }).theme, 0);
  assert.equal(sanitizeMap({ theme: NaN }).theme, 0);
  assert.equal(sanitizeMap({ seed: NaN }).seed, 0);
  assert.equal(sanitizeMap({ seed: 2 ** 32 + 5 }).seed, 5);
  // 100 000 items are capped at 700 quickly
  const t0 = performance.now();
  const big = sanitizeMap({ items: Array.from({ length: 100000 }, (_, i) => [T.BOX, i % 100, 0, 0, 1, 1, 1, 0, 0, 0]) });
  assert.equal(big.items.length, 700);
  assert.ok(performance.now() - t0 < 500);
  assert.equal(decodeMap(encodeMap({ items: Array.from({ length: 100000 }, () => [0, 0, 0, 0, 1, 1, 1, 0, 0, 0]) })).items.length, 700);
  assert.equal(({}).items, undefined, 'Object.prototype was not polluted');
});

test('decodeMap / mapFromCode: truncated, garbage and oversized input throws or yields a valid map, never hangs', () => {
  const good = encodeMap(builtinMap(0)), code = mapCode(builtinMap(0));
  for (let n = 0; n < good.length; n += n < 40 ? 1 : 37) assert.throws(() => decodeMap(good.slice(0, n)), `truncated at ${n}`);
  assert.throws(() => decodeMap(good.slice(0, good.length - 1)));
  for (let n = 0; n < code.length - 1; n += n < 60 ? 1 : 53) assert.throws(() => mapFromCode(code.slice(0, n)), `code truncated at ${n}`);
  const v = good.slice(); v[0] = 9;
  assert.throws(() => decodeMap(v), /version/);
  // an item count above the limit is refused before any item is read
  const w = new Writer(); w.u8(1).u8(0).str('x').u32(0).u16(701);
  assert.throws(() => decodeMap(w.out()), /too big/);
  const w2 = new Writer(); w2.u8(1).u8(0).str('x').u32(0).u16(65535);
  assert.throws(() => decodeMap(w2.out()));
  for (const s of ['', 'M', 'W' + code.slice(1), 'map', 'M????', 'M' + 'A'.repeat(12000), null, undefined, 123, {}]) assert.throws(() => mapFromCode(s), `garbage ${String(s).slice(0, 12)}`);
  // subarray views (as produced by the network reader) decode correctly
  const padded = new Uint8Array(good.length + 20); padded.set(good, 7);
  assert.deepEqual(decodeMap(padded.subarray(7, 7 + good.length)), norm(builtinMap(0)));
  const r = rng(555);
  let ok = 0, slowest = 0;
  for (let i = 0; i < 2000; i++) {
    let u8;
    if (i % 2) {                                                        // random bytes behind a plausible header
      const len = (r() * 200) | 0; u8 = new Uint8Array(len);
      for (let k = 0; k < len; k++) u8[k] = (r() * 256) | 0;
      if (len > 8 && r() < 0.8) { u8[0] = 1; u8[2] = (r() * 4) | 0; const at = 3 + u8[2] + 4; if (at + 1 < len) { u8[at] = (r() * 12) | 0; u8[at + 1] = 0; } }
    } else {                                                            // a real map with random bytes flipped and a random cut
      u8 = good.slice(0, r() < 0.5 ? good.length : (r() * good.length) | 0);
      for (let k = (r() * 8) | 0; k > 0; k--) u8[(r() * u8.length) | 0] = (r() * 256) | 0;
    }
    const t0 = performance.now();
    for (const f of [() => decodeMap(u8), () => mapFromCode('M' + b64enc(u8))]) {
      try { assertValidMap(f(), 'fuzz ' + i); ok++; } catch (e) { assert.ok(!(e instanceof assert.AssertionError), `fuzz ${i}: ${e.message}`); }
    }
    slowest = Math.max(slowest, performance.now() - t0);
  }
  assert.ok(ok > 200, `${ok} fuzzed blobs decoded, all of them valid`);
  // wall-clock limit against hangs; generous, because the test files run in parallel and share the processor
  assert.ok(slowest < 250, `slowest decode ${slowest.toFixed(1)} ms`);
});

test('generateArena: deterministic per seed, different across seeds, well-formed', () => {
  const seen = new Set();
  for (let seed = 0; seed < 60; seed++) {
    const m = generateArena(seed);
    assertValidMap(m, 'arena ' + seed);
    assert.deepEqual(generateArena(seed), m, `seed ${seed} is deterministic`);
    assert.equal(m.seed, seed);
    assert.equal(m.name, 'Arena #' + seed);
    assert.deepEqual(sanitizeMap(m), m);
    seen.add(JSON.stringify(m.items));
    const w = buildWorld(m);
    // everything lies inside the boundary walls
    for (const it of m.items) assert.ok(it[1] >= w.x0 && it[1] + it[4] <= w.x1 && it[3] >= w.z0 && it[3] + it[6] <= w.z1, `arena ${seed}: item inside the shell (${it})`);
    // 2-fold rotational symmetry of the spawn points, teams swapped
    for (const s of w.spawns) assert.ok(w.spawns.some((q) => Math.abs(q.x + s.x) < 1e-9 && Math.abs(q.z + s.z) < 1e-9 && q.team === 3 - s.team), `arena ${seed}: mirrored spawn for the other team`);
    assert.ok(w.picks.some((p) => p.kind === PK.MEGA), 'centre mega health');
    assert.equal(w.hills.length, 1);
  }
  assert.ok(seen.size >= 58, 'seeds give different layouts');
  assert.deepEqual(generateArena(-1), generateArena(0xffffffff), 'seeds are taken as uint32');
  assert.deepEqual(generateArena(2 ** 32 + 7).items, generateArena(7).items);
  assertValidMap(generateArena(NaN)); assertValidMap(generateArena(undefined)); assertValidMap(generateArena('abc')); assertValidMap(generateArena(1e300));
});
