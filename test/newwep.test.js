// SPIKE-X (hook, tether, contact combo, Double Trouble, Spike Shower) and Data Bomb (two protocols, corruption field,
// Error 404, Critical Bug): server rules, wire format, prediction helpers and bot behaviour.
import test from 'node:test';
import assert from 'node:assert/strict';
import { T, B, M, E, MOD, DT, PHASE } from '../src/shared/defs.js';
import { WEAPONS, WI, F, sanitizeWeapon, encodeWeapon, decodeWeapon, weaponCode, weaponFromCode, giveWeapon, glitchCmd, weaponScore } from '../src/shared/weapons.js';
import { sanitizeMap } from '../src/shared/maps.js';
import { PH, tug } from '../src/shared/world.js';
import { Writer, Reader } from '../src/shared/util.js';
import { writeSnap, readSnap, writeEvent, readEvent } from '../src/shared/proto.js';
import { Sim, BUG_TIME, HOOK_REST } from '../src/shared/sim.js';
import { PERS } from '../src/shared/bots.js';

const { BOX, SPAWN } = T;
const arena = (...extra) => sanitizeMap({ name: 'box', theme: 0, items: [
  [BOX, -40, -1, -40, 80, 1, 80, 0, 0, 0], [BOX, -41, -1, -41, 1, 11, 82, 0, 1, 0], [BOX, 40, -1, -41, 1, 11, 82, 0, 1, 0],
  [BOX, -40, -1, -41, 80, 11, 1, 0, 1, 0], [BOX, -40, -1, 40, 80, 11, 1, 0, 1, 0], [SPAWN, -0.5, 0, -0.5, 1, 1, 1, 0, 0, 0], ...extra] });
const IDLE = () => ({ b: 0, f: 0, s: 0, yaw: 0, pitch: 0, w: 255 });
function mk(o = {}) {
  const sim = new Sim({ map: arena(...(o.items || [])), mode: o.mode ?? M.DM, mods: o.mods || 0, bots: 0, seed: o.seed || 11, time: 0, score: o.score ?? 999, weapons: o.weapons, ...o.cfg });
  sim.h = [];
  sim.add = (name, x = 0, z = 0, yaw = 0, opt) => { const p = sim.addPlayer(name, opt); p.in = IDLE(); p.at = [x, 0, z, yaw]; sim.h.push(p); return p; };
  sim.run = (n = 1, each) => { for (let i = 0; i < n; i++) { for (const p of sim.h) if (sim.byId(p.id) === p) sim.playerCmd(p, { ...p.in }); sim.step(); if (each) each(i); } };
  sim.go = () => { sim.run(185); assert.equal(sim.phase, PHASE.PLAY); for (const p of sim.h) place(p, ...p.at); sim.ev.length = 0; };
  return sim;
}
function place(p, x, y, z, yaw = 0) { p.x = x; p.y = y; p.z = z; p.vx = p.vy = p.vz = 0; p.prot = 0; p.in.yaw = yaw; p.yaw = yaw; p.ground = true; }
function arm(sim, p, wi) { giveWeapon(p, sim.defs, wi, true); p.in.w = wi; sim.run(16); p.in.w = 255; assert.equal(p.wi, wi); }
function tap(sim, p, alt) { p.in.b = alt ? B.ALT : B.FIRE; sim.run(1); p.in.b = 0; }
const evs = (sim, type) => sim.ev.filter((e) => e[0] === type);
const SX = WI.SPIKEX, DB = WI.BOMB;

/** a at the origin with the SPIKE-X, b standing `d` metres in front of it. */
function duel(d = 12, o) {
  const sim = mk(o), a = sim.add('A', 0, 0, 0), b = sim.add('B', d, 0, Math.PI);
  sim.go(); arm(sim, a, SX); place(a, 0, 0, 0, 0); place(b, d, 0, 0, Math.PI); sim.ev.length = 0;
  return { sim, a, b };
}
/** Fire the hook and run until it has caught (or `max` ticks went by). */
function hookUp(sim, a, max = 40) { tap(sim, a); for (let i = 0; i < max && !evs(sim, E.HOOK).length; i++) sim.run(1); }

// ------------------------------------------------------------------ SPIKE-X: definition

test('SPIKE-X: built-in numbers survive the sanitizer (25 + 45 = 70, four spikes, 2.5 s reload) and round-trip as a code', () => {
  const d = WEAPONS[SX], m = d.modes[0], s = sanitizeWeapon(d);
  assert.equal(d.name, 'SPIKE-X'); assert.equal(d.mag, 4); assert.equal(d.reload, 2.5);
  assert.equal(m.dmg, 25); assert.equal(m.combo, 45); assert.ok(m.flags & F.HOOK); assert.equal(m.al, 1);
  assert.ok(m.dmg + m.combo < 100, 'hook plus contact hit is never a kill from full health');
  assert.deepEqual(s, d, 'the built-in is already inside the budget');
  assert.deepEqual(weaponFromCode(weaponCode(d)), d);
  assert.equal(d.modes[1].flags & F.HOOK, 0, 'Spike Shower does not hook');
  assert.equal(d.modes[1].auto, 1);
});

test('sanitizer: hook fields only on hook projectiles; a hook never explodes; the budget counts the contact hit and is idempotent', () => {
  const base = { name: 'x', mag: 4, reload: 2, modes: [{ k: 1, dmg: 25, rate: 1, spd: 60, life: 0.5, flags: F.HOOK, pull: 20, combo: 45, ck: 6, al: 1, dur: 2, rad: 5 }] };
  const h = sanitizeWeapon(base).modes[0];
  assert.equal(h.rad, 0); assert.equal(h.pull, 20); assert.equal(h.combo, 45);
  const plain = sanitizeWeapon({ ...base, modes: [{ ...base.modes[0], flags: 0 }] }).modes[0];
  assert.deepEqual([plain.pull, plain.combo, plain.ck, plain.al, plain.dur], [0, 0, 0, 0, 0]);
  const hit = sanitizeWeapon({ ...base, modes: [{ ...base.modes[0], k: 0 }] }).modes[0];
  assert.equal(hit.flags & (F.HOOK | F.GLITCH | F.REACT), 0, 'hook / glitch / react are projectile-only');
  // over budget: shaved, and shaving again changes nothing
  let n = 0;
  for (const dmg of [1, 3, 25, 90, 250]) for (const combo of [0, 1, 45, 150]) for (const rate of [0.2, 0.9, 6, 25]) for (const dur of [0.5, 2.5, 8]) {
    const once = sanitizeWeapon({ ...base, modes: [{ ...base.modes[0], dmg, combo, rate, dur }] });
    assert.deepEqual(sanitizeWeapon(once), once); assert.deepEqual(decodeWeapon(encodeWeapon(once)), once);
    const m = once.modes[0];
    assert.ok((m.dmg + m.combo) * m.rate * (1 + m.dur / 8) <= 420.01, `budget ${dmg}/${combo}/${rate}/${dur}`);
    n++;
  }
  assert.equal(n, 240);
});

test('weapon format: a version-3 code (before hooks and protocols) still loads, with the new fields at zero', () => {
  const d = sanitizeWeapon({ name: 'Old', mag: 6, reload: 1.5, modes: [{ k: 1, dmg: 30, rate: 2, spd: 40, rad: 2 }] });
  const v4 = encodeWeapon(d), nameEnd = 1 + 1 + d.name.length, head = nameEnd + 2 + 1 + 1 + 2 + 1 + 2 + 1 + 2;   // ...heat, cool
  assert.equal(v4[0], 6); assert.equal(v4[head], 0, 'tog byte');
  // v3: no tog byte, no v5 / v6 header bytes, and the mode ends before its six v4 and three v5 bytes
  const v3 = [...v4.subarray(0, head), ...v4.subarray(head + 10, v4.length - 9)]; v3[0] = 3;
  assert.deepEqual(decodeWeapon(new Uint8Array(v3)), d);
  // v4 (SPIKE-X / Data Bomb era): tog byte, no v5 header bytes, no v5 mode bytes
  const old4 = [...v4.subarray(0, head + 1), ...v4.subarray(head + 10, v4.length - 3)]; old4[0] = 4;
  assert.deepEqual(decodeWeapon(new Uint8Array(old4)), d);
  assert.throws(() => decodeWeapon(new Uint8Array([7, ...v4.subarray(1)])));
});

// ------------------------------------------------------------------ SPIKE-X: hook and impale

test('Hook & Impale: 25 on the hook, the catch is reeled in, 45 on contact; one spike used; never a kill from full health', () => {
  const { sim, a, b } = duel(12);
  hookUp(sim, a);
  assert.deepEqual(evs(sim, E.HOOK)[0].slice(1), [a.id, b.id]);
  assert.equal(b.hp, 75); assert.equal(a.tb, 1); assert.equal(a.mag[SX], 3);
  let ticks = 0, minD = 99;
  sim.run(150, () => { if (a.tb) { ticks++; minD = Math.min(minD, Math.hypot(a.x - b.x, a.z - b.z)); } });
  const un = evs(sim, E.UNHOOK);
  assert.equal(un.length, 1); assert.deepEqual(un[0].slice(1), [a.id, b.id, 1]);
  assert.ok(minD < 2.2, `the catch came all the way in (${minD})`);
  assert.ok(ticks * DT < WEAPONS[SX].modes[0].dur, 'well inside the maximum tether time');
  assert.equal(b.hp, 30); assert.equal(b.alive, true); assert.equal(a.tb, 0);
  assert.equal(a.mag[SX], 3, 'the contact hit shows the chambered spike but does not spend it');
  const hits = evs(sim, E.HIT);
  assert.equal(hits.length, 2);
  assert.equal(hits.filter((h) => h.includes(8) || (h[h.length - 1] & 8)).length >= 1, true, 'the second hit is flagged as a combo hit');
  assert.equal(a.x, 0, 'the owner is not moved');
});

test('Hook & Impale: while reeling the owner cannot fire; afterwards it can', () => {
  const { sim, a } = duel(14);
  hookUp(sim, a);
  const before = evs(sim, E.PSPAWN).length;
  a.in.b = B.FIRE; sim.run(8); a.in.b = B.ALT; sim.run(8); a.in.b = 0;
  assert.equal(a.tb, 1);
  assert.equal(evs(sim, E.PSPAWN).length, before, 'no shot while the cable is out');
  sim.run(150); assert.equal(a.tb, 0);
  sim.run(40); tap(sim, a);
  assert.equal(evs(sim, E.PSPAWN).length, before + 1);
});

test('Automatic spike reload: with the magazine empty there is no spike to land on, so the contact hit is halved', () => {
  const { sim, a, b } = duel(12);
  a.mag[SX] = 1;
  hookUp(sim, a);
  assert.equal(a.mag[SX], 0);
  sim.run(150);
  assert.equal(evs(sim, E.UNHOOK)[0][3], 2);
  assert.equal(b.hp, 100 - 25 - 23, 'half of 45, rounded up');
});

test('hook: out of reach misses; spawn protection, a second tether on the same people and fresh immunity all refuse it', () => {
  // beyond speed x life the spike is gone
  let { sim, a, b } = duel(40);
  hookUp(sim, a, 60);
  assert.equal(evs(sim, E.HOOK).length, 0); assert.equal(b.hp, 100);
  // spawn protection
  ({ sim, a, b } = duel(10));
  b.prot = 3; hookUp(sim, a, 30);
  assert.equal(evs(sim, E.HOOK).length, 0); assert.equal(a.tb, 0);
  // immunity after a catch: the spike still hurts, but does not hook again
  ({ sim, a, b } = duel(10));
  hookUp(sim, a); sim.run(150);
  assert.equal(evs(sim, E.HOOK).length, 1);
  assert.ok(b.hkT > 0 && b.hkT <= HOOK_REST);
  place(b, 10, 0, 0, Math.PI); const hp = b.hp; sim.ev.length = 0;
  hookUp(sim, a, 30);
  assert.equal(evs(sim, E.HOOK).length, 0, 'no chain-hooking');
  assert.equal(b.hp, hp - 25);
  sim.run(Math.ceil(HOOK_REST / DT)); assert.ok(b.hkT <= 0);
  b.hp = 100; place(b, 10, 0, 0, Math.PI); sim.ev.length = 0; hookUp(sim, a, 30);
  assert.equal(evs(sim, E.HOOK).length, 1, 'hookable again after the rest');
});

test('tether breaks: wall in between, weapon change, death of either end, a player leaving, maximum time — and never a contact hit then', () => {
  const broke = (sim, b, hp = 75) => {
    const un = evs(sim, E.UNHOOK);
    assert.equal(un.length, 1); assert.equal(un[0][3], 0); assert.equal(sim.teth.length, 0);
    if (hp != null) assert.equal(b.hp, hp);
  };
  // map geometry between the two
  let { sim, a, b } = duel(14, { items: [[BOX, 6, 0, 2, 1, 4, 6, 0, 1, 0]] });
  hookUp(sim, a); assert.equal(sim.teth.length, 1);
  place(a, 0, 0, 5, 0); place(b, 12, 0, 5, Math.PI);
  sim.run(40); broke(sim, b); assert.equal(a.tb, 0);
  assert.ok(b.x > 7, 'the catch stays on its side of the wall');
  // weapon change
  ({ sim, a, b } = duel(14)); hookUp(sim, a); a.in.w = 0; sim.run(20); a.in.w = 255; broke(sim, b);
  // the catch dies
  ({ sim, a, b } = duel(14)); hookUp(sim, a); sim.damage(b, 999, null, -1, 0, b.x, b.y, b.z); sim.run(2); broke(sim, b, null);
  // the owner dies
  ({ sim, a, b } = duel(14)); hookUp(sim, a); sim.damage(a, 999, null, -1, 0, a.x, a.y, a.z); sim.run(2); broke(sim, b);
  // either one disconnects
  ({ sim, a, b } = duel(14)); hookUp(sim, a); sim.removePlayer(b.id); sim.h.pop(); sim.run(2);
  assert.equal(sim.teth.length, 0); assert.equal(a.tb, 0);
  ({ sim, a, b } = duel(14)); hookUp(sim, a); sim.removePlayer(a.id); sim.h.shift(); sim.run(2);
  assert.equal(sim.teth.length, 0); assert.equal(b.hp, 75);
  // maximum duration
  ({ sim, a, b } = duel(14)); hookUp(sim, a); sim.teth[0].t = 99; sim.run(1); broke(sim, b);
  // a catch that cannot get any closer (held back): the cable gives up instead of pulling for ever
  ({ sim, a, b } = duel(14)); hookUp(sim, a);
  sim.run(60, () => { b.x = 13; b.z = 0; b.vx = 0; });
  broke(sim, b);
});

test('tether breaks when the catch goes through a teleporter (it is not dragged back across the map)', () => {
  const { TELE } = T;
  const { sim, a, b } = duel(14, { items: [[TELE, 20, 0, 20, 2, 2.5, 2, 0, 14, 1], [TELE, -30, 0, -30, 2, 2.5, 2, 0, 14, 1]] });
  hookUp(sim, a); assert.equal(sim.teth.length, 1);
  place(b, 21, 0, 21, 0);
  sim.run(4);
  assert.equal(sim.teth.length, 0); assert.equal(evs(sim, E.UNHOOK)[0][3], 0);
  assert.ok(Math.hypot(b.x + 29, b.z + 29) < 4, `the catch came out of the other teleporter (${b.x.toFixed(1)}, ${b.z.toFixed(1)})`);
  sim.run(60);
  assert.ok(Math.hypot(b.x + 29, b.z + 29) < 6, 'and stayed there'); assert.equal(b.hp, 75); assert.equal(a.tb, 0);
});

test('tether: a hooked player can still be hooked on to nobody else, and cannot hook its hunter back into a chain', () => {
  const sim = mk(), a = sim.add('A'), b = sim.add('B'), c = sim.add('C');
  sim.go(); arm(sim, a, SX); arm(sim, c, SX); arm(sim, b, SX);
  place(a, 0, 0, 0, 0); place(b, 14, 0, 0, Math.PI); place(c, 14, 0, 12, -Math.PI / 2); sim.ev.length = 0; b.hp = 100;
  hookUp(sim, a);
  assert.equal(sim.teth.length, 1);
  // b (being dragged) fires at a; c fires at b
  b.in.yaw = Math.atan2(a.z - b.z, a.x - b.x); c.in.yaw = Math.atan2(b.z - c.z, b.x - c.x);
  b.in.b = B.FIRE; c.in.b = B.FIRE; sim.run(1); b.in.b = 0; c.in.b = 0;
  sim.run(12, () => assert.ok(sim.teth.length <= 1, 'never more than the one tether'));
});

test('Double Trouble: the catch dragged through another enemy knocks it away; a small bonus, rate-limited, never the winning point', () => {
  const run = (score, pre) => {
    const sim = mk({ score }), a = sim.add('A', 0, 0, 0), b = sim.add('B', 14, 0, Math.PI), c = sim.add('C', 30, 30, 0);
    sim.go(); arm(sim, a, SX); place(a, 0, 0, 0, 0); place(b, 14, 0, 0, Math.PI); sim.ev.length = 0;
    a.score = pre;
    hookUp(sim, a);
    place(c, b.x - 1.5, 0, b.z, 0); c.x0 = c.x;
    sim.run(40);
    return { sim, a, b, c };
  };
  let { sim, a, b, c } = run(999, 0);
  const bonk = evs(sim, E.BONK);
  assert.equal(bonk.length, 1, 'one bump per bystander per tether'); assert.deepEqual(bonk[0].slice(1), [a.id, b.id, c.id]);
  assert.equal(c.hp, 100, 'the bump does no damage');
  assert.ok(Math.abs(c.x - c.x0) > 0.3 || Math.abs(c.z) > 0.3, `the bystander was pushed (${c.x - c.x0})`);
  assert.equal(a.score, 1); assert.ok(a.dtT > 0);
  // again straight away: bump yes, bonus no
  sim.run(200); b.hkT = 0; b.hp = 100; place(a, 0, 0, 0, 0); place(b, 14, 0, 0, Math.PI); place(c, 30, 0, 30, 0); sim.ev.length = 0;
  hookUp(sim, a); place(c, b.x - 1.5, 0, b.z, 0); sim.run(40);
  assert.equal(evs(sim, E.BONK).length, 1); assert.equal(a.score, 1, 'bonus at most every 10 s');
  // one point short of the limit: no bonus
  ({ sim, a } = run(5, 4));
  assert.equal(evs(sim, E.BONK).length, 1); assert.equal(a.score, 4); assert.equal(sim.phase, PHASE.PLAY);
  // team mates are not bumped
  const tm = mk({ mode: M.TDM }), p = tm.add('A', 0, 0, 0, { team: 1 }), q = tm.add('B', 14, 0, Math.PI, { team: 2 }), r = tm.add('C', 30, 30, 0, { team: 1 });
  tm.go(); arm(tm, p, SX); place(p, 0, 0, 0, 0); place(q, 14, 0, 0, Math.PI); tm.ev.length = 0;
  if (p.team !== q.team && r.team === p.team) { hookUp(tm, p); place(r, q.x - 1.5, 0, q.z, 0); tm.run(40); assert.equal(evs(tm, E.BONK).length, 0); }
});

test('Spike Shower: the secondary empties the magazine in a burst, without hooks', () => {
  const { sim, a, b } = duel(6);
  a.in.b = B.ALT; sim.run(60); a.in.b = 0;
  assert.equal(evs(sim, E.PSPAWN).length, 4); assert.equal(a.mag[SX], 0);
  assert.equal(evs(sim, E.HOOK).length, 0); assert.equal(a.tb, 0);
  assert.ok(b.hp < 100 && b.hp >= 100 - 4 * 18, `burst damage (${b.hp})`);
  assert.equal(b.alive, true);
});

test('tug (shared by server and victim-side prediction): moves toward the target at the given speed and lifts over a height difference', () => {
  const v = { x: 10, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
  tug(v, 0, 0, 0, 20);
  assert.ok(Math.abs(Math.hypot(v.vx, v.vz) - 20) < 1e-6); assert.ok(v.vx < 0); assert.equal(v.vy, 0);
  tug(v, 0, 5, 0, 20); assert.ok(v.vy > 0, 'lifted toward a higher owner');
  const { sim, a } = duel(14);
  hookUp(sim, a);
  const t = sim.teth[0];
  assert.ok(sim.pullSpeed(t) < t.m.pull, 'the reel winds up (elastic start)');
  sim.run(12); assert.equal(sim.pullSpeed(sim.teth[0]), t.m.pull);
});

// ------------------------------------------------------------------ wire

test('protocol: hook / unhook / bonk / field / error / bug events and the own-player tether and glitch state round-trip', () => {
  for (const e of [[E.HOOK, 3, 9], [E.UNHOOK, 3, 9, 2], [E.BONK, 1, 2, 3], [E.FIELD, 1.5, 2, -3.5, 5, 4.5, DB], [E.ERR, 4, 1, -2], [E.BUG, 2, 213]]) {
    const w = new Writer(); writeEvent(w, e);
    const g = readEvent(new Reader(w.out()));
    assert.equal(g.length, e.length);
    for (let i = 0; i < e.length; i++) assert.ok(Math.abs(g[i] - e[i]) < 0.06, `event ${e[0]} field ${i}: ${g[i]} vs ${e[i]}`);
  }
  const { sim, a, b } = duel(14);
  const snap = (me) => readSnap(new Reader(writeSnap(new Writer(), sim, me, 0, new Map(), []).out().subarray(1))).me;
  let s = snap(a); assert.equal(s.tb, 0); assert.equal(s.hk, -1); assert.equal(s.gl, 0); assert.equal(s.sel, 0);
  hookUp(sim, a); sim.run(4);
  s = snap(a); assert.equal(s.tb, 1); assert.equal(s.hk, -1);
  s = snap(b); assert.equal(s.tb, 0); assert.equal(s.hk, a.id); assert.ok(Math.abs(s.hkS - sim.pullSpeed(sim.teth[0])) <= 0.25);
  b.gl = 1.3; a.sel = 1;
  assert.ok(Math.abs(snap(b).gl - 1.3) <= 0.05); assert.equal(snap(a).sel, 1);
});

// ------------------------------------------------------------------ Data Bomb

/** a with the Data Bomb at the origin, b `d` metres in front. */
function bombers(d = 9, o) {
  const sim = mk(o), a = sim.add('A', 0, 0, 0), b = sim.add('B', d, 0, Math.PI);
  sim.go(); arm(sim, a, DB); place(a, 0, 0, 0, 0); place(b, d, 0, 0, Math.PI); sim.ev.length = 0;
  return { sim, a, b };
}

test('Data Bomb: definition — one device, two protocols, capacity 3, blast 65 at radius 4.5', () => {
  const d = WEAPONS[DB], [p20, p21] = d.modes;
  assert.equal(d.tog, 1); assert.equal(d.mag, 3);
  assert.equal(p20.dmg, 65); assert.equal(p20.rad, 4.5); assert.equal(p20.life, 2); assert.ok(p20.bnc > 0); assert.ok(p20.flags & F.REACT);
  assert.ok(p21.flags & F.GLITCH); assert.ok(p21.dur > 0 && p21.dur <= 5); assert.ok(p21.dmg <= 10);
  assert.deepEqual(sanitizeWeapon(d), d); assert.deepEqual(weaponFromCode(weaponCode(d)), d);
  assert.equal(sanitizeWeapon({ ...d, modes: [d.modes[0]] }).tog, 0, 'nothing to switch to without a second mode');
});

test('Data Bomb: ALT switches protocol without throwing; FIRE throws the selected one; a respawn resets it', () => {
  const { sim, a } = bombers(30);
  assert.equal(a.sel, 0);
  tap(sim, a, true); assert.equal(a.sel, 1); assert.equal(evs(sim, E.PSPAWN).length, 0); assert.equal(a.mag[DB], 3);
  a.in.b = B.ALT; sim.run(20); a.in.b = 0; assert.equal(a.sel, 1, 'holding is one switch');
  tap(sim, a);
  let sp = evs(sim, E.PSPAWN); assert.equal(sp.length, 1); assert.equal(sp[0][4], 1); assert.equal(a.mag[DB], 2);
  sim.run(70); tap(sim, a, true); assert.equal(a.sel, 0); sim.run(2); tap(sim, a);
  sp = evs(sim, E.PSPAWN); assert.equal(sp.length, 2); assert.equal(sp[1][4], 0);
  a.sel = 1; sim.damage(a, 999, null, -1, 0, a.x, a.y, a.z); sim.run(400);
  assert.equal(a.alive, true); assert.equal(a.sel, 0);
});

test('Protocol 20: bounces, goes off about two seconds after the throw, at most 65 with knockback, and can hurt its thrower', () => {
  // lobbed with nobody near: see where it goes off, then repeat with a target standing next to that spot
  const dry = bombers(35); dry.a.in.pitch = 0.5; tap(dry.sim, dry.a);
  let end = null, bounces = 0, lastVy = 0;
  dry.sim.run(150, () => { const pr = dry.sim.proj[0]; if (pr) { if (lastVy < 0 && pr.vy > 0) bounces++; lastVy = pr.vy; end = [pr.x, pr.z]; } });
  assert.ok(bounces >= 1, 'it bounces before going off');
  const { sim, a, b } = bombers(35);
  a.in.pitch = 0.5; tap(sim, a);
  let boomAt = -1;
  sim.run(150, (i) => { if (boomAt < 0 && !sim.proj.length) boomAt = i; b.x = end[0]; b.z = end[1] + 1.5; b.vx = b.vz = 0; });
  assert.ok(boomAt > 100 && boomAt < 130, `fuse about 2 s (${(boomAt * DT).toFixed(2)} s)`);
  assert.ok(b.hp < 100 && b.hp >= 35, `blast damage within 65 (hp ${b.hp})`);
  assert.equal(sim.fields.length, 0);
  // at the thrower's feet
  const s2 = bombers(30); tap(s2.sim, s2.a);
  s2.sim.run(150, () => { const pr = s2.sim.proj[0]; if (pr) { s2.a.x = pr.x + 1; s2.a.z = pr.z; } });
  assert.ok(s2.a.hp < 100, 'no free point-blank throws');
});

test('Protocol 21: leaves a field that marks enemies inside (not the thrower), then expires; plain modes never invert controls', () => {
  const { sim, a, b } = bombers(8);
  tap(sim, a, true); a.in.pitch = 0.1; tap(sim, a);
  sim.run(100);
  const f = evs(sim, E.FIELD);
  assert.equal(f.length, 1); assert.equal(sim.fields.length, 1);
  assert.ok(Math.abs(f[0][4] - 5) < 1e-9 && Math.abs(f[0][5] - WEAPONS[DB].modes[1].dur) < 1e-9);
  place(b, sim.fields[0].x, 0, sim.fields[0].z, 0); place(a, sim.fields[0].x + 1, 0, sim.fields[0].z, 0);
  sim.run(3);
  assert.ok(b.gl > 2, 'enemy inside is glitched'); assert.equal(a.gl, 0, 'the thrower is not');
  assert.ok(b.hp >= 90, 'Reality Corruption is a prank, not a nuke');
  b.in.f = 127; const x0 = b.x; sim.run(20); b.in.f = 0;
  assert.ok(b.x > x0 + 0.5, 'controls are NOT inverted outside Party / Chaos');
  sim.run(Math.ceil(WEAPONS[DB].modes[1].dur / DT));
  assert.equal(sim.fields.length, 0);
  sim.run(200); assert.ok(b.gl <= 0, 'the mark wears off');
  // protected players are left alone
  const s2 = bombers(8); tap(s2.sim, s2.a, true); tap(s2.sim, s2.a); s2.sim.run(100);
  place(s2.b, s2.sim.fields[0].x, 0, s2.sim.fields[0].z, 0); s2.b.prot = 3; s2.b.gl = 0; s2.sim.run(3);
  assert.equal(s2.b.gl, 0);
});

test('glitchCmd: inverted controls only in Party / Chaos and never for Easy Fun players; identical on server and client', () => {
  const c = { b: 1, f: 100, s: -40, yaw: 1, pitch: 0, w: 255 };
  let p = { gl: 0, assist: 0 };
  assert.equal(glitchCmd(p, c, DT, true), c);
  p = { gl: 1, assist: 0 };
  assert.equal(glitchCmd(p, c, DT, false), c); assert.ok(Math.abs(p.gl - (1 - DT)) < 1e-9);
  const g = glitchCmd(p, c, DT, true);
  assert.equal(g.f, -100); assert.equal(g.s, 40); assert.equal(g.yaw, 1); assert.equal(c.f, 100, 'the original command is untouched');
  assert.equal(glitchCmd({ gl: 1, assist: 2 }, c, DT, true), c);
  // in a Party sim the walk really is reversed
  const { sim, a, b } = bombers(8, { mode: M.PARTY });
  assert.equal(sim.hard, true); assert.equal(mk().hard, false); assert.equal(mk({ mods: MOD.CHAOS }).hard, true);
  b.gl = 1; b.in.f = 127; const x0 = b.x; sim.run(20);
  assert.ok(b.x > x0 + 0.3, `walks backwards while glitched (${b.x - x0})`);   // b faces -x
  void a;
});

test('Error 404: Protocol 20 going off at a live field consumes it for one bigger, weaker-per-metre pulse', () => {
  const { sim, a, b } = bombers(8);
  tap(sim, a, true); tap(sim, a); sim.run(100);
  assert.equal(sim.fields.length, 1);
  const f = sim.fields[0];
  place(b, f.x, 0, f.z + 6, 0);                      // outside the 4.5 m blast, inside the 7 m pulse, off the line of flight
  tap(sim, a, true); sim.run(2); tap(sim, a);
  sim.run(140, () => { b.x = f.x; b.z = f.z + 6; const pr = sim.proj[0]; if (pr) { pr.x = f.x + 1; pr.z = f.z; pr.vx = pr.vz = 0; } });
  const err = evs(sim, E.ERR);
  assert.equal(err.length, 1); assert.equal(sim.fields.length, 0, 'the field is used up');
  assert.ok(b.hp < 100, 'the pulse reaches further than the blast'); assert.ok(b.hp >= 100 - 30 - 8, `and stays modest (hp ${b.hp})`);
  // no field, no reaction
  const s2 = bombers(8); tap(s2.sim, s2.a); s2.sim.run(140);
  assert.equal(evs(s2.sim, E.ERR).length, 0);
});

test('Critical Bug: only in Party / Chaos, announced with kind and seed, temporary, and never stacked', () => {
  const sure = WEAPONS.map((d, i) => (i === DB ? { ...d, modes: d.modes.map((m) => ({ ...m, bug: 50 })) } : d));
  // normal match: never
  let { sim, a } = bombers(30, { weapons: sure });
  for (let i = 0; i < 3; i++) { tap(sim, a); sim.run(70); }
  sim.run(80); assert.equal(evs(sim, E.BUG).length, 0);
  // party: with a 50 % chance per device, several throws trigger at least one, and never two at once
  ({ sim, a } = bombers(30, { mode: M.PARTY, weapons: sure }));
  let active = 0;
  for (let i = 0; i < 12 && !evs(sim, E.BUG).length; i++) { a.mag[DB] = 3; tap(sim, a); sim.run(70); }
  sim.run(70);
  const bug = evs(sim, E.BUG);
  assert.equal(bug.length, 1);
  assert.ok(bug[0][1] >= 0 && bug[0][1] <= 3); assert.ok(Number.isInteger(bug[0][2]));
  assert.ok(sim.bugT > 0 && sim.bugT <= BUG_TIME);
  for (let i = 0; i < 4; i++) { a.mag[DB] = 3; tap(sim, a); sim.run(70); active += evs(sim, E.BUG).length - 1; if (sim.bugT <= 0) break; }
  assert.ok(evs(sim, E.BUG).length >= 1);
  const { sim: s3, a: a3 } = bombers(30, { mode: M.PARTY, weapons: sure });
  for (let i = 0; i < 12 && !evs(s3, E.BUG).length; i++) { a3.mag[DB] = 3; tap(s3, a3); s3.run(70); }
  a3.mag[DB] = 0; a3.res[DB] = 0;
  const bit = s3.bugBit; s3.ev.length = 0;
  s3.run(Math.ceil(BUG_TIME / DT) + 200, () => { if (s3.bugT > 0) assert.equal(evs(s3, E.BUG).length, 0, 'no second bug while one is running'); });
  assert.ok(s3.bugT <= 0); assert.equal(s3.bugBit, 0);
  if (bit) assert.equal(s3.mods & bit & ~s3.baseMods, 0, 'the temporary modifier is taken back');
});

test('determinism: two sims with the same seed and inputs agree on hooks, fields, Error 404 and bugs', () => {
  const play = () => {
    const sim = mk({ mode: M.PARTY, seed: 77 }), a = sim.add('A', 0, 0, 0), b = sim.add('B', 12, 0, Math.PI);
    sim.go(); giveWeapon(a, sim.defs, SX, true); giveWeapon(a, sim.defs, DB, true); sim.ev.length = 0;
    const log = [];
    for (let t = 0; t < 900; t++) {
      a.in.w = t < 300 ? SX : DB; a.in.b = t % 70 === 20 ? B.FIRE : t % 150 === 100 ? B.ALT : 0; a.in.yaw = Math.atan2(b.z - a.z, b.x - a.x);
      b.in.f = t % 200 < 100 ? 60 : -60;
      sim.run(1);
    }
    for (const e of sim.ev) if (e[0] >= E.HOOK) log.push(e.join(','));
    return log.join('|') + `#${a.hp},${b.hp},${a.score},${b.x.toFixed(4)}`;
  };
  const x = play();
  assert.equal(play(), x);
  assert.ok(x.length > 20, 'something happened: ' + x);
});

// ------------------------------------------------------------------ bots

/** One bot (skill, personality) with only weapon `wi` against idle humans placed by the caller. */
function botSim(wi, skill, pers, o = {}) {
  const sim = mk(o), h = sim.add('H', 0, 0, 0);
  const bot = sim.addBot({ pers, skill });
  sim.go();
  bot.own = 0; giveWeapon(bot, sim.defs, wi, true); bot.wi = wi; bot.bot.wantW = wi; bot.bot.taste.fill(1);
  return { sim, h, bot };
}
const putBot = (bot, x, z, yaw) => { bot.x = x; bot.y = 0; bot.z = z; bot.vx = bot.vy = bot.vz = 0; bot.yaw = yaw; bot.prot = 0; bot.ground = true; };

test('bots: weaponScore rates a hook as useless out of reach and good inside it', () => {
  const d = WEAPONS[SX], reach = d.modes[0].spd * d.modes[0].life;
  assert.ok(weaponScore(d, reach * 0.5) > weaponScore(d, reach * 1.2) * 5);
});

test('bots with the SPIKE-X hook a lone target in reach, and use Spike Shower point-blank', () => {
  let { sim, h, bot } = botSim(SX, 3, PERS.DEFENSIVE);
  place(h, 12, 0, 0, Math.PI); putBot(bot, 0, 0, 0); h.hp = 200; sim.ev.length = 0;
  let hooked = false;
  sim.run(600, () => { if (bot.wi !== SX) bot.wi = SX; h.hp = 200; if (evs(sim, E.HOOK).length) hooked = true; if (!hooked) { h.x = 12; h.z = 0; h.vx = h.vz = 0; } });
  assert.ok(hooked, 'the bot landed a hook within ten seconds');
  assert.ok(evs(sim, E.HOOK).every((e) => e[1] === bot.id && e[2] === h.id));
  // point-blank: secondary projectiles (mode 1)
  ({ sim, h, bot } = botSim(SX, 3, PERS.DEFENSIVE));
  place(h, 2.2, 0, 0, Math.PI); putBot(bot, 0, 0, 0); sim.ev.length = 0;
  sim.run(400, () => { h.hp = 200; h.x = bot.x + 2.2; h.z = bot.z; h.vx = h.vz = 0; h.hkT = 0; });
  const modes = evs(sim, E.PSPAWN).filter((e) => e[2] === bot.id).map((e) => e[4]);
  assert.ok(modes.includes(1), `shower used up close (modes fired: ${modes.join('')})`);
});

test('bots with the Data Bomb: Protocol 21 for a group, Protocol 20 for a lone target; beginners never switch', () => {
  const thrown = (skill, crowd) => {
    const { sim, h, bot } = botSim(DB, skill, PERS.DEFENSIVE);
    const others = crowd ? [sim.add('I'), sim.add('J')] : [];
    sim.run(190);
    sim.ev.length = 0;
    sim.run(900, () => {
      if (bot.wi !== DB) bot.wi = DB;
      bot.x = 0; bot.z = 0; bot.vx = bot.vz = 0; bot.hp = 200; bot.mag[DB] = Math.max(bot.mag[DB], 1);
      h.hp = 200; h.x = 12; h.z = 0; h.y = 0; h.vx = h.vz = h.vy = 0; h.prot = 0;
      others.forEach((q, i) => { q.hp = 200; q.x = 13; q.z = i ? 1.5 : -1.5; q.y = 0; q.vx = q.vz = q.vy = 0; q.prot = 0; });
    });
    return evs(sim, E.PSPAWN).filter((e) => e[2] === bot.id).map((e) => e[4]);
  };
  const alone = thrown(3, false), group = thrown(3, true), newbie = thrown(0, true);
  assert.ok(alone.length > 0 && alone.every((m) => m === 0), `lone target gets the blast (${alone.join('')})`);
  assert.ok(group.includes(1), `a group gets corrupted (${group.join('')})`);
  assert.ok(group.includes(0), `and then blasted through the field for Error 404 (${group.join('')})`);
  assert.ok(newbie.every((m) => m === 0), `a beginner sticks to the default (${newbie.join('')})`);
});

test('bots walk out of an enemy corruption field, and good bots sidestep an incoming hook more often than beginners', () => {
  const { sim, h, bot } = botSim(0, 2, PERS.DEFENSIVE);
  place(h, 30, 0, 30, 0); putBot(bot, 0, 0, 0);
  bot.bot.path = null; bot.bot.goalT = 99; bot.bot.tgt = -1;
  sim.fields.push({ x: 0.5, y: 0.5, z: 0, r: 5, t: 4, o: h.id, wi: DB });
  sim.run(150, () => { bot.bot.goalT = 99; bot.bot.path = null; });
  assert.ok(Math.hypot(bot.x - 0.5, bot.z) > 5, `left the field (${Math.hypot(bot.x - 0.5, bot.z).toFixed(1)} m from its centre)`);
  // dodge rate against 40 hooks each
  const caught = (skill) => {
    let n = 0;
    const { sim, h, bot } = botSim(0, skill, PERS.DEFENSIVE, { seed: 5 });
    arm(sim, h, SX);
    for (let i = 0; i < 40; i++) {
      place(h, 0, 0, 0, 0); putBot(bot, 16, 0, Math.PI); bot.hkT = 0; bot.hp = 200; h.hp = 500; h.mag[SX] = 4; h.cd = 0; h.tb = 0; sim.teth.length = 0; sim.proj.length = 0; sim.ev.length = 0;
      bot.bot.path = null; bot.bot.goalT = 99;
      h.in.yaw = 0; h.in.pitch = 0; tap(sim, h); sim.run(30, () => { h.hp = 500; });
      if (evs(sim, E.HOOK).length) n++;
    }
    return n;
  };
  const novice = caught(0), expert = caught(4);
  assert.ok(novice >= 30, `a beginner stands and takes it (${novice}/40)`);
  assert.ok(expert < novice, `an expert dodges some (${expert}/40 vs ${novice}/40)`);
});

// ------------------------------------------------------------------ models (generated by code, no assets)

test('models: SPIKE-X 400-800 triangles with one shared spike mesh; Data Bomb body 150-300; both have a cheaper or equal far model', async () => {
  const { weaponMesh, projMesh, glyphMesh, zigMesh, SPIKES } = await import('../src/client/models.js');
  const tris = (g) => g.length / 14 / 3;                      // 14 floats per vertex
  const sx = WEAPONS[SX], db = WEAPONS[DB];
  const full = tris(weaponMesh(sx, 0, 0)), spike = tris(projMesh(8, sx, 0));
  assert.ok(full >= 400 && full <= 800, `SPIKE-X first-person model: ${full} triangles`);
  assert.equal(SPIKES.length, 4, 'one chambered spike and three spares');
  assert.equal(tris(weaponMesh(sx, 0, 1)) + tris(weaponMesh(sx, 0, 2)) + SPIKES.length * spike, full, 'the four spikes are instances of the projectile mesh');
  assert.ok(tris(weaponMesh(sx, 1, 0)) < full, 'simplified third-person model');
  assert.equal(weaponMesh(sx, 0, 3), null);
  const body = tris(weaponMesh(db, 0, 0));
  assert.ok(body >= 150 && body <= 300, `Data Bomb device: ${body} triangles`);
  assert.equal(tris(projMesh(9, db, 0)), body, 'held and thrown device are the same model');
  for (const ch of '0123456789ERBUG') assert.ok(tris(glyphMesh(ch)) > 0 && tris(glyphMesh(ch)) <= 84, `display character ${ch}`);
  assert.ok(tris(zigMesh(0)) > 0);
  assert.notDeepEqual([...projMesh(9, db, 0)], [...projMesh(9, db, 1)], 'Protocol 21 tints the same device differently');
});
