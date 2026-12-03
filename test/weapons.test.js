// Weapon schema, share codes, per-tick weapon handling and the effect of every fire kind inside a Sim.
import test from 'node:test';
import assert from 'node:assert/strict';
import { T, B, M, E, MOD, DT, PHASE, MAX_WEAPONS } from '../src/shared/defs.js';
import { rng, b64enc, b64dec } from '../src/shared/util.js';
import {
  K, F, WEAPONS, WI, sanitizeWeapon, encodeWeapon, decodeWeapon, weaponCode, weaponFromCode, randomWeapon,
  initWeapons, giveWeapon, wepStep, weaponScore,
} from '../src/shared/weapons.js';
import { sanitizeMap } from '../src/shared/maps.js';
import { Sim } from '../src/shared/sim.js';

const BUDGET = 420;   // "power budget" of sanMode() in weapons.js
/** The budget formula as documented in weapons.js: damage per second, scaled for splash, cost and beams. */
const power = (m) => (m.dmg * m.n + m.combo) * (m.chg ? Math.min(m.rate, 1 / m.chg) : m.rate) * (m.flags & F.HOOK ? 1 : 1 + m.rad / 3) * (1 + 0.45 * m.chain) * (m.pc ? 1.25 : 1) * (1 + m.dur / 8) / m.cost * (m.k === K.BEAM ? 1.6 : 1);
const RANGES = {
  k: [0, 4], dmg: [0, 250], rate: [0.2, 25], spread: [0, 25], n: [1, 12], spd: [2, 250], grav: [0, 3], bnc: [0, 10], rad: [0, 10], knock: [-30, 30],
  self: [0, 30], life: [0.2, 20], cost: [1, 20], auto: [0, 1], flags: [0, 255], ps: [0, 11], psz: [0.1, 4], head: [1, 4], rec: [0, 10], fx: [0, 8],
  sw: [0, 4], sf0: [3, 250], sf1: [1, 250], sd: [0.03, 1.5], sn: [0, 1], chg: [0, 3], chain: [0, 3], pc: [0, 1],
  pull: [0, 40], combo: [0, 150], ck: [0, 20], al: [0, 1], dur: [0, 8], bug: [0, 50], sub: [0, 8], cap: [0, 250], cr: [0, 6],
};
function assertValidWeapon(d, what = 'weapon') {
  assert.equal(typeof d.name, 'string'); assert.ok(d.name.length >= 1 && d.name.length <= 20, `${what}: name length`);
  const inR = (v, lo, hi, k) => assert.ok(typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi, `${what}: ${k}=${v} not in [${lo}, ${hi}]`);
  inR(d.hue, 0, 359, 'hue'); inR(d.body, 0, 13, 'body'); inR(d.ocR, 0, 50, 'ocR'); inR(d.enK, 0, 50, 'enK'); inR(d.chr, 0, 7, 'chr'); inR(d.ocM, 0, 1, 'ocM'); inR(d.am2, 0, 9, 'am2'); inR(d.cd2, 0, 20, 'cd2'); inR(d.en, 0, 5, 'en'); inR(d.ocT, 0, 10, 'ocT'); inR(d.ocB, 0, 50, 'ocB'); inR(d.heat, 0, 50, 'heat'); inR(d.cool, 5, 100, 'cool'); inR(d.size, 0.5, 1.8, 'size'); inR(d.parts, 0, 4095, 'parts');
  inR(d.mag, 1, 200, 'mag'); inR(d.res, 0, 999, 'res'); inR(d.reload, 0.2, 6, 'reload');
  for (const k of ['hue', 'body', 'parts', 'mag', 'res']) assert.ok(Number.isInteger(d[k]), `${what}: ${k} is an integer`);
  assert.equal(d.modes.length, 2);
  assert.ok(d.modes[0] && typeof d.modes[0] === 'object', `${what}: primary mode exists`);
  assert.notEqual(d.modes[0].k, K.ZOOM, `${what}: zoom can never be the primary mode`);
  for (const m of d.modes) {
    if (m === null) continue;
    assert.deepEqual(Object.keys(m).sort(), Object.keys(RANGES).sort(), `${what}: mode has exactly the schema fields`);
    for (const [k, [lo, hi]] of Object.entries(RANGES)) inR(m[k], lo, hi, k);
    for (const k of ['k', 'n', 'bnc', 'cost', 'auto', 'flags', 'ps', 'fx', 'sw']) assert.ok(Number.isInteger(m[k]), `${what}: ${k} is an integer`);
    assert.ok(m.cost <= d.mag, `${what}: a shot never costs more than the magazine holds`);
    if (m.k !== K.ZOOM) assert.ok(power(m) <= BUDGET + 1e-6 || m.dmg <= 1, `${what}: power ${power(m).toFixed(1)} exceeds the budget`);
  }
}

// ------------------------------------------------------------------ schema, sanitiser, codes

test('all 18 built-in weapons are valid and are fixed points of sanitizeWeapon', () => {
  assert.equal(WEAPONS.length, 18);
  assert.equal(Object.keys(WI).length, 18);
  WEAPONS.forEach((d, i) => {
    assertValidWeapon(d, d.name);
    assert.deepEqual(sanitizeWeapon(d), d, `${i} ${d.name}`);
    assert.deepEqual(sanitizeWeapon(JSON.parse(JSON.stringify(d))), d, `${d.name} survives JSON`);
  });
  assert.equal(new Set(WEAPONS.map((d) => d.name)).size, 18, 'unique names');
});

test('weapon codes round-trip exactly for built-ins and 200 random weapons', () => {
  for (const d of WEAPONS) {
    const code = weaponCode(d);
    assert.match(code, /^W[A-Za-z0-9_-]+$/);
    assert.ok(code.length <= 400);
    assert.deepEqual(weaponFromCode(code), d, d.name);
    assert.deepEqual(decodeWeapon(encodeWeapon(d)), d);
    assert.deepEqual(weaponFromCode('  ' + code + '\n'), d, 'surrounding whitespace is ignored');
  }
  const names = new Set();
  for (let seed = 0; seed < 200; seed++) {
    const d = randomWeapon(seed);
    assertValidWeapon(d, 'random ' + seed);
    assert.deepEqual(sanitizeWeapon(d), d, `random ${seed} is a fixed point`);
    assert.deepEqual(weaponFromCode(weaponCode(d)), d, `random ${seed} round-trips`);
    assert.deepEqual(randomWeapon(seed), d, 'same seed, same weapon');
    names.add(JSON.stringify(d));
  }
  assert.ok(names.size > 190, 'different seeds give different weapons');
});

test('sanitizeWeapon is idempotent and keeps the power budget for absurd inputs', () => {
  const r = rng(4242);
  const wild = () => { const v = r(); return v < 0.1 ? 1e9 : v < 0.2 ? -1e9 : v < 0.6 ? r() * 300 - 20 : r() * 30; };
  const mode = () => Object.fromEntries(Object.keys(RANGES).map((k) => [k, wild()]));
  for (let i = 0; i < 2000; i++) {
    const src = { name: 'x', hue: wild(), body: wild(), size: wild(), parts: wild(), mag: wild(), res: wild(), reload: wild(), modes: [mode(), r() < 0.7 ? mode() : null] };
    const d = sanitizeWeapon(src);
    assertValidWeapon(d, 'wild ' + i);
    assert.deepEqual(sanitizeWeapon(d), d, `wild ${i}: sanitising twice changes nothing`);
    assert.deepEqual(weaponFromCode(weaponCode(d)), d, `wild ${i}: round-trips through its code`);
  }
  // the classic "instant-kill machine gun"
  const mg = sanitizeWeapon({ name: 'Cheat', mag: 200, modes: [{ dmg: 250, rate: 25, n: 12, rad: 10 }] });
  assert.ok(mg.modes[0].dmg <= 1, 'damage is crushed');
  const honest = sanitizeWeapon({ name: 'Rifle', mag: 30, modes: [{ dmg: 250, rate: 25 }] });
  assert.ok(power(honest.modes[0]) <= BUDGET && power(honest.modes[0]) > BUDGET * 0.9, 'capped to (just under) the budget');
  assert.equal(honest.modes[0].dmg, 16);
});

test('the power budget cannot be bypassed with an ammo cost larger than the magazine', () => {
  // cost divides the power (a shot that eats 20 rounds is allowed to be 20x stronger), but cost is later clamped
  // to the magazine size: the budget must be applied to the cost the weapon really ends up with.
  const d = sanitizeWeapon({ name: 'Loophole', mag: 1, res: 0, modes: [{ dmg: 250, rate: 25, n: 12, cost: 20 }, { k: K.BEAM, dmg: 250, rate: 25, cost: 20 }] });
  assert.equal(d.modes[0].cost, 1);
  assert.ok(power(d.modes[0]) <= BUDGET, `primary power ${power(d.modes[0])} (dmg ${d.modes[0].dmg} x 12 pellets x 25/s)`);
  assert.ok(power(d.modes[1]) <= BUDGET, `alt power ${power(d.modes[1])}`);
  assert.deepEqual(sanitizeWeapon(d), d, 'and the result is stable');
  assert.deepEqual(weaponFromCode(weaponCode(d)), d);
});

test('the budget cap is stable under floating point: capping twice (or re-importing a code) never shaves more damage', () => {
  // 175 * (1 + 4.2 / 3) is 420.00000000000006 in doubles: a second sanitise pass must not treat that as "over budget"
  const d = sanitizeWeapon({ name: 'Boomer', mag: 4, modes: [{ k: K.PROJ, dmg: 175, rate: 1, rad: 4.2 }] });
  assert.equal(d.modes[0].dmg, 175, 'a weapon exactly on the budget is left alone');
  assert.deepEqual(sanitizeWeapon(d), d, 'second pass');
  assert.deepEqual(weaponFromCode(weaponCode(d)), d, 'share code');
  // exhaustive sweep over the fields that enter the budget formula (wire-precision values)
  let n = 0;
  for (const k of [K.HIT, K.PROJ, K.BEAM, K.CONE]) for (const rate of [0.2, 0.7, 0.9, 1, 1.3, 2.4, 3.3, 7.7, 12.5, 25]) for (const rad of [0, 0.1, 0.7, 1.2, 2.2, 3.3, 4.2, 5, 7.7, 10]) for (const pellets of [1, 3, 7, 12]) for (const cost of [1, 3, 7]) for (const dmg of [250, 180, 99]) {
    const w = sanitizeWeapon({ mag: 20, modes: [{ k, dmg, rate, rad, n: pellets, cost }] });
    assert.deepEqual(sanitizeWeapon(w), w, `k=${k} rate=${rate} rad=${rad} n=${pellets} cost=${cost}`);
    n++;
  }
  assert.equal(n, 4 * 10 * 10 * 4 * 3 * 3);
});

test('hostile inputs always produce a valid weapon', () => {
  const proto = JSON.parse('{"__proto__":{"dmg":250,"mag":200},"name":"__proto__","modes":[{"__proto__":{"dmg":250,"rate":25}},{"__proto__":{"k":1}}]}');
  const hostile = [
    null, undefined, 0, 5, NaN, 'weapon', '', true, [], [1, 2, 3], () => 1, new Date(), new Map(),
    {}, { modes: null }, { modes: 'abc' }, { modes: 7 }, { modes: [] }, { modes: [null, null] }, { modes: [undefined] }, { modes: ['a', 'b'] }, { modes: [[], []] },
    { modes: [{ k: K.ZOOM }] }, { modes: [{ k: K.ZOOM }, { k: K.ZOOM }] }, { modes: [{ k: 99 }, { k: -5 }] },
    { name: '<script>alert(1)</script>', hue: NaN, body: Infinity, size: -Infinity, parts: 1e99, mag: NaN, res: Infinity, reload: 'fast', modes: [{ dmg: NaN, rate: Infinity, n: -Infinity, spd: '1e999', cost: null, flags: 'x' }] },
    { name: '\u0000\u0001\n\t', hue: '120', body: '3', size: '1.25', mag: '7', res: '9', reload: '2', modes: [{ dmg: '50', rate: '2' }] },
    { name: 'a'.repeat(5000), hue: 1e308, body: -1e308, mag: 2 ** 53, res: -(2 ** 53), modes: [{ dmg: 1e308, rate: 1e308, n: 1e308, rad: 1e308, knock: -1e308, cost: 0 }, { dmg: -1, rate: 0, n: 0, cost: 1e9 }] },
    { name: {}, hue: {}, body: [], size: [1.5], mag: [[3]], modes: [{ dmg: {}, rate: [], n: [4] }] },
    { modes: [{ knock: -30, k: K.HIT }, { knock: -30, k: K.BEAM }] },
    { modes: { 0: { dmg: 250, rate: 25 }, 1: { dmg: 250, rate: 25 }, length: 2 } },
    proto, Object.create({ modes: [{ dmg: 250, rate: 25 }] }),
  ];
  hostile.forEach((h, i) => {
    let d;
    assert.doesNotThrow(() => { d = sanitizeWeapon(h); }, `input ${i}`);
    assertValidWeapon(d, 'hostile ' + i);
    assert.deepEqual(sanitizeWeapon(d), d, `hostile ${i} is stable`);
    assert.deepEqual(weaponFromCode(weaponCode(h)), d, `hostile ${i} encodes to its sanitised form`);
    assert.equal(Object.getPrototypeOf(d), Object.prototype);
    assert.equal(/[<>&"'\u0000-\u001f]/.test(d.name), false, 'name is clean');
  });
  assert.equal(sanitizeWeapon(null).name, 'Thing');
  assert.equal(sanitizeWeapon({ modes: [{ k: K.ZOOM }] }).modes[0].k, K.HIT, 'zoom as primary becomes hitscan');
  assert.equal(sanitizeWeapon({ modes: [{}, { k: K.ZOOM }] }).modes[1].k, K.ZOOM, 'zoom as alt is fine');
  assert.equal(sanitizeWeapon({ modes: [{}] }).modes[1], null, 'missing alt mode stays missing');
  assert.equal(sanitizeWeapon({ modes: [{ knock: -20, k: K.HIT }] }).modes[0].knock, 0, 'pulling hitscan is not allowed');
  assert.equal(sanitizeWeapon({ modes: [{ knock: -20, k: K.PROJ }] }).modes[0].knock, -20, 'pulling projectiles are');
  assert.equal(sanitizeWeapon({ modes: [{ knock: -20, k: K.CONE }] }).modes[0].knock, -20, 'pulling cones are');
  assert.equal(({}).dmg, undefined, 'Object.prototype was not polluted');
  assert.equal(({}).modes, undefined);
});

test('truncated and garbage weapon codes throw (and never hang)', () => {
  const t0 = performance.now();
  for (const d of [WEAPONS[0], WEAPONS[1], WEAPONS[11], randomWeapon(5)]) {
    const bytes = encodeWeapon(d), code = weaponCode(d);
    for (let n = 0; n < bytes.length; n++) assert.throws(() => decodeWeapon(bytes.slice(0, n)), `truncated to ${n} of ${bytes.length} bytes`);
    for (let n = 0; n < code.length - 1; n++) assert.throws(() => weaponFromCode(code.slice(0, n)), `code truncated to ${n} chars`);
    // trailing garbage after a complete weapon is tolerated, the weapon is unchanged
    assert.deepEqual(weaponFromCode(code + 'AAAA'), d);
    const v2 = bytes.slice(); v2[0] = 7;
    assert.throws(() => decodeWeapon(v2), /version/);
    const modesAt = 1 + 1 + bytes[1] + 2 + 1 + 1 + 2 + 1 + 2 + 1 + 2 + 1 + 9;
    assert.ok(bytes[modesAt] === 1 || bytes[modesAt] === 2, 'located the mode-count byte');
    for (const bad of [0, 3, 255]) { const b = bytes.slice(); b[modesAt] = bad; assert.throws(() => decodeWeapon(b), /mode count/); }
  }
  for (const s of ['', 'W', 'M' + weaponCode(WEAPONS[0]).slice(1), 'hello', 'W!!!!', 'W' + 'A'.repeat(500), weaponCode(WEAPONS[0]).toLowerCase(), null, undefined, 42, {}, 'WAQ']) {
    assert.throws(() => weaponFromCode(s), `garbage ${String(s).slice(0, 20)}`);
  }
  const r = rng(77);
  let ok = 0;
  for (let i = 0; i < 2000; i++) {
    const len = (r() * 80) | 0, u8 = new Uint8Array(len);
    for (let k = 0; k < len; k++) u8[k] = (r() * 256) | 0;
    if (r() < 0.7 && len) u8[0] = 1;                                    // valid version byte: get past the first check
    if (r() < 0.5 && len > 1) u8[1] = (r() * 8) | 0;                    // short name
    try { assertValidWeapon(decodeWeapon(u8), 'fuzz ' + i); ok++; } catch (e) { assert.ok(e instanceof Error && !(e instanceof assert.AssertionError), `fuzz ${i}: ${e.message}`); }
    const code = 'W' + b64enc(u8);
    try { assertValidWeapon(weaponFromCode(code), 'fuzz code ' + i); } catch (e) { assert.ok(!(e instanceof assert.AssertionError), `fuzz code ${i}: ${e.message}`); }
  }
  // mutated real weapons: most still decode, and whatever decodes is a valid weapon
  let mutOk = 0;
  for (let i = 0; i < 2000; i++) {
    const u8 = encodeWeapon(i % 2 ? WEAPONS[i % 12] : randomWeapon(i));
    for (let k = 1 + ((r() * 6) | 0); k > 0; k--) u8[(r() * u8.length) | 0] = (r() * 256) | 0;
    try { const d = decodeWeapon(u8); assertValidWeapon(d, 'mutant ' + i); assert.deepEqual(sanitizeWeapon(d), d); mutOk++; } catch (e) { assert.ok(!(e instanceof assert.AssertionError), `mutant ${i}: ${e.message}`); }
  }
  assert.ok(mutOk > 1000, `most mutated weapons still decode (${mutOk}) and every one of them is valid`);
  assert.ok(performance.now() - t0 < 5000, 'fuzzing finished quickly');
});

test('weapon binary layout matches docs/PROTOCOL.md expectations (fixed size, version byte first)', () => {
  const b = encodeWeapon(WEAPONS[1]);
  assert.equal(b[0], 6, 'version');
  assert.equal(b[1], 'Rattler'.length);
  assert.equal(b.length, 1 + 1 + 7 + 2 + 1 + 1 + 2 + 1 + 2 + 1 + 2 + 1 + 9 + 1 + 2 * 37, 'header (with heat + cool + tog + nine special-fire / special-mode / character bytes) + two 37-byte modes');
  assert.equal(encodeWeapon(sanitizeWeapon({ name: 'One', modes: [{}] })).length, 1 + 1 + 3 + 23 + 37, 'single-mode weapon');
});

test('balance sanity: built-ins stay inside the power budget and no weapon is best at every range', () => {
  for (const d of WEAPONS) for (const m of d.modes) if (m && m.k !== K.ZOOM) assert.ok(power(m) <= BUDGET, `${d.name}: ${power(m)}`);
  const best = [3, 10, 25, 50].map((dist) => { const sc = WEAPONS.map((d) => weaponScore(d, dist)); return sc.indexOf(Math.max(...sc)); });
  assert.ok(new Set(best).size > 1, `one weapon (${WEAPONS[best[0]].name}) is the top weaponScore choice at 3, 10, 25 and 50 m`);
  for (const d of WEAPONS) for (const dist of [0, 1, 3, 10, 25, 50, 100, 300]) { const s = weaponScore(d, dist); assert.ok(Number.isFinite(s) && s > 0, `${d.name} score at ${dist} m: ${s}`); }
  for (let seed = 0; seed < 200; seed++) for (const dist of [0, 5, 20, 80]) assert.ok(Number.isFinite(weaponScore(randomWeapon(seed), dist)));
  // long range favours the precision rifle over the shotgun, short range the reverse
  assert.ok(weaponScore(WEAPONS[WI.SNIPER], 50) > weaponScore(WEAPONS[WI.SHOTGUN], 50));
  assert.ok(weaponScore(WEAPONS[WI.SHOTGUN], 3) > weaponScore(WEAPONS[WI.SNIPER], 3));
  // rockets are not recommended point blank
  assert.ok(weaponScore(WEAPONS[WI.ROCKET], 2) < weaponScore(WEAPONS[WI.ROCKET], 12));
});

// ------------------------------------------------------------------ wepStep

const cmd = (b = 0, w = 255) => ({ b, f: 0, s: 0, yaw: 0, pitch: 0, w });
function holder(...own) {
  const p = {};
  initWeapons(p);
  for (const i of own) giveWeapon(p, WEAPONS, i, true);
  p.wi = own[0];
  return p;
}
/** Run wepStep for n ticks; returns the list of [tick, modeIndex] fire callbacks. */
function steps(p, c, n, o = {}) {
  const out = o.log || [];
  for (let i = 0; i < n; i++) { const t = (o.t0 || 0) + i; wepStep(p, typeof c === 'function' ? c(i) : c, DT, o.defs || WEAPONS, (mi) => out.push([t, mi]), !!o.inf); }
  return out;
}

test('initWeapons / giveWeapon', () => {
  const p = {};
  initWeapons(p);
  assert.equal(p.own, 0); assert.equal(p.mag.length, MAX_WEAPONS); assert.equal(p.res.length, MAX_WEAPONS);
  assert.equal(giveWeapon(p, WEAPONS, 1, false), true);
  assert.equal(p.own, 2); assert.equal(p.mag[1], 30); assert.equal(p.res[1], 75, 'a pickup gives a full magazine and half the reserve');
  assert.equal(giveWeapon(p, WEAPONS, 1, false), true); assert.equal(p.res[1], 150);
  assert.equal(giveWeapon(p, WEAPONS, 1, false), false, 'nothing to top up');
  assert.equal(giveWeapon(p, WEAPONS, 4, true), true); assert.equal(p.res[4], 20, 'full = whole reserve');
  assert.equal(giveWeapon(p, WEAPONS, 0, true), true, 'first time: the weapon itself');
  assert.equal(giveWeapon(p, WEAPONS, 0, true), false, 'Blipper has no reserve to top up');
  assert.equal(giveWeapon(p, WEAPONS, 99, true), false, 'unknown weapon index');
  assert.equal(p.own, 0b10011);
});

test('wepStep: fire rate timing for automatic weapons', () => {
  for (const wi of [WI.RIFLE, WI.SMG, WI.PISTOL, WI.PLASMA]) {
    const d = WEAPONS[wi], rate = d.modes[0].rate, p = holder(wi);
    const n = Math.min(d.mag, Math.floor(rate * 1.5));                 // stay inside one magazine
    const shots = steps(p, cmd(B.FIRE), 400).filter(([, mi]) => mi === 0).slice(0, n);
    assert.equal(shots[0][0], 0, 'first shot leaves immediately');
    // NOTE: the cooldown restarts from 1/rate at every shot and is checked once per 60 Hz tick, so the real interval
    // is 1/rate rounded UP to whole ticks - and one tick more when 1/rate is an exact multiple of a tick but
    // floating point leaves a crumb (Rattler: 7 ticks instead of 6, i.e. 8.6 shots/s for a nominal 10; see report).
    const nominal = 60 / rate;
    for (let i = 1; i < n; i++) {
      const gap = shots[i][0] - shots[i - 1][0];
      assert.ok(gap >= nominal - 1e-9, `${d.name}: never faster than the configured rate (gap ${gap} ticks, nominal ${nominal.toFixed(2)})`);
      assert.ok(gap <= Math.floor(nominal) + 1, `${d.name}: at most one tick slower than nominal (gap ${gap} ticks, nominal ${nominal.toFixed(2)})`);
      assert.equal(gap, shots[1][0] - shots[0][0], `${d.name}: steady rhythm`);
    }
  }
});

test('wepStep: semi-automatic weapons need the trigger released between shots', () => {
  const p = holder(WI.SNIPER);
  let shots = steps(p, cmd(B.FIRE), 200);
  assert.deepEqual(shots, [[0, 0]], 'holding the trigger fires once');
  assert.equal(p.mag[WI.SNIPER], 3);
  shots = steps(p, (i) => cmd(i === 5 ? B.FIRE : 0), 10);
  assert.equal(shots.length, 1, 'press again after releasing');
  shots = steps(p, (i) => cmd(i % 2 ? B.FIRE : 0), 120);               // spam clicking faster than the fire rate
  assert.equal(shots.length, 1, 'clicking fast is still limited by the fire rate (0.9/s)');
  // an automatic weapon keeps firing while held
  const a = holder(WI.RIFLE);
  assert.ok(steps(a, cmd(B.FIRE), 60).length >= 9);
});

test('wepStep: magazine depletion -> automatic reload -> reserve decreases, until everything is spent', () => {
  const d = WEAPONS[WI.RIFLE], p = holder(WI.RIFLE);
  assert.equal(p.mag[WI.RIFLE], 30); assert.equal(p.res[WI.RIFLE], 150);
  const log = [];
  for (let t = 0; t < 400 && !log.some(([, mi]) => mi === -1); t++) steps(p, cmd(B.FIRE), 1, { log, t0: t });
  assert.equal(log.filter(([, mi]) => mi === 0).length, 30, 'exactly one magazine');
  assert.deepEqual(log[log.length - 1][1], -1, 'then the reload callback fires');
  assert.equal(log[log.length - 1][0], log[log.length - 2][0] + 1, 'on the tick after the last shot');
  assert.equal(p.mag[WI.RIFLE], 0); assert.ok(p.rl > 0);
  const during = steps(p, cmd(B.FIRE), Math.round(d.reload * 60) - 3);
  assert.equal(during.length, 0, 'no shots while reloading');
  assert.equal(p.res[WI.RIFLE], 150, 'ammo moves only when the reload completes');
  steps(p, cmd(0), 6);
  assert.equal(p.mag[WI.RIFLE], 30); assert.equal(p.res[WI.RIFLE], 120); assert.equal(p.rl, 0);
  // keep the trigger down until nothing is left
  const all = steps(p, cmd(B.FIRE), 60 * 40);
  assert.equal(all.filter(([, mi]) => mi === 0).length, 150, '30 in the gun + 120 in reserve');
  assert.equal(all.filter(([, mi]) => mi === -1).length, 4, 'four more reloads');
  assert.equal(p.mag[WI.RIFLE], 0); assert.equal(p.res[WI.RIFLE], 0); assert.equal(p.rl, 0);
  assert.equal(steps(p, cmd(B.FIRE | B.RELOAD), 300).length, 0, 'empty: no shots, no reload');
  // manual reload of a partly used magazine takes only what is missing; a short reserve gives what it has
  const q = holder(WI.RIFLE);
  steps(q, cmd(B.FIRE), 31);                                           // 6 shots
  const used = 30 - q.mag[WI.RIFLE];
  assert.ok(used >= 5 && used <= 6);
  const rl = steps(q, (i) => cmd(i === 0 ? B.RELOAD : 0), 120);
  assert.deepEqual(rl, [[0, -1]]);
  assert.equal(q.mag[WI.RIFLE], 30); assert.equal(q.res[WI.RIFLE], 150 - used);
  assert.equal(steps(q, cmd(B.RELOAD), 30).length, 0, 'reloading a full magazine does nothing');
  q.res[WI.RIFLE] = 4; q.mag[WI.RIFLE] = 10;
  steps(q, (i) => cmd(i === 0 ? B.RELOAD : 0), 120);
  assert.equal(q.mag[WI.RIFLE], 14); assert.equal(q.res[WI.RIFLE], 0);
});

test('wepStep: endless reserve (res = 0 weapons and the `inf` flag)', () => {
  const p = holder(WI.PISTOL);
  assert.equal(WEAPONS[WI.PISTOL].res, 0);
  const log = steps(p, cmd(B.FIRE), 60 * 30);
  const shots = log.filter(([, mi]) => mi === 0).length, reloads = log.filter(([, mi]) => mi === -1).length;
  assert.ok(reloads >= 5, `reloaded ${reloads} times from an endless reserve`);
  assert.ok(shots >= reloads * 12, `fired ${shots} shots`);
  assert.equal(p.res[WI.PISTOL], 0);
  const q = holder(WI.RIFLE);
  const log2 = steps(q, cmd(B.FIRE), 60 * 60, { inf: true });
  assert.ok(log2.filter(([, mi]) => mi === 0).length > 180, 'more shots than magazine + reserve');
  assert.equal(q.res[WI.RIFLE], 150, 'inf: the reserve is not consumed');
});

test('wepStep: weapon switching rules', () => {
  const p = holder(WI.RIFLE, WI.PISTOL, WI.SNIPER);
  steps(p, cmd(0, WI.ROCKET), 5);
  assert.equal(p.wi, WI.RIFLE, 'cannot switch to a weapon that is not owned');
  steps(p, cmd(0, 200), 5); steps(p, cmd(0, 12), 5); steps(p, cmd(0, 31), 5); steps(p, cmd(0, 33), 5);
  assert.equal(p.wi, WI.RIFLE, 'out-of-range indices are ignored');
  steps(p, cmd(0, 255), 5);
  assert.equal(p.wi, WI.RIFLE, '255 = keep');
  // switching takes 0.22 s during which the gun cannot fire
  const log = steps(p, (i) => cmd(B.FIRE, i === 0 ? WI.PISTOL : 255), 20);
  assert.equal(p.wi, WI.PISTOL);
  assert.equal(log.length, 1);
  assert.ok(log[0][0] >= 13 && log[0][0] <= 15, `first shot ${log[0][0]} ticks after the switch`);
  assert.equal(p.mag[WI.RIFLE], 30, 'the shot came from the new weapon');
  // a semi-automatic weapon does not go off by itself when the trigger was held through the switch
  assert.equal(steps(p, cmd(B.FIRE, WI.SNIPER), 60).length, 0);
  assert.equal(p.wi, WI.SNIPER);
  assert.equal(steps(p, (i) => cmd(i === 1 ? B.FIRE : 0), 3).length, 1, 'release and press: fires');
  // switching cancels a reload (and the magazine stays as it was)
  const q = holder(WI.RIFLE, WI.PISTOL);
  q.mag[WI.RIFLE] = 3;
  steps(q, (i) => cmd(i === 0 ? B.RELOAD : 0), 10);
  assert.ok(q.rl > 0);
  steps(q, cmd(0, WI.PISTOL), 1);
  assert.equal(q.wi, WI.PISTOL); assert.equal(q.rl, 0);
  steps(q, cmd(0, WI.RIFLE), 200);
  assert.equal(q.mag[WI.RIFLE], 3, 'the interrupted reload did not complete');
  assert.equal(q.res[WI.RIFLE], 150);
  // an empty magazine does not start reloading until the switch animation is over
  const e = holder(WI.PISTOL, WI.RIFLE);
  e.mag[WI.RIFLE] = 0;
  const l2 = steps(e, cmd(0, WI.RIFLE), 30);
  assert.equal(l2.length, 1); assert.equal(l2[0][1], -1);
  assert.ok(l2[0][0] >= 13, 'auto reload starts after the switch');
  // a weapon list shorter than the requested index
  const s = holder(WI.PISTOL);
  s.own = 0xffffff;
  steps(s, cmd(B.FIRE, 5), 3, { defs: WEAPONS.slice(0, 2) });
  assert.equal(s.wi, 0, 'index beyond defs.length is ignored even if the ownership bit is set');
});

test('wepStep: zoom flag and alt fire', () => {
  const p = holder(WI.RIFLE);
  let log = steps(p, cmd(B.ALT), 30);
  assert.equal(log.length, 0, 'zoom is not a shot');
  assert.equal(p.zoom, 1);
  assert.equal(p.mag[WI.RIFLE], 30);
  steps(p, cmd(0), 1);
  assert.equal(p.zoom, 0, 'zoom ends when ALT is released');
  log = steps(p, cmd(B.ALT | B.FIRE), 30);
  assert.ok(log.length >= 4 && log.every(([, mi]) => mi === 0), 'firing while zoomed uses the primary mode');
  assert.equal(p.zoom, 1);
  p.mag[WI.RIFLE] = 5;
  steps(p, cmd(B.ALT | B.RELOAD), 5);
  assert.ok(p.rl > 0); assert.equal(p.zoom, 0, 'no zoom while reloading');
  // weapons whose alt mode is an attack: ALT fires mode 1 and pays its cost
  const q = holder(WI.PISTOL);
  log = steps(q, cmd(B.ALT), 5);
  assert.deepEqual(log, [[0, 1]]);
  assert.equal(q.mag[WI.PISTOL], 8, 'alt orb costs 4 cells');
  assert.equal(q.zoom, 0);
  steps(q, cmd(B.ALT), 118);
  assert.equal(q.mag[WI.PISTOL], 0, 'three orbs empty the 12-round magazine');
  // not enough ammo for the alt cost: nothing happens (primary would still work)
  const g = holder(WI.PLASMA);
  g.mag[WI.PLASMA] = 9;
  assert.equal(steps(g, cmd(B.ALT), 20).length, 0, 'Goo ball needs 10 cells');
  assert.deepEqual(steps(g, cmd(B.FIRE), 1), [[0, 0]]);
  // FIRE wins when both are pressed
  const b = holder(WI.PISTOL);
  assert.deepEqual(steps(b, cmd(B.FIRE | B.ALT), 1), [[0, 0]]);
  // a weapon without an alt mode ignores ALT
  const defs = [sanitizeWeapon({ name: 'Solo', mag: 5, modes: [{ dmg: 10, rate: 5 }] })];
  const s = {}; initWeapons(s); giveWeapon(s, defs, 0, true);
  assert.equal(steps(s, cmd(B.ALT), 20, { defs }).length, 0);
  assert.equal(s.zoom, 0);
});

// ------------------------------------------------------------------ fire kinds inside a Sim

const { BOX, SPAWN } = T;
/** Flat 80 x 80 m floor (top y=0), 10 m high boundary walls. */
const arena = (...extra) => sanitizeMap({ name: 'range', theme: 0, items: [
  [BOX, -40, -1, -40, 80, 1, 80, 0, 0, 0], [BOX, -41, -1, -41, 1, 11, 82, 0, 1, 0], [BOX, 40, -1, -41, 1, 11, 82, 0, 1, 0],
  [BOX, -40, -1, -41, 80, 11, 1, 0, 1, 0], [BOX, -40, -1, 40, 80, 11, 1, 0, 1, 0], [SPAWN, 0, 0, 0, 1, 1, 1, 0, 0, 0], ...extra] });
const IDLE = () => ({ b: 0, f: 0, s: 0, yaw: 0, pitch: 0, w: 255 });
/** Sandbox-mode sim (all weapons, endless ammo, no score/time limit) that is already in the PLAY phase. */
function range(o = {}) {
  const sim = new Sim({ map: arena(...(o.items || [])), mode: M.SAND, mods: o.mods || 0, bots: 0, seed: 11, time: 0, ...o.cfg });
  sim.h = [];
  sim.add = (name, x, z, yaw = 0, y = 0) => { const p = sim.addPlayer(name); p.in = IDLE(); p.at = [x, y, z, yaw]; sim.h.push(p); return p; };
  sim.run = (n = 1, each) => { for (let i = 0; i < n; i++) { for (const p of sim.h) if (sim.byId(p.id) === p) sim.playerCmd(p, { ...p.in }); sim.step(); if (each) each(i); } };
  sim.go = () => {
    sim.run(190);
    assert.equal(sim.phase, PHASE.PLAY);
    for (const p of sim.h) { assert.equal(p.alive, true); place(p, ...p.at); }
    sim.ev.length = 0;
  };
  return sim;
}
function place(p, x, y, z, yaw = 0) { p.x = x; p.y = y; p.z = z; p.vx = p.vy = p.vz = 0; p.prot = 0; p.in.yaw = yaw; p.yaw = yaw; p.ground = true; }
/** Switch to weapon wi and wait out the switch delay. */
function arm(sim, p, wi) { p.in.w = wi; sim.run(16); p.in.w = 255; assert.equal(p.wi, wi); }
/** Press FIRE (or ALT) for one tick. */
function pull(sim, p, alt) { p.in.b = alt ? B.ALT : B.FIRE; sim.run(1); p.in.b = 0; }
const evs = (sim, type) => sim.ev.filter((e) => e[0] === type);
const aimAt = (p, q, h = 0.9) => { p.in.yaw = Math.atan2(q.z - p.z, q.x - p.x); p.in.pitch = Math.atan2(q.y + h - (p.y + 1.6), Math.hypot(q.x - p.x, q.z - p.z)); };

test('hitscan: instant damage along the aim ray, world geometry blocks it', () => {
  const sim = range({ items: [[BOX, -20, 0, 9.5, 2, 4, 1, 0, 0, 0]] });   // a block between A and D
  const a = sim.add('A', 0, 0), b = sim.add('B', 20, 0), c = sim.add('C', 30, 0), d = sim.add('D', -19, 20);
  sim.go();
  arm(sim, a, WI.SNIPER);
  aimAt(a, b); sim.run(1);
  pull(sim, a);
  assert.equal(b.hp, 20, 'Longshot body shot: 80');
  assert.equal(c.hp, 100, 'bullets do not pierce: the player behind is untouched');
  assert.ok(b.vx > 0, 'knockback pushes away from the shooter');
  const shot = evs(sim, E.SHOT)[0];
  assert.deepEqual(shot.slice(0, 4), [E.SHOT, a.id, WI.SNIPER, 0]);
  assert.equal(shot[4].length, 3, 'one trace end point');
  assert.ok(Math.abs(shot[4][0] - (20 - 0.46)) < 0.01, `trace ends on the victim's box: ${shot[4][0]}`);
  const hit = evs(sim, E.HIT)[0];
  assert.deepEqual(hit.slice(0, 5), [E.HIT, b.id, a.id, 80, 0]);
  // a miss ends on the wall and hurts nobody
  sim.run(80); sim.ev.length = 0;
  a.in.yaw = Math.PI / 2; a.in.pitch = 0; sim.run(1);
  pull(sim, a);
  assert.equal(evs(sim, E.HIT).length, 0);
  assert.ok(Math.abs(evs(sim, E.SHOT)[0][4][2] - 40) < 0.01, 'trace ends at the boundary wall');
  // target behind cover
  sim.run(80); sim.ev.length = 0;
  place(a, -19, 0, 0); aimAt(a, d); sim.run(1);
  pull(sim, a);
  assert.equal(d.hp, 100, 'the block stops the bullet');
  assert.ok(Math.abs(evs(sim, E.SHOT)[0][4][2] - 9.5) < 0.05, 'trace ends on the block');
});

test('projectile: travels at its speed, explodes on impact, direct hits deal full damage', () => {
  const sim = range();
  const a = sim.add('A', 0, 0), b = sim.add('B', 21, 0);
  sim.go();
  arm(sim, a, WI.ROCKET);
  aimAt(a, b); sim.run(1);
  pull(sim, a);
  const sp = evs(sim, E.PSPAWN);
  assert.equal(sp.length, 1);
  assert.deepEqual(sp[0].slice(2, 5), [a.id, WI.ROCKET, 0]);
  assert.ok(Math.abs(Math.hypot(sp[0][8], sp[0][9], sp[0][10]) - 30) < 1e-6, 'launch speed 30 m/s');
  assert.equal(sim.proj.length, 1);
  assert.equal(b.hp, 100, 'not instant');
  let boomTick = -1;
  let kvx = 0, kvy = 0;
  sim.run(90, (i) => { if (boomTick < 0 && evs(sim, E.BOOM).length) { boomTick = i; kvx = b.vx; kvy = b.vy; } });
  assert.ok(boomTick >= 0, 'exploded');
  assert.ok(Math.abs(boomTick * DT - 20 / 30) < 0.1, `flight time ${(boomTick * DT).toFixed(2)} s for ~20 m at 30 m/s`);
  assert.equal(b.hp, 15, 'direct rocket hit: 85');
  assert.equal(sim.proj.length, 0);
  assert.equal(evs(sim, E.PEND).length, 1);
  assert.equal(evs(sim, E.PEND)[0][5], 1, 'ended with an explosion');
  assert.ok(kvx > 3 && kvy > 0, `explosion knockback away and up: ${kvx}, ${kvy}`);
  assert.equal(a.hp, 100, 'shooter is out of the blast radius');
});

test('beam: pierces every player on the line but not walls', () => {
  const sim = range({ items: [[BOX, 25, 0, -2, 1, 4, 4, 0, 0, 0]] });
  const a = sim.add('A', 0, 0), b = sim.add('B', 10, 0), c = sim.add('C', 20, 0), d = sim.add('D', 15, 3), e = sim.add('E', 30, 0);
  sim.go();
  arm(sim, a, WI.RAIL);
  aimAt(a, b, 1.2); sim.run(1);
  pull(sim, a);
  assert.equal(b.hp, 25, 'first target: 75');
  assert.equal(c.hp, 25, 'second target on the same line: 75');
  assert.equal(d.hp, 100, 'a player 3 m beside the beam is not hit');
  assert.equal(e.hp, 100, 'the wall stops the beam');
  assert.equal(evs(sim, E.HIT).length, 2);
  const shot = evs(sim, E.SHOT)[0];
  assert.ok(Math.abs(shot[4][0] - 25) < 0.05, 'the beam trace runs to the wall, through both players');
  // for comparison the non-piercing rifle only hits the first one
  sim.run(90);                                                        // the fire cooldown is shared across weapons
  place(b, 10, 0, 0); place(c, 20, 0, 0);
  b.hp = c.hp = 100; sim.ev.length = 0;
  arm(sim, a, WI.SNIPER);
  pull(sim, a);
  assert.equal(b.hp, 20); assert.equal(c.hp, 100);
});

test('cone: pushes and damages everyone inside the cone and range, nobody else', () => {
  const sim = range({ items: [[BOX, -6, 0, 9, 4, 4, 1, 0, 0, 0]] });
  const a = sim.add('A', 0, 0), b = sim.add('B', 5, 0), c = sim.add('C', -5, 0), d = sim.add('D', 12, 0), e = sim.add('E', 4, 4.5), f = sim.add('F', 4, 1);
  sim.go();
  arm(sim, a, WI.GRAV);
  const alt = WEAPONS[WI.GRAV].modes[1];
  assert.equal(alt.k, K.CONE);
  pull(sim, a, true);
  assert.equal(b.hp, 100 - alt.dmg, 'in front, 5 m: hit');
  assert.ok(b.vx > 10 && b.vy > 3, `thrown away and up: vx=${b.vx} vy=${b.vy}`);
  assert.equal(f.hp, 100 - alt.dmg, 'slightly off-axis (14 degrees): hit');
  assert.ok(f.vx > 0 && f.vz > 0, 'pushed radially away from the shooter');
  assert.equal(c.hp, 100, 'behind the shooter: untouched'); assert.equal(c.vx, 0);
  assert.equal(d.hp, 100, 'beyond the 9 m range: untouched');
  assert.equal(e.hp, 100, '48 degrees off-axis (cone half-angle is 25): untouched');
  assert.ok(a.vx < -2, 'the blast shoves the shooter backwards (self knockback)');
  assert.deepEqual(evs(sim, E.CONE), [[E.CONE, a.id, WI.GRAV, 1]]);
  assert.equal(evs(sim, E.SHOT).length + evs(sim, E.PSPAWN).length, 0);
  // closer targets are pushed harder
  const near = range(), n1 = near.add('A', 0, 0), n2 = near.add('B', 2, 0), n3 = near.add('C', 8, 0);
  near.go(); arm(near, n1, WI.GRAV); pull(near, n1, true);
  assert.ok(n2.vx > n3.vx && n3.vx > 0, 'push falls off with distance');
  // walls shield
  const s2 = range({ items: [[BOX, 3, 0, -3, 1, 4, 6, 0, 0, 0]] }), s2a = s2.add('A', 0, 0), s2b = s2.add('B', 6, 0);
  s2.go(); arm(s2, s2a, WI.GRAV); pull(s2, s2a, true);
  assert.equal(s2b.hp, 100); assert.equal(s2b.vx, 0);
});

test('projectile flags: bounce count (Pinball: 6, with the bouncy modifier 9)', () => {
  for (const [mods, expect] of [[0, 6], [MOD.BOUNCY, 9]]) {
    // a 12 m wide corridor between two tall walls; the shot runs back and forth along x
    const sim = range({ mods, items: [[BOX, -7, 0, -30, 1, 9, 60, 0, 0, 0], [BOX, 6, 0, -30, 1, 9, 60, 0, 0, 0]] });
    const a = sim.add('A', 0, 0);
    sim.go();
    arm(sim, a, WI.BOUNCE);
    assert.equal(WEAPONS[WI.BOUNCE].modes[0].bnc, 6);
    a.in.pitch = 0; a.in.yaw = 0.05; sim.run(1);
    pull(sim, a);
    const id = evs(sim, E.PSPAWN)[0][1];
    sim.run(60 * 5);
    const bounces = evs(sim, E.PBOUNCE).filter((e) => e[1] === id);
    assert.equal(bounces.length, expect, `bounces with mods=${mods}`);
    for (let i = 1; i < bounces.length; i++) assert.ok(Math.sign(bounces[i][5]) === -Math.sign(bounces[i - 1][5]), 'x velocity flips at every wall');
    for (const e of bounces) assert.ok(Math.abs(Math.hypot(e[5], e[6], e[7]) - 55) < 1e-6, 'no speed is lost (zero-gravity projectile)');
    const end = evs(sim, E.PEND).filter((e) => e[1] === id);
    assert.equal(end.length, 1, 'ends on the impact after the last bounce');
    assert.ok(Math.abs(Math.abs(end[0][2]) - 6) < 0.1, `at a wall: ${end[0].slice(2, 5)}`);
    assert.equal(evs(sim, E.BOOM).length, 0, 'no explosion (radius 0)');
    assert.equal(sim.proj.length, 0);
  }
});

test('projectile flags: sticky proximity mine waits, ignores its owner and explodes when an enemy comes close', () => {
  const sim = range();
  const a = sim.add('A', 0, 0), b = sim.add('B', 30, 30);
  sim.go();
  arm(sim, a, WI.NADE);
  const alt = WEAPONS[WI.NADE].modes[1];
  assert.equal(alt.flags, F.STICKY | F.PROX | F.NOIMPACT);
  a.in.pitch = -0.3; sim.run(1);
  pull(sim, a, true);
  sim.run(120);
  assert.equal(sim.proj.length, 1);
  const mine = sim.proj[0];
  assert.equal(mine.stuck, true, 'stuck to the floor');
  assert.ok(mine.y < 0.1 && mine.x > 3, `lying on the floor ahead: x=${mine.x.toFixed(1)} y=${mine.y.toFixed(2)}`);
  const stuckEv = evs(sim, E.PBOUNCE).pop();
  assert.deepEqual(stuckEv.slice(5), [0, 0, 0], 'clients are told it stopped');
  const pos = [mine.x, mine.y, mine.z];
  // the owner standing on it does not set it off
  place(a, mine.x, 0, mine.z);
  sim.run(120);
  assert.equal(sim.proj.length, 1); assert.equal(evs(sim, E.BOOM).length, 0);
  assert.deepEqual([mine.x, mine.y, mine.z], pos, 'does not move');
  place(a, -20, 0, 0); sim.run(1);
  // an enemy 4 m away is safe, at 1.2 m it blows
  place(b, mine.x + 4, 0, mine.z); sim.run(30);
  assert.equal(evs(sim, E.BOOM).length, 0);
  place(b, mine.x + 1.2, 0, mine.z); sim.run(2);
  assert.equal(evs(sim, E.BOOM).length, 1, 'triggered');
  assert.equal(sim.proj.length, 0);
  assert.ok(b.hp < 60, `the enemy is badly hurt: ${b.hp}`);
  assert.equal(a.hp, 100);
  // the mine also blows at the end of its 20 s life
  const s2 = range(), s2a = s2.add('A', 0, 0);
  s2.go(); arm(s2, s2a, WI.NADE); s2a.in.pitch = -0.3; s2.run(1); pull(s2, s2a, true);
  s2.run(60 * 19); assert.equal(evs(s2, E.BOOM).length, 0);
  s2.run(60 * 1 + 30); assert.equal(evs(s2, E.BOOM).length, 1);
});

test('projectile flags: homing rockets turn toward a visible enemy, plain rockets fly straight', () => {
  const fire = (alt) => {
    const sim = range();
    const a = sim.add('A', -30, 0), b = sim.add('B', -8, 9);
    sim.go();
    arm(sim, a, WI.ROCKET);
    a.in.yaw = 0; a.in.pitch = 0; sim.run(1);
    pull(sim, a, alt);
    const pr = sim.proj[0];
    const vz0 = pr.vz;
    let maxVz = 0, minDist = 1e9, turned = 0;
    sim.run(60 * 6, () => { if (sim.proj[0] === pr) { maxVz = Math.max(maxVz, pr.vz); turned = Math.max(turned, Math.abs(pr.vz - vz0)); minDist = Math.min(minDist, Math.hypot(pr.x - b.x, pr.z - b.z)); } });
    return { sim, b, maxVz, minDist, turned };
  };
  const straight = fire(false);
  assert.ok(Math.abs(straight.maxVz) < 1.5, 'plain rocket leaves within its 1 degree spread');
  assert.equal(straight.turned, 0, 'and keeps its heading');
  assert.equal(straight.b.hp, 100, 'and misses the player standing 9 m off the line of fire');
  assert.ok(straight.minDist > 8);
  const homing = fire(true);
  assert.ok(WEAPONS[WI.ROCKET].modes[1].flags & F.HOMING);
  assert.ok(homing.maxVz > 3, `homing rocket steered sideways: ${homing.maxVz}`);
  assert.ok(homing.b.hp < 50, `and hit its target: hp ${homing.b.hp}`);
  assert.ok(evs(homing.sim, E.PBOUNCE).length > 5, 'course corrections are streamed to clients');
  // no homing through walls: with a wall hiding the target the rocket flies straight
  const sim = range({ items: [[BOX, -20, 0, 3, 24, 6, 1, 0, 0, 0]] });
  const a = sim.add('A', -30, 0), b = sim.add('B', -8, 9);
  sim.go(); arm(sim, a, WI.ROCKET); a.in.yaw = 0; a.in.pitch = 0; sim.run(1); pull(sim, a, true);
  const pr = sim.proj[0];
  let maxVz = 0;
  sim.run(90, () => { if (sim.proj[0] === pr) maxVz = Math.max(maxVz, Math.abs(pr.vz)); });
  assert.ok(maxVz < 0.5, `rocket does not home on a hidden target (vz ${maxVz})`);
  assert.equal(b.hp, 100);
});

test('projectile flags: the pull vortex drags players toward it', () => {
  const sim = range();
  const a = sim.add('A', -15, 0), b = sim.add('B', 2, 4), c = sim.add('C', 2, -12);
  sim.go();
  arm(sim, a, WI.GRAV);
  const m = WEAPONS[WI.GRAV].modes[0];
  assert.ok(m.flags & F.PULL); assert.ok(m.knock < 0);
  a.in.yaw = 0; a.in.pitch = 0.02; sim.run(1);
  pull(sim, a);
  let minVz = 0, pulledWhileFlying = false;
  sim.run(75, () => { minVz = Math.min(minVz, b.vz); if (sim.proj.length && b.z < 3.9) pulledWhileFlying = true; });
  assert.ok(minVz < -1, `B was accelerated toward the vortex path: ${minVz}`);
  assert.ok(pulledWhileFlying, 'the pull acts while the vortex is still flying past');
  assert.ok(b.z < 3.5, `B was dragged sideways from z=4 to z=${b.z.toFixed(2)}`);
  assert.equal(c.z, -12, 'a player 12 m away (outside the 7 m pull radius) is not moved');
  assert.equal(a.x, -15, 'the owner is not pulled by their own vortex');
  // the final implosion has negative knockback: it yanks nearby players toward the blast point
  const s2 = range(), p = s2.add('A', 0, 0), q = s2.add('B', 3, 0);
  s2.go();
  s2.explode(0, 1, 3, m, p, WI.GRAV, 1);                                // implosion at (0, 1, 3); B stands at (3, 0, 0)
  assert.ok(q.vz > 0 && q.vx < 0, `pulled toward the implosion: ${q.vx}, ${q.vz}`);
});

test('projectile flags: NOIMPACT grenades bounce and explode on their fuse, not on contact with the world', () => {
  const sim = range();
  const a = sim.add('A', 0, 0), b = sim.add('B', 30, 30);
  sim.go();
  arm(sim, a, WI.NADE);
  const m = WEAPONS[WI.NADE].modes[0];
  assert.ok(m.flags & F.NOIMPACT);
  a.in.pitch = -0.2; sim.run(1);
  pull(sim, a);
  let boomTick = -1, floorHits = 0, seen = 0;
  sim.run(200, (i) => { const n = evs(sim, E.PBOUNCE).length; if (n > seen) { floorHits += n - seen; seen = n; } if (boomTick < 0 && evs(sim, E.BOOM).length) boomTick = i; });
  assert.ok(floorHits >= 2, `bounced ${floorHits} times before exploding`);
  assert.ok(Math.abs((boomTick + 1) * DT - m.life) <= 2 * DT, `exploded after ${((boomTick + 1) * DT).toFixed(2)} s, fuse is ${m.life} s`);
  assert.equal(evs(sim, E.BOOM).length, 1);
  const boom = evs(sim, E.BOOM)[0];
  assert.ok(boom[1] > 8, `the grenade travelled before exploding: x=${boom[1].toFixed(1)}`);
  assert.ok(Math.abs(boom[4] - m.rad) < 1e-9, 'blast radius reported to clients');
  assert.equal(b.hp, 100);
  // a direct hit on a player explodes immediately
  const s2 = range(), s2a = s2.add('A', 0, 0), s2b = s2.add('B', 6, 0);
  s2.go(); arm(s2, s2a, WI.NADE); aimAt(s2a, s2b, 1.2); s2.run(1); pull(s2, s2a);
  s2.run(30);
  assert.equal(evs(s2, E.BOOM).length, 1, 'contact with a player detonates at once');
  assert.ok(s2b.hp < 20, `direct grenade hit: hp ${s2b.hp}`);
});

test('multi-pellet weapons fire n traces; spread stays inside the configured cone', () => {
  const sim = range();
  const a = sim.add('A', 0, 0);
  sim.go();
  arm(sim, a, WI.SHOTGUN);
  const m = WEAPONS[WI.SHOTGUN].modes[0];
  a.in.yaw = 0; a.in.pitch = 0; sim.run(1);
  pull(sim, a);
  const pts = evs(sim, E.SHOT)[0][4];
  assert.equal(pts.length, m.n * 3);
  const lim = Math.tan(m.spread * Math.PI / 180) * 1.45;               // (rnd - rnd) in two axes: at most sqrt(2) x spread
  const dirs = new Set();
  for (let i = 0; i < pts.length; i += 3) {
    const dx = pts[i] - a.x, dy = pts[i + 1] - 1.6, dz = pts[i + 2] - a.z;
    assert.ok(dx > 10, 'pellets fly forwards');
    assert.ok(Math.hypot(dy, dz) / dx <= lim, `pellet ${i / 3} is inside the spread cone`);
    dirs.add((dy / dx).toFixed(4) + ',' + (dz / dx).toFixed(4));
  }
  assert.ok(dirs.size >= m.n - 1, 'pellets take different directions');
  // the alt double blast spawns 12 pellets, costs 2 shells and kicks the shooter backwards
  sim.run(70); sim.ev.length = 0;
  const mag = a.mag[WI.SHOTGUN];
  pull(sim, a, true);
  assert.equal(evs(sim, E.SHOT)[0][4].length, 36);
  assert.equal(a.mag[WI.SHOTGUN], mag - 2);
  assert.ok(a.vx < -5, 'shotgun jump recoil');
});
