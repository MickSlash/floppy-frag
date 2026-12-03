// R-144 Redline and the two mechanics it introduced for every weapon: hold-to-charge modes and heat.
// Also covers the input-credit fix in Room (a flooding client must not run faster than real time).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { B, E, M, DT, PROTO } from '../src/shared/defs.js';
import { Writer, Reader } from '../src/shared/util.js';
import { WEAPONS, WI, K, sanitizeWeapon, encodeWeapon, decodeWeapon, weaponCode, weaponFromCode, initWeapons, giveWeapon, wepStep, MIN_CHARGE, HOLD_CHARGE, HEAT_OK } from '../src/shared/weapons.js';
import { sanitizeMap, builtinMap } from '../src/shared/maps.js';
import { Sim } from '../src/shared/sim.js';
import { Room } from '../src/shared/room.js';
import { writeEvent, readEvent, writeSnap, readSnap, writeCmd } from '../src/shared/proto.js';

const R = WEAPONS[WI.REDLINE], RI = WI.REDLINE;
const arena = () => sanitizeMap({ name: 'T', theme: 0, items: [[0, -30, -1, -30, 60, 1, 60, 0, 0, 0], [4, 0, 0, 0, 1, 1, 1, 0, 0, 0], [4, 10, 0, 0, 1, 1, 1, 2, 0, 0]] });
/** A player holding only the Redline, stepped with a button mask per tick. */
function gun(def = R) {
  const defs = [def], p = {}, log = [];
  initWeapons(p); giveWeapon(p, defs, 0, true);
  const step = (b, n = 1, inf = true) => { for (let i = 0; i < n; i++) wepStep(p, { b, w: 255 }, DT, defs, (mi, k) => log.push([mi, k]), inf); };
  return { p, log, step, shots: () => log.filter((e) => e[0] >= 0) };
}

test('the Redline is the 13th built-in: easy plasma rifle with a charged special and a heat gauge', () => {
  assert.ok(WEAPONS.length >= 13); assert.equal(RI, 12); assert.equal(R.name, 'R-144 Redline');
  assert.equal(R.body, 8, 'its own body shape');
  const [a, b] = R.modes;
  assert.equal(a.k, K.PROJ); assert.equal(a.dmg, 18); assert.equal(a.rate, 8, '480 shots per minute'); assert.equal(R.mag, 30); assert.equal(R.reload, 1.8);
  assert.ok(a.spread <= 1.5 && a.rec <= 1, 'accurate and gentle'); assert.equal(a.auto, 1); assert.equal(a.chg, 0);
  assert.equal(b.k, K.PROJ); assert.ok(b.chg > 0.5 && b.rad >= 3 && b.knock >= 8, 'charged area shot with knockback');
  assert.ok(R.heat > 0 && R.cool > 0);
  assert.deepEqual(sanitizeWeapon(R), R, 'fixed point of the sanitiser (so the Weapon Editor can load and save it unchanged)');
  assert.deepEqual(weaponFromCode(weaponCode(R)), R, 'share code round-trips');
});

test('weapon format v2 stores charge and heat; v1 codes made before the change still load', () => {
  const b = encodeWeapon(R);
  assert.equal(b[0], 6);
  // rebuild the same weapon in the old layout: no heat/cool/tog bytes, 25-byte modes without the charge byte
  const name = 1 + 1 + b[1], head = b.slice(0, name + 10), modes = b.slice(name + 10 + 12);       // modes[0] = mode count
  const v1 = new Uint8Array([...head, modes[0], ...modes.slice(1, 26), ...modes.slice(38, 63)]);
  assert.equal(b.length, name + 10 + 12 + 1 + 2 * 37); assert.equal(modes[0], 2);
  v1[0] = 1;
  const old = decodeWeapon(v1);
  assert.equal(old.name, R.name); assert.equal(old.modes[0].dmg, 18); assert.equal(old.modes[1].rad, R.modes[1].rad);
  assert.equal(old.heat, 0, 'old weapons never overheat'); assert.equal(old.modes[1].chg, 0, 'and never charge');
  assert.throws(() => decodeWeapon(Uint8Array.from(b, (x, i) => (i ? x : 7))), /version/);
  // hostile values are clamped
  const wild = sanitizeWeapon({ name: 'x', heat: 1e9, cool: -5, modes: [{ chg: 99 }, { k: K.ZOOM, chg: 2 }] });
  assert.equal(wild.heat, 50); assert.equal(wild.cool, 5); assert.equal(wild.modes[0].chg, 3); assert.equal(wild.modes[1].chg, 0, 'zoom cannot charge');
});

test('charged modes are budgeted by how often they can really fire', () => {
  // 250 damage at "25 shots per second" is illegal... unless each shot needs 2.5 s of charging
  const d = sanitizeWeapon({ name: 'Big', mag: 10, modes: [{ k: 1, dmg: 250, rate: 25, chg: 2.5 }] });
  assert.equal(d.modes[0].dmg, 250, 'allowed: one shot every 2.5 s');
  const cheat = sanitizeWeapon({ name: 'Cheat', mag: 10, modes: [{ k: 1, dmg: 250, rate: 25, chg: 0.1 }] });
  assert.ok(cheat.modes[0].dmg * 10 <= 420.5, `a 0.1 s charge is still capped (${cheat.modes[0].dmg})`);
});

test('heat: sustained fire overheats, the weapon locks, cools and comes back by itself', () => {
  const g = gun();
  let overheatTick = -1, backTick = -1;
  for (let t = 0; t < 900 && backTick < 0; t++) {
    g.step(B.FIRE);
    if (overheatTick < 0 && g.p.oh) overheatTick = t;
    if (overheatTick >= 0 && !g.p.oh) backTick = t;
  }
  const n = g.shots().length;
  assert.ok(n >= 18 && n <= 24, `about 20 shots before overheating (${n})`);
  assert.ok(overheatTick / 60 > 2 && overheatTick / 60 < 3.2, `after ${(overheatTick / 60).toFixed(2)} s of holding the trigger`);
  assert.deepEqual(g.log.filter((e) => e[0] === -2).length, 1, 'one overheat signal');
  const lock = (backTick - overheatTick) / 60;
  assert.ok(lock > 0.8 && lock < 1.8, `locked for ${lock.toFixed(2)} s: noticeable, not frustrating`);
  assert.ok(g.p.heat <= HEAT_OK + R.heat + 1, 'usable again once the gauge has dropped (it may fire again on the same tick)');
  assert.equal(g.log.filter((e) => e[0] === -3).length, 1, 'one "cooled down" signal');
  // while locked nothing fires, not even the special
  const h = gun();
  h.step(B.FIRE, 200);
  assert.equal(h.p.oh, 1);
  const before = h.shots().length;
  h.step(B.ALT, 20); h.step(0, 2); h.step(B.FIRE, 10);
  assert.equal(h.shots().length, before);
});

test('heat: short bursts never overheat, and swapping weapons does not reset the gauge', () => {
  const g = gun();
  for (let i = 0; i < 12; i++) { g.step(B.FIRE, 45); g.step(0, 60); }          // 6 shots, then a one-second breather
  assert.equal(g.log.filter((e) => e[0] === -2).length, 0, 'burst fire stays cool');
  // two weapons: build heat on the Redline, swap to the pistol and back
  const defs = [WEAPONS[0], R], p = {};
  initWeapons(p); giveWeapon(p, defs, 0, true); giveWeapon(p, defs, 1, true); p.wi = 1;
  const st = (b, w, n) => { for (let i = 0; i < n; i++) wepStep(p, { b, w }, DT, defs, () => {}, true); };
  st(B.FIRE, 255, 120);
  const hot = p.heat;
  assert.ok(hot > 60);
  st(0, 0, 2); st(0, 1, 2);
  assert.ok(p.heat > hot - 10, `the gauge survives a quick swap (${hot.toFixed(0)} -> ${p.heat.toFixed(0)})`);
  st(0, 0, 300);
  assert.equal(p.heat, 0, 'it still cools while another weapon is out');
});

test('Redline Overcharge: hold to charge, release to fire; damage, blast and heat scale with the charge', () => {
  const full = Math.ceil(R.modes[1].chg * 60);
  // a tap is cancelled and costs nothing
  let g = gun();
  g.step(B.ALT, Math.floor(full * MIN_CHARGE) - 2); g.step(0, 5);
  assert.equal(g.shots().length, 0); assert.equal(g.p.mag[0], 30); assert.equal(g.p.heat, 0);
  // half charge
  g = gun();
  g.step(B.ALT, Math.round(full / 2)); g.step(0, 2);
  assert.equal(g.shots().length, 1);
  const half = g.shots()[0];
  assert.equal(half[0], 1); assert.ok(half[1] > 0.4 && half[1] < 0.6, `charge ${half[1]}`);
  assert.equal(g.p.mag[0], 30 - R.modes[1].cost);
  const heatHalf = g.p.heat;
  // full charge
  g = gun();
  g.step(B.ALT, full + 10); g.step(0, 2);
  assert.equal(g.shots()[0][1], 1);
  assert.ok(g.p.heat > heatHalf, 'a fuller charge is hotter');
  // held forever: released automatically shortly after it is full
  g = gun();
  g.step(B.ALT, full + Math.ceil(HOLD_CHARGE * 60) + 5);
  assert.equal(g.shots().length, 1, 'auto-release');
  g.step(B.ALT, 30);
  assert.equal(g.shots().length, 1, 'holding on does not start a new charge (press again)');
  assert.equal(g.p.ch, 0);
  g.step(0, 60); g.step(B.ALT, 5);
  assert.ok(g.p.ch > 0, 'a fresh press charges again');
  // pressing the special while the last bolt is still cooling down: the charge starts when the weapon is ready
  g = gun();
  g.step(B.FIRE, 3); g.step(B.ALT, 20);
  assert.ok(g.p.ch > 0.1, 'no second press needed');
  // nothing starts without enough energy
  g = gun();
  g.p.mag[0] = R.modes[1].cost - 1;
  g.step(B.ALT, 20, false);
  assert.equal(g.p.ch, 0);
});

/** Duel on a flat floor: A at the origin facing +x, B ten metres away. */
function duel(cfg = {}) {
  const sim = new Sim({ map: arena(), mode: M.DM, bots: 0, seed: 5, score: 999, time: 0, ...cfg });
  const a = sim.addPlayer('A', {}), b = sim.addPlayer('B', {});
  for (let i = 0; i < 4 * 60 && sim.phase !== 1; i++) sim.step();
  for (const p of [a, b]) { sim.playerCmd(p, { b: 0, f: 0, s: 0, yaw: 0, pitch: 0, w: 255 }); }
  for (let i = 0; i < 200 && !(a.alive && b.alive); i++) { for (const p of [a, b]) sim.playerCmd(p, p.cmd); sim.step(); }
  const put = (p, x, z) => { p.x = x; p.y = 0.02; p.z = z; p.vx = p.vy = p.vz = 0; p.prot = 0; };
  put(a, 0, 0); put(b, 10, 0);
  a.own = 0; giveWeapon(a, sim.defs, RI, true); a.wi = RI;
  const tick = (btn) => { sim.playerCmd(a, { b: btn, f: 0, s: 0, yaw: 0, pitch: 0, w: 255 }); sim.step(); };
  return { sim, a, b, tick, put };
}

test('in a match: plasma bolts fly, hit for 18, and the charged ball does area damage and knockback that grow with the charge', () => {
  let { sim, a, b, tick } = duel();
  sim.ev.length = 0;
  for (let i = 0; i < 40; i++) tick(B.FIRE);
  const spawns = sim.ev.filter((e) => e[0] === E.PSPAWN);
  assert.ok(spawns.length >= 4 && spawns.every((e) => e[3] === RI && e[4] === 0 && e[11] === 1), 'primary bolts are ordinary (charge 1) projectiles of the Redline');
  const hits = sim.ev.filter((e) => e[0] === E.HIT && e[1] === b.id);
  assert.ok(hits.length >= 2 && hits.every((e) => e[3] === 18), `each bolt does 18 (${hits.map((e) => e[3])})`);
  assert.ok(a.heat > 0);

  const blast = (ticksHeld) => {
    const d = duel();
    d.sim.ev.length = 0;
    for (let i = 0; i < ticksHeld; i++) d.tick(B.ALT);
    for (let i = 0; i < 90; i++) d.tick(0);
    const sp = d.sim.ev.find((e) => e[0] === E.PSPAWN && e[4] === 1), boom = d.sim.ev.find((e) => e[0] === E.BOOM), hit = d.sim.ev.find((e) => e[0] === E.HIT && e[1] === d.b.id);
    return { k: sp && sp[11], r: boom && boom[4], dmg: hit ? hit[3] : 0, push: d.b.vx };       // B gets no input in this test, so the shove stays in its velocity
  };
  const full = blast(80), part = blast(34);
  assert.equal(full.k, 1); assert.ok(part.k > 0.4 && part.k < 0.65, `partial charge ${part.k}`);
  assert.ok(Math.abs(full.r - R.modes[1].rad) < 0.01, `full blast radius ${full.r}`);
  assert.ok(part.r < full.r && part.r > full.r * 0.6, 'smaller blast when released early');
  assert.ok(full.dmg >= 70 && full.dmg <= 76, `full charge direct hit: ${full.dmg}`);
  assert.ok(part.dmg < full.dmg && part.dmg > 25, `partial: ${part.dmg}`);
  assert.ok(full.push > 4 && full.push > part.push && part.push > 1, `knockback ${full.push.toFixed(2)} m/s vs ${part.push.toFixed(2)} m/s`);
});

test('the charged ball hurts a group but not through walls, and overheating is announced to other players', () => {
  const d = duel();
  const c = d.sim.addPlayer('C', {});
  for (let i = 0; i < 200 && !c.alive; i++) { d.sim.playerCmd(c, c.cmd); d.sim.step(); }
  d.put(d.b, 10, 0); d.put(c, 11.5, 1.2);
  d.sim.ev.length = 0;
  for (let i = 0; i < 80; i++) d.tick(B.ALT);
  for (let i = 0; i < 90; i++) d.tick(0);
  const victims = new Set(d.sim.ev.filter((e) => e[0] === E.HIT).map((e) => e[1]));
  assert.ok(victims.has(d.b.id) && victims.has(c.id), 'both robots inside the blast are hit');
  // VENT event when the gauge fills
  d.sim.ev.length = 0;
  for (let i = 0; i < 400 && !d.a.oh; i++) { if (d.a.mag[RI] < 5) d.a.mag[RI] = 30; d.tick(B.FIRE); }
  assert.deepEqual(d.sim.ev.filter((e) => e[0] === E.VENT), [[E.VENT, d.a.id]]);
});

test('wire: charge travels with the projectile event, heat and charge state travel in the snapshot', () => {
  const w = new Writer();
  writeEvent(w, [E.PSPAWN, 9, 1, RI, 1, 1, 2, 3, 30, 0, 0, 0.5]); writeEvent(w, [E.VENT, 4]);
  const r = new Reader(w.out()), e = readEvent(r);
  assert.ok(Math.abs(e[11] - 0.5) < 0.003, 'charge is quantised to 1/255');
  assert.deepEqual(readEvent(r), [E.VENT, 4]);
  assert.ok(PROTO >= 4);
  const d = duel();
  for (let i = 0; i < 30; i++) d.tick(B.FIRE);
  for (let i = 0; i < 20; i++) d.tick(B.ALT);
  const s = readSnap(new Reader(writeSnap(new Writer(), d.sim, d.a, 0, new Map(), []).out().subarray(1)));
  assert.ok(Math.abs(s.me.heat - d.a.heat) < 1e-3 && s.me.heat > 5, `heat ${s.me.heat}`);
  assert.ok(Math.abs(s.me.ch - d.a.ch) < 1e-6 && s.me.ch > 0.2, `charge ${s.me.ch}`);
  assert.equal(s.me.chm, 1);
  const pub = s.pl.find((p) => p.id === d.a.id);
  assert.ok(pub.flags & 64, 'other players can see that someone is charging');
  for (let i = 0; i < 300 && !d.a.oh; i++) { if (d.a.mag[RI] < 5) d.a.mag[RI] = 30; d.tick(B.FIRE); }
  const s2 = readSnap(new Reader(writeSnap(new Writer(), d.sim, d.a, 0, new Map(), []).out().subarray(1)));
  assert.equal(s2.me.oh, 1); assert.ok(s2.pl.find((p) => p.id === d.a.id).flags & 128, 'and that a weapon is overheated');
});

test('client prediction of heat and charge matches the server exactly (same code, same inputs)', () => {
  const d = duel();
  const me = {};
  initWeapons(me); giveWeapon(me, d.sim.defs, RI, true); me.wi = RI;
  me.heat = d.a.heat; me.mag[RI] = d.a.mag[RI]; me.res[RI] = d.a.res[RI]; me.cd = d.a.cd;
  const script = (t) => (t < 200 ? B.FIRE : t < 260 ? 0 : t < 340 ? B.ALT : t < 350 ? 0 : t < 480 ? B.FIRE : 0);
  let fired = 0, overheated = 0;
  for (let t = 0; t < 520; t++) {
    const b = script(t);
    wepStep(me, { b, w: 255 }, DT, d.sim.defs, (mi) => { if (mi >= 0) fired++; if (mi === -2) overheated++; }, false);
    d.tick(b);
    assert.ok(Math.abs(me.heat - d.a.heat) < 1e-9 && me.ch === d.a.ch && me.oh === d.a.oh && me.mag[RI] === d.a.mag[RI] && Math.abs(me.cd - d.a.cd) < 1e-9, `diverged at tick ${t}`);
  }
  assert.ok(fired > 20 && overheated >= 1, `the script exercised the weapon (${fired} shots, ${overheated} overheats)`);
});

test('bots understand the Redline: plasma bursts, charged shots at range, and they let it cool', () => {
  const sim = new Sim({ map: builtinMap(0), mode: M.DM, bots: 8, skill: 3, seed: 21, score: 999, time: 0, weapons: [R] });
  sim.balanceBots();
  let kills = 0, bolts = 0, charged = 0, fullCharge = 0, vents = 0, firedWhileLocked = 0;
  const locked = new Set();
  for (let t = 0; t < 60 * 120; t++) {
    sim.step();
    for (const e of sim.ev) {
      if (e[0] === E.KILL && e[1] !== 255 && e[3] === 0) kills++;
      if (e[0] === E.VENT) vents++;
      if (e[0] === E.PSPAWN) { if (e[4] === 1) { charged++; if (e[11] > 0.9) fullCharge++; } else bolts++; if (locked.has(e[2])) firedWhileLocked++; }
    }
    sim.ev.length = 0;
    locked.clear();
    for (const p of sim.players) if (p.oh) locked.add(p.id);
  }
  assert.ok(kills >= 30, `kills with the Redline: ${kills}`);
  assert.ok(bolts > 500, `plasma bolts: ${bolts}`);
  assert.ok(charged >= 15 && fullCharge >= charged * 0.6, `charged shots: ${charged}, of which fully charged ${fullCharge}`);
  assert.equal(firedWhileLocked, 0, 'nobody fires an overheated weapon');
  assert.ok(vents < bolts / 60, `skilled bots pause before the gauge is full (overheats: ${vents})`);
});

test('gun game ladder includes the Redline; every mode gives a working loadout with 13 weapons', () => {
  const sim = new Sim({ map: arena(), mode: M.GG, bots: 0, seed: 1 });
  assert.equal(sim.ggLevels(), WEAPONS.length); assert.equal(sim.ggWeapon(WEAPONS.length - 1 - RI), RI); assert.equal(sim.ggWeapon(WEAPONS.length - 1), 0);
  const custom = new Sim({ map: arena(), mode: M.GG, bots: 0, seed: 1, weapons: [...WEAPONS, sanitizeWeapon({ name: 'Mine' })] });
  assert.equal(custom.ggLevels(), WEAPONS.length, 'custom weapons are not part of the ladder');
  const sand = new Sim({ map: arena(), mode: M.SAND, bots: 0, seed: 1 }), p = sand.addPlayer('P', {});
  sand.spawn(p);
  assert.equal(p.own, (1 << WEAPONS.length) - 1); assert.equal(p.res[RI], R.res);
  // all four maps that carry it and the practice range: the pickup exists and is reachable
  for (const i of [0, 1, 3, 4]) assert.ok(builtinMap(i).items.some((it) => it[0] === 5 && it[9] === 10 + RI), `map ${i} has a Redline pickup`);
});

test('Room: a client flooding inputs gets no more simulation time than really passed; respawn is not doubled', () => {
  const room = new Room({ map: arena(), mode: M.DM, bots: 0, seed: 2, score: 999, time: 0 }, { snapEvery: 3 });
  const mk = (name) => { const c = { name, assist: 0, send() {} }; c.p = room.join(c); c.seq = 0; return c; };
  const fair = mk('Fair'), flood = mk('Flood');
  const send = (c, n) => { const w = new Writer(); c.seq = (c.seq + n) & 65535; w.u16(c.seq).u32(room.sim.tick).u8(n); for (let i = 0; i < n; i++) writeCmd(w, { b: 0, w: 255, f: 127, s: 0, yaw: 0, pitch: 0 }); room.onInput(c.p.id, new Reader(w.out())); };
  for (let t = 0; t < 240; t++) room.tick();                      // warm-up + spawn
  let fairCmds = 0, floodCmds = 0;
  const count = room.sim.playerCmd.bind(room.sim);
  room.sim.playerCmd = (p, cmd) => { if (p === fair.p) fairCmds++; else if (p === flood.p) floodCmds++; return count(p, cmd); };
  const T = 600;
  for (let t = 0; t < T; t++) { send(fair, 1); send(flood, 8); send(flood, 8); room.tick(); }
  assert.ok(fairCmds >= T - 2 && fairCmds <= T + 6, `honest client: ${fairCmds} commands in ${T} ticks`);
  assert.ok(floodCmds <= T + 6, `flooding client: ${floodCmds} commands in ${T} ticks (not ${T * 2})`);
  // a dead player's respawn timer advances once per tick whether or not input arrives
  const dead = fair.p;
  room.sim.kill(dead, null, -1, 0);
  let ticks = 0;
  while (!dead.alive && ticks < 600) { if (ticks % 2 === 0) send(fair, 1); room.tick(); ticks++; }
  assert.ok(ticks / 60 > 1.4 && ticks / 60 < 1.9, `respawned after ${(ticks / 60).toFixed(2)} s (nominal 1.6 s)`);
});
