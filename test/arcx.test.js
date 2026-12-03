// ARC-X Emerald Storm and the reusable behaviours it introduced: chain lightning and perfect charge
// (its vortex is the existing "pulls enemies in" projectile flag combined with a charged mode).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { B, E, M, DT } from '../src/shared/defs.js';
import { Writer, Reader } from '../src/shared/util.js';
import { WEAPONS, WI, K, F, sanitizeWeapon, encodeWeapon, decodeWeapon, weaponCode, weaponFromCode, initWeapons, giveWeapon, wepStep, PERFECT_BONUS, perfectWindow, HOLD_CHARGE, randomWeapon } from '../src/shared/weapons.js';
import { sanitizeMap, builtinMap } from '../src/shared/maps.js';
import { Sim, CHAIN_RANGE, CHAIN_KEEP } from '../src/shared/sim.js';
import { writeEvent, readEvent } from '../src/shared/proto.js';

const A = WEAPONS[WI.ARCX], AI = WI.ARCX;
/** Flat floor; optional wall across x = wallX. Six free spawns so everybody can be alive. */
const arena = (wallX) => sanitizeMap({ name: 'T', theme: 0, items: [[0, -40, -1, -40, 80, 1, 80, 0, 0, 0], ...[0, 1, 2, 3, 4, 5].map((i) => [4, -30 + i * 3, 0, -30, 1, 1, 1, 0, 0, 0]), ...(wallX != null ? [[0, wallX, 0, -10, 0.5, 4, 20, 0, 1, 0]] : [])] });
/** A match with the shooter at the origin facing +x and victims at the given [x, z] spots. */
function setup(spots, cfg = {}, wallX) {
  const sim = new Sim({ map: arena(wallX), mode: M.DM, bots: 0, seed: 9, score: 999, time: 0, ...cfg });
  const all = [sim.addPlayer('S', { team: 1 }), ...spots.map((_, i) => sim.addPlayer('V' + i, { team: cfg.teams ? cfg.teams[i] : 2 }))];
  for (let i = 0; i < 400 && (sim.phase !== 1 || all.some((p) => !p.alive)); i++) { for (const p of all) sim.playerCmd(p, p.cmd); sim.step(); }
  const put = (p, x, z) => { p.x = x; p.y = 0.02; p.z = z; p.vx = p.vy = p.vz = 0; p.prot = 0; p.hp = 100; p.armor = 0; };
  put(all[0], 0, 0);
  spots.forEach(([x, z], i) => put(all[i + 1], x, z));
  const s = all[0];
  s.own = 0; giveWeapon(s, sim.defs, sim.defs.indexOf(sim.defs.find((d) => d.name === (cfg.gun || A).name)), true); s.wi = sim.defs.findIndex((d) => d.name === (cfg.gun || A).name);
  sim.ev.length = 0;
  const tick = (btn = 0) => { sim.playerCmd(s, { b: btn, f: 0, s: 0, yaw: 0, pitch: 0, w: 255 }); sim.step(); };
  return { sim, s, v: all.slice(1), tick, put, hits: () => sim.ev.filter((e) => e[0] === E.HIT) };
}
const fireOnce = (t) => { t.tick(B.FIRE); for (let i = 0; i < 40; i++) t.tick(0); };

test('ARC-X is the 14th built-in: accurate arc bolts that chain, and a charged vortex with a perfect-charge window', () => {
  assert.equal(WEAPONS.length, 18); assert.equal(AI, 13); assert.equal(A.name, 'ARC-X Emerald Storm'); assert.equal(A.body, 9);
  const [a, b] = A.modes;
  assert.equal(a.dmg, 40); assert.equal(A.mag, 10); assert.equal(A.reload, 1.9); assert.equal(a.chain, 3);
  assert.ok(a.spread <= 0.5 && a.rec <= 1 && a.rate >= 1.2 && a.rate <= 3, 'accurate, gentle, medium rate');
  assert.equal(b.chg, 1.2); assert.equal(b.pc, 1); assert.ok(b.flags & F.PULL, 'the vortex pulls'); assert.ok(b.spd <= 12 && b.rad >= 3.5, 'slow and wide');
  assert.equal(A.heat, 0, 'unlike the Redline it never overheats');
  assert.deepEqual(sanitizeWeapon(A), A); assert.deepEqual(weaponFromCode(weaponCode(A)), A);
});

test('weapon format v3 adds chain + perfect charge; v2 codes (Redline era) still load', () => {
  const b = encodeWeapon(WEAPONS[WI.REDLINE]);
  assert.equal(b[0], 6);
  assert.equal(b.length, 2 + b[1] + 23 + 2 * 37);
  // v2 header: up to and including heat + cool, then the mode count (the tog byte of v4, the five bytes of v5 and the four of v6 sit between them)
  const name = 2 + b[1], head = [...b.slice(0, name + 12), b[name + 22]], modes = b.slice(name + 23);
  const v2 = new Uint8Array([...head, ...modes.slice(0, 26), ...modes.slice(37, 63)]);             // drop the two v3, six v4 and three v5 bytes of each mode
  v2[0] = 2;
  const old = decodeWeapon(v2);
  assert.deepEqual(old, WEAPONS[WI.REDLINE], 'a v2 Redline decodes to exactly the current Redline');
  // sanitiser rules for the new fields
  const w = sanitizeWeapon({ name: 'x', modes: [{ k: K.CONE, chain: 9, pc: 1 }, { k: K.ZOOM, chain: 2, pc: 1 }] });
  assert.equal(w.modes[0].chain, 0, 'shove blasts do not chain'); assert.equal(w.modes[0].pc, 0, 'perfect charge needs a charge time'); assert.equal(w.modes[1].chain, 0);
  assert.equal(sanitizeWeapon({ name: 'x', modes: [{ chain: 99 }] }).modes[0].chain, 3);
  // chaining counts against the power budget
  const plain = sanitizeWeapon({ name: 'x', mag: 50, modes: [{ dmg: 250, rate: 25 }] }), chained = sanitizeWeapon({ name: 'x', mag: 50, modes: [{ dmg: 250, rate: 25, chain: 3 }] });
  assert.ok(chained.modes[0].dmg < plain.modes[0].dmg * 0.5, `chain lightning lowers the allowed damage (${plain.modes[0].dmg} -> ${chained.modes[0].dmg})`);
  // random weapons stay valid and sometimes chain
  let chains = 0;
  for (let s = 1; s <= 300; s++) { const d = randomWeapon(s); assert.deepEqual(weaponFromCode(weaponCode(d)), d); if (d.modes[0].chain) chains++; }
  assert.ok(chains > 10, `random weapons can roll chain lightning (${chains} of 300)`);
});

test('arc bolt: the hit jumps to up to three more enemies, nearest first, each jump weaker', () => {
  const t = setup([[10, 0], [13, 2], [16, -1], [19, 1], [22, 0]]);
  fireOnce(t);
  const hits = t.hits();
  assert.deepEqual(hits.map((e) => e[1]), [t.v[0].id, t.v[1].id, t.v[2].id, t.v[3].id], 'victim, then three jumps along the line; the fifth robot is spared');
  assert.deepEqual(hits.map((e) => e[3]), [40, 24, 14, 9], 'damage 40, then x0.6 per jump');
  assert.equal(CHAIN_KEEP, 0.6);
  assert.ok(hits.every((e) => e[2] === t.s.id), 'all credited to the shooter (four hit markers)');
  assert.equal(t.v[4].hp, 100);
  const ch = t.sim.ev.filter((e) => e[0] === E.CHAIN);
  assert.equal(ch.length, 1); assert.equal(ch[0][1], AI); assert.equal(ch[0][2].length, 4 * 3, 'four points: the victim and three jumps');
  // a lone target: no chain event at all
  const solo = setup([[10, 0]]);
  fireOnce(solo);
  assert.equal(solo.hits().length, 1); assert.equal(solo.sim.ev.filter((e) => e[0] === E.CHAIN).length, 0);
});

test('chain rules: limited range, never through walls, never to team-mates or spawn-protected players, never back to the shooter', () => {
  // out of range
  let t = setup([[10, 0], [10 + CHAIN_RANGE + 1.5, 0]]);
  fireOnce(t);
  assert.equal(t.hits().length, 1, 'too far to jump');
  // a wall between the two victims
  t = setup([[10, 0], [15, 0]], {}, 12);
  fireOnce(t);
  assert.deepEqual(t.hits().map((e) => e[1]), [t.v[0].id], 'the wall stops the arc');
  // team mode: V1 is on the shooter's team, V2 is an enemy further away
  t = setup([[10, 0], [13, 0], [15, 3]], { mode: M.TDM, teams: [2, 1, 2] });
  fireOnce(t);
  assert.deepEqual(t.hits().map((e) => e[1]), [t.v[0].id, t.v[2].id], 'skips the team-mate, reaches the next enemy');
  assert.equal(t.v[1].hp, 100);
  // spawn protection
  t = setup([[10, 0], [13, 0]]);
  t.v[1].prot = 3;
  fireOnce(t);
  assert.equal(t.hits().length, 1);
  // the shooter standing right next to the victim is never struck by their own chain
  t = setup([[2.5, 0]]);
  fireOnce(t);
  assert.equal(t.s.hp, 100);
});

test('chain lightning is a reusable behaviour: it works on a custom instant-hit weapon made in the editor', () => {
  const zap = sanitizeWeapon({ name: 'Zap Pistol', mag: 12, modes: [{ k: K.HIT, dmg: 20, rate: 3, chain: 2, spread: 0, head: 1 }] });
  const t = setup([[8, 0], [10, 2], [12, 0], [14, 2]], { weapons: [...WEAPONS, zap], gun: zap });
  t.tick(B.FIRE); t.tick(0);
  assert.deepEqual(t.hits().map((e) => e[3]), [20, 12, 7], 'two jumps for chain 2');
});

test('perfect charge: releasing just as the charge fills gives the bonus; early or late is a normal shot; Easy Fun widens the window', () => {
  const full = Math.round(A.modes[1].chg * 60);
  const release = (ticks, assist = 1) => {
    const p = { assist }, log = [];
    initWeapons(p); giveWeapon(p, [A], 0, true);
    for (let i = 0; i < ticks; i++) wepStep(p, { b: B.ALT, w: 255 }, DT, [A], (mi, k) => log.push(k), true);
    wepStep(p, { b: 0, w: 255 }, DT, [A], (mi, k) => log.push(k), true);
    return log[0];
  };
  assert.ok(release(full - 12) < 1, 'a little early: not perfect');
  assert.equal(release(full + 3), 1, 'right after it fills: perfect');
  assert.equal(release(full + Math.round(perfectWindow({ assist: 1 }) * 60) + 6), 0.99, 'too late: a normal full-power shot');
  assert.ok(perfectWindow({ assist: 2 }) > perfectWindow({ assist: 1 }) * 1.5);
  assert.equal(release(full + Math.round(perfectWindow({ assist: 1 }) * 60) + 6, 2), 1, 'the same late release is still perfect on Easy Fun');
  assert.equal(release(full + Math.round(HOLD_CHARGE * 60) + 30), 0.99, 'held until the automatic release: still a full shot, no penalty');
});

test('Emerald Vortex: drags enemies toward it, then bursts; a perfect charge does 25% more', () => {
  const run = (ticksHeld) => {
    const t = setup([[14, 2.5], [14, -2.5]]);
    for (let i = 0; i < ticksHeld; i++) t.tick(B.ALT);
    t.tick(0);
    const sp = t.sim.ev.find((e) => e[0] === E.PSPAWN && e[4] === 1);
    let pulled = 0;
    const idle = { b: 0, f: 0, s: 0, yaw: 0, pitch: 0, w: 255 };
    for (let i = 0; i < 200 && !t.sim.ev.some((e) => e[0] === E.BOOM); i++) { for (const q of t.v) t.sim.playerCmd(q, idle); t.tick(0); pulled = Math.max(pulled, 2.5 - Math.abs(t.v[0].z)); }   // the victims stand still but can be moved
    const dmg = t.hits().filter((e) => e[1] === t.v[0].id).reduce((n, e) => n + e[3], 0);
    return { k: sp[11], speed: Math.hypot(sp[8], sp[9], sp[10]), pulled, dmg, boom: t.sim.ev.find((e) => e[0] === E.BOOM), both: new Set(t.hits().map((e) => e[1])).size };
  };
  const full = Math.round(A.modes[1].chg * 60);
  const perfect = run(full + 3), late = run(full + 40);
  assert.equal(perfect.k, 1); assert.equal(late.k, 0.99);
  assert.ok(perfect.speed < 12, `the ball travels slowly (${perfect.speed.toFixed(1)} m/s)`);
  assert.ok(perfect.pulled > 0.7, `enemies are dragged toward the ball (${perfect.pulled.toFixed(2)} m sideways)`);
  assert.ok(perfect.boom && Math.abs(perfect.boom[4] - A.modes[1].rad) < 0.01, 'it ends in a burst of the full radius');
  assert.equal(perfect.both, 2, 'both robots are caught');
  assert.ok(late.dmg > 10, `late shot damage ${late.dmg}`);
  const ratio = perfect.dmg / late.dmg;
  assert.ok(ratio > 1.15 && ratio < 1.35, `perfect / normal damage = ${ratio.toFixed(2)} (bonus ${PERFECT_BONUS})`);
  assert.ok(perfect.dmg < 100, `strong but not a guaranteed kill on a healthy target (${perfect.dmg})`);
});

test('wire: the chain event carries its points', () => {
  const w = new Writer();
  writeEvent(w, [E.CHAIN, AI, [1, 1.5, -2, 4, 1.5, 0, 9.25, 1.5, 3]]);
  assert.deepEqual(readEvent(new Reader(w.out())), [E.CHAIN, AI, [1, 1.5, -2, 4, 1.5, 0, 9.25, 1.5, 3]]);
});

test('bots understand the ARC-X: bolts as the staple, the vortex against groups, and the chain earns multi-hits', () => {
  const sim = new Sim({ map: builtinMap(0), mode: M.DM, bots: 10, skill: 3, seed: 31, score: 999, time: 0, weapons: [A] });
  sim.balanceBots();
  let kills = 0, bolts = 0, vortex = 0, perfect = 0, chains = 0, jumps = 0;
  for (let t = 0; t < 60 * 150; t++) {
    sim.step();
    for (const e of sim.ev) {
      if (e[0] === E.KILL && e[1] !== 255) kills++;
      if (e[0] === E.PSPAWN) { if (e[4] === 1) { vortex++; if (e[11] >= 1) perfect++; } else bolts++; }
      if (e[0] === E.CHAIN) { chains++; jumps += e[2].length / 3 - 1; }
    }
    sim.ev.length = 0;
  }
  assert.ok(kills >= 25, `kills: ${kills}`);
  assert.ok(bolts > 150, `arc bolts: ${bolts}`);
  assert.ok(vortex >= 5 && vortex < bolts / 3, `the vortex is used, but as the special it is (${vortex} vs ${bolts} bolts)`);
  assert.ok(perfect >= 1, `skilled bots sometimes land a perfect charge (${perfect} of ${vortex})`);
  assert.ok(chains >= 10 && jumps >= chains, `chains happened in play: ${chains} chains, ${jumps} jumps`);
});

test('the ARC-X is on the maps, in the gun game ladder, in sandbox loadouts and in generated arenas', () => {
  for (const i of [2, 3, 5]) assert.ok(builtinMap(i).items.some((it) => it[0] === 5 && it[9] === 10 + AI), `map ${i} has an ARC-X pickup`);
  const gg = new Sim({ map: arena(), mode: M.GG, bots: 0, seed: 1 });
  assert.equal(gg.ggLevels(), 18); assert.equal(gg.ggWeapon(0), 17, 'the ladder starts with the last built-in'); assert.equal(gg.ggWeapon(4), AI, 'the ARC-X is the fifth step');
  const surv = new Sim({ map: builtinMap(2), mode: M.SURV, bots: 0, seed: 1 }), p = surv.addPlayer('P', {});
  surv.spawn(p);
  assert.ok(surv.take(p, 10 + AI), 'it can be picked up in Survival');
  assert.ok((p.own >>> AI) & 1);
});
