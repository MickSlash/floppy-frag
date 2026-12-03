// VOLT-CLUSTER "Chain Reaction": automatic energy rifle (Volt Burst), cluster shell with its own rounds and cooldown
// (Cluster Chaos), globes set off early by shooting them (Chain Reaction) and the core that fills with hits (Overcharge).
// Server rules, wire format, bots and model budgets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { T, B, M, E, DT, PHASE, PROTO, MAX_WEAPONS, PK } from '../src/shared/defs.js';
import { WEAPONS, WI, K, F, BODIES, GLOBE_GAP, sanitizeWeapon, encodeWeapon, decodeWeapon, weaponCode, weaponFromCode, giveWeapon, randomWeapon } from '../src/shared/weapons.js';
import { sanitizeMap, builtinMap, generateArena } from '../src/shared/maps.js';
import { Writer, Reader } from '../src/shared/util.js';
import { writeSnap, readSnap, writeEvent, readEvent } from '../src/shared/proto.js';
import { Sim } from '../src/shared/sim.js';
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
const V = WI.VOLT, D = WEAPONS[V], P = D.modes[0], G = D.modes[1];
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg || ''} ${a} vs ${b}`);

/** a at the origin holding the VOLT-CLUSTER, b standing `d` metres in front of it with plenty of health. */
function duel(d = 14, o) {
  const sim = mk(o), a = sim.add('A', 0, 0, 0), b = sim.add('B', d, 0, Math.PI);
  sim.go(); arm(sim, a, V); place(a, 0, 0, 0, 0); place(b, d, 0, 0, Math.PI); b.hp = 5000; sim.ev.length = 0;
  return { sim, a, b };
}
/** Fire the cluster shell and run until it has opened; returns the six globes. */
function cluster(sim, a) {
  tap(sim, a, true);
  for (let i = 0; i < 120 && !sim.proj.some((g) => g.sub); i++) sim.run(1);
  return sim.proj.filter((g) => g.sub);
}
/** Park a globe in mid-air (no fuse to speak of until the test says so). */
const park = (g, x, y, z, life = 9) => { g.x = x; g.y = y; g.z = z; g.vx = g.vy = g.vz = 0; g.life = life; g.m = { ...g.m, grav: 0 }; };

// ------------------------------------------------------------------ definition and weapon format

test('VOLT-CLUSTER is the 17th built-in: numbers survive the sanitizer and round-trip as a code', () => {
  assert.equal(WEAPONS.length, 18); assert.equal(V, 16); assert.equal(D.name, 'VOLT-CLUSTER'); assert.equal(D.body, 12); assert.equal(BODIES, 14);
  assert.equal(PROTO, 8); assert.equal(MAX_WEAPONS, 30);
  assert.deepEqual(sanitizeWeapon(JSON.parse(JSON.stringify(D))), D, 'fixed point of the sanitizer');
  assert.deepEqual(weaponFromCode(weaponCode(D)), D, 'share code');
  assert.equal(D.mag, 30); assert.equal(D.reload, 2.4); assert.equal(P.k, K.PROJ); assert.equal(P.rate, 8, '480 shots a minute'); assert.equal(P.auto, 1);
  assert.equal(P.dmg, 17, 'balanced down from the 32 of the brief: 136 damage a second, between the Rattler and the Redline');
  assert.equal(D.am2, 2); assert.equal(D.cd2, 6); assert.equal(G.sub, 6); assert.equal(G.cap, 90); assert.equal(G.cr, 4.5); assert.equal(G.dur, 1);
  assert.equal(D.ocT, 5); assert.equal(D.ocB, 20); assert.equal(D.en, 0.5, 'half a percent per point of damage: twelve bolts fill the core');
  assert.ok(P.dmg * P.rate <= 420 && G.dmg * G.sub * G.rate <= 420, 'inside the power budget');
});

test('weapon format v5: five header bytes and three mode bytes more; v4 codes load with the new fields at zero', () => {
  const b = encodeWeapon(D), name = 2 + b[1];
  assert.equal(b[0], 6); assert.equal(b.length, name + 23 + 2 * 37);
  assert.deepEqual([...b.subarray(name + 13, name + 18)], [2, 60, 10, 50, 20], 'am2, cd2 x10, en x20, ocT x10, ocB');
  // the same weapon cut back to the v4 layout
  const modes = b.subarray(name + 23), v4 = new Uint8Array([...b.subarray(0, name + 13), b[name + 22], ...modes.subarray(0, 34), ...modes.subarray(37, 71)]);
  v4[0] = 4;
  const old = decodeWeapon(v4);
  assert.equal(old.name, D.name); assert.equal(old.modes[0].dmg, P.dmg); assert.equal(old.modes[1].rad, G.rad);
  assert.equal(old.am2, 0); assert.equal(old.cd2, 0); assert.equal(old.en, 0); assert.equal(old.ocT, 0); assert.equal(old.modes[1].sub, 0); assert.equal(old.modes[1].cap, 0);
  assert.deepEqual(sanitizeWeapon(old), old);
  assert.throws(() => decodeWeapon(Uint8Array.from(b, (x, i) => (i ? x : 7))), /version/);
  for (let n = 0; n < b.length; n++) assert.throws(() => decodeWeapon(b.subarray(0, n)), `truncated to ${n} bytes`);
});

test('sanitizer rules for globes, special-fire rounds and Overcharge (reusable in the Weapon Editor)', () => {
  const S = (o) => sanitizeWeapon({ name: 'x', ...o });
  // globes need an exploding projectile; they are plain explosives (no sticky / vortex / proximity / corruption)
  assert.equal(S({ modes: [{ k: K.HIT, sub: 6 }] }).modes[0].sub, 0, 'hitscan has no globes');
  assert.equal(S({ modes: [{ k: K.PROJ, sub: 6, rad: 0 }] }).modes[0].sub, 0, 'no blast, no globes');
  const g = S({ modes: [{ k: K.PROJ, dmg: 10, rate: 1, rad: 2, sub: 99, cap: 9999, cr: 99, flags: F.STICKY | F.PULL | F.PROX | F.GLITCH }] }).modes[0];
  assert.equal(g.sub, 8); assert.equal(g.cap, 250); assert.equal(g.cr, 6); assert.equal(g.flags & (F.STICKY | F.PULL | F.PROX | F.GLITCH), 0); assert.ok(g.dur >= 0.5, 'globes have a fuse');
  const plain = S({ modes: [{ k: K.PROJ, dmg: 10, rate: 1, rad: 2, cap: 80, cr: 3 }] }).modes[0];
  assert.equal(plain.cap, 0); assert.equal(plain.cr, 0, 'cap and chain reach mean nothing without globes');
  // globes count against the power budget
  const one = S({ mag: 50, modes: [{ k: K.PROJ, dmg: 250, rate: 25, rad: 2 }] }).modes[0], six = S({ mag: 50, modes: [{ k: K.PROJ, dmg: 250, rate: 25, rad: 2, sub: 6 }] }).modes[0];
  assert.ok(six.dmg * six.sub * six.rate <= 420.5 && six.dmg < one.dmg / 4, `six globes lower the allowed damage (${one.dmg} -> ${six.dmg})`);
  // special-fire rounds: only with a real second mode that is neither zoom, nor charged, nor a protocol switch
  assert.equal(S({ am2: 3, modes: [{}] }).am2, 0);
  assert.equal(S({ am2: 3, modes: [{}, { k: K.ZOOM }] }).am2, 0);
  assert.equal(S({ am2: 3, modes: [{}, { k: K.PROJ, chg: 1 }] }).am2, 0);
  assert.equal(S({ am2: 3, tog: 1, modes: [{}, { k: K.PROJ }] }).am2, 0);
  const w = S({ am2: 99, cd2: 99, en: 99, ocT: 99, ocB: 99, modes: [{}, { k: K.PROJ }] });
  assert.deepEqual([w.am2, w.cd2, w.en, w.ocT, w.ocB], [9, 20, 5, 10, 50]);
  const neg = S({ am2: -5, cd2: -1, en: NaN, ocT: 'x', ocB: null, modes: [{}, { k: K.PROJ }] });
  assert.deepEqual([neg.am2, neg.cd2, neg.en, neg.ocT, neg.ocB], [0, 0, 0, 0, 0]);
  // idempotent and stable through a code for 300 random weapons and for hostile mixes
  for (let s = 1; s <= 300; s++) { const d = randomWeapon(s); assert.deepEqual(sanitizeWeapon(d), d); assert.deepEqual(weaponFromCode(weaponCode(d)), d); }
  for (let i = 0; i < 200; i++) {
    const d = S({ am2: i % 11, cd2: i * 0.37, en: i * 0.031, ocT: i * 0.07, ocB: i, tog: i % 3 === 0, modes: [{ k: i % 3, dmg: i * 3, rate: i % 30 }, { k: i % 4, dmg: i * 2, rate: 1 + i % 5, rad: i % 7, sub: i % 10, cap: i * 2, cr: i * 0.05, chg: i % 5 === 0 ? 1 : 0, flags: i }] });
    assert.deepEqual(sanitizeWeapon(d), d, `mix ${i} is a fixed point`);
    assert.deepEqual(weaponFromCode(weaponCode(d)), d, `mix ${i} survives a code`);
  }
});

// ------------------------------------------------------------------ Volt Burst (primary)

test('Volt Burst: automatic bolts, 8 a second, 17 damage each, 30 in the magazine, 2.4 s reload', () => {
  const { sim, a, b } = duel(14);
  a.in.b = B.FIRE; sim.run(60); a.in.b = 0; sim.run(30);
  const shots = evs(sim, E.PSPAWN);
  assert.equal(shots.length, 8); assert.ok(shots.every((e) => e[2] === a.id && e[3] === V && e[4] === 0), 'primary bolts, not globes');
  assert.equal(a.mag[V], 22); assert.equal(b.hp, 5000 - 8 * 17);
  assert.equal(a.am2[V], 2, 'the launcher rounds are untouched');
  // empty the magazine: reload takes 2.4 s and the launcher still works meanwhile
  a.in.b = B.FIRE; sim.run(60 * 4); a.in.b = 0;
  assert.ok(a.rl > 0 || a.mag[V] === 30);
  a.mag[V] = 0; a.rl = 0; a.in.b = B.FIRE; sim.run(2); a.in.b = 0;
  near(a.rl, 2.4, 0.05, 'reload time');
  sim.run(Math.round(2.4 / DT) + 3);
  assert.equal(a.mag[V], 30);
});

// ------------------------------------------------------------------ Cluster Chaos (secondary)

test('Cluster Chaos: own rounds (2), 6 s cooldown, the magazine is not touched; refilled by picking the weapon up', () => {
  const { sim, a } = duel(30);
  const mag = a.mag[V];
  tap(sim, a, true);
  assert.equal(a.am2[V], 1); near(a.cd2, 6, 0.02); assert.equal(a.mag[V], mag);
  const shell = evs(sim, E.PSPAWN);
  assert.equal(shell.length, 1); assert.equal(shell[0][4], 1, 'mode 1, not a globe');
  // holding the button during the cooldown does nothing; the primary still fires
  a.in.b = B.ALT; sim.run(120); a.in.b = 0;
  assert.equal(a.am2[V], 1); assert.equal(evs(sim, E.PSPAWN).filter((e) => e[4] === 1).length, 1);
  tap(sim, a, false); sim.run(2);
  assert.ok(evs(sim, E.PSPAWN).some((e) => e[4] === 0), 'primary fire during the launcher cooldown');
  sim.run(Math.round(6 / DT)); assert.ok(a.cd2 <= 0);
  tap(sim, a, true);
  assert.equal(a.am2[V], 0);
  sim.run(Math.round(6 / DT) + 5);
  sim.ev.length = 0;
  a.in.b = B.ALT; sim.run(30); a.in.b = 0;
  assert.equal(evs(sim, E.PSPAWN).filter((e) => e[4] & 1).length, 0, 'no rounds left: nothing leaves the launcher');
  assert.equal(giveWeapon(a, sim.defs, V, false), true, 'picking the weapon up again changes something');
  assert.equal(a.am2[V], 1, 'a pickup of a weapon already held adds one round');
  giveWeapon(a, sim.defs, V, true); assert.equal(a.am2[V], 2);
});

test('Cluster Chaos: a press between two bolts is not lost, and the launcher works while the magazine is being changed', () => {
  // one-tick taps at every phase of the primary's 1/8 s cycle: each of them launches exactly one shell
  for (let phase = 0; phase < 8; phase++) {
    const { sim, a } = duel(30);
    a.in.b = B.FIRE; sim.run(20 + phase);
    a.in.b = B.FIRE | B.ALT; sim.run(1);
    a.in.b = B.FIRE; sim.run(30); a.in.b = 0;
    assert.equal(evs(sim, E.PSPAWN).filter((e) => e[4] === 1).length, 1, `tap at phase ${phase}`);
    assert.equal(a.am2[V], 1);
    assert.ok(evs(sim, E.PSPAWN).filter((e) => e[4] === 0).length >= 4, 'the rifle kept firing around it');
  }
  // holding the button never fires twice: after the cooldown a new press is needed
  const { sim, a } = duel(30);
  a.in.b = B.ALT; sim.run(Math.round(6.5 / DT)); a.in.b = 0;
  assert.equal(evs(sim, E.PSPAWN).filter((e) => e[4] === 1).length, 1, 'held for 6.5 s: one shell');
  // during the reload
  a.cd2 = 0; a.mag[V] = 0; a.in.b = B.FIRE; sim.run(3); a.in.b = 0;
  assert.ok(a.rl > 2, 'reloading');
  sim.ev.length = 0; tap(sim, a, true);
  assert.equal(evs(sim, E.PSPAWN).filter((e) => e[4] === 1).length, 1, 'the launcher is a separate module');
  assert.ok(a.rl > 2, 'and the reload goes on');
  // not while switching weapons
  const s2 = mk(), p = s2.add('A', 0, 0, 0);
  s2.go(); giveWeapon(p, s2.defs, V, true); p.in.w = V; p.in.b = B.ALT; s2.run(3); p.in.b = 0; p.in.w = 255;
  assert.equal(evs(s2, E.PSPAWN).length, 0, 'nothing leaves the launcher during the weapon switch');
});

test('Cluster Chaos in unlimited-ammo modes: rounds are not used up, the cooldown still applies', () => {
  const sim = mk({ mode: M.SAND }), a = sim.add('A', 0, 0, 0);
  sim.go(); arm(sim, a, V); sim.ev.length = 0;
  tap(sim, a, true);
  assert.equal(a.am2[V], 2); near(a.cd2, 6, 0.02);
  a.in.b = B.ALT; sim.run(60); a.in.b = 0;
  assert.equal(evs(sim, E.PSPAWN).filter((e) => e[4] === 1).length, 1);
});

test('the shell opens into six globes with unique ids that bounce, then go off one after another; nothing is left behind', () => {
  const { sim, a } = duel(30);
  tap(sim, a, true);
  const shellId = evs(sim, E.PSPAWN)[0][1];
  const log = [];
  let bounces = 0, maxLive = 0;
  sim.run(260, (i) => {
    for (const e of sim.ev) { if (e[0] === E.PSPAWN || e[0] === E.PEND || e[0] === E.BOOM) log.push([i, ...e]); if (e[0] === E.PBOUNCE) bounces++; }
    maxLive = Math.max(maxLive, sim.proj.filter((g) => g.sub).length);
    sim.ev.length = 0;
  });
  const open = log.find((e) => e[1] === E.PEND && e[2] === shellId);
  assert.ok(open, 'the shell ended'); assert.equal(open[6], 2, 'flagged as "opened" for the clients');
  const globes = log.filter((e) => e[1] === E.PSPAWN && e[5] === 3);
  assert.equal(globes.length, 6); assert.equal(maxLive, 6);
  assert.ok(globes.every((e) => e[0] === open[0] && e[3] === a.id && e[4] === V), 'all six appear in the tick the shell opens, owned by the shooter');
  assert.equal(new Set(globes.map((e) => e[2])).size, 6, 'six different ids'); assert.ok(!globes.some((e) => e[2] === shellId));
  assert.ok(globes.every((e) => e[10] > 3), 'thrown upwards');
  assert.ok(bounces >= 6, `the globes bounce (${bounces} bounces)`);
  const pops = log.filter((e) => e[1] === E.PEND && e[2] !== shellId);
  assert.equal(pops.length, 6);
  pops.forEach((e, j) => near((e[0] - open[0]) * DT, G.dur + j * GLOBE_GAP, 0.04, `globe ${j} fuse`));
  assert.equal(log.filter((e) => e[1] === E.BOOM).length, 6, 'six explosions, none from the shell itself');
  assert.equal(log.filter((e) => e[1] === E.PSPAWN).length, 7, 'one shell and six globes: globes never make new globes');
  assert.equal(sim.proj.length, 0); assert.equal(sim.nsub, 0); assert.equal(sim.caps.size, 0);
});

test('globes respect the map: they stay inside the walls and above the floor', () => {
  const { sim, a } = duel(30);
  place(a, 37, 0, 0, 0);                                    // three metres from the wall, firing at it
  tap(sim, a, true);
  let n = 0;
  sim.run(200, () => { for (const g of sim.proj) if (g.sub) { n++; assert.ok(g.x < 40.01 && g.x > -40 && Math.abs(g.z) < 40.01 && g.y > -0.05, `globe at ${g.x}, ${g.y}, ${g.z}`); } });
  assert.ok(n > 100, 'globes were alive and checked');
});

test('damage limit: one shot takes at most 90 from the same player, however many globes hit; each shot has its own limit', () => {
  const { sim, a, b } = duel(20);
  const gl = cluster(sim, a);
  assert.equal(gl.length, 6);
  gl.forEach((g) => park(g, b.x, 1, b.z, 0.02));
  sim.run(10);
  assert.equal(evs(sim, E.BOOM).length, 6);
  const took = 5000 - b.hp;
  assert.ok(took > 85 && took <= 90.001, `six point-blank globes of ${G.dmg}: ${took} damage`);
  assert.equal(sim.caps.size, 0, 'the tally is dropped with the last globe');
  // a second shell is a new shot
  a.cd2 = 0;
  const gl2 = cluster(sim, a);
  place(b, 20, 0, 0, Math.PI);                              // the first six blasts threw B about
  gl2.forEach((g) => park(g, b.x, 1, b.z, 0.02));
  sim.run(10);
  near(5000 - b.hp, 180, 8, 'two shots');
  // two victims: each has their own allowance
  const s2 = mk(), p = s2.add('A', 0, 0, 0), q = s2.add('B', 20, 0, Math.PI), r = s2.add('C', 20, 0.8, Math.PI);
  s2.go(); arm(s2, p, V); place(p, 0, 0, 0, 0); place(q, 20, 0, 0); place(r, 20, 0, 0.8); q.hp = r.hp = 5000; s2.ev.length = 0;
  cluster(s2, p).forEach((g) => park(g, 20, 1, 0.4, 0.02));
  s2.run(10);
  for (const v of [q, r]) assert.ok(5000 - v.hp > 80 && 5000 - v.hp <= 90.001, `each victim: ${5000 - v.hp}`);
  // the shooter is a player like any other
  const s3 = mk(), me = s3.add('A', 0, 0, 0);
  s3.go(); arm(s3, me, V); place(me, 0, 0, 0, 0); me.hp = 5000; s3.ev.length = 0;
  tap(s3, me, true); s3.run(1);
  const sh = s3.proj.find((x) => !x.sub); sh.x = 6; sh.y = 0.3; sh.vx = 0; sh.vy = -5;
  for (let i = 0; i < 30 && !s3.proj.some((g) => g.sub); i++) s3.run(1);
  s3.proj.filter((g) => g.sub).forEach((g) => park(g, me.x, 1, me.z, 0.02));
  s3.run(10);
  assert.ok(5000 - me.hp > 20 && 5000 - me.hp <= 90.001, `own globes hurt, inside the same limit (${5000 - me.hp})`);
});

test('team modes: globes do not hurt team mates and do not charge the core on them', () => {
  const sim = mk({ mode: M.TDM }), a = sim.add('A', 0, 0, 0, { team: 1 }), b = sim.add('B', 20, 0, Math.PI, { team: 1 }), c = sim.add('C', 20, 3, Math.PI, { team: 2 });
  sim.go(); arm(sim, a, V); place(a, 0, 0, 0, 0); place(b, 20, 0, 0); place(c, 20, 0, 1.2); b.hp = c.hp = 5000; sim.ev.length = 0;
  assert.equal(a.team, b.team); assert.notEqual(a.team, c.team);
  cluster(sim, a).forEach((g) => park(g, 20, 1, 0.6, 0.02));
  sim.run(10);
  assert.equal(b.hp, 5000, 'team mate untouched');
  assert.ok(c.hp < 5000 - 60, 'enemy hit');
  near(a.en, (5000 - c.hp) * D.en, 0.5, 'energy from the enemy only');
});

// ------------------------------------------------------------------ Chain Reaction

test('Chain Reaction: a bolt sets a globe off early, the blast runs through the globes of that shot in reach, and only those', () => {
  const { sim, a } = duel(30);
  const gl = cluster(sim, a), eye = sim.eyeY(a);
  // a line of globes: 0 in front of the muzzle, 1 and 2 within 4.5 m of the previous one, 3 too far from all of them
  park(gl[0], 8, eye, 0); park(gl[1], 12, eye, 0); park(gl[2], 15.5, eye, 2); park(gl[3], 8, eye, 30); park(gl[4], 8, eye + 4, 0); park(gl[5], 12, eye, -4);
  // a globe of ANOTHER shot right next to the first one
  a.cd2 = 0;
  const before = new Set(gl);
  tap(sim, a, true);
  for (let i = 0; i < 120 && sim.proj.filter((g) => g.sub).length < 12; i++) sim.run(1);
  const other = sim.proj.filter((g) => g.sub && !before.has(g));
  assert.equal(other.length, 6);
  other.forEach((g, j) => park(g, 8.5 + j * 0.2, eye + 1.5, 1));
  a.pitch = a.in.pitch = 0; a.cd = 0; sim.ev.length = 0;
  tap(sim, a, false);
  const log = [];
  sim.run(60, (i) => { for (const e of sim.ev) if (e[0] === E.REACT || e[0] === E.PEND || e[0] === E.PSPAWN) log.push([i, ...e]); sim.ev.length = 0; });
  const re = log.filter((e) => e[1] === E.REACT);
  assert.deepEqual(re[0].slice(1), [E.REACT, a.id, 1, gl[0].id], 'the bolt triggered the first globe, credited to the shooter');
  assert.ok(re[0][0] <= 8, 'on contact');
  const byId = new Map(re.map((e) => [e[4], e]));
  assert.deepEqual([gl[0], gl[1], gl[2], gl[4], gl[5]].map((g) => byId.has(g.id)), [true, true, true, true, true], 'everything in reach of a link went off');
  assert.equal(byId.get(gl[1].id)[3], 2); assert.equal(byId.get(gl[2].id)[3], 3, 'link numbers climb along the chain');
  assert.ok(!byId.has(gl[3].id), 'the globe 30 m away is not part of it');
  assert.ok(other.every((g) => !byId.has(g.id)), 'globes of another shot are never chained');
  assert.ok(re.every((e) => e[2] === a.id));
  // timing: each link goes off one GLOBE_GAP after the one that set it off
  const end = (g) => log.find((e) => e[1] === E.PEND && e[2] === g.id)[0];
  assert.ok(end(gl[0]) - re[0][0] <= 4, 'the first one almost at once');
  near((end(gl[1]) - end(gl[0])) * DT, GLOBE_GAP, 0.02, 'second link');
  near((end(gl[2]) - end(gl[1])) * DT, GLOBE_GAP, 0.02, 'third link');
  assert.equal(log.filter((e) => e[1] === E.PSPAWN && e[5] & 2).length, 0, 'a chain reaction never makes new globes');
  assert.ok(sim.proj.includes(gl[3]) && !gl[3].trig, 'the far globe is still waiting for its own fuse');
  assert.ok(other.every((g) => sim.proj.includes(g)));
});

test('Chain Reaction: a triggered globe has a 30% wider blast; the bolt is spent; the shell itself cannot be triggered', () => {
  // same distance from a normal and from a triggered globe: only the triggered one reaches
  const hit = (trig) => {
    const { sim, a, b } = duel(20);
    const gl = cluster(sim, a);
    gl.forEach((g, j) => park(g, -30, 1, -30 + j * 0.1));
    place(b, 20, 0, 0); b.hp = 5000;
    park(gl[0], 20 + G.rad * 1.15 + 0.4, 1, 0, 0.02);     // 0.4: the body's radius
    if (trig) { gl[0].trig = 1; gl[0].by = a.id; }
    sim.run(3);
    return 5000 - b.hp;
  };
  assert.equal(hit(false), 0); assert.ok(hit(true) > 0, 'wider when triggered');
  const { sim, a } = duel(30);
  const gl = cluster(sim, a), eye = sim.eyeY(a);
  gl.forEach((g, j) => park(g, 8 + j * 9, eye, 0));         // all in the line of fire, 9 m apart: out of each other's reach
  a.pitch = a.in.pitch = 0; a.cd = 0; sim.ev.length = 0;
  tap(sim, a, false); sim.run(40);
  assert.equal(evs(sim, E.REACT).length, 1, 'one bolt, one globe: the bolt does not fly on to the next');
  // a shell in flight is not a globe
  const s2 = mk(), p = s2.add('A', 0, 0, 0);
  s2.go(); arm(s2, p, V); place(p, 0, 0, 0, 0); s2.ev.length = 0;
  tap(s2, p, true); s2.run(1);
  const sh = s2.proj.find((x) => !x.sub); sh.x = 8; sh.y = s2.eyeY(p); sh.z = 0; sh.vx = sh.vy = sh.vz = 0; sh.m = { ...sh.m, grav: 0 };
  p.cd = 0; tap(s2, p, false); s2.run(20);
  assert.equal(evs(s2, E.REACT).length, 0); assert.ok(s2.proj.includes(sh) || evs(s2, E.PEND).some((e) => e[1] === sh.id));
});

test('Chain Reaction: Easy Fun players get a wider tolerance; other players\' bolts work too, hitscan and globes do not', () => {
  const tryAt = (off, assist) => {
    const { sim, a } = duel(30);
    a.assist = assist;
    const gl = cluster(sim, a), eye = sim.eyeY(a);
    gl.forEach((g, j) => park(g, -30, 1, -30 + j * 0.1));
    park(gl[0], 8, eye, off);
    a.pitch = a.in.pitch = 0; a.cd = 0; sim.ev.length = 0;
    tap(sim, a, false); sim.run(20);
    return evs(sim, E.REACT).length;
  };
  // the bolt leaves the gun a little to the right of the eye, so measure the tolerance instead of assuming it
  let wide = 0, narrow = 0;
  for (let off = -1.2; off <= 1.2; off += 0.05) { narrow += tryAt(off, 0); wide += tryAt(off, 2); }
  assert.ok(narrow >= 10, `a normal player has about a metre of tolerance (${narrow} of 49 offsets hit)`);
  assert.ok(wide >= narrow + 10, `Easy Fun is clearly wider (${wide} against ${narrow})`);
  // somebody else's projectile sets it off and gets the credit; a hitscan shot goes through
  const { sim, a, b } = duel(16);
  const gl = cluster(sim, a);
  gl.forEach((g, j) => park(g, -30, 1, -30 + j * 0.1));
  arm(sim, b, WI.RAIL); place(b, 16, 0, 0, Math.PI); b.pitch = b.in.pitch = 0;
  park(gl[0], 8, sim.eyeY(b), 0);
  sim.ev.length = 0; b.cd = 0; tap(sim, b, false); sim.run(10);
  assert.equal(evs(sim, E.REACT).length, 0, 'hitscan does not interact with globes');
  arm(sim, b, V); place(b, 16, 0, 0, Math.PI); b.pitch = b.in.pitch = 0; b.cd = 0; sim.ev.length = 0;
  let got = null;
  for (let off = -0.4; off <= 0.4 && !got; off += 0.1) { park(gl[0], 8, sim.eyeY(b), off); b.cd = 0; tap(sim, b, false); sim.run(12); got = evs(sim, E.REACT)[0]; }
  assert.ok(got, 'an enemy bolt triggers the globe'); assert.equal(got[1], b.id, 'and the enemy is credited');
});

// ------------------------------------------------------------------ Overcharge

test('Overcharge: hits fill the core, at 100% the primary does 20% more for 5 s, nothing accumulates meanwhile', () => {
  const { sim, a, b } = duel(14);
  assert.equal(a.en, 0); assert.equal(a.oc, 0);
  tap(sim, a, false); sim.run(20);
  near(a.en, 17 * D.en, 1e-6, 'one hit');
  let hits = 1, onAt = -1;
  for (let i = 0; i < 600 && onAt < 0; i++) { a.mag[V] = 30; a.in.b = B.FIRE; sim.run(1); if (evs(sim, E.OC).length) onAt = i; }
  a.in.b = 0;
  hits = Math.round((5000 - b.hp) / 17);
  assert.deepEqual(evs(sim, E.OC)[0], [E.OC, a.id, 1]);
  assert.equal(hits, Math.ceil(100 / (17 * D.en)), `${hits} hits to fill the core`);
  assert.equal(a.en, 0); near(a.oc, 5, 0.05);
  sim.run(30);                                               // let the bolts in flight land
  const hp0 = b.hp, t0 = a.oc;
  a.cd = 0; tap(sim, a, false); sim.run(20);
  near(hp0 - b.hp, 17 * 1.2, 1e-6, 'overcharged bolt');
  assert.equal(a.en, 0, 'the core does not fill while it is discharging');
  assert.ok(a.oc < t0);
  // the launcher's globes are not boosted
  const before = b.hp;
  const gl = cluster(sim, a);
  assert.ok(a.oc > 0, 'still overcharged');
  gl.forEach((g) => park(g, b.x, 1, b.z, 0.02)); sim.run(6);
  assert.ok(before - b.hp <= 90.001, `globes keep their own numbers (${before - b.hp})`);
  // runs out after five seconds, announced once
  sim.ev.length = 0;
  sim.run(Math.round(5 / DT));
  assert.equal(a.oc, 0); assert.deepEqual(evs(sim, E.OC), [[E.OC, a.id, 0]]);
  const hp1 = b.hp; a.cd = 0; tap(sim, a, false); sim.run(20);
  near(hp1 - b.hp, 17, 1e-6, 'back to normal');
  assert.ok(a.en > 0, 'and filling again');
});

test('Overcharge: nothing from walls, misses, self-damage or other weapons; cleared by death', () => {
  const { sim, a, b } = duel(14);
  place(a, 0, 0, 0, Math.PI / 2);                             // firing at a wall
  a.in.b = B.FIRE; sim.run(90); a.in.b = 0; sim.run(60);
  assert.equal(a.en, 0, 'walls give nothing');
  // own globes
  a.hp = 5000;
  cluster(sim, a).forEach((g) => park(g, a.x, 1, a.z, 0.02)); sim.run(6);
  assert.ok(a.hp < 5000); assert.equal(a.en, 0, 'hurting yourself gives nothing');
  // a weapon without the core
  arm(sim, a, WI.RIFLE); place(a, 0, 0, 0, 0); a.pitch = a.in.pitch = 0; a.cd = 0; const hp = b.hp;
  tap(sim, a, false); sim.run(5);
  assert.ok(b.hp < hp); assert.equal(a.en, 0);
  // death clears an active Overcharge and tells everybody
  arm(sim, a, V); a.oc = 3; a.en = 0; sim.ev.length = 0;
  sim.kill(a, null, -1, 0); sim.run(2);
  assert.equal(a.oc, 0); assert.deepEqual(evs(sim, E.OC), [[E.OC, a.id, 0]]);
  // one enormous hit cannot count for more than a full core's worth, and overkill never leaves a negative reading
  const s2 = mk(), p = s2.add('A', 0, 0, 0), q = s2.add('B', 14, 0, Math.PI);
  s2.go(); arm(s2, p, V); place(p, 0, 0, 0, 0); place(q, 14, 0, 0); q.hp = 5; s2.ev.length = 0;
  tap(s2, p, false); s2.run(20);
  assert.equal(q.alive, false); assert.ok(p.en > 0 && p.en <= 17 * D.en + 1e-6, `energy for the damage really dealt (${p.en})`);
});

// ------------------------------------------------------------------ wire format

test('snapshots carry launcher rounds, cooldown, core energy and Overcharge time; the two new events round-trip', () => {
  const { sim, a } = duel(14);
  const snap = (me) => readSnap(new Reader(writeSnap(new Writer(), sim, me, 0, new Map(), []).out().subarray(1))).me;
  let s = snap(a);
  assert.equal(s.a2, 2); assert.equal(s.cd2, 0); assert.equal(s.en, 0); assert.equal(s.oc, 0);
  tap(sim, a, true); a.en = 54.4; a.oc = 3.33;
  s = snap(a);
  assert.equal(s.a2, 1); near(s.cd2, a.cd2, 0.1); near(s.en, 54.4, 0.5); near(s.oc, 3.33, 0.05);
  a.cd2 = 20; a.en = 99.9; a.oc = 10; s = snap(a);
  near(s.cd2, 20, 0.1); near(s.en, 99.9, 0.5); near(s.oc, 10, 0.05);
  for (const e of [[E.OC, 3, 1], [E.OC, 200, 0], [E.REACT, 7, 4, 65000], [E.PEND, 12, 1, 2, 3, 2], [E.PSPAWN, 900, 2, V, 3, 1, 2, 3, 4, 5, 6, 1]]) {
    const w = new Writer(); writeEvent(w, e);
    assert.deepEqual(readEvent(new Reader(w.out())), e);
  }
});

test('a player who joins late is told about the globes already lying around, as globes', async () => {
  const { Room } = await import('../src/shared/room.js');
  const room = new Room({ map: arena(), mode: M.DM, bots: 0, seed: 5, time: 0, score: 99 });
  const sent = [];
  const cl = (name) => ({ name, send: (u8) => sent.push([name, u8]), close() {} });
  const a = room.join(cl('A'));
  assert.ok(a, 'joined');
  const sim = room.sim, p = sim.players[0];
  p.in = IDLE(); sim.h = [p];
  sim.run = (n) => { for (let i = 0; i < n; i++) { sim.playerCmd(p, { ...p.in }); sim.step(); } };
  sim.run(185); place(p, 0, 0, 0, 0); arm(sim, p, V);
  const gl = cluster(sim, p);
  assert.equal(gl.length, 6);
  const cb = cl('B');
  room.join(cb);
  // the catch-up events queued for B, as they will be written to the wire
  const got = cb.pre.filter((e) => e[0] === E.PSPAWN).map((e) => { const w = new Writer(); writeEvent(w, e); return readEvent(new Reader(w.out())); });
  assert.equal(got.filter((e) => e[3] === V && e[4] === 3 && gl.some((g) => g.id === e[1])).length, 6, 'the six live globes are replayed to the newcomer with the globe bit set');
});

// ------------------------------------------------------------------ modes, maps, determinism, load

test('on the maps, in generated arenas, in the Gun Game ladder and in sandbox loadouts', () => {
  const has = (map) => new Sim({ map, mode: M.DM, bots: 0 }).w.picks.some((p) => p.kind === PK.WEAPON + V);
  assert.ok([0, 1, 2, 3, 4, 5].some((i) => has(builtinMap(i))), 'at least one built-in map has the pickup');
  let n = 0;
  for (let s = 1; s <= 30; s++) if (has(generateArena(s))) n++;
  assert.ok(n >= 3, `generated arenas roll it (${n} of 30)`);
  const gg = new Sim({ map: arena(), mode: M.GG, bots: 0 });
  assert.equal(gg.ggLevels(), 18); assert.equal(gg.ggWeapon(1), V, 'second step of the ladder');
  const sb = mk({ mode: M.SAND }), p = sb.add('A');
  sb.go(); assert.ok(p.own >> V & 1); assert.equal(p.am2[V], 2);
  const sv = mk({ mode: M.SURV }), h = sv.add('H');
  sv.go(); giveWeapon(h, sv.defs, V, true); assert.equal(h.am2[V], 2);
});

test('determinism: two sims with the same seed and inputs agree on globes, chain reactions and Overcharge', () => {
  const play = () => {
    const sim = mk({ seed: 91 }), a = sim.add('A', 0, 0, 0), b = sim.add('B', 12, 0, Math.PI);
    sim.go(); arm(sim, a, V); b.hp = 5000; sim.ev.length = 0;
    const log = [];
    for (let t = 0; t < 1500; t++) {
      a.mag[V] = 30; a.am2[V] = 2;
      a.in.yaw = Math.atan2(b.z - a.z, b.x - a.x); a.in.pitch = t % 400 > 340 ? -0.12 : 0;
      a.in.b = t % 400 === 300 ? B.ALT | B.FIRE : t % 400 > 340 || t % 3 ? B.FIRE : 0;
      b.in.f = t % 240 < 120 ? 50 : -50; b.hp = Math.max(b.hp, 1000);
      sim.run(1);
      for (const e of sim.ev) if (e[0] === E.REACT || e[0] === E.OC || e[0] === E.PEND || e[0] === E.PSPAWN) log.push(e.map((v) => (typeof v === 'number' ? v.toFixed(3) : v)).join(','));
      sim.ev.length = 0;
    }
    return { s: log.join('|') + `#${a.hp},${b.hp},${a.en},${a.oc},${b.x.toFixed(5)}`, oc: log.filter((l) => +l.split(',')[0] === E.OC).length, pops: log.filter((l) => +l.split(',')[0] === E.PSPAWN && +l.split(',')[4] === 3).length };
  };
  const x = play(), y = play();
  assert.equal(x.s, y.s);
  assert.ok(x.oc >= 2 && x.pops >= 12, `something happened: ${x.oc} Overcharge events, ${x.pops} globes`);
});

test('load: eight bots with nothing but the VOLT-CLUSTER for two minutes: bounded projectile count, no leftovers, fast ticks', () => {
  const only = [WEAPONS[V]];
  const sim = new Sim({ map: generateArena(4), mode: M.DM, bots: 8, skill: 3, seed: 3, time: 0, score: 9999, weapons: only });
  sim.balanceBots();
  assert.equal(sim.players.length, 8);
  let maxProj = 0, maxSub = 0, maxCaps = 0, shells = 0, reacts = 0, ocs = 0, worst = 0;
  const t0 = performance.now();
  for (let i = 0; i < 60 * 120; i++) {
    const t = performance.now();
    sim.step();
    worst = Math.max(worst, performance.now() - t);
    maxProj = Math.max(maxProj, sim.proj.length); maxSub = Math.max(maxSub, sim.nsub); maxCaps = Math.max(maxCaps, sim.caps.size);
    assert.equal(sim.nsub, sim.proj.filter((g) => g.sub).length, 'the globe counter matches the list');
    for (const e of sim.ev) { if (e[0] === E.PSPAWN && e[4] === 1) shells++; if (e[0] === E.REACT) reacts++; if (e[0] === E.OC && e[2]) ocs++; }
    sim.ev.length = 0;
  }
  const ms = (performance.now() - t0) / (60 * 120);
  assert.ok(shells >= 8, `the bots used the launcher (${shells} shells)`);
  assert.ok(maxSub <= 8 * 2 * 6 && maxProj < 200, `bounded: at most ${maxProj} projectiles, ${maxSub} globes alive`);
  assert.ok(maxCaps <= 16, `damage tallies: at most ${maxCaps}`);
  assert.ok(ms < 2, `average tick ${ms.toFixed(3)} ms (worst ${worst.toFixed(1)} ms)`);
  // stop the fight: everything drains
  for (const p of sim.players) p.bot = null;
  for (let i = 0; i < 60 * 8; i++) sim.step();
  assert.equal(sim.proj.length, 0); assert.equal(sim.nsub, 0); assert.equal(sim.caps.size, 0);
  console.log(`      volt load: ${shells} shells, ${reacts} chain links, ${ocs} overcharges, max ${maxProj} projectiles / ${maxSub} globes, ${ms.toFixed(3)} ms per tick`);
});

// ------------------------------------------------------------------ bots

function botSim(skill, pers, o = {}) {
  const sim = mk(o), h = sim.add('H', 0, 0, 0);
  const bot = sim.addBot({ pers, skill });
  sim.go();
  bot.own = 0; giveWeapon(bot, sim.defs, V, true); bot.wi = V; bot.bot.wantW = V; bot.bot.taste.fill(1);
  return { sim, h, bot };
}
const putBot = (bot, x, z, yaw) => { bot.x = x; bot.y = 0; bot.z = z; bot.vx = bot.vy = bot.vz = 0; bot.yaw = yaw; bot.prot = 0; bot.ground = true; };

test('bots: the launcher for a group, the rifle for a lone target at first; beginners never use the launcher', () => {
  const run = (skill, group, ticks = 420) => {
    const { sim, h, bot } = botSim(skill, PERS.DEFENSIVE);
    const h2 = sim.add('H2', 0, 0, 0); h2.in = IDLE(); sim.run(190);
    place(h, 14, 0, 0, Math.PI); place(h2, group ? 14 : -38, 0, group ? 1.5 : -38, Math.PI); putBot(bot, 0, 0, 0); sim.ev.length = 0;
    let first = -1, prim = 0;
    sim.run(ticks, (i) => {
      if (bot.wi !== V) bot.wi = V;
      h.hp = h2.hp = 5000; h.x = 14; h.z = 0; h.vx = h.vz = 0; if (group) { h2.x = 14; h2.z = 1.5; h2.vx = h2.vz = 0; }
      bot.hp = 5000; bot.x = 0; bot.z = 0; bot.vx = bot.vz = 0;
      for (const e of sim.ev) if (e[0] === E.PSPAWN && e[2] === bot.id) { if (e[4] === 1 && first < 0) first = i; if (e[4] === 0) prim++; }
      sim.ev.length = 0;
    });
    return { first, prim };
  };
  const g = run(3, true);
  assert.ok(g.first >= 0 && g.first < 180, `a group gets a shell within three seconds (tick ${g.first})`);
  assert.ok(g.prim > 10, 'and the rifle the rest of the time');
  const easy = run(0, true, 900);
  assert.equal(easy.first, -1, 'beginners never use the launcher'); assert.ok(easy.prim > 3, 'but they do shoot');
});

test('bots walk out from under live globes (from Easy up); beginners stand in them', () => {
  // the bot is given nothing else to do (no target, no errand): any movement is the avoidance
  const dist = (skill) => {
    const { sim, h, bot } = botSim(skill, PERS.DEFENSIVE);
    arm(sim, h, V); place(h, 30, 0, 30, 0); putBot(bot, 0, 0, 0);
    const gl = cluster(sim, h);
    gl.forEach((g, j) => { park(g, 0.6, 0.3, (j - 2.5) * 0.2, 9); });
    putBot(bot, 0, 0, 0); place(h, 38, 0, 38, 0);
    sim.run(60, () => { gl.forEach((g) => { g.life = 9; }); bot.bot.goalT = 99; bot.bot.path = null; bot.bot.tgt = -1; h.x = 38; h.z = 38; });
    return Math.hypot(bot.x - 0.6, bot.z);
  };
  const good = dist(2), bad = dist(0);
  assert.ok(good > G.rad, `a Normal bot got out of the blast radius in a second (${good.toFixed(2)} m)`);
  assert.ok(bad < 1.5, `a beginner did not react (${bad.toFixed(2)} m)`);
});

test('bots attempt a Chain Reaction (Hard and up) and keep firing through an Overcharge', () => {
  // an expert bot, its own globe parked next to the target: it shoots the globe
  const attempt = (skill) => {
    const { sim, h, bot } = botSim(skill, PERS.DEFENSIVE);
    place(h, 12, 0, 0, Math.PI); putBot(bot, 0, 0, 0); h.hp = 5000;
    bot.am2[V] = 1; bot.cd2 = 0; bot.cd = 0;
    sim.playerCmd(bot, { b: B.ALT, f: 0, s: 0, yaw: 0, pitch: 0, w: 255 }); const brain = bot.bot; bot.bot = null; sim.step();
    for (let i = 0; i < 120 && !sim.proj.some((g) => g.sub); i++) sim.step();
    bot.bot = brain;
    const gl = sim.proj.filter((g) => g.sub);
    assert.equal(gl.length, 6);
    gl.forEach((g, j) => park(g, 12 + (j % 3 - 1) * 0.5, 1.2, 1.2 + (j > 2 ? 0.5 : 0), 9));
    bot.am2[V] = 0; sim.ev.length = 0;
    let n = 0;
    sim.run(240, () => { h.x = 12; h.z = 0; h.vx = h.vz = 0; h.hp = 5000; bot.x = 0; bot.z = 0; bot.hp = 5000; if (bot.wi !== V) bot.wi = V; gl.forEach((g) => { if (sim.proj.includes(g) && !g.trig) g.life = 9; }); n += evs(sim, E.REACT).filter((e) => e[1] === bot.id && e[2] === 1).length; sim.ev.length = 0; });
    return n;
  };
  assert.ok(attempt(4) >= 1, 'an expert set off its own globes next to the target');
  assert.equal(attempt(1), 0, 'an Easy bot does not go for it');
  // Overcharge: no pauses between bursts while it lasts
  const shots = (oc) => {
    const { sim, h, bot } = botSim(1, PERS.DEFENSIVE);
    place(h, 12, 0, 0, Math.PI); putBot(bot, 0, 0, 0); bot.am2[V] = 0; sim.ev.length = 0;
    let n = 0;
    sim.run(300, () => { h.x = 12; h.z = 0; h.vx = h.vz = 0; h.hp = 5000; bot.x = 0; bot.z = 0; bot.hp = 5000; bot.mag[V] = 30; bot.rl = 0; bot.en = 0; bot.oc = oc ? 5 : 0; if (bot.wi !== V) bot.wi = V; n += evs(sim, E.PSPAWN).filter((e) => e[2] === bot.id).length; sim.ev.length = 0; });
    return n;
  };
  const calm = shots(false), hot = shots(true);
  assert.ok(hot > calm * 1.15, `an overcharged Easy bot fires more (${hot} against ${calm} bolts in five seconds)`);
});

// ------------------------------------------------------------------ model

test('model: 400-750 triangles in first person (hull + energy + magazine + launcher), 200-350 for other players', async () => {
  const { weaponMesh, muzzleOf, weaponColors } = await import('../src/client/models.js');
  const tris = (g) => g.length / 14 / 3;
  const full = tris(weaponMesh(D, 0, 0)), far = tris(weaponMesh(D, 1, 0));
  assert.ok(full >= 400 && full <= 750, `first person: ${full} triangles`);
  assert.ok(far >= 200 && far <= 350, `third person: ${far} triangles`);
  assert.equal([1, 2, 3, 4].reduce((n, p) => n + tris(weaponMesh(D, 0, p)), 0), full, 'the four first-person parts add up to the whole');
  assert.equal(tris(weaponMesh(D, 1, 1)) + tris(weaponMesh(D, 1, 2)), far, 'third person: hull (with magazine and launcher) + energy');
  assert.equal(weaponMesh(D, 0, 5), null);
  assert.ok(tris(weaponMesh(D, 0, 3)) >= 20 && tris(weaponMesh(D, 0, 4)) >= 60, 'magazine and launcher are separate, so they can move');
  near(muzzleOf(D), 1.02, 1e-9, 'muzzle at the raised block');
  // the shape: long (over a metre), the magazine curving forward and down, the launcher under the barrel
  const box = (g) => { const b = [9, 9, 9, -9, -9, -9]; for (let i = 0; i < g.length; i += 14) for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], g[i + k]); b[k + 3] = Math.max(b[k + 3], g[i + k]); } return b; };
  const all = box(weaponMesh(D, 0, 0)), mag = box(weaponMesh(D, 0, 3)), la = box(weaponMesh(D, 0, 4)), core = box(weaponMesh(D, 0, 2));
  assert.ok(all[3] - all[0] > 1.4 && all[5] - all[2] < 0.13, `long and slim (${(all[3] - all[0]).toFixed(2)} m)`);
  assert.ok(mag[1] < -0.25 && mag[4] > 0, 'magazine hangs below the body'); assert.ok(la[0] > 0.45 && la[4] < 0.11, 'launcher under the barrel, in front of the magazine');
  assert.ok(core[0] < 0.1 && core[3] > 0.6, 'energy parts: core in the middle, oval at the front');
  const c = weaponColors(D);
  assert.ok(c.glow[2] > c.glow[0] && c.glow[1] > c.glow[2], 'turquoise glow'); assert.ok(c.main[1] > c.main[0] && c.main[1] > c.main[2], 'green hull');
});
