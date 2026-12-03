// Sim: damage rules, respawn and loadouts, pickups, game modes and modifiers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { T, B, M, E, MOD, DT, PHASE, PK, SAY, MEDAL, sanitizeMods, MODES } from '../src/shared/defs.js';
import { WEAPONS, WI, sanitizeWeapon, giveWeapon } from '../src/shared/weapons.js';
import { sanitizeMap, builtinMap, generateArena, MAP_NAMES } from '../src/shared/maps.js';
import { PH, physFor, boxFree } from '../src/shared/world.js';
import { Sim } from '../src/shared/sim.js';

const { BOX, SPAWN, PICK, HAZ, HILL } = T;
/** Flat 80 x 80 m floor (top y=0) with 10 m boundary walls and one spawn in the middle. */
const arena = (...extra) => sanitizeMap({ name: 'box', theme: 0, items: [
  [BOX, -40, -1, -40, 80, 1, 80, 0, 0, 0], [BOX, -41, -1, -41, 1, 11, 82, 0, 1, 0], [BOX, 40, -1, -41, 1, 11, 82, 0, 1, 0],
  [BOX, -40, -1, -41, 80, 11, 1, 0, 1, 0], [BOX, -40, -1, 40, 80, 11, 1, 0, 1, 0], [SPAWN, -0.5, 0, -0.5, 1, 1, 1, 0, 0, 0], ...extra] });
const IDLE = () => ({ b: 0, f: 0, s: 0, yaw: 0, pitch: 0, w: 255 });
/**
 * Test harness around a Sim. Humans are driven with p.in (copied into a command every tick), as a Room would do.
 * o: {mode, mods, items, map, time, score, cfg}
 */
function mk(o = {}) {
  const sim = new Sim({ map: o.map || arena(...(o.items || [])), mode: o.mode ?? M.DM, mods: o.mods || 0, bots: 0, seed: o.seed || 11, time: o.time ?? 0, score: o.score ?? 999, ...o.cfg });
  sim.h = [];
  sim.add = (name, x = 0, z = 0, yaw = 0, y = 0, opt) => { const p = sim.addPlayer(name, opt); p.in = IDLE(); p.at = [x, y, z, yaw]; sim.h.push(p); return p; };
  sim.run = (n = 1, each) => { for (let i = 0; i < n; i++) { for (const p of sim.h) if (sim.byId(p.id) === p) sim.playerCmd(p, { ...p.in }); sim.step(); if (each) each(i); } };
  /** Run through the warm-up, then put everybody on their marks without spawn protection. */
  sim.go = (placeAll = true) => {
    sim.run(185);
    assert.equal(sim.phase, PHASE.PLAY);
    for (const p of sim.h) { assert.equal(p.alive, true); if (placeAll) place(p, ...p.at); }
    sim.ev.length = 0;
  };
  return sim;
}
function place(p, x, y, z, yaw = 0) { p.x = x; p.y = y; p.z = z; p.vx = p.vy = p.vz = 0; p.prot = 0; p.in.yaw = yaw; p.yaw = yaw; p.ground = true; }
function arm(sim, p, wi) { giveWeapon(p, sim.defs, wi, true); p.in.w = wi; sim.run(16); p.in.w = 255; assert.equal(p.wi, wi); }
function pull(sim, p, alt) { p.in.b = alt ? B.ALT : B.FIRE; sim.run(1); p.in.b = 0; }
const evs = (sim, type) => sim.ev.filter((e) => e[0] === type);
const aimAt = (p, x, y, z) => { p.in.yaw = Math.atan2(z - p.z, x - p.x); p.in.pitch = Math.atan2(y - (p.y + PH.eye), Math.hypot(x - p.x, z - p.z)); };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || 'value'}: expected ${b} +- ${tol}, got ${a}`);
const hurt = (sim, q, amt, by = null) => sim.damage(q, amt, by, by ? by.wi : -1, 0, q.x, q.y + 1, q.z);

// ------------------------------------------------------------------ damage

test('warm-up: 3 seconds without damage or shooting, then PLAY', () => {
  const sim = mk();
  const a = sim.add('A', 0, 0), b = sim.add('B', 10, 0);
  sim.run(30);
  assert.equal(sim.phase, PHASE.WARM);
  assert.equal(a.alive && b.alive, true, 'players spawn during the warm-up');
  place(a, 0, 0, 0); place(b, 10, 0, 0);
  hurt(sim, b, 50, a);
  assert.equal(b.hp, 100, 'no damage in the warm-up');
  a.in.b = B.FIRE; sim.run(20); a.in.b = 0;
  assert.equal(evs(sim, E.SHOT).length, 0, 'no shooting in the warm-up');
  a.in.f = 127; sim.run(30); a.in.f = 0;
  assert.ok(a.x > 2, 'but moving is allowed');
  let said = -1;
  sim.run(130, (i) => { if (said < 0 && evs(sim, E.SAY).some((e) => e[1] === SAY.WARMUP)) said = sim.tick; });
  assert.equal(sim.phase, PHASE.PLAY);
  near(said * DT, 3, 0.05, 'warm-up length');
});

test('armour absorbs half of the damage until it runs out', () => {
  const sim = mk(), a = sim.add('A'), b = sim.add('B', 10);
  sim.go();
  b.armor = 50;
  hurt(sim, b, 40, a);
  assert.equal(b.hp, 80); assert.equal(b.armor, 30);
  let h = evs(sim, E.HIT).pop();
  assert.deepEqual(h.slice(0, 5), [E.HIT, b.id, a.id, 40, 4], 'HIT reports the full damage and the armour flag');
  b.armor = 5; b.hp = 100;
  hurt(sim, b, 40, a);
  assert.equal(b.armor, 0); assert.equal(b.hp, 65, 'only the remaining 5 armour points are absorbed');
  b.hp = 100;
  hurt(sim, b, 40, a);
  assert.equal(b.hp, 60, 'no armour: full damage');
  h = evs(sim, E.HIT).pop();
  assert.equal(h[4], 0);
  // 100 hp + 100 armour survive 133 damage but not 134
  b.hp = 100; b.armor = 100; hurt(sim, b, 199, a);
  assert.equal(b.alive, true); near(b.hp, 0.5, 1e-9, 'hp'); near(b.armor, 0.5, 1e-9, 'armour');
});

test('a player dies at 0 hp: kill credit, score, events', () => {
  const sim = mk(), a = sim.add('A'), b = sim.add('B', 10);
  sim.go();
  hurt(sim, b, 99.5, a);
  assert.equal(b.alive, true); near(b.hp, 0.5, 1e-9, 'hp');
  hurt(sim, b, 0.5, a);
  assert.equal(b.alive, false); assert.equal(b.hp, 0);
  assert.equal(b.deaths, 1); assert.equal(a.kills, 1); assert.equal(a.score, 1); assert.equal(a.streak, 1);
  const k = evs(sim, E.KILL);
  assert.equal(k.length, 1);
  assert.deepEqual(k[0].slice(0, 4), [E.KILL, a.id, b.id, a.wi]);
  assert.ok(k[0][4] & MEDAL.FIRST, 'first blood medal');
  assert.ok(evs(sim, E.HIT).pop()[4] & 2, 'the fatal HIT carries the kill flag');
  hurt(sim, b, 50, a);
  assert.equal(b.deaths, 1, 'a dead player cannot be hurt again');
  assert.equal(a.kills, 1);
});

test('spawn protection blocks damage, runs out after 2 s and is cancelled by firing', () => {
  const sim = mk(), a = sim.add('A'), b = sim.add('B', 10);
  sim.go();
  sim.kill(b, a, 0, 0);
  let back = -1;
  sim.run(200, (i) => { if (back < 0 && b.alive) back = i; });
  assert.ok(b.alive);
  const sim2 = mk(), c = sim2.add('C'), d = sim2.add('D', 10);
  sim2.go(false);
  sim2.kill(d, c, 0, 0);
  sim2.run(110);                                                      // respawn delay is 1.6 s
  assert.equal(d.alive, true);
  assert.ok(d.prot > 1.5 && d.prot <= 2, `fresh spawn protection: ${d.prot}`);
  hurt(sim2, d, 80, c);
  assert.equal(d.hp, 100, 'protected');
  sim2.run(130);
  assert.ok(d.prot <= 0, 'protection ran out');
  hurt(sim2, d, 80, c);
  assert.equal(d.hp, 20);
  // firing gives the protection up at once
  sim2.kill(d, c, 0, 0); sim2.run(110);
  assert.ok(d.prot > 1.5);
  d.in.b = B.FIRE; sim2.run(1); d.in.b = 0;
  assert.equal(d.prot, 0);
  hurt(sim2, d, 30, c);
  assert.equal(d.hp, 70);
  // alt fire counts too
  sim2.kill(d, c, 0, 0); sim2.run(110);
  d.in.b = B.ALT; sim2.run(1); d.in.b = 0;
  assert.equal(d.prot, 0);
});

test('headshots multiply damage (Longshot x2, default x1.5); crouching lowers the head', () => {
  const sim = mk(), a = sim.add('A', 0, 0), b = sim.add('B', 20, 0);
  sim.go();
  arm(sim, a, WI.SNIPER);
  b.hp = 200;
  aimAt(a, 20, 1.6, 0); sim.run(1);                                   // head height
  pull(sim, a);
  assert.equal(b.hp, 40, 'Longshot headshot: 80 x 2');
  assert.equal(evs(sim, E.HIT).pop()[4] & 1, 1, 'head flag');
  sim.run(80);
  b.hp = 200; place(b, 20, 0, 0);
  aimAt(a, 20, 0.9, 0); sim.run(1);
  pull(sim, a);
  assert.equal(b.hp, 120, 'body shot: 80');
  assert.equal(evs(sim, E.HIT).pop()[4] & 1, 0);
  // the Rattler has the default 1.5x head multiplier
  sim.run(80);
  b.hp = 200; place(b, 20, 0, 0);
  arm(sim, a, WI.RIFLE);
  const hit0 = evs(sim, E.HIT).length;
  aimAt(a, 20, 1.6, 0); a.in.b = B.FIRE; sim.run(30); a.in.b = 0;
  const hits = evs(sim, E.HIT).slice(hit0);
  assert.ok(hits.length >= 3);
  assert.ok(hits.some((h) => h[4] & 1 && h[3] === 18), 'Rattler headshots deal 12 x 1.5 = 18');
  assert.ok(hits.every((h) => h[3] === 18 || h[3] === 12), 'every hit is 12 (body) or 18 (head)');
  // a headshot kill is flagged in the KILL medals
  sim.run(80);
  b.hp = 100; place(b, 20, 0, 0); arm(sim, a, WI.SNIPER); aimAt(a, 20, 1.6, 0); sim.run(1); pull(sim, a);
  assert.equal(b.alive, false);
  assert.ok(evs(sim, E.KILL).pop()[4] & MEDAL.HEAD);
  // crouching: a shot at standing head height (1.6 m) passes over a crouched player (1.15 m tall)
  const s2 = mk(), c = s2.add('C', 0, 0), d = s2.add('D', 20, 0);
  s2.go(); arm(s2, c, WI.SNIPER);
  d.in.b = B.CROUCH; s2.run(5);
  assert.equal(d.crouch, 1);
  aimAt(c, 20, 1.6, 0); s2.run(1); pull(s2, c);
  assert.equal(d.hp, 100, 'ducked under the bullet');
  s2.run(80); aimAt(c, 20, 1.0, 0); s2.run(1); pull(s2, c);
  assert.equal(d.alive, false, 'a shot at 1.0 m is a headshot on a crouched player (head line 0.87 m)');
});

test('lag compensation: hitscan rewinds targets by the shooter\'s lag using the position history', () => {
  const shoot = (lag) => {
    const sim = mk(), a = sim.add('A', 0, 0), b = sim.add('B', 20, 0);
    sim.go();
    arm(sim, a, WI.SNIPER);
    aimAt(a, 20, 0.9, 0);
    sim.run(80);                                                       // B stands at z=0 long enough to fill the history
    place(b, 20, 0, 6);                                                // ...then is suddenly 6 m to the side
    sim.run(3);
    a.lag = lag;
    pull(sim, a);
    return { hp: b.hp, sim, a, b };
  };
  assert.equal(shoot(0).hp, 100, 'no lag: the shot at the old position misses');
  assert.equal(shoot(10).hp, 20, 'lag 10 ticks: the server rewinds B to where the shooter saw them');
  assert.equal(shoot(2).hp, 100, 'lag 2 ticks: B had already moved in the shooter\'s view');
  assert.equal(shoot(4).hp, 20, 'lag 4 ticks: just before the move');
  // and the reverse: aiming where the target is NOW misses for a lagged shooter, hits for a local one
  const now = (lag) => {
    const sim = mk(), a = sim.add('A', 0, 0), b = sim.add('B', 20, 0);
    sim.go(); arm(sim, a, WI.SNIPER); sim.run(80);
    place(b, 20, 0, 6); sim.run(3);
    aimAt(a, 20, 0.9, 6); a.lag = lag; sim.run(1); pull(sim, a);
    return b.hp;
  };
  assert.equal(now(0), 20); assert.equal(now(10), 100);
  // projectiles are not lag compensated (they are simulated forward in real time)
  const r = shoot(10); assert.equal(r.hp, 20);
});

test('explosions: damage falls off with distance, walls block, self damage is reduced', () => {
  const m = WEAPONS[WI.ROCKET].modes[0];
  const sim = mk({ items: [[BOX, -2, 0, 5, 4, 4, 1, 0, 0, 0]] });
  const o = sim.add('Owner', -30, -30), p = [1, 2, 3, 4, 6].map((d, i) => sim.add('V' + i, d, 0));
  const hidden = sim.add('Hidden', 0, 7.5), open = sim.add('Open', 0, -2.5);
  sim.go();
  sim.explode(0, 0.5, 0, m, o, WI.ROCKET, 1);
  const dmg = p.map((q) => 100 - q.hp);
  assert.ok(dmg[0] > dmg[1] && dmg[1] > dmg[2] && dmg[2] > dmg[3], `damage decreases with distance: ${dmg.map((v) => v.toFixed(1))}`);
  assert.ok(dmg[0] <= m.dmg && dmg[0] > m.dmg * 0.75, `1 m from an 85-damage rocket: ${dmg[0]}`);
  assert.ok(dmg[3] > 0 && dmg[3] < m.dmg * 0.4, `near the edge of the 4.2 m radius: ${dmg[3]}`);
  assert.equal(dmg[4], 0, 'outside the radius: nothing');
  assert.equal(p[4].vx, 0);
  assert.ok(open.hp < 80, 'unobstructed player 2.5 m away is hurt');
  assert.equal(hidden.hp, 100, 'the wall shields the player behind it');
  assert.equal(hidden.vz, 0, 'and there is no knockback through walls');
  assert.equal(o.hp, 100);
  // knockback points away from the blast and is stronger close by
  assert.ok(p[0].vx > p[2].vx && p[2].vx > 0 && p[0].vy > 0, 'pushed away and up');
  assert.ok(open.vz < 0);
  assert.deepEqual(evs(sim, E.BOOM)[0], [E.BOOM, 0, 0.5, 0, m.rad, WI.ROCKET]);
  // self damage: the owner takes 35 % of what an enemy at the same distance takes, and is launched (rocket jump)
  const s2 = mk(), me = s2.add('Me', 2, 0), foe = s2.add('Foe', -2, 0);
  s2.go();
  s2.explode(0, 0.5, 0, m, me, WI.ROCKET, 1);
  const mine = 100 - me.hp, theirs = 100 - foe.hp;
  assert.ok(theirs > 30);
  near(mine, theirs * 0.35, 1e-9, 'self damage ratio');
  assert.ok(me.vx > -foe.vx, 'self knockback is boosted');
  const s3 = mk(), j = s3.add('Jumper', 0, 0);
  s3.go();
  s3.explode(0, 0.1, 0, m, j, WI.ROCKET, 1);
  assert.ok(j.vy > 8 && j.hp > 60, `rocket jump: vy=${j.vy.toFixed(1)}, hp=${j.hp.toFixed(0)}`);
  assert.equal(j.ground, false);
  // negative knockback pulls
  const s4 = mk(), u = s4.add('U', -30, 0), v = s4.add('V', 3, 0);
  s4.go();
  s4.explode(0, 0.5, 0, WEAPONS[WI.GRAV].modes[0], u, WI.GRAV, 1);
  assert.ok(v.vx < -2, `negative knockback drags toward the blast: ${v.vx}`);
  assert.ok(v.hp < 100);
});

test('explosion kills are credited to the owner; suicides cost a point', () => {
  const m = WEAPONS[WI.ROCKET].modes[0];
  const sim = mk(), a = sim.add('A', 20, 0), b = sim.add('B', 1, 0);
  sim.go();
  b.hp = 10; a.score = 3;
  sim.explode(0, 0.5, 0, m, a, WI.ROCKET, 1);
  assert.equal(b.alive, false); assert.equal(a.score, 4); assert.equal(a.kills, 1);
  place(a, 0, 0, 0); a.hp = 5;
  sim.explode(0, 0.5, 0, m, a, WI.ROCKET, 1);
  assert.equal(a.alive, false);
  assert.equal(a.score, 3, 'blowing yourself up: -1');
  assert.equal(a.kills, 1);
  assert.deepEqual(evs(sim, E.KILL).pop().slice(0, 3), [E.KILL, 255, a.id], 'no killer in the feed');
});

test('team deathmatch: friendly fire is off, enemies and yourself can still be hurt', () => {
  const sim = mk({ mode: M.TDM });
  const a = sim.add('A1', 0, 0), b = sim.add('B1', 20, 0), c = sim.add('A2', 10, 0), d = sim.add('B2', 30, 0);
  assert.deepEqual([a.team, b.team, c.team, d.team], [1, 2, 1, 2], 'teams are balanced as players join');
  sim.go();
  arm(sim, a, WI.RAIL);
  aimAt(a, 20, 0.9, 0); sim.run(1);
  pull(sim, a);
  assert.equal(c.hp, 100, 'the beam passes through the team-mate without hurting them');
  assert.equal(b.hp, 25, 'and hits the enemies behind');
  assert.equal(d.hp, 25);
  // explosions
  place(a, 0, 0, 0); place(c, 2, 0, 0); place(b, -2, 0, 0); a.hp = c.hp = b.hp = 100;
  sim.explode(0, 0.5, 0, WEAPONS[WI.ROCKET].modes[0], a, WI.ROCKET, 1);
  assert.equal(c.hp, 100, 'team-mate unharmed by the rocket'); assert.equal(c.vx, 0, 'and not pushed');
  assert.ok(b.hp < 70, 'enemy hurt');
  assert.ok(a.hp < 100, 'the owner still hurts himself');
  // cone and direct damage API
  hurt(sim, c, 50, b);
  assert.equal(c.hp, 50, 'enemy damage works');
  // team scores
  hurt(sim, b, 1000, a);
  assert.deepEqual(sim.ts, [0, 1, 0]);
  assert.equal(a.score, 1);
  // in plain deathmatch the same beam hurts everybody
  const dm = mk(), e = dm.add('E', 0, 0), f = dm.add('F', 10, 0), g = dm.add('G', 20, 0);
  dm.go(); arm(dm, e, WI.RAIL); aimAt(e, 20, 0.9, 0); dm.run(1); pull(dm, e);
  assert.equal(f.hp, 25); assert.equal(g.hp, 25);
});

test('hazard zones hurt while you stand in them and can kill', () => {
  const sim = mk({ items: [[HAZ, 10, 0, -2, 4, 0.5, 4, 0, 6, 0]] });
  const a = sim.add('A', 12, 0), b = sim.add('B', 0, 0), c = sim.add('C', 13.9, 1.9), d = sim.add('D', 14.2, 0);
  sim.go();
  sim.run(60);
  assert.ok(a.hp <= 64 && a.hp >= 40, `about 12 damage every 0.3 s: ${a.hp} hp after one second`);
  assert.ok(c.hp < 100, 'anywhere inside the zone');
  assert.equal(b.hp, 100, 'outside: untouched');
  assert.equal(d.hp, 100, 'just outside the edge: untouched');
  const hits = evs(sim, E.HIT).filter((e) => e[1] === a.id);
  assert.ok(hits.every((e) => e[2] === 255 && e[3] === 12), 'world damage, 12 per tick of the hazard');
  // jumping over it is safe
  place(a, 12, 3, 0); a.hp = 100; a.hurtT = 0; a.ground = false; a.vy = 6;
  sim.run(1);
  assert.equal(a.hp, 100, 'high above the acid');
  let died = -1;
  a.score = 2;
  sim.run(400, (i) => { if (died < 0 && !a.alive) died = i; if (a.alive) { a.x = 12; a.z = 0; } });
  assert.ok(died > 0, 'standing in acid is fatal');
  assert.deepEqual(evs(sim, E.KILL).filter((e) => e[2] === a.id)[0].slice(0, 4), [E.KILL, 255, a.id, 255]);
  assert.equal(a.score, 1, 'death by hazard costs a point');
  // ...unless somebody shoved you in: the last attacker within 8 s gets the kill
  const s2 = mk({ items: [[HAZ, 10, 0, -2, 4, 0.5, 4, 0, 6, 0]] }), v = s2.add('V', 12, 0), k = s2.add('K', -10, 0);
  s2.go();
  hurt(s2, v, 5, k);
  s2.run(400, () => { if (v.alive && v.deaths === 0) { v.x = 12; v.z = 0; } });
  assert.equal(v.deaths, 1);
  assert.equal(k.kills, 1, 'credited to the recent attacker');
  assert.equal(k.score, 1);
});

test('kill plane: falling out of the world kills', () => {
  const map = sanitizeMap({ items: [[BOX, -5, -1, -5, 10, 1, 10, 0, 0, 0], [SPAWN, -0.5, 0, -0.5, 1, 1, 1, 0, 0, 0]] });
  const sim = mk({ map }), a = sim.add('A', 0, 0), b = sim.add('B', 2, 2);
  sim.go();
  a.score = 1;
  assert.equal(sim.w.killY, -15);
  place(a, 20, 0, 0); a.ground = false;
  let died = -1, minY = 0;
  sim.run(200, (i) => { minY = Math.min(minY, a.y); if (died < 0 && !a.alive) died = i; });
  assert.ok(died > 60 && died < 100, `died after ${(died * DT).toFixed(2)} s of falling`);
  assert.ok(minY < -15 && minY > -17, `at the kill plane: ${minY}`);
  assert.equal(a.deaths, 1); assert.equal(a.score, 0);
  assert.deepEqual(evs(sim, E.KILL)[0], [E.KILL, 255, a.id, 255, 0]);
  assert.equal(a.alive, true, 'and respawned on the map');
  assert.ok(Math.abs(a.x) < 5 && a.y >= 0);
  assert.equal(b.alive, true);
});

test('credit for falls and suicides goes to a recent attacker of the CURRENT life only', () => {
  const sim = mk(), a = sim.add('A', 0, 0), b = sim.add('B', 10, 0);
  sim.go();
  // A wounds B, B then dies by the world within 8 s: A's kill
  hurt(sim, b, 30, a);
  sim.run(60);
  sim.kill(b, null, -1, 0);
  assert.equal(a.kills, 1); assert.equal(a.score, 1);
  // B respawns (1.6 s) and dies by the world again, still within 8 s of A's old hit: nobody's kill
  sim.run(110);
  assert.equal(b.alive, true);
  sim.kill(b, null, -1, 0);
  assert.equal(a.kills, 1, 'the hit from B\'s previous life earns nothing');
  assert.equal(a.score, 1);
  assert.deepEqual(evs(sim, E.KILL).pop().slice(0, 3), [E.KILL, 255, b.id]);
  // more than 8 s after the hit there is no credit either
  sim.run(110); b.prot = 0;
  hurt(sim, b, 30, a);
  sim.run(60 * 9);
  sim.kill(b, null, -1, 0);
  assert.equal(a.kills, 1);
});

test('health regenerates slowly after 5 s without damage (not in instagib, not above 100)', () => {
  const sim = mk(), a = sim.add('A', 0, 0), b = sim.add('B', 10, 0);
  sim.go();
  hurt(sim, a, 60, b);
  assert.equal(a.hp, 40);
  sim.run(295);
  assert.equal(a.hp, 40, 'nothing for the first 5 seconds');
  sim.run(125);
  near(a.hp, 40 + 12, 1.5, '6 hp per second afterwards');
  hurt(sim, a, 2, b);
  const hp = a.hp;
  sim.run(200);
  assert.equal(a.hp, hp, 'new damage restarts the delay');
  sim.run(60 * 20);
  assert.equal(a.hp, 100, 'stops at 100');
  b.hp = 180; sim.run(60 * 8);
  assert.equal(b.hp, 180, 'overheal neither regenerates nor decays');
});

test('instagib: any hit kills, even through mega health and armour; only the Zapline is carried', () => {
  const sim = mk({ mode: M.INSTA }), a = sim.add('A', 0, 0), b = sim.add('B', 20, 0);
  sim.go();
  assert.equal(a.wi, WI.RAIL); assert.equal(a.own, 1 << WI.RAIL);
  b.hp = 200; b.armor = 100;
  aimAt(a, 20, 0.5, 0); sim.run(1);
  pull(sim, a);
  assert.equal(b.alive, false, 'one shot');
  assert.equal(b.armor, 100, 'armour does not help');
  assert.equal(a.score, 1);
  // endless ammo
  const res = a.res[WI.RAIL];
  a.in.b = B.FIRE; for (let i = 0; i < 12; i++) { a.in.b = i % 2 ? 0 : B.FIRE; sim.run(100); }
  assert.equal(a.res[WI.RAIL], res, 'reserve is never used up');
  // self damage stays normal, pickups do not hand out other weapons
  const s2 = mk({ mode: M.INSTA, items: [[PICK, 5, 0, -0.5, 1, 1, 1, 0, 0, PK.WEAPON + WI.ROCKET]] }), c = s2.add('C', 0, 0);
  s2.go(); place(c, 5.5, 0, 0); s2.run(10);
  assert.equal(c.own, 1 << WI.RAIL, 'weapon pickups are locked in instagib');
  hurt(s2, c, 30, null);
  assert.equal(c.hp, 70, 'world damage is not turned into an instant kill');
  hurt(s2, c, 30, c);
  assert.equal(c.hp, 40, 'nor is self damage');
  s2.run(60 * 8);
  assert.equal(c.hp, 40, 'no regeneration in instagib');
});

test('aim assist bends shots toward a visible enemy inside the cone, limited by the room setting', () => {
  const shot = (assist, maxAssist, offDeg, wall) => {
    const sim = mk({ cfg: { maxAssist }, items: wall ? [[BOX, 10, 0, -3, 1, 4, 6, 0, 0, 0]] : [] });
    const a = sim.add('A', 0, 0, 0, 0, { assist }), b = sim.add('B', 20, 0);
    sim.go(); arm(sim, a, WI.SNIPER);
    a.in.yaw = offDeg * Math.PI / 180; a.in.pitch = -0.02; sim.run(1); pull(sim, a);
    return b.hp;
  };
  assert.equal(shot(0, 2, 4), 100, 'no assist: a shot 4 degrees off misses');
  assert.ok(shot(2, 2, 4) < 100, 'generous assist: the same shot hits');
  assert.equal(shot(1, 2, 4), 100, 'light assist only covers 2.2 degrees');
  assert.ok(shot(1, 2, 1.8) < 100);
  assert.equal(shot(0, 2, 1.8), 100);
  assert.equal(shot(2, 0, 4), 100, 'the room can switch assist off');
  assert.equal(shot(2, 1, 4), 100, 'or cap it at the light level');
  assert.equal(shot(2, 2, 9), 100, 'outside the 6 degree cone: no help');
  assert.equal(shot(2, 2, 4, true), 100, 'never through walls');
});

// ------------------------------------------------------------------ respawn + loadouts

test('dead players respawn after 1.6 s at a spawn point with a fresh state', () => {
  const sim = mk({ items: [[SPAWN, 20, 0, 20, 1, 1, 1, 1, 0, 0], [SPAWN, -20, 0, 20, 1, 1, 1, 2, 0, 0], [SPAWN, 20, 0, -20, 1, 1, 1, 3, 0, 0]] });
  const a = sim.add('A', 5, 5), b = sim.add('B', 0, 0);
  sim.go();
  a.armor = 80; arm(sim, a, WI.ROCKET);
  sim.ev.length = 0;
  sim.kill(a, b, 0, 0);
  assert.equal(a.alive, false);
  let back = -1;
  a.in.f = 127; a.in.b = B.FIRE;                                       // input does nothing while dead
  const dead = [a.x, a.y, a.z];
  sim.run(200, (i) => { if (back < 0) { if (a.alive) { back = i; a.in.f = 0; a.in.b = 0; } else assert.deepEqual([a.x, a.y, a.z], dead, 'corpses do not move'); } });
  near(back * DT, 1.6, 0.05, 'respawn delay');
  const sp = evs(sim, E.SPAWN).filter((e) => e[1] === a.id);
  assert.equal(sp.length, 1);
  const s = sim.w.spawns.find((q) => q.rot === sp[0][2]);
  assert.ok(s, 'SPAWN event carries the facing of the chosen spawn');
  assert.equal(a.hp, 100); assert.equal(a.armor, 0);
  assert.equal(a.own, 0b11, 'back to the default loadout (Blipper + Rattler)');
  assert.equal(a.wi, WI.RIFLE);
  assert.equal(a.mag[WI.RIFLE], 30); assert.equal(a.res[WI.RIFLE], 75);
  assert.equal(a.deaths, 1);
});

test('respawn positions are valid spawn points and never inside geometry (all built-in maps)', () => {
  for (let mi = 0; mi < 6; mi++) {
    const sim = mk({ map: builtinMap(mi), seed: 3 + mi });
    const ps = []; for (let i = 0; i < 8; i++) ps.push(sim.add('P' + i));
    sim.go(false);
    const used = new Set();
    for (let round = 0; round < 12; round++) {
      for (const p of ps) sim.kill(p, null, -1, 0);
      sim.run(100);
      for (const p of ps) {
        assert.equal(p.alive, true, `${MAP_NAMES[mi]}: respawned`);
        const s = sim.w.spawns.findIndex((q) => Math.abs(q.x - p.x) < 0.5 && Math.abs(q.z - p.z) < 0.5 && Math.abs(q.y - p.y) < 0.5);
        assert.ok(s >= 0, `${MAP_NAMES[mi]}: (${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}) is a spawn point`);
        used.add(s);
        assert.ok(boxFree(sim.w, p.x, p.y, p.z, PH.hw, PH.h), `${MAP_NAMES[mi]}: spawn ${s} is free`);
        assert.equal(p.ground, true, 'standing');
      }
    }
    assert.ok(used.size >= Math.min(8, sim.w.spawns.length) - 2, `${MAP_NAMES[mi]}: spawns are spread out (${used.size} different ones used)`);
  }
});

test('team spawns are respected in TDM', () => {
  for (const mi of [1, 3]) {                                            // Neon Factory and Tiny Town have team sides
    const sim = mk({ mode: M.TDM, map: builtinMap(mi), seed: 9 });
    assert.ok(sim.w.spawns.some((s) => s.team === 1) && sim.w.spawns.some((s) => s.team === 2));
    const ps = []; for (let i = 0; i < 8; i++) ps.push(sim.add('P' + i));
    sim.go(false);
    for (let round = 0; round < 10; round++) {
      for (const p of ps) {
        const s = sim.w.spawns.find((q) => Math.abs(q.x - p.x) < 0.5 && Math.abs(q.z - p.z) < 0.5 && Math.abs(q.y - p.y) < 0.5);
        assert.ok(s && (s.team === 0 || s.team === p.team), `${MAP_NAMES[mi]}: team ${p.team} player at a team ${s && s.team} spawn`);
      }
      for (const p of ps) sim.kill(p, null, -1, 0);
      sim.run(100);
    }
  }
  // generated arenas have team sides too
  const sim = mk({ mode: M.TDM, map: generateArena(5) });
  const ps = []; for (let i = 0; i < 6; i++) ps.push(sim.add('P' + i));
  sim.go(false);
  for (const p of ps) { const s = sim.w.spawns.find((q) => Math.abs(q.x - p.x) < 0.5 && Math.abs(q.z - p.z) < 0.5); assert.equal(s.team, p.team); }
});

test('loadout rules per mode and modifier', () => {
  const load = (o) => { const sim = mk(o), p = sim.add('P'); sim.go(); return { sim, p }; };
  let { p } = load({ mode: M.DM });
  assert.equal(p.own, 0b11); assert.equal(p.wi, WI.RIFLE); assert.equal(p.res[WI.RIFLE], 75);
  ({ p } = load({ mode: M.TDM })); assert.equal(p.own, 0b11);
  ({ p } = load({ mode: M.KOTH })); assert.equal(p.own, 0b11);
  ({ p } = load({ mode: M.INSTA })); assert.equal(p.own, 1 << WI.RAIL); assert.equal(p.wi, WI.RAIL);
  ({ p } = load({ mode: M.GG })); assert.equal(p.own, 1 << 17, 'gun game starts with the last weapon of the list'); assert.equal(p.wi, 17);
  ({ p } = load({ mode: M.SAND }));
  assert.equal(p.own, 0x3ffff, 'sandbox: all eighteen');
  for (let i = 0; i < 12; i++) { assert.equal(p.mag[i], WEAPONS[i].mag); assert.equal(p.res[i], WEAPONS[i].res); }
  ({ p } = load({ mods: MOD.ROCKETS })); assert.equal(p.own, 1 << WI.ROCKET); assert.equal(p.wi, WI.ROCKET);
  ({ p } = load({ mods: MOD.ROCKETS | MOD.RANDWEP })); assert.equal(p.own, 1 << WI.ROCKET, 'rockets win over random weapons');
  const seen = new Set();
  for (let seed = 1; seed <= 40; seed++) {
    const r = load({ mods: MOD.RANDWEP, seed });
    assert.equal(r.p.own, 1 << r.p.wi, 'random weapons: exactly one weapon');
    assert.ok(r.p.wi >= 0 && r.p.wi < 18);
    seen.add(r.p.wi);
  }
  assert.ok(seen.size >= 8, `random weapons vary (${seen.size} different ones in 40 matches)`);
  // custom weapon lists: indices are clamped to what exists
  const custom = [sanitizeWeapon({ name: 'One', modes: [{ dmg: 30 }] }), sanitizeWeapon({ name: 'Two', modes: [{ dmg: 40 }] }), sanitizeWeapon({ name: 'Three', modes: [{ k: 2, dmg: 50 }] })];
  ({ p } = load({ mode: M.INSTA, cfg: { weapons: custom } })); assert.equal(p.own, 0b100);
  ({ p } = load({ mode: M.GG, cfg: { weapons: custom } })); assert.equal(p.own, 0b100);
  ({ p } = load({ mods: MOD.ROCKETS, cfg: { weapons: custom } })); assert.equal(p.own, 0b100);
  ({ p } = load({ mode: M.DM, cfg: { weapons: custom.slice(0, 1) } })); assert.equal(p.own, 1); assert.equal(p.wi, 0);
  // more than 30 weapons are cut off
  const many = new Sim({ map: arena(), mode: M.SAND, weapons: Array.from({ length: 40 }, (_, i) => WEAPONS[i % 12]) });
  assert.equal(many.defs.length, 30);
  // a Sim never trusts the weapon list it is given
  const dirty = new Sim({ map: arena(), mode: M.DM, weapons: [{ name: 'X', mag: 1, modes: [{ dmg: 9999, rate: 9999 }] }] });
  assert.ok(dirty.defs[0].modes[0].dmg * dirty.defs[0].modes[0].rate <= 421);
});

// ------------------------------------------------------------------ pickups

test('pickups: health, mega, armour, ammo and weapons; respawn timers and events', () => {
  const sim = mk({ items: [
    [PICK, 5, 0, -0.5, 1, 1, 1, 0, 0, PK.HP], [PICK, 10, 0, -0.5, 1, 1, 1, 0, 0, PK.MEGA], [PICK, 15, 0, -0.5, 1, 1, 1, 0, 0, PK.ARMOR],
    [PICK, 20, 0, -0.5, 1, 1, 1, 0, 0, PK.AMMO], [PICK, 25, 0, -0.5, 1, 1, 1, 0, 0, PK.WEAPON + WI.ROCKET], [PICK, 30, 4, -0.5, 1, 1, 1, 0, 0, PK.HP]] });
  const a = sim.add('A', 0, 0), b = sim.add('B', -20, 0);
  sim.go();
  const at = (i) => place(a, sim.picks[i].x, 0, sim.picks[i].z);
  at(0); sim.run(2);
  assert.equal(sim.picks[0].t, 0, 'full health: the medkit stays');
  a.hp = 50; a.hurtT = 5; sim.run(1);
  assert.equal(a.hp, 85, 'medkit: +35');
  assert.ok(sim.picks[0].t > 14.9);
  assert.deepEqual(evs(sim, E.PICK)[0], [E.PICK, a.id, 0, PK.HP]);
  a.hp = 50; sim.run(30);
  assert.equal(a.hp, 50, 'a taken pickup cannot be taken again');
  at(1); a.hp = 150; a.hurtT = 5; sim.run(1);
  assert.equal(a.hp, 200, 'mega health: +100, capped at 200');
  at(2); sim.run(1);
  assert.equal(a.armor, 50, 'armour: +50');
  // ammo tops up half a reserve for every owned weapon
  at(3); a.res[WI.RIFLE] = 10; sim.run(1);
  assert.equal(a.res[WI.RIFLE], 85);
  at(4); sim.run(1);
  assert.ok(a.own & (1 << WI.ROCKET), 'weapon pickup');
  assert.equal(a.mag[WI.ROCKET], 4); assert.equal(a.res[WI.ROCKET], 8);
  assert.equal(a.wi, WI.RIFLE, 'picking a weapon up does not switch to it');
  at(5); a.hp = 50; a.hurtT = 5; sim.run(2);
  assert.equal(a.hp, 50, 'a pickup 4 m overhead is out of reach');
  assert.equal(evs(sim, E.PICK).length, 5);
  // respawn: health after 15 s, weapons after 10 s
  place(a, -30, 0, -30);
  sim.ev.length = 0;
  let wResp = -1, hResp = -1;
  sim.run(60 * 16, () => { for (const e of evs(sim, E.PRESP)) { if (e[1] === 4 && wResp < 0) wResp = sim.tick; if (e[1] === 0 && hResp < 0) hResp = sim.tick; } });
  assert.ok(wResp > 0 && hResp > 0 && wResp < hResp);
  assert.equal(sim.picks[0].t, 0); assert.equal(sim.picks[4].t, 0);
  assert.ok(sim.picks[1].t > 0, 'mega health takes 30 s');
  // dead players do not collect
  sim.kill(b, null, -1, 0); b.x = sim.picks[0].x; b.z = sim.picks[0].z; b.y = 0; b.respawn = 99;
  sim.run(5);
  assert.equal(sim.picks[0].t, 0);
});

// ------------------------------------------------------------------ game modes

test('deathmatch ends at the score limit; nothing happens after the end', () => {
  const sim = mk({ score: 3 }), a = sim.add('A', 0, 0), b = sim.add('B', 10, 0);
  sim.go(false);
  assert.equal(sim.scoreLimit, 3);
  for (let i = 0; i < 2; i++) { b.prot = 0; hurt(sim, b, 1000, a); sim.run(110); }
  assert.equal(sim.phase, PHASE.PLAY); assert.equal(a.score, 2);
  b.prot = 0; hurt(sim, b, 1000, a);
  sim.run(1);
  assert.equal(sim.phase, PHASE.END);
  assert.deepEqual(sim.winner, [0, a.id]);
  assert.deepEqual(evs(sim, E.END), [[E.END, 0, a.id]]);
  // frozen: no movement, no damage, no respawn, no second END
  const x = a.x;
  a.in.f = 127; sim.run(200);
  assert.equal(a.x, x);
  assert.equal(b.alive, false, 'no respawn after the end');
  a.prot = 0; hurt(sim, a, 1000, b);
  assert.equal(a.alive, true);
  assert.equal(evs(sim, E.END).length, 1);
  // default limits come from the mode when the config leaves them out
  // (the actual numbers are tuning; only their presence is pinned here)
  for (const mode of [M.DM, M.TDM, M.INSTA, M.KOTH, M.PARTY]) {
    const d = new Sim({ map: arena(), mode });
    assert.ok(d.scoreLimit >= 10 && d.scoreLimit <= 100, `${MODES[mode]}: default score limit ${d.scoreLimit}`);
    assert.ok(d.timeLimit >= 120 && d.timeLimit <= 900, `${MODES[mode]}: default time limit ${d.timeLimit}`);
    assert.equal(d.time, d.timeLimit);
  }
  assert.ok(new Sim({ map: arena(), mode: M.GG }).timeLimit > 0);
  assert.equal(new Sim({ map: arena(), mode: M.SAND }).timeLimit, 0, 'sandbox never ends');
  assert.equal(new Sim({ map: arena(), mode: M.SURV }).timeLimit, 0, 'survival ends when the lives run out');
  assert.equal(new Sim({ map: arena(), mode: M.DM, time: 77, score: 5 }).timeLimit, 77);
  assert.equal(new Sim({ map: arena(), mode: M.DM, time: 77, score: 5 }).scoreLimit, 5);
});

test('deathmatch ends at the time limit with the right winner (ties: fewer deaths)', () => {
  const end = (setup) => {
    const sim = mk({ time: 5 }), a = sim.add('A'), b = sim.add('B', 5), c = sim.add('C', 10);
    sim.go();
    setup(a, b, c);
    let at = -1;
    sim.run(60 * 6, () => { if (at < 0 && sim.phase === PHASE.END) at = sim.tick; });
    return { sim, a, b, c, at };
  };
  let r = end((a, b, c) => { a.score = 2; b.score = 5; c.score = 4; });
  near(r.at * DT, 3 + 5, 0.1, 'warm-up + 5 s of play');
  assert.deepEqual(r.sim.winner, [0, r.b.id]);
  assert.equal(r.sim.time, 0);
  r = end((a, b, c) => { a.score = 5; b.score = 5; c.score = 5; a.deaths = 4; b.deaths = 6; c.deaths = 2; });
  assert.deepEqual(r.sim.winner, [0, r.c.id], 'tie on score: fewest deaths wins');
  // "last minute" announcement
  const lm = mk({ time: 62 }); lm.add('A'); lm.go(false);
  lm.run(60 * 3);
  assert.equal(evs(lm, E.SAY).filter((e) => e[1] === SAY.LAST_MIN).length, 1);
  // time = 0 means no limit
  const inf = mk({ time: 0 }); inf.add('A'); inf.go(false); inf.run(60 * 30);
  assert.equal(inf.phase, PHASE.PLAY);
});

test('team deathmatch: team scores, score limit, time-out and draw', () => {
  const sim = mk({ mode: M.TDM, score: 4 });
  const a = sim.add('A1'), b = sim.add('B1', 10), c = sim.add('A2', 0, 10), d = sim.add('B2', 10, 10);
  sim.go();
  hurt(sim, b, 1000, a); hurt(sim, d, 1000, c);
  assert.deepEqual(sim.ts, [0, 2, 0]);
  sim.run(110);
  for (const p of [a, b, c, d]) p.prot = 0;
  hurt(sim, a, 1000, b);
  assert.deepEqual(sim.ts, [0, 2, 1]);
  hurt(sim, c, 1000, d);
  sim.run(110); for (const p of [a, b, c, d]) p.prot = 0;
  hurt(sim, a, 1000, d); hurt(sim, c, 1000, d);
  sim.run(1);
  assert.deepEqual(sim.ts, [0, 2, 4]);
  assert.equal(sim.phase, PHASE.END);
  assert.deepEqual(sim.winner, [1, 2], 'winner kind 1 = team, team 2');
  assert.equal(d.score, 3, 'individual scores are kept as well');
  // suicides do not change the team score
  const s2 = mk({ mode: M.TDM, time: 4 }), e = s2.add('E'), f = s2.add('F', 10);
  s2.go();
  hurt(s2, f, 1000, e);
  s2.kill(e, null, -1, 0);
  assert.deepEqual(s2.ts, [0, 1, 0]);
  s2.run(60 * 5);
  assert.deepEqual(s2.winner, [1, 1], 'time-out: the team in front wins');
  const s3 = mk({ mode: M.TDM, time: 2 }); s3.add('G'); s3.add('H', 10); s3.go(); s3.run(60 * 3);
  assert.deepEqual(s3.winner, [1, 0], 'draw');
});

test('gun game: promotion on every kill, demotion on suicide/fall, win after the last weapon', () => {
  const sim = mk({ mode: M.GG }), a = sim.add('A', 0, 0), b = sim.add('B', 10, 0);
  sim.go();
  assert.equal(a.ggl, 0); assert.equal(a.wi, 17);
  a.hp = 60; a.armor = 25;
  hurt(sim, b, 1000, a);
  assert.equal(a.ggl, 1); assert.equal(a.wi, 16); assert.equal(a.own, 1 << 16, 'promoted to the next weapon at once');
  assert.equal(a.hp, 60); assert.equal(a.armor, 25, 'health and armour are kept on promotion');
  assert.deepEqual(evs(sim, E.SAY).filter((e) => e[1] === SAY.GG_LEVEL).pop(), [E.SAY, SAY.GG_LEVEL, a.id, 1]);
  sim.run(110); b.prot = 0;
  assert.equal(b.wi, 17, 'the victim keeps their level');
  hurt(sim, b, 1000, a);
  assert.equal(a.ggl, 2); assert.equal(a.wi, 15);
  // suicide and falling: one level down (never below 0)
  sim.kill(a, null, -1, 0);
  assert.equal(a.ggl, 1);
  sim.run(110);
  assert.equal(a.wi, 16, 'respawns with the demoted weapon');
  place(a, 20, 0, 20);                                                 // away from B (both respawn at the only spawn point)
  a.prot = 0; sim.explode(a.x, a.y + 0.5, a.z, WEAPONS[WI.ROCKET].modes[0], a, WI.ROCKET, 1); a.hp = 1;
  sim.explode(a.x, a.y + 0.5, a.z, WEAPONS[WI.ROCKET].modes[0], a, WI.ROCKET, 1);
  assert.equal(a.alive, false); assert.equal(a.ggl, 0, 'own explosion: demoted again');
  sim.kill(b, null, -1, 0);
  assert.equal(b.ggl, 0, 'not below level 0');
  sim.run(110);
  // ladder: 17, 16, ... 0, then the win
  const order = [];
  for (let k = 0; k < 18; k++) {
    order.push(a.wi);
    assert.equal(sim.phase, PHASE.PLAY);
    b.prot = 0; hurt(sim, b, 1000, a);
    sim.run(110);
  }
  assert.deepEqual(order, [17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0], 'big toys first, the pistol last');
  assert.equal(sim.phase, PHASE.END);
  assert.deepEqual(sim.winner, [0, a.id]);
  // weapon pickups are locked
  const s2 = mk({ mode: M.GG, items: [[PICK, 5, 0, -0.5, 1, 1, 1, 0, 0, PK.WEAPON + 3]] }), c = s2.add('C');
  s2.go(); place(c, 5.5, 0, 0); s2.run(5);
  assert.equal(c.own, 1 << 17);
  // with a short custom list the ladder is as long as the list
  const s3 = mk({ mode: M.GG, cfg: { weapons: WEAPONS.slice(0, 3) } }), d = s3.add('D'), e = s3.add('E', 10);
  s3.go();
  assert.equal(d.wi, 2);
  for (let k = 0; k < 3; k++) { e.prot = 0; hurt(s3, e, 1000, d); s3.run(110); }
  assert.equal(s3.phase, PHASE.END);
});

test('king of the hill: scores only while exactly one player holds the hill', () => {
  const sim = mk({ mode: M.KOTH, score: 8, items: [[HILL, 10, 0, 10, 6, 3, 6, 0, 8, 0]] });
  const a = sim.add('A', 13, 13), b = sim.add('B', -20, -20);
  sim.go();
  assert.equal(sim.w.hills.length, 1);
  sim.run(60 * 3);
  assert.ok(a.score >= 2 && a.score <= 3, `one point per second alone on the hill: ${a.score}`);
  assert.equal(b.score, 0);
  assert.equal(sim.hillOwner, a.id);
  // contested
  place(b, 12, 0, 12);
  const sc = a.score;
  sim.run(60 * 3);
  assert.equal(a.score, sc, 'no points while contested');
  assert.equal(b.score, 0);
  assert.equal(sim.hillOwner, 254);
  // empty
  place(a, -20, 0, 0); place(b, -20, 0, 5);
  sim.run(30);
  assert.equal(sim.hillOwner, 255);
  assert.equal(a.score, sc);
  // kills give no points in this mode, dead players do not hold the hill
  hurt(sim, b, 1000, a);
  assert.equal(a.score, sc);
  place(a, 13, 0, 13); a.respawn = 99; sim.kill(a, null, -1, 0);
  sim.run(90);
  assert.equal(a.score, sc, 'a corpse on the hill scores nothing, and dying costs nothing');
  // jumping above the zone (3 m high) does not count
  a.respawn = 0; sim.run(5); place(a, 13, 0, 13);
  let won = -1;
  sim.run(60 * 10, () => { if (won < 0 && sim.phase === PHASE.END) won = sim.tick; if (a.alive && sim.phase === PHASE.PLAY) { a.x = 13; a.z = 13; } });
  assert.ok(won > 0, 'reaching the score limit ends the match');
  assert.deepEqual(sim.winner, [0, a.id]);
  assert.equal(a.score, 8);
  // maps without a hill get a fallback zone around the first spawn
  const s2 = mk({ mode: M.KOTH }), c = s2.add('C', 0, 0);
  s2.go();
  assert.equal(s2.w.hills.length, 1);
  s2.run(150);
  assert.ok(c.score >= 2);
});

test('king of the hill: the hill moves between zones every 45 s', () => {
  const sim = mk({ mode: M.KOTH, score: 500, items: [[HILL, 10, 0, 10, 6, 3, 6, 0, 8, 0], [HILL, -20, 0, -20, 6, 3, 6, 0, 8, 0]] });
  const a = sim.add('A', 13, 13);
  sim.go();
  sim.run(60 * 44);
  assert.equal(sim.hill, 0);
  const sc = a.score;
  assert.ok(sc >= 42 && sc <= 44);
  sim.run(60 * 2);
  assert.equal(sim.hill, 1);
  assert.deepEqual(evs(sim, E.SAY).filter((e) => e[1] === SAY.HILL_MOVE), [[E.SAY, SAY.HILL_MOVE, 1, 0]]);
  sim.run(60 * 5);
  assert.ok(a.score <= sc + 2, 'the old zone no longer scores');
  place(a, -17, 0, -17); sim.run(60 * 3);
  assert.ok(a.score >= sc + 2, 'the new one does');
});

test('survival: waves spawn, clearing a wave grants a life, the match ends when the lives run out', () => {
  const sim = mk({ mode: M.SURV, items: [[SPAWN, 30, 0, 30, 1, 1, 1, 0, 0, 2], [SPAWN, -30, 0, 30, 1, 1, 1, 0, 0, 2]] });
  const h = sim.add('Hero', 0, 0);
  assert.equal(h.team, 1);
  sim.go();
  assert.equal(sim.lives, 3, '2 + number of humans');
  assert.equal(sim.wave, 0);
  const god = () => { if (h.alive) { h.hp = 100000; } };
  let waveAt = -1;
  sim.run(60 * 5, () => { god(); if (waveAt < 0 && sim.wave === 1) waveAt = sim.tick; });
  assert.ok(waveAt > 0, 'wave 1 started');
  near((waveAt - 181) * DT, 4, 0.2, 'first wave 4 s after the warm-up');
  assert.deepEqual(evs(sim, E.SAY).find((e) => e[1] === SAY.WAVE), [E.SAY, SAY.WAVE, 1, 5], 'wave 1 announces 2 + 2 + 1 enemies');
  // enemies appear one by one, on team 2, at the team-2 spawns, flagged as mobs
  let seen = 0, maxAlive = 0;
  const kills = [];
  let rosterAtClear = -1, leavesAtClear = -1;
  sim.run(60 * 12, () => {
    god();
    if (evs(sim, E.SAY).some((e) => e[1] === SAY.WAVE_CLEAR)) {
      if (rosterAtClear < 0) { rosterAtClear = sim.players.filter((p) => p.mob).length; leavesAtClear = evs(sim, E.LEAVE).length; }
      return;
    }
    const mobs = sim.players.filter((p) => p.mob);
    maxAlive = Math.max(maxAlive, mobs.length);
    for (const m of mobs) {
      if (m.seen) continue;
      m.seen = true; seen++;
      assert.equal(m.team, 2); assert.ok(m.bot); assert.ok(m.name.startsWith('Glitch'));
      const info = evs(sim, E.INFO).filter((e) => e[1] === m.id).pop();
      assert.equal(info[4], m.hue, 'the roster event carries the hue the server uses (late joiners get the same colour)');
      assert.equal(info[2] & 3, 3, 'flagged as bot + mob');
      assert.ok(Math.min(Math.hypot(m.x - 30, m.z - 30), Math.hypot(m.x + 30, m.z - 30)) < 9, `spawned at an enemy spawn point, at most a second's walk ago (${m.x}, ${m.z})`);
    }
    // the hero dispatches each enemy two seconds after it appeared
    for (const m of mobs) { m.age = (m.age || 0) + 1; if (m.alive && m.age === 120) { kills.push(m.id); hurt(sim, m, 1000, h); } }
  });
  assert.equal(seen, 5, 'exactly the announced number of enemies');
  assert.equal(kills.length, 5);
  assert.ok(maxAlive >= 2 && maxAlive <= 5, `several enemies at once: ${maxAlive}`);
  assert.equal(rosterAtClear, 0, 'dead enemies are removed from the roster');
  assert.equal(leavesAtClear, 5);
  assert.deepEqual(evs(sim, E.SAY).find((e) => e[1] === SAY.WAVE_CLEAR), [E.SAY, SAY.WAVE_CLEAR, 1, 4]);
  assert.equal(sim.lives, 4, 'clearing a wave grants a life');
  assert.equal(h.score, 5 * 2, 'each wave-1 kill is worth 1 + wave');
  // next wave follows after 5 s and is bigger
  sim.run(60 * 6, god);
  assert.equal(sim.wave, 2);
  assert.deepEqual(evs(sim, E.SAY).filter((e) => e[1] === SAY.WAVE)[1], [E.SAY, SAY.WAVE, 2, 7]);
  // every death costs a life; with none left the hero stays dead and the match ends with kind 2 = wave reached
  for (const m of sim.players.filter((p) => p.mob)) m.bot.skill = 0;
  let deaths = 0;
  sim.run(60 * 30, () => {
    if (sim.phase !== PHASE.PLAY) return;
    for (const m of sim.players) if (m.mob && m.alive) { m.x = 35; m.z = -35; m.vx = m.vz = 0; }   // keep the mobs busy elsewhere
    if (h.alive && h.prot <= 0) { deaths++; sim.kill(h, null, -1, 0); }
  });
  assert.equal(deaths, 4, 'four lives, four deaths');
  assert.equal(sim.lives, 0);
  assert.equal(h.alive, false);
  assert.equal(sim.phase, PHASE.END);
  assert.deepEqual(sim.winner, [2, 2]);
  assert.deepEqual(evs(sim, E.END), [[E.END, 2, 2]]);
});

test('survival: humans share a team (no friendly fire) and balanceBots leaves the mode alone', () => {
  const sim = mk({ mode: M.SURV, cfg: { bots: 6 } }), a = sim.add('A'), b = sim.add('B', 5);
  sim.balanceBots();
  assert.equal(sim.players.length, 2, 'no filler bots in survival');
  sim.go();
  assert.equal(sim.lives, 4);
  assert.equal(a.team, 1); assert.equal(b.team, 1);
  arm(sim, a, WI.SNIPER); aimAt(a, 5, 0.9, 0); sim.run(1); pull(sim, a);
  assert.equal(b.hp, 100);
});

test('party mode rotates random modifiers; the chaos modifier does the same in any mode', () => {
  const sim = mk({ mode: M.PARTY, mods: MOD.MOON | MOD.FAST }), a = sim.add('A');
  assert.equal(sim.mods, 0, 'party mode ignores configured modifiers and picks its own');
  sim.go();
  const changes = [];
  sim.run(60 * 130, () => { for (const e of sim.ev) if (e[0] === E.SAY && e[1] === SAY.MODS) changes.push([sim.tick, e[2] | (e[3] << 8)]); sim.ev.length = 0; assert.equal(sim.mods & MOD.CHAOS, 0); assert.deepEqual(sim.ph, physFor(sim.mods)); });
  assert.equal(changes.length, 4, 'first rotation after 6 s, then every 40 s');
  near((changes[0][0] - 185) * DT, 6, 0.2, 'first rotation');
  near((changes[1][0] - changes[0][0]) * DT, 40, 0.1, 'rotation period');
  for (const [, m] of changes) {
    assert.ok(m > 0 && m < 512, `modifier set ${m}`);
    const n = m.toString(2).replace(/0/g, '').length;
    assert.ok(n >= 1 && n <= 2, 'one or two modifiers at a time');
    assert.equal(sanitizeMods(m), m);
  }
  assert.ok(new Set(changes.map((c) => c[1])).size >= 2, 'the set changes');
  assert.equal(a.alive, true);
  // chaos in deathmatch: three modifiers (fewer if contradictory), every 20 s
  const c = mk({ mode: M.DM, mods: MOD.CHAOS | MOD.MOON }); c.add('B');
  assert.equal(c.baseMods, MOD.CHAOS, 'chaos stands alone');
  c.go(false);
  const ch = [];
  c.run(60 * 50, () => { for (const e of c.ev) if (e[0] === E.SAY && e[1] === SAY.MODS) ch.push(e[2] | (e[3] << 8)); c.ev.length = 0; });
  assert.equal(ch.length, 3);
  for (const m of ch) { const n = m.toString(2).replace(/0/g, '').length; assert.ok(n >= 1 && n <= 3 && m < 512); }
  // a rotation that brings "rockets" or "random weapons" re-arms living players and keeps their health
  const r = mk({ mode: M.PARTY }), p = r.add('P'); r.go();
  p.hp = 37; p.armor = 12;
  r.setMods(MOD.ROCKETS);
  assert.equal(p.own, 1 << WI.ROCKET); assert.equal(p.hp, 37); assert.equal(p.armor, 12);
  r.setMods(MOD.MOON | MOD.MINI);
  assert.equal(r.ph.g, PH.grav * 0.32); assert.equal(r.ph.scale, 0.6);
});

test('sanitizeMods rules', () => {
  assert.equal(sanitizeMods(0), 0);
  for (let i = 0; i < 10; i++) assert.equal(sanitizeMods(1 << i), 1 << i, 'single modifiers pass');
  assert.equal(sanitizeMods(MOD.CHAOS | MOD.MOON | MOD.FAST), MOD.CHAOS, 'chaos picks its own set');
  assert.equal(sanitizeMods(MOD.ROCKETS | MOD.RANDWEP), MOD.ROCKETS, 'rockets beat random weapons');
  assert.equal(sanitizeMods(MOD.FAST | MOD.MOON | MOD.HIJUMP), MOD.FAST | MOD.MOON, 'fast + moon + high jump would leave the map');
  assert.equal(sanitizeMods(MOD.MOON | MOD.HIJUMP), MOD.MOON | MOD.HIJUMP);
  assert.equal(sanitizeMods(1024), 0, 'unknown bits are dropped');
  assert.equal(sanitizeMods(0xffff), MOD.CHAOS);
  assert.equal(sanitizeMods(-1), MOD.CHAOS);
  assert.equal(sanitizeMods(511), MOD.MOON | MOD.BIGHEAD | MOD.FAST | MOD.BOUNCY, 'at most four at once (lowest bits win after the conflict rules)');
  for (let m = 0; m < 1024; m++) {
    const s = sanitizeMods(m);
    assert.equal(sanitizeMods(s), s, 'idempotent');
    assert.equal(s & ~m, 0, 'never adds a modifier');
    assert.ok(s.toString(2).replace(/0/g, '').length <= 4);
    assert.ok(!((s & MOD.ROCKETS) && (s & MOD.RANDWEP)));
    assert.ok(!((s & MOD.FAST) && (s & MOD.MOON) && (s & MOD.HIJUMP)));
    if (s & MOD.CHAOS) assert.equal(s, MOD.CHAOS);
  }
  assert.equal(MODES.length, 8);
  assert.equal(new Sim({ map: arena(), mode: 99 }).mode, 7, 'mode index is clamped');
  assert.equal(new Sim({ map: arena(), mode: -3 }).mode, 0);
  assert.equal(new Sim({ map: arena(), mode: M.DM, mods: MOD.ROCKETS | MOD.RANDWEP | 4096 }).mods, MOD.ROCKETS);
});

test('modifier: big heads enlarge the head hitbox', () => {
  const shot = (mods, y) => {
    const sim = mk({ mods }), a = sim.add('A', 0, 0), b = sim.add('B', 20, 0);
    sim.go(); arm(sim, a, WI.SNIPER); b.hp = 500;
    aimAt(a, 20, y, 0); sim.run(1); pull(sim, a);
    const h = evs(sim, E.HIT).pop();
    return h ? (h[4] & 1 ? 'head' : 'body') : 'miss';
  };
  assert.equal(shot(0, 2.1), 'miss', 'normal: 2.1 m is above the head (1.9 m)');
  assert.equal(shot(MOD.BIGHEAD, 2.1), 'head', 'big head: the head reaches up to 2.3 m');
  assert.equal(shot(MOD.BIGHEAD, 2.45), 'miss');
  assert.equal(shot(0, 1.2), 'body', 'normal: 1.2 m is the chest');
  assert.equal(shot(MOD.BIGHEAD, 1.2), 'head', 'big head: the head starts lower');
  assert.equal(shot(MOD.BIGHEAD, 0.6), 'body');
  // wider too: a shot 0.6 m beside the centre line
  const side = (mods) => {
    const sim = mk({ mods }), a = sim.add('A', 0, 0), b = sim.add('B', 20, 0.6);
    sim.go(); arm(sim, a, WI.SNIPER); aimAt(a, 20, 1.6, 0); sim.run(1); pull(sim, a);
    return b.hp;
  };
  assert.equal(side(0), 100); assert.ok(side(MOD.BIGHEAD) < 100);
});

test('modifier: big boom scales the blast radius, mini shrinks hitboxes and eye height', () => {
  const m = WEAPONS[WI.ROCKET].modes[0];
  const blast = (mods) => {
    const sim = mk({ mods }), a = sim.add('A', 0, 0), b = sim.add('B', 26, 0);
    sim.go(); arm(sim, a, WI.ROCKET);
    aimAt(a, 20, 0, 0); sim.run(1); pull(sim, a);                       // rocket into the floor 6 m short of B
    sim.run(60);
    return { hp: b.hp, boom: evs(sim, E.BOOM)[0] };
  };
  const normal = blast(0), big = blast(MOD.BIGBOOM);
  near(normal.boom[4], m.rad, 1e-9, 'normal radius');
  near(big.boom[4], m.rad * 1.8, 1e-9, 'big boom radius');
  assert.equal(normal.hp, 100, '6 m from a 4.2 m blast: safe');
  assert.ok(big.hp < 100, '6 m from a 7.6 m blast: hurt');
  // mini: 60 % scale
  const sim = mk({ mods: MOD.MINI }), a = sim.add('A', 0, 0), b = sim.add('B', 20, 0);
  sim.go();
  near(sim.eyeY(a), PH.eye * 0.6, 1e-9, 'eye height');
  arm(sim, a, WI.SNIPER);
  a.in.yaw = 0; a.in.pitch = Math.atan2(1.5 - sim.eyeY(a), 20); sim.run(1); pull(sim, a);
  assert.equal(b.hp, 100, 'a shot at 1.5 m passes over a mini player (1.18 m tall)');
  sim.run(80); a.in.pitch = Math.atan2(0.5 - sim.eyeY(a), 20); sim.run(1); pull(sim, a);
  assert.ok(b.hp < 100);
});

test('modifier: moon gravity also applies to grenades; fast and high jump reach the players', () => {
  const lob = (mods) => {
    const sim = mk({ mods }), a = sim.add('A', -30, 0);
    sim.go(); arm(sim, a, WI.NADE); a.in.pitch = 0.5; sim.run(1); pull(sim, a);
    let top = 0;
    sim.run(100, () => { if (sim.proj[0]) top = Math.max(top, sim.proj[0].y); });
    return top;
  };
  assert.ok(lob(MOD.MOON) > lob(0) * 1.5, 'grenades fly higher on the moon');
  const sim = mk({ mods: MOD.FAST | MOD.HIJUMP }), a = sim.add('A', -30, 0);
  sim.go();
  a.in.f = 127; sim.run(60);
  near(Math.hypot(a.vx, a.vz), PH.speed * 1.8, 0.1, 'fast');
  a.in.f = 0; sim.run(30);
  let top = 0;
  a.in.b = B.JUMP; sim.run(1); a.in.b = 0; sim.run(120, () => { top = Math.max(top, a.y); });
  assert.ok(top > 4, `high jump apex ${top}`);
});

test('medals: double kill, streak, revenge, long shot', () => {
  const sim = mk(), a = sim.add('A', 0, 0), b = sim.add('B', 10, 0), c = sim.add('C', 0, 10);
  sim.go();
  hurt(sim, b, 1000, a);
  hurt(sim, c, 1000, a);
  let k = evs(sim, E.KILL);
  assert.ok(k[0][4] & MEDAL.FIRST); assert.equal(k[1][4] & MEDAL.FIRST, 0, 'only one first blood');
  assert.ok(k[1][4] & MEDAL.DOUBLE, 'two kills within 3.2 s');
  sim.run(110); b.prot = 0;
  hurt(sim, b, 1000, a);
  k = evs(sim, E.KILL);
  assert.ok(k[2][4] & MEDAL.STREAK3, 'three kills without dying');
  assert.equal(b.nemesis, a.id);
  sim.run(110); a.prot = 0;
  hurt(sim, a, 1000, b);
  k = evs(sim, E.KILL);
  assert.ok(k[3][4] & MEDAL.REVENGE, 'killing your nemesis');
  assert.ok(k[3][4] & MEDAL.ENDER, 'ending a streak of 3+');
  assert.equal(a.streak, 0);
  // long shot: more than 40 m
  const s2 = mk(), d = s2.add('D', -35, 0), e = s2.add('E', 35, 0);
  s2.go(); arm(s2, d, WI.SNIPER); e.hp = 50; aimAt(d, 35, 0.9, 0); s2.run(1); pull(s2, d);
  assert.equal(e.alive, false);
  assert.ok(evs(s2, E.KILL)[0][4] & MEDAL.LONG);
});

test('doors in a Sim open for players and close behind them', () => {
  const sim = mk({ items: [[BOX, 10, 0, -40, 1, 4, 38, 0, 0, 0], [T.DOOR, 10, 0, -2, 1, 3, 4, 0, 0, 0], [BOX, 10, 0, 2, 1, 4, 38, 0, 0, 0], [BOX, 10, 3, -2, 1, 1, 4, 0, 0, 0]] });
  const a = sim.add('A', 0, 0), b = sim.add('B', 20, 0);
  sim.go();
  arm(sim, a, WI.SNIPER); aimAt(a, 20, 0.9, 0); sim.run(1); pull(sim, a);
  assert.equal(b.hp, 100, 'closed door stops the bullet');
  a.in.f = 127; a.in.pitch = 0;
  sim.run(170);
  a.in.f = 0;
  assert.ok(a.x > 12, `walked through the door: x=${a.x.toFixed(1)}`);
  place(a, 30, 0, 20); place(b, 30, 0, 25);
  sim.run(60);
  assert.equal(sim.w.doors[0].open, 0, 'closed again');
});

test('simulation is deterministic: same config and inputs give identical event streams', () => {
  const runOnce = () => {
    const sim = new Sim({ map: builtinMap(0), mode: M.DM, mods: 0, bots: 6, seed: 77, time: 0, score: 999 });
    sim.balanceBots();
    const out = [];
    for (let i = 0; i < 1500; i++) { sim.step(); out.push(JSON.stringify(sim.ev)); sim.ev.length = 0; }
    return out.join('\n') + sim.players.map((p) => [p.x, p.y, p.z, p.hp, p.score]).join(';');
  };
  const a = runOnce(), b = runOnce();
  assert.ok(a.length > 5000);
  assert.equal(a === b, true, 'two runs with the same seed are identical');
});
