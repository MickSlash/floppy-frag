// BLAST-BLAH "Karen's Wrath": sonic rifle (Endless Complaints), cluster shell (Complaint Cluster), the Rage Meter and the
// Manager Meltdown started by hand; the weapon format, bots, model budgets and the chatter rate limits.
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
const V = WI.BLAH, D = WEAPONS[V], P = D.modes[0], G = D.modes[1];
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg || ''} ${a} vs ${b}`);

/** a at the origin holding the VOLT-CLUSTER, b standing `d` metres in front of it with plenty of health. */
function duel(d = 14, o) {
  const sim = mk(o), a = sim.add('A', 0, 0, 0), b = sim.add('B', d, 0, Math.PI);
  sim.go(); arm(sim, a, V); place(a, 0, 0, 0, 0); place(b, d, 0, 0, Math.PI); b.hp = 5000; sim.ev.length = 0;
  return { sim, a, b };
}
function cluster(sim, a, pitch = -0.2) {
  a.in.pitch = pitch; tap(sim, a, true); a.in.pitch = 0;
  for (let i = 0; i < 160 && !sim.proj.some((g) => g.sub); i++) sim.run(1);
  return sim.proj.filter((g) => g.sub);
}
/** Fill a's Rage Meter by shooting b, without letting anything else happen. */
function fill(sim, a, b) {
  for (let i = 0; i < 900 && a.en < 100; i++) { a.mag[V] = 36; b.hp = 5000; a.in.b = B.FIRE; sim.run(1); }
  a.in.b = 0; sim.run(40); sim.ev.length = 0;
}
function botSim(skill, pers, o = {}) {
  const sim = mk(o), h = sim.add('H', 0, 0, 0);
  const bot = sim.addBot({ pers, skill });
  sim.go();
  bot.own = 0; giveWeapon(bot, sim.defs, V, true); bot.wi = V; bot.bot.wantW = V; bot.bot.taste.fill(1);
  return { sim, h, bot };
}
const putBot = (bot, x, z, yaw) => { bot.x = x; bot.y = 0; bot.z = z; bot.vx = bot.vy = bot.vz = 0; bot.yaw = yaw; bot.prot = 0; bot.ground = true; };

// ------------------------------------------------------------------ definition and weapon format

test('BLAST-BLAH is the 18th built-in: numbers survive the sanitizer and round-trip as a code', () => {
  assert.equal(WEAPONS.length, 18); assert.equal(V, 17); assert.equal(D.name, 'BLAST-BLAH'); assert.equal(D.body, 13); assert.equal(BODIES, 14);
  assert.equal(PROTO, 8); assert.equal(MAX_WEAPONS, 30);
  assert.deepEqual([D.mag, D.res, D.reload, D.am2, D.cd2, D.en, D.ocT, D.ocB, D.ocM, D.ocR, D.enK, D.chr], [36, 144, 2.6, 2, 7, 0.3, 6, 0, 1, 25, 12, 7]);
  assert.deepEqual([P.k, P.dmg, P.rate, P.auto, P.ps], [K.PROJ, 13, 10, 1, 10], 'Endless Complaints: 600 a minute');
  assert.deepEqual([G.k, G.sub, G.cap, G.cr, G.ps, G.auto], [K.PROJ, 6, 90, 0, 11, 0], 'Complaint Cluster: six Mini-Karens, 90 at most, no Chain Reaction');
  assert.deepEqual(sanitizeWeapon(D), D, 'a fixed point of the sanitizer');
  assert.deepEqual(weaponFromCode(weaponCode(D)), D);
  // the main fire stays under the strongest automatic weapon, also while the manager is on the line
  const dps = P.dmg * P.rate, red = WEAPONS[WI.REDLINE].modes[0];
  assert.ok(dps < red.dmg * red.rate, `${dps} damage a second`);
  assert.ok(dps * (1 + D.ocR / 100) < 170, `${dps * 1.25} during a Manager Meltdown`);
});

test('weapon format v6: four header bytes more (manual mode, rate bonus, energy per kill, characters); v5 codes load with them at zero', () => {
  const b = encodeWeapon(D), name = 2 + b[1];
  assert.equal(b[0], 6); assert.equal(b.length, name + 23 + 2 * 37);
  assert.deepEqual([...b.subarray(name + 13, name + 22)], [2, 70, 6, 60, 0, 1, 25, 12, 7], 'am2, cd2 x10, en x20, ocT x10, ocB, ocM, ocR, enK, chr');
  const v5 = new Uint8Array([...b.subarray(0, name + 18), ...b.subarray(name + 22)]);
  v5[0] = 5;
  const old = decodeWeapon(v5);
  assert.equal(old.name, D.name); assert.equal(old.modes[0].dmg, P.dmg); assert.equal(old.modes[1].sub, 6); assert.equal(old.en, D.en); assert.equal(old.ocT, 6);
  assert.deepEqual([old.ocM, old.ocR, old.enK, old.chr], [0, 0, 0, 0]);
  assert.deepEqual(sanitizeWeapon(old), old);
  assert.throws(() => decodeWeapon(Uint8Array.from(b, (x, i) => (i ? x : 7))), /version/);
  for (let n = 0; n < b.length; n++) assert.throws(() => decodeWeapon(b.slice(0, n)));
});

test('sanitizer rules for the new fields (reusable in the Weapon Editor)', () => {
  const base = { name: 'X', mag: 10, modes: [{ k: 1, dmg: 10, rate: 5 }, { k: 1, dmg: 20, rate: 1, rad: 2 }] };
  const s = (o) => sanitizeWeapon({ ...base, ...o });
  assert.equal(s({ en: 1, ocT: 4, ocM: 1 }).ocM, 0, 'a gauge can only wait for the button if the special fire has its own rounds');
  assert.equal(s({ en: 1, ocT: 4, ocM: 1, am2: 1 }).ocM, 1);
  assert.equal(s({ en: 0, ocT: 4, ocM: 1, am2: 1, ocR: 30, enK: 9 }).ocM, 0, 'no energy, no special mode');
  assert.deepEqual([s({ ocR: 30, enK: 9 }).ocR, s({ ocR: 30, enK: 9 }).enK], [0, 0]);
  const wild = s({ en: 1, ocT: 4, am2: 1, ocM: 7, ocR: 999, enK: -5, chr: 99 });
  assert.deepEqual([wild.ocM, wild.ocR, wild.enK, wild.chr], [1, 50, 0, 7]);
  assert.equal(s({ chr: 5 }).chr, 5, 'the characters are decoration: any weapon may carry them');
  assert.equal(s({ chr: NaN }).chr, 0); assert.equal(s({ chr: '3' }).chr, 3);
  for (let seed = 0; seed < 60; seed++) { const r = randomWeapon(seed); assert.deepEqual(sanitizeWeapon(r), r); assert.deepEqual(weaponFromCode(weaponCode(r)), r); }
});

// ------------------------------------------------------------------ fire modes

test('Endless Complaints: automatic waves, 10 a second, 13 damage each, 36 in the magazine, 2.6 s reload', () => {
  const { sim, a, b } = duel(10);
  a.in.b = B.FIRE; sim.run(120); a.in.b = 0;
  const shots = evs(sim, E.PSPAWN).filter((e) => e[2] === a.id && e[4] === 0).length;
  assert.ok(shots >= 18 && shots <= 20, `two seconds of fire: ${shots} waves (the pause between two is rounded up to whole ticks)`);
  sim.run(40);
  assert.equal(5000 - b.hp, shots * 13, 'every wave landed for 13');
  assert.equal(a.mag[V], 36 - shots);
  a.in.b = B.FIRE; sim.run(200); a.in.b = 0;                 // empties, then reloads by itself
  assert.ok(a.rl > 0, 'reloading');
  const t = Math.round(a.rl / DT); sim.run(t + 2);
  assert.equal(a.mag[V], 36);
});

test('Complaint Cluster: own rounds (2), 7 s cooldown, six Mini-Karens that bounce and go off one by one; at most 90 damage per victim', () => {
  const { sim, a, b } = duel(9);
  const gl = cluster(sim, a);
  assert.equal(gl.length, 6); assert.equal(a.am2[V], 1); assert.equal(a.mag[V], 36, 'the magazine is not touched'); near(a.cd2, 7, 1.5);
  assert.equal(new Set(gl.map((g) => g.id)).size, 6);
  tap(sim, a, true); sim.run(5);
  assert.equal(a.am2[V], 1, 'nothing during the cooldown');
  for (const g of gl) { g.x = b.x + 0.5; g.y = 0.4; g.z = b.z; g.vx = g.vy = g.vz = 0; g.life = 0.02; }
  sim.run(30);
  assert.ok(5000 - b.hp > 60 && 5000 - b.hp <= 90, `six globes on top of the victim took ${5000 - b.hp}`);
  sim.run(200);
  assert.equal(sim.proj.length, 0); assert.equal(sim.nsub, 0); assert.equal(sim.caps.size, 0, 'nothing left behind');
  // globes cannot be set off by shooting them: this weapon has no Chain Reaction
  a.cd2 = 0; const g2 = cluster(sim, a); assert.equal(g2.length, 6); assert.equal(a.am2[V], 0);
  assert.equal(evs(sim, E.REACT).length, 0);
});

// ------------------------------------------------------------------ Rage Meter and Manager Meltdown

test('Rage Meter: hits fill it (0.3% per point of damage), it stops at 100 and waits; nothing starts by itself', () => {
  const { sim, a, b } = duel(10);
  tap(sim, a, false); sim.run(20);
  near(a.en, 13 * D.en, 1e-6, 'one hit');
  fill(sim, a, b);
  assert.equal(a.en, 100); assert.equal(a.oc, 0);
  a.in.b = B.FIRE; sim.run(60); a.in.b = 0;
  assert.equal(a.en, 100, 'more hits change nothing'); assert.equal(a.oc, 0);
  assert.equal(evs(sim, E.OC).length, 0, 'no event until the button');
});

test('Manager Meltdown: the special button starts it when the meter is full; that press launches nothing', () => {
  const { sim, a, b } = duel(10);
  fill(sim, a, b);
  tap(sim, a, true);
  assert.deepEqual(evs(sim, E.OC), [[E.OC, a.id, 1]]);
  assert.equal(a.en, 0); near(a.oc, 6, 0.05);
  assert.equal(a.am2[V], 2, 'no round used'); assert.equal(a.cd2 <= 0, true); assert.equal(sim.proj.filter((g) => g.mi === 1).length, 0);
  sim.run(3); tap(sim, a, true);
  assert.equal(a.am2[V], 1, 'the next press is an ordinary launch');
  // holding the button down does nothing more
  const { sim: s2, a: a2, b: b2 } = duel(10);
  fill(s2, a2, b2);
  a2.in.b = B.ALT; s2.run(90); a2.in.b = 0;
  assert.equal(evs(s2, E.OC).length, 1); assert.equal(a2.am2[V], 2, 'one press, one thing');
});

test('Manager Meltdown: 25% faster main fire for 6 s, no rage meanwhile, then it ends by itself with the meter at zero', () => {
  const { sim, a, b } = duel(10);
  fill(sim, a, b); tap(sim, a, true); sim.ev.length = 0;
  const calm = duel(10); calm.a.in.b = B.FIRE; let base = 0;
  calm.sim.run(120, () => { calm.a.mag[V] = 36; base += evs(calm.sim, E.PSPAWN).filter((e) => e[4] === 0).length; calm.sim.ev.length = 0; });
  a.in.b = B.FIRE;
  let shots = 0;
  sim.run(120, () => { a.mag[V] = 36; shots += evs(sim, E.PSPAWN).filter((e) => e[4] === 0).length; sim.ev.length = 0; });
  assert.ok(shots >= 23 && shots <= 25 && shots >= base * 1.2 && shots <= base * 1.4, `two seconds: ${shots} waves instead of ${base}`);
  console.log(`# BLAST-BLAH rate of fire measured over two seconds: ${base} waves, ${shots} during a Manager Meltdown`);
  assert.equal(a.en, 0, 'nothing accumulates while it runs');
  const hp = b.hp; sim.run(1); a.in.b = 0; sim.run(40);
  assert.equal((hp - b.hp) % 13, 0, 'the damage of a wave is unchanged');
  let off = -1;
  sim.run(400, (i) => { if (off < 0 && evs(sim, E.OC).some((e) => e[2] === 0)) off = i; });
  assert.ok(off >= 0, 'it ended'); assert.equal(a.oc, 0); assert.equal(a.en, 0);
  near((120 + 41 + off) * DT, 6, 0.1, 'after six seconds');
  // and the meter fills again afterwards
  tap(sim, a, false); sim.run(20); near(a.en, 13 * D.en, 1e-6);
});

test('Manager Meltdown ends with death; a player without a full meter gets the ordinary launch', () => {
  const { sim, a, b } = duel(10);
  a.en = 99; tap(sim, a, true);
  assert.equal(a.am2[V], 1); assert.equal(evs(sim, E.OC).length, 0);
  fill(sim, a, b); tap(sim, a, true); assert.ok(a.oc > 0); sim.ev.length = 0;
  sim.kill(a, b, 0, 0); sim.run(2);
  assert.equal(a.oc, 0); assert.deepEqual(evs(sim, E.OC), [[E.OC, a.id, 0]]);
});

test('Rage Meter: a kill adds 12, an assist 6; friends and self-inflicted damage add nothing', () => {
  const sim = mk(), a = sim.add('A', 0, 0, 0), b = sim.add('B', 10, 0, Math.PI), c = sim.add('C', 0, 6, 0);
  sim.go(); arm(sim, a, V); arm(sim, c, V); place(a, 0, 0, 0, 0); place(b, 10, 0, 0, Math.PI); place(c, 0, 0, 6, 0); sim.ev.length = 0;
  b.hp = 20;
  sim.damage(b, 10, c, V, 0, b.x, 1, b.z);                   // c hurts b first...
  near(c.en, 10 * D.en, 1e-6);
  sim.damage(b, 10, a, V, 0, b.x, 1, b.z);                   // ...a finishes the job
  assert.equal(b.alive, false);
  near(a.en, 10 * D.en + D.enK, 1e-6, 'damage + kill');
  near(c.en, 10 * D.en + D.enK / 2, 1e-6, 'damage + assist');
  // own explosions and team mates
  const t = mk({ mode: M.TDM }), x = t.add('X', 0, 0, 0, { team: 1 }), y = t.add('Y', 5, 0, 0, { team: 1 });
  t.go(); arm(t, x, V); x.team = y.team = 1;
  t.damage(y, 30, x, V, 0, 0, 1, 0); t.damage(x, 30, x, V, 0, 0, 1, 0);
  assert.equal(x.en, 0);
});

test('Easy Fun fills the Rage Meter a quarter faster; other gauges (VOLT-CLUSTER) are untouched by the new rules', () => {
  const sim = mk(), a = sim.add('A', 0, 0, 0, { assist: 2 }), b = sim.add('B', 10, 0, Math.PI);
  sim.go(); arm(sim, a, V); b.hp = 5000;
  sim.damage(b, 40, a, V, 0, 0, 1, 0);
  near(a.en, 40 * D.en * 1.25, 1e-6);
  // the VOLT-CLUSTER still starts its Overcharge by itself, also for Easy Fun, and its rate does not change
  const VC = WI.VOLT, vd = WEAPONS[VC];
  a.en = 0; arm(sim, a, VC); a.en = 0;
  sim.damage(b, 40, a, VC, 0, 0, 1, 0);
  near(a.en, 40 * vd.en, 1e-6, 'no Easy Fun bonus on an automatic gauge');
  a.en = 99.9; sim.ev.length = 0; sim.damage(b, 40, a, VC, 0, 0, 1, 0);
  assert.deepEqual(evs(sim, E.OC), [[E.OC, a.id, 1]]); assert.equal(a.en, 0); near(a.oc, vd.ocT, 0.05);
  place(a, 0, 0, 0, 0); place(b, 10, 0, 0, Math.PI); sim.ev.length = 0;
  a.in.b = B.FIRE; let n = 0;
  sim.run(120, () => { a.mag[VC] = 30; n += evs(sim, E.PSPAWN).filter((e) => e[4] === 0).length; sim.ev.length = 0; });
  assert.ok(Math.abs(n - vd.modes[0].rate * 2) <= 1, `same rate of fire while overcharged (${n})`);
});

test('snapshots carry rage and Meltdown time; determinism: two sims with the same seed agree', () => {
  const play = () => {
    const sim = mk({ seed: 77 }), a = sim.add('A', 0, 0, 0), b = sim.add('B', 12, 0, Math.PI);
    sim.go(); arm(sim, a, V); b.hp = 5000; sim.ev.length = 0;
    const log = [];
    for (let t = 0; t < 1800; t++) {
      a.mag[V] = 36; a.am2[V] = 2;
      a.in.yaw = Math.atan2(b.z - a.z, b.x - a.x); a.in.pitch = t % 400 > 340 ? -0.15 : 0;
      a.in.b = t % 400 === 300 || (a.en >= 100 && t % 7 === 0) ? B.ALT : t % 3 ? B.FIRE : 0;
      b.in.f = t % 240 < 120 ? 50 : -50; b.hp = Math.max(b.hp, 1000);
      sim.run(1);
      for (const e of sim.ev) if (e[0] === E.OC || e[0] === E.PEND || e[0] === E.PSPAWN) log.push(e.map((v) => (typeof v === 'number' ? v.toFixed(3) : v)).join(','));
      sim.ev.length = 0;
    }
    return { s: log.join('|') + `#${a.hp},${b.hp},${a.en},${a.oc}`, oc: log.filter((l) => +l.split(',')[0] === E.OC).length };
  };
  const x = play(), y = play();
  assert.equal(x.s, y.s);
  assert.ok(x.oc >= 2, `Meltdowns started and ended in the run (${x.oc} events)`);
  const sim = mk(), a = sim.add('A'), b = sim.add('B', 5);
  sim.go(); arm(sim, a, V); a.en = 62.5; a.oc = 3.2; a.cd2 = 4.4; a.am2[V] = 1;
  const sn = readSnap(new Reader(writeSnap(new Writer(), sim, a, 0, new Map(), []).out().subarray(1)));
  assert.deepEqual([sn.me.a2, sn.me.cd2, sn.me.en, sn.me.oc], [1, 4.4, 62.5, 3.2]);
});

test('on the maps, in generated arenas, in the Gun Game ladder and in sandbox loadouts', () => {
  const has = (m) => m.items.some((it) => it[0] === T.PICK && it[9] === PK.WEAPON + V);
  assert.ok([0, 1, 2, 3, 4, 5].filter((i) => has(builtinMap(i))).length >= 1, 'at least one built-in map has the pickup');
  let n = 0;
  for (let s = 1; s <= 30; s++) if (has(generateArena(s))) n++;
  assert.ok(n >= 3, `generated arenas roll it (${n} of 30)`);
  const gg = new Sim({ map: arena(), mode: M.GG, bots: 0 });
  assert.equal(gg.ggLevels(), 18); assert.equal(gg.ggWeapon(0), V, 'first step of the ladder');
  const sb = mk({ mode: M.SAND }), p = sb.add('A');
  sb.go(); assert.ok(p.own >> V & 1); assert.equal(p.am2[V], 2);
  const sv = mk({ mode: M.SURV }), h = sv.add('H');
  sv.go(); giveWeapon(h, sv.defs, V, true); assert.equal(h.am2[V], 2);
});

test('load: eight bots with nothing but the BLAST-BLAH for two minutes: bounded projectile count, no leftovers, Meltdowns happen', () => {
  const sim = new Sim({ map: generateArena(4), mode: M.DM, bots: 8, skill: 3, seed: 3, time: 0, score: 9999, weapons: [WEAPONS[V]] });
  sim.balanceBots();
  assert.equal(sim.players.length, 8);
  let maxProj = 0, maxSub = 0, shells = 0, on = 0, off = 0, worst = 0;
  const t0 = performance.now();
  for (let i = 0; i < 60 * 120; i++) {
    const t = performance.now();
    sim.step();
    worst = Math.max(worst, performance.now() - t);
    maxProj = Math.max(maxProj, sim.proj.length); maxSub = Math.max(maxSub, sim.nsub);
    assert.equal(sim.nsub, sim.proj.filter((g) => g.sub).length);
    for (const p of sim.players) assert.ok(p.en >= 0 && p.en <= 100 && p.oc >= 0 && p.oc <= 6.01, `gauge in range (${p.en}, ${p.oc})`);
    for (const e of sim.ev) { if (e[0] === E.PSPAWN && e[4] === 1) shells++; if (e[0] === E.OC) { if (e[2]) on++; else off++; } }
    sim.ev.length = 0;
  }
  const avg = (performance.now() - t0) / 7200;
  console.log(`# BLAST-BLAH load: ${avg.toFixed(3)} ms/tick average, ${worst.toFixed(2)} ms worst, at most ${maxProj} projectiles (${maxSub} Mini-Karens), ${shells} shells, ${on} Meltdowns started, ${off} ended`);
  assert.ok(maxProj < 160, `projectiles stay bounded (${maxProj})`);
  assert.ok(shells > 10, 'bots used the launcher'); assert.ok(on >= 3, `bots called the manager (${on})`); assert.ok(off >= on - 8);
  for (const p of sim.players) p.alive = false;
  for (let i = 0; i < 400; i++) { for (const p of sim.players) { p.alive = false; p.respawn = 9; } sim.step(); }
  assert.equal(sim.proj.length, 0); assert.equal(sim.nsub, 0); assert.equal(sim.caps.size, 0);
  assert.ok(avg < 2, `ticks stay cheap (${avg.toFixed(3)} ms)`);
});

// ------------------------------------------------------------------ bots

test('bots call the manager when the meter is full and there is somebody to shoot (from Easy up); beginners never do', () => {
  const run = (skill) => {
    const { sim, h, bot } = botSim(skill, PERS.DEFENSIVE);
    place(h, 12, 0, 0, Math.PI); putBot(bot, 0, 0, 0); sim.ev.length = 0;
    let at = -1, shells = 0;
    sim.run(360, (i) => {
      if (bot.wi !== V) bot.wi = V;
      if (at < 0) bot.en = 100;
      h.hp = 5000; h.x = 12; h.z = 0; h.vx = h.vz = 0; bot.hp = 5000; bot.x = 0; bot.z = 0; bot.vx = bot.vz = 0;
      for (const e of sim.ev) { if (e[0] === E.OC && e[1] === bot.id && e[2] && at < 0) at = i; if (e[0] === E.PSPAWN && e[2] === bot.id && e[4] === 1 && at < 0) shells++; }
      sim.ev.length = 0;
    });
    return { at, shells };
  };
  const good = run(2), bad = run(0);
  assert.ok(good.at >= 0 && good.at < 240, `a Normal bot started the Meltdown (tick ${good.at})`);
  assert.equal(good.shells, 0, 'and did not waste a shell on that press');
  assert.equal(bad.at, -1, 'a beginner leaves the meter full');
});

test('bots use the launcher for a group and walk out from under Mini-Karens', () => {
  const { sim, h, bot } = botSim(3, PERS.DEFENSIVE);
  const h2 = sim.add('H2', 0, 0, 0); h2.in = IDLE(); sim.run(190);
  place(h, 14, 0, 0, Math.PI); place(h2, 14, 0, 1.5, Math.PI); putBot(bot, 0, 0, 0); sim.ev.length = 0;
  let first = -1;
  sim.run(420, (i) => {
    if (bot.wi !== V) bot.wi = V;
    h.hp = h2.hp = 5000; h.x = 14; h.z = 0; h2.x = 14; h2.z = 1.5; h.vx = h.vz = h2.vx = h2.vz = 0; bot.hp = 5000; bot.x = 0; bot.z = 0; bot.vx = bot.vz = 0; bot.en = 0;
    for (const e of sim.ev) if (e[0] === E.PSPAWN && e[2] === bot.id && e[4] === 1 && first < 0) first = i;
    sim.ev.length = 0;
  });
  assert.ok(first >= 0, `a Hard bot lobbed at two enemies standing together (tick ${first})`);
  const t = botSim(2, PERS.DEFENSIVE);
  arm(t.sim, t.h, V); place(t.h, 30, 0, 30, 0); putBot(t.bot, 0, 0, 0);
  const gl = cluster(t.sim, t.h);
  assert.equal(gl.length, 6);
  const still = (g) => { g.x = 0.6; g.y = 0.3; g.vx = g.vy = g.vz = 0; g.life = 9; g.m = { ...g.m, grav: 0 }; };
  gl.forEach((g, j) => { still(g); g.z = (j - 2.5) * 0.2; });
  putBot(t.bot, 0, 0, 0); place(t.h, 38, 0, 38, 0);
  t.sim.run(60, () => { gl.forEach((g) => { g.life = 9; }); t.bot.bot.goalT = 99; t.bot.bot.path = null; t.bot.bot.tgt = -1; t.h.x = 38; t.h.z = 38; });
  assert.ok(Math.hypot(t.bot.x - 0.6, t.bot.z) > G.rad, 'out of the blast radius in a second');
});

// ------------------------------------------------------------------ client side: model and chatter

test('model: 500-900 triangles in first person, a simplified one for other players; the characters fit other weapons too', async () => {
  const { weaponMesh, muzzleOf, projMesh } = await import('../src/client/models.js');
  const tris = (g) => (g ? g.length / 14 / 3 : 0);
  const full = tris(weaponMesh(D, 0, 0)), far = tris(weaponMesh(D, 1, 1)) + tris(weaponMesh(D, 1, 2));
  assert.ok(full >= 500 && full <= 900, `first person: ${full} triangles`);
  assert.ok(far >= 200 && far <= 400, `third person: ${far} triangles`);
  let sum = 0; for (let p = 1; p <= 14; p++) sum += tris(weaponMesh(D, 0, p));
  assert.equal(sum, full, 'the first-person pieces add up to the whole');
  assert.equal(tris(weaponMesh(D, 0, 5)), 0); assert.equal(tris(weaponMesh(D, 0, 15)), 0); assert.equal(tris(weaponMesh(D, 1, 3)), 0);
  for (const p of [3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14]) assert.ok(tris(weaponMesh(D, 0, p)) >= 2, `piece ${p} exists on its own, so it can move`);
  near(muzzleOf(D), 1.08, 1e-9);
  console.log(`# BLAST-BLAH model: ${full} triangles first person, ${far} third person; a wave ${tris(projMesh(10, D, 0))}, a Mini-Karen ${tris(projMesh(11, D, 1))}`);
  // without the bits, no characters; with them, any other weapon gets the magazine person and the mascot
  const bare = { ...D, chr: 0 };
  assert.equal(tris(weaponMesh(bare, 0, 6)), 0); assert.equal(tris(weaponMesh(bare, 0, 14)), 0); assert.ok(tris(weaponMesh(bare, 0, 0)) < full - 150);
  const rifle = WEAPONS[WI.RIFLE], fun = { ...rifle, chr: 3 };
  assert.equal(tris(weaponMesh(rifle, 0, 7)), 0);
  assert.ok(tris(weaponMesh(fun, 0, 7)) > 20 && tris(weaponMesh(fun, 0, 14)) > 20);
  assert.ok(tris(weaponMesh(fun, 0, 0)) > tris(weaponMesh(rifle, 0, 0)) + 150, 'the whole model (editor, pickups) includes them');
  assert.equal(tris(weaponMesh(fun, 0, 1)), tris(weaponMesh(rifle, 0, 1)), 'the first-person hull does not: they are drawn as moving pieces');
  // every built-in still builds, and the older special bodies keep their own pieces
  for (const d of WEAPONS) assert.ok(tris(weaponMesh(d, 0, 0)) > 10 && tris(weaponMesh(d, 1, 0) || weaponMesh(d, 1, 1)) > 10, d.name);
  assert.ok(weaponMesh(WEAPONS[WI.ARCX], 0, 5), 'ARC-X lightning frame'); assert.ok(weaponMesh(WEAPONS[WI.VOLT], 0, 4)); assert.equal(tris(weaponMesh(WEAPONS[WI.VOLT], 0, 6)), 0);
});

test('chatter: lines are rate-limited, capped, optional, and other weapons speak one at a time', async () => {
  const { Chatter, MOODS, mood } = await import('../src/client/chatter.js');
  const voices = [], app = { set: { quips: 2 }, snd: { voice: (n, pos, v) => voices.push([n, !!pos, v]) } };
  const c = new Chatter(app);
  assert.ok(c.say('kill'), 'the first line is said');
  assert.equal(c.say('kill'), '', 'not another one straight away'); assert.equal(c.say('idle'), '');
  assert.ok(c.say('mgr', null, 2), 'big moments always get through');
  assert.equal(c.b.length, 2); assert.equal(voices.length, 2);
  c.step(3.6);
  assert.equal(c.b.length, 0, 'bubbles expire');
  assert.ok(c.say('miss'));
  // asides while firing: their own short pause, never a voice
  const v0 = voices.length;
  assert.ok(c.say('fire', null, 1)); assert.equal(c.say('fire', null, 1), ''); c.step(1.2); assert.ok(c.say('fire', null, 1));
  assert.equal(voices.length, v0);
  // explosions and other players: many words, at most six bubbles, one voice at a time
  c.clear(); c.step(5);
  let said = 0;
  for (let i = 0; i < 30; i++) { if (c.say('pop', [i, 1, 0])) said++; c.step(0.4); }
  assert.ok(said >= 25); assert.ok(c.b.length <= 6, `${c.b.length} bubbles`);
  const others = voices.slice(v0).filter((x) => x[1]).length;
  assert.ok(others >= 5 && others <= 8, `${others} voices in 12 seconds`);
  for (let i = 0; i < 20; i++) c.say('mgr', [0, 0, 0], 2);
  assert.ok(c.b.length <= 6);
  // bubbles only / silent
  app.set.quips = 1; c.clear(); c.step(9); const v1 = voices.length;
  assert.ok(c.say('dead', null, 2)); assert.equal(voices.length, v1, 'no voice');
  app.set.quips = 0; c.clear(); c.step(9);
  assert.equal(c.say('dead', null, 2), ''); assert.equal(c.say('fire', null, 1), ''); assert.equal(c.b.length, 0);
  // every line of the brief is in the vocabulary, and the moods cover the meter
  assert.deepEqual([0, 24.9, 25, 50, 74.9, 75, 99.9, 100].map(mood), [0, 0, 1, 2, 2, 3, 3, 4]); assert.equal(MOODS.length, 5); assert.equal(MOODS[4], 'Manager Requested');
  app.set.quips = 2;
  const all = new Set();
  for (const k of ['fire', 'pop', 'dead', 'empty', 'kill', 'miss', 'idle', 'look', 'mgr', 'star']) for (let i = 0; i < 200; i++) { c.clear(); all.add(c.say(k, null, 2)); }
  for (const l of ['BLAH!', 'NO!', 'EXCUSE ME!', 'WHAT?!', 'UNACCEPTABLE!', 'REFUND!', 'HOW DARE YOU!', 'ONE STAR!', 'MANAGER!', 'THIS IS RIDICULOUS!', "I'M LEAVING A BAD REVIEW!", "I'VE HAD ENOUGH!", 'EXCUSE ME?!', "THAT'S WHAT I THOUGHT!", 'NEXT!', 'SERIOUSLY?!', 'ARE YOU EVEN TRYING?', 'HELLO?!', "I'M STILL WAITING!", "DON'T LOOK AT ME LIKE THAT!", 'I WANT TO SPEAK TO THE MANAGER!', '★ ONE STAR REVIEW']) assert.ok(all.has(l), l);
});
