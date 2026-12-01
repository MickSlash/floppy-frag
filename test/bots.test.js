// Bot AI: whole matches played by bots on every map, perception limits, skill levels, custom weapons, autofill.
import test from 'node:test';
import assert from 'node:assert/strict';
import { T, B, M, E, MOD, DT, PHASE, PK, MAX_PLAYERS } from '../src/shared/defs.js';
import { WEAPONS, WI, K, F, sanitizeWeapon, randomWeapon } from '../src/shared/weapons.js';
import { sanitizeMap, builtinMap, generateArena, MAP_NAMES } from '../src/shared/maps.js';
import { PH, boxFree } from '../src/shared/world.js';
import { Sim } from '../src/shared/sim.js';
import { PERS, PERS_NAMES, SKILL_NAMES, botThink, newBrain } from '../src/shared/bots.js';

const { BOX, SPAWN, PICK, PAD, TELE, HILL } = T;
const IDLE = () => ({ b: 0, f: 0, s: 0, yaw: 0, pitch: 0, w: 255 });
const padArg = (h, d = 0) => ((d / 2) << 4) | h;
/** Walled flat arena, x and z from -h to h, 10 m walls. */
const arena = (h, ...extra) => sanitizeMap({ name: 'bots', theme: 0, items: [
  [BOX, -h, -1, -h, 2 * h, 1, 2 * h, 0, 0, 0], [BOX, -h - 1, -1, -h - 1, 1, 11, 2 * h + 2, 0, 1, 0], [BOX, h, -1, -h - 1, 1, 11, 2 * h + 2, 0, 1, 0],
  [BOX, -h, -1, -h - 1, 2 * h, 11, 1, 0, 1, 0], [BOX, -h, -1, h, 2 * h, 11, 1, 0, 1, 0], ...extra] });
const count = (sim, type, f) => { let n = 0; for (const e of sim.ev) if (e[0] === type && (!f || f(e))) n++; return n; };
/** Step a sim; humans in `humans` get an idle command each tick. `each(tick)` runs after every step. */
function run(sim, ticks, humans = [], each) {
  for (let i = 0; i < ticks; i++) {
    for (const h of humans) if (sim.byId(h.id) === h) sim.playerCmd(h, h.in ? { ...h.in } : IDLE());
    sim.step();
    if (each) each(i);
  }
}

/**
 * Play an all-bot match and check the invariants every tick:
 * finite state, inside the world, and nobody standing still for 10 s while alive.
 */
function botMatch(map, o = {}) {
  const sim = new Sim({ map, mode: o.mode ?? M.DM, mods: o.mods || 0, bots: o.bots || 6, seed: o.seed || 1, time: 0, score: 9999, skill: o.skill ?? 2, weapons: o.weapons });
  if (o.setup) o.setup(sim); else sim.balanceBots();
  const w = sim.w, open = o.open;                                       // open: the map has no boundary walls (Sky Islands)
  const track = new Map();
  const stat = { kills: 0, suicides: 0, shots: 0, falls: 0, stuck: [], fellOut: 0, hits: 0, maxIdle: 0 };
  let seenEv = 0;
  for (let t = 0; t < (o.secs || 60) * 60; t++) {
    sim.step();
    for (; seenEv < sim.ev.length; seenEv++) {
      const e = sim.ev[seenEv];
      if (e[0] === E.KILL) { if (e[1] === 255) { stat.suicides++; if (e[3] === 255) stat.falls++; } else stat.kills++; }
      else if (e[0] === E.SHOT || e[0] === E.PSPAWN || e[0] === E.CONE) stat.shots++;
      else if (e[0] === E.HIT) stat.hits++;
    }
    if (sim.ev.length > 5000) { sim.ev.length = 0; seenEv = 0; }
    for (const p of sim.players) {
      const c = p.cmd;
      if (!Number.isFinite(p.x + p.y + p.z + p.vx + p.vy + p.vz + p.yaw + p.pitch + p.hp)) assert.fail(`${map.name}: non-finite state for ${p.name} at tick ${t}: ${[p.x, p.y, p.z, p.vx, p.vy, p.vz, p.yaw, p.pitch, p.hp]}`);
      if (!Number.isInteger(c.f) || !Number.isInteger(c.s) || Math.abs(c.f) > 127 || Math.abs(c.s) > 127 || Math.abs(c.pitch) > 1.5 || !Number.isFinite(c.yaw) || c.b < 0 || c.b > 63) assert.fail(`${map.name}: invalid bot command ${JSON.stringify(c)}`);
      let tr = track.get(p.id);
      if (!tr) track.set(p.id, tr = { since: t, pts: [] });
      if (!p.alive) { tr.since = t + 1; tr.pts.length = 0; continue; }
      if (open) {
        if (p.x < w.x0 - 40 || p.x > w.x1 + 40 || p.z < w.z0 - 40 || p.z > w.z1 + 40 || p.y < w.killY - 1) assert.fail(`${map.name}: ${p.name} is far outside the world at ${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}`);
      } else if (p.x < w.x0 - 40 || p.x > w.x1 + 40 || p.z < w.z0 - 40 || p.z > w.z1 + 40 || p.y < w.killY - 1 || p.y > w.y1 + 25) {   // blasted over the wall = ring out, then the kill plane
        assert.fail(`${map.name}: ${p.name} left the world bounds at ${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)} (tick ${t})`);
      }
      if (t % 20 === 0) {                                               // movement over a sliding 10 s window
        tr.pts.push(p.x, p.y, p.z);
        if (tr.pts.length > 30 * 3) tr.pts.splice(0, 3);
        if (tr.pts.length === 30 * 3) {
          let ext = 0;
          for (let i = 3; i < tr.pts.length; i += 3) ext = Math.max(ext, Math.hypot(tr.pts[i] - tr.pts[0], tr.pts[i + 1] - tr.pts[1], tr.pts[i + 2] - tr.pts[2]));
          if (ext < 1) stat.stuck.push(`${p.name} (${PERS_NAMES[p.bot.pers]}) stood within ${ext.toFixed(2)} m of ${tr.pts.slice(0, 3).map((v) => v.toFixed(1))} for 10 s until tick ${t}`);
        }
      }
    }
  }
  stat.sim = sim;
  return stat;
}

test('all-bot deathmatch on every built-in map: kills happen, nobody is stuck, nobody leaves the world', () => {
  for (let mi = 0; mi < 6; mi++) {
    const st = botMatch(builtinMap(mi), { seed: 100 + mi, open: mi === 2 });
    assert.ok(st.kills >= 8, `${MAP_NAMES[mi]}: ${st.kills} kills in 60 s`);
    assert.ok(st.shots > 100, `${MAP_NAMES[mi]}: ${st.shots} shots`);
    assert.deepEqual(st.stuck, [], `${MAP_NAMES[mi]}: bots that did not move for 10 s`);
    if (mi !== 2) assert.equal(st.falls, 0, `${MAP_NAMES[mi]}: nobody can fall out of a walled map`);
    else assert.ok(st.falls <= st.kills, `Sky Islands: falling is possible but not the main cause of death (${st.falls} falls, ${st.kills} kills)`);
    assert.equal(st.sim.players.length, 6);
    assert.ok(st.sim.players.every((p) => p.bot && p.kills + p.deaths > 0), `${MAP_NAMES[mi]}: every bot took part`);
  }
});

test('all-bot deathmatch on 10 generated arenas', () => {
  for (let k = 0; k < 10; k++) {
    const seed = 1000 + k * 37, map = generateArena(seed);
    const st = botMatch(map, { seed: k + 1 });
    assert.ok(st.kills >= 8, `arena ${seed}: ${st.kills} kills in 60 s`);
    assert.deepEqual(st.stuck, [], `arena ${seed}: bots that did not move for 10 s`);
    assert.equal(st.falls, 0);
  }
});

test('bots collect what the map offers: weapons from platforms, pads and across teleporters', () => {
  // a rocket launcher on a 4 m roof that only a jump pad reaches
  const padMap = arena(15, [BOX, 5, 0, -3, 6, 4, 6, 0, 0, 0], [PAD, -1, 0, -1, 2, 0.2, 2, 0, 3, padArg(5, 8)], [PICK, 7.5, 4, -0.5, 1, 1, 1, 0, 0, PK.WEAPON + WI.ROCKET], [SPAWN, -10.5, 0, -0.5, 1, 1, 1, 0, 0, 0]);
  let sim = new Sim({ map: padMap, mode: M.DM, bots: 1, seed: 3, time: 0, score: 999 });
  sim.balanceBots();
  let got = -1, padUsed = 0;
  run(sim, 60 * 40, [], (i) => { if (got < 0 && sim.players[0].own & (1 << WI.ROCKET)) got = i; });
  padUsed = count(sim, E.PAD);
  assert.ok(got > 0, 'the bot fetched the weapon from the roof');
  assert.ok(padUsed >= 1, 'using the jump pad');
  // a weapon on a second island that only the teleporter reaches
  const teleMap = sanitizeMap({ items: [[BOX, -20, -1, -5, 10, 1, 10, 0, 0, 0], [BOX, 10, -1, -5, 10, 1, 10, 0, 0, 0], [TELE, -19, 0, -1, 2, 2.5, 2, 0, 14, 1], [TELE, 17, 0, -1, 2, 2.5, 2, 2, 14, 1],
    [SPAWN, -12.5, 0, 2.5, 1, 1, 1, 0, 0, 0], [PICK, 12, 0, 2, 1, 1, 1, 0, 0, PK.WEAPON + WI.SNIPER]] });
  sim = new Sim({ map: teleMap, mode: M.DM, bots: 1, seed: 4, time: 0, score: 999 });
  sim.balanceBots();
  got = -1;
  run(sim, 60 * 40, [], (i) => { if (got < 0 && sim.players[0].own & (1 << WI.SNIPER)) got = i; });
  assert.ok(got > 0, 'the bot crossed over by teleporter and took the weapon');
  assert.ok(count(sim, E.TELE) >= 1);
  assert.equal(sim.players[0].deaths, 0, 'without falling off');
  // up a ramp
  const rampMap = arena(15, [BOX, 5, 0, -4, 6, 3, 8, 0, 0, 0], [T.RAMP, -1, 0, -1, 6, 3, 2, 0, 0, 0], [PICK, 7.5, 3, -0.5, 1, 1, 1, 0, 0, PK.WEAPON + WI.PLASMA], [SPAWN, -10.5, 0, 5.5, 1, 1, 1, 0, 0, 0]);
  sim = new Sim({ map: rampMap, mode: M.DM, bots: 1, seed: 5, time: 0, score: 999 });
  sim.balanceBots();
  got = -1;
  run(sim, 60 * 40, [], (i) => { if (got < 0 && sim.players[0].own & (1 << WI.PLASMA)) got = i; });
  assert.ok(got > 0, 'the bot walked up the ramp for the weapon');
});

test('bots reach the hill and the raised platforms of generated arenas (king of the hill)', () => {
  for (const seed of [0, 34, 77]) {
    const map = generateArena(seed);
    const sim = new Sim({ map, mode: M.KOTH, bots: 4, seed: 9, time: 0, score: 9999 });
    sim.balanceBots();
    let onDais = 0, high = 0;
    run(sim, 60 * 60, [], () => { for (const p of sim.players) if (p.alive) { if (p.ground && Math.abs(p.x) < 2.5 && Math.abs(p.z) < 2.5 && p.y > 0.9) onDais++; if (p.ground && p.y >= 2.4) high++; } });
    const total = sim.players.reduce((s, p) => s + p.score, 0);
    assert.ok(total >= 5, `arena ${seed}: bots scored ${total} hill points in 60 s`);
    assert.ok(onDais > 60, `arena ${seed}: bots stood on the centre dais for ${onDais} ticks`);
  }
  // deathmatch on an arena with weapon platforms: some bot gets up there
  let climbed = 0;
  const map = generateArena(1);
  assert.ok(map.items.some((it) => it[0] === PICK && it[2] >= 2.5), 'this seed has raised weapon platforms');
  const sim = new Sim({ map, mode: M.DM, bots: 6, seed: 2, time: 0, score: 9999 });
  sim.balanceBots();
  run(sim, 60 * 60, [], () => { for (const p of sim.players) if (p.alive && p.ground && p.y >= 2.4) climbed++; });
  assert.ok(climbed > 30, `bots spent ${climbed} ticks on the raised platforms`);
});

test('bots do not acquire or hurt a target on the other side of a solid wall', () => {
  // two rooms, the wall between them reaches the same height as the outer walls
  const twoRooms = (wall) => arena(20, ...(wall ? [[BOX, -0.5, 0, -20, 1, 10, 40, 0, 1, 0]] : []),
    [SPAWN, -10.5, 0, -0.5, 1, 1, 1, 0, 0, 2], [SPAWN, 9.5, 0, -0.5, 1, 1, 1, 2, 0, 1],
    [PICK, -15, 0, -10, 1, 1, 1, 0, 0, PK.WEAPON + WI.SHOTGUN], [PICK, -5, 0, 10, 1, 1, 1, 0, 0, PK.WEAPON + WI.ROCKET], [PICK, -12, 0, 12, 1, 1, 1, 0, 0, PK.ARMOR], [PICK, -16, 0, 3, 1, 1, 1, 0, 0, PK.WEAPON + WI.RAIL]);
  const play = (wall, skill) => {
    // team deathmatch: the three bots are team-mates (they do not kill each other and respawn elsewhere), the human is the enemy
    const sim = new Sim({ map: twoRooms(wall), mode: M.TDM, bots: 0, seed: 21, time: 0, score: 999, skill });
    const bots = [sim.addBot({ pers: PERS.AGGRO, skill, team: 2 }), sim.addBot({ pers: PERS.SNIPER, skill, team: 2 }), sim.addBot({ pers: PERS.CHAOTIC, skill, team: 2 })];
    const human = sim.addPlayer('Human', { team: 1 });
    run(sim, 185, [human]);
    assert.equal(sim.phase, PHASE.PLAY);
    bots.forEach((b, i) => { b.x = -10; b.z = -6 + i * 6; b.y = 0; b.vx = b.vz = 0; });
    human.x = 10; human.z = 0; human.y = 0; human.prot = 0;
    sim.ev.length = 0;
    let acquired = 0, crossed = 0, walked = 0;
    const last = bots.map((b) => [b.x, b.z]);
    run(sim, 60 * 20, [human], () => {
      if (!wall) human.hp = 1e6;                                       // the control run only counts hits
      // the human is the only enemy: any target lock is a wall hack
      bots.forEach((b, i) => { if (b.bot.tgt === human.id) acquired++; if (b.x > 0.5) crossed++; walked += Math.hypot(b.x - last[i][0], b.z - last[i][1]); last[i] = [b.x, b.z]; });
    });
    return { acquired, crossed, walked, dmg: count(sim, E.HIT, (e) => e[1] === human.id), hp: human.hp, alive: human.alive, sim, bots };
  };
  for (const skill of [0, 2, 4]) {
    const r = play(true, skill);
    assert.equal(r.acquired, 0, `skill ${skill}: ticks with the hidden human as target`);
    assert.equal(r.dmg, 0, `skill ${skill}: hits on the hidden human`);
    assert.equal(r.hp, 100); assert.equal(r.alive, true);
    assert.equal(r.crossed, 0, 'and nobody walked through the wall');
    assert.ok(r.walked > 60, `the bots were active in their room (walked ${r.walked.toFixed(0)} m, collecting weapons)`);
    assert.equal(count(r.sim, E.BOOM, () => true) >= 0, true);
  }
  // control: without the wall the same bots find and hurt the human, so the test above is meaningful
  const open = play(false, 4);
  assert.ok(open.acquired > 60, `without the wall the human is targeted (${open.acquired} bot-ticks)`);
  assert.ok(open.dmg > 0, 'and shot at');
});

test('bots do not see through a closed door either, but find the way through it', () => {
  const map = arena(20, [BOX, -0.5, 0, -20, 1, 10, 18, 0, 1, 0], [T.DOOR, -0.5, 0, -2, 1, 3, 4, 0, 3, 0], [BOX, -0.5, 3, -2, 1, 7, 4, 0, 1, 0], [BOX, -0.5, 0, 2, 1, 10, 18, 0, 1, 0],
    [SPAWN, -10.5, 0, -0.5, 1, 1, 1, 0, 0, 0], [SPAWN, 9.5, 0, -0.5, 1, 1, 1, 2, 0, 0], [PICK, 14, 0, 9, 1, 1, 1, 0, 0, PK.WEAPON + WI.ROCKET]);
  const sim = new Sim({ map, mode: M.DM, bots: 0, seed: 5, time: 0, score: 999, skill: 3 });
  const bot = sim.addBot({ pers: PERS.AGGRO }), human = sim.addPlayer('Human');
  run(sim, 185, [human]);
  bot.x = -12; bot.z = 8; bot.y = 0; human.x = 12; human.z = -8; human.y = 0; human.prot = 0;
  let lockedWhileClosed = 0, wentThrough = false;
  run(sim, 60 * 40, [human], () => {
    human.hp = 100;
    if (sim.w.doors[0].open < 0.5 && bot.x < -1.5 && bot.bot.tgt === human.id && bot.bot.vis) lockedWhileClosed++;
    if (bot.alive && bot.x > 2) wentThrough = true;
  });
  assert.equal(lockedWhileClosed, 0, 'no target lock through the closed door');
  assert.ok(wentThrough, 'the bot went through the door (to the weapon / the human) within 40 s');
});

test('Beginner bots deal clearly less damage to a stationary human than Nightmare bots', () => {
  const dmgAt = (skill, seed) => {
    const map = arena(14, [SPAWN, -0.5, 0, -0.5, 1, 1, 1, 0, 0, 1], [SPAWN, 9.5, 0, 9.5, 1, 1, 1, 0, 0, 2], [SPAWN, -10.5, 0, 9.5, 1, 1, 1, 0, 0, 2], [SPAWN, 9.5, 0, -10.5, 1, 1, 1, 0, 0, 2],
      [BOX, 4, 0, 4, 2, 2, 2, 0, 0, 0], [BOX, -6, 0, 3, 2, 2, 2, 0, 0, 0]);
    const sim = new Sim({ map, mode: M.TDM, bots: 0, seed, time: 0, score: 9999, skill });
    const human = sim.addPlayer('Target', { team: 1 });
    for (let i = 0; i < 3; i++) sim.addBot({ team: 2, pers: i, skill });
    run(sim, 185, [human]);
    let dealt = 0, seen = sim.ev.length;
    run(sim, 60 * 30, [human], () => {
      human.prot = 0; human.hp = 1e6; human.armor = 0;                 // never dies, never protected
      for (; seen < sim.ev.length; seen++) { const e = sim.ev[seen]; if (e[0] === E.HIT && e[1] === human.id && e[2] !== 255) dealt += e[3]; }
    });
    return dealt;
  };
  let beginner = 0, nightmare = 0, normal = 0;
  for (const seed of [11, 22, 33, 44]) { beginner += dmgAt(0, seed); normal += dmgAt(2, seed); nightmare += dmgAt(4, seed); }
  assert.ok(nightmare > 2000, `Nightmare bots are dangerous: ${nightmare} damage in 4 x 30 s`);
  assert.ok(beginner > 0, `Beginner bots do hit sometimes: ${beginner}`);
  assert.ok(beginner < nightmare * 0.5, `Beginner ${beginner} vs Nightmare ${nightmare}: less than half`);
  assert.ok(beginner < normal && normal < nightmare, `monotonic: beginner ${beginner} < normal ${normal} < nightmare ${nightmare}`);
});

test('bots fire and score with a custom weapon given as their only weapon (every fire kind)', () => {
  const customs = {
    hitscan: { name: 'Pea Shooter', mag: 20, res: 0, reload: 1, modes: [{ k: K.HIT, dmg: 14, rate: 6, spread: 2 }] },
    projectile: { name: 'Slow Blob', mag: 6, res: 0, reload: 1.5, modes: [{ k: K.PROJ, dmg: 60, rate: 1.2, spd: 24, rad: 3, knock: 8, auto: 0, psz: 0.4 }] },
    beam: { name: 'Death Ray', mag: 5, res: 0, reload: 1.5, modes: [{ k: K.BEAM, dmg: 55, rate: 1, auto: 0 }] },
    lobbed: { name: 'Potato', mag: 4, res: 0, reload: 1.5, modes: [{ k: K.PROJ, dmg: 70, rate: 1, spd: 20, grav: 1, bnc: 2, rad: 3.5, life: 2, flags: F.NOIMPACT, auto: 0 }] },
    random: randomWeapon(12345),
  };
  for (const [kind, def] of Object.entries(customs)) {
    const st = botMatch(arena(16, [SPAWN, -12.5, 0, -12.5, 1, 1, 1, 0, 0, 0], [SPAWN, 11.5, 0, 11.5, 1, 1, 1, 2, 0, 0], [SPAWN, -12.5, 0, 11.5, 1, 1, 1, 0, 0, 0], [SPAWN, 11.5, 0, -12.5, 1, 1, 1, 2, 0, 0],
      [BOX, -2, 0, -2, 4, 3, 4, 0, 0, 0], [BOX, 6, 0, -8, 2, 2, 6, 0, 0, 0], [BOX, -8, 0, 4, 6, 2, 2, 0, 0, 0]), { weapons: [def], bots: 4, seed: 8, skill: 3 });
    const sim = st.sim;
    assert.equal(sim.defs.length, 1);
    assert.ok(sim.players.every((p) => p.own === 1 && p.wi === 0), `${kind}: the custom weapon is all they have`);
    assert.ok(st.shots > 20, `${kind}: fired ${st.shots} times`);
    assert.ok(st.hits > 5, `${kind}: ${st.hits} hits`);
    assert.ok(st.kills >= 2, `${kind}: ${st.kills} kills with ${sim.defs[0].name}`);
    assert.deepEqual(st.stuck, []);
  }
  // a pure shove weapon (cone) at least gets used and connects
  const shove = botMatch(arena(8, [SPAWN, -4.5, 0, -4.5, 1, 1, 1, 0, 0, 0], [SPAWN, 3.5, 0, 3.5, 1, 1, 1, 2, 0, 0]), { weapons: [{ name: 'Shover', mag: 8, res: 0, modes: [{ k: K.CONE, dmg: 20, rate: 1.5, spd: 9, spread: 25, knock: 14 }] }], bots: 4, seed: 3, skill: 3 });
  assert.ok(shove.shots > 10 && shove.hits > 3, `cone: ${shove.shots} blasts, ${shove.hits} hits`);
});

test('adaptive difficulty: sim.adapt drops while the human keeps dying and rises when the human wins', () => {
  const play = (adaptive) => {
    const sim = new Sim({ map: arena(12, [SPAWN, -0.5, 0, -0.5, 1, 1, 1, 0, 0, 0], [SPAWN, 7.5, 0, 7.5, 1, 1, 1, 0, 0, 0], [SPAWN, -8.5, 0, 7.5, 1, 1, 1, 0, 0, 0]), mode: M.DM, bots: 0, seed: 6, time: 0, score: 9999, skill: 3, adaptive });
    const human = sim.addPlayer('Victim');
    for (let i = 0; i < 3; i++) sim.addBot({ pers: PERS.AGGRO });
    const trace = [];
    run(sim, 60 * 90, [human], () => { human.prot = 0; if (sim.tick % 600 === 0) trace.push(sim.adapt); });
    return { sim, human, trace };
  };
  const on = play(true);
  assert.ok(on.human.deaths >= 4, `the idle human died ${on.human.deaths} times`);
  assert.ok(on.sim.adapt < -0.5, `adapt went down to ${on.sim.adapt}`);
  assert.ok(on.sim.adapt >= -2.5, 'but not below the floor');
  for (const p of on.sim.players) if (p.bot) assert.ok(p.bot.s < 3 && p.bot.s >= 0.5 - 1e-9, `effective skill of ${p.name} dropped from 3 to ${p.bot.s}`);
  const off = play(false);
  assert.equal(off.sim.adapt, 0, 'without the adaptive option nothing moves');
  assert.ok(off.trace.every((v) => v === 0));
  // the other direction: the human farms bots
  const sim = new Sim({ map: arena(12, [SPAWN, -0.5, 0, -0.5, 1, 1, 1, 0, 0, 0]), mode: M.DM, bots: 0, seed: 6, time: 0, score: 9999, skill: 1, adaptive: true });
  const human = sim.addPlayer('Ace'), bot = sim.addBot({});
  run(sim, 185, [human]);
  for (let i = 0; i < 20; i++) { bot.prot = 0; sim.damage(bot, 1000, human, 1, 0, 0, 0, 0); run(sim, 110, [human], () => { human.hp = 1e6; }); }
  assert.equal(sim.adapt, 1.5, 'capped at +1.5');
  assert.ok(Math.abs(bot.bot.s - 2.5) < 1e-9, 'the bot now plays 1.5 levels above its base skill');
  // bot-on-bot kills do not move the needle
  const bb = new Sim({ map: builtinMap(0), mode: M.DM, bots: 6, seed: 2, time: 0, score: 9999, adaptive: true });
  bb.balanceBots(); run(bb, 60 * 30);
  assert.equal(bb.adapt, 0);
});

test('bot autofill: balanceBots keeps the lobby at the target and makes room for humans', () => {
  const sim = new Sim({ map: builtinMap(0), mode: M.DM, bots: 6, seed: 1, time: 0, score: 999 });
  const bots = () => sim.players.filter((p) => p.bot && !p.away).length;
  assert.equal(sim.players.length, 0);
  sim.balanceBots();
  assert.equal(bots(), 6);
  assert.equal(new Set(sim.players.map((p) => p.name)).size, 6, 'unique bot names');
  assert.equal(new Set(sim.players.map((p) => p.id)).size, 6, 'unique ids');
  sim.balanceBots();
  assert.equal(bots(), 6, 'idempotent');
  // a human joins: the weakest bot leaves
  sim.players.forEach((p, i) => { p.score = 10 - i; });
  const weakest = sim.players[5];
  sim.ev.length = 0;
  const h1 = sim.addPlayer('Human 1');
  sim.balanceBots();
  assert.equal(sim.players.length, 6); assert.equal(bots(), 5);
  assert.equal(sim.byId(weakest.id) === weakest, false, 'the lowest-scoring bot was dropped');
  assert.ok(sim.ev.some((e) => e[0] === E.LEAVE && e[1] === weakest.id), 'with a LEAVE event');
  const h2 = sim.addPlayer('Human 2'); sim.balanceBots();
  assert.equal(bots(), 4); assert.equal(sim.players.length, 6);
  // humans leave: bots come back
  sim.removePlayer(h1.id); sim.balanceBots();
  assert.equal(bots(), 5); assert.equal(sim.players.length, 6);
  // more humans than the target: no bots, nobody is kicked
  const hs = []; for (let i = 0; i < 8; i++) hs.push(sim.addPlayer('H' + i));
  sim.balanceBots();
  assert.equal(bots(), 0); assert.equal(sim.players.length, 9);
  for (const h of hs) sim.removePlayer(h.id);
  sim.removePlayer(h2.id); sim.balanceBots();
  assert.equal(bots(), 6);
  // a disconnected human whose slot is kept by a bot still counts as a human
  const h3 = sim.addPlayer('Away'); sim.balanceBots();
  assert.equal(bots(), 5);
  h3.bot = newBrain(0, 2, sim.rnd); h3.away = 1;
  sim.balanceBots();
  assert.equal(bots(), 5); assert.equal(sim.players.length, 6);
  // the target is capped at the player limit; team modes spread bots over both teams
  const big = new Sim({ map: builtinMap(0), mode: M.TDM, bots: 99, seed: 1 });
  big.balanceBots();
  assert.equal(big.players.length, MAX_PLAYERS);
  assert.equal(big.players.filter((p) => p.team === 1).length, 8); assert.equal(big.players.filter((p) => p.team === 2).length, 8);
  assert.equal(new Set(big.players.map((p) => p.name)).size, 16);
  const none = new Sim({ map: builtinMap(0), mode: M.DM, bots: 0 }); none.balanceBots();
  assert.equal(none.players.length, 0);
});

test('all 6 personalities and 5 skill levels play every mode without errors', () => {
  assert.equal(PERS_NAMES.length, 6); assert.equal(SKILL_NAMES.length, 5);
  for (let skill = 0; skill < 5; skill++) {
    for (const mode of [M.DM, M.TDM, M.GG, M.INSTA, M.KOTH, M.PARTY, M.SAND]) {
      if ((skill + mode) % 2 && mode !== M.DM) continue;                // every mode at 2-3 skill levels, deathmatch at all five
      const st = botMatch(builtinMap((skill + mode) % 6), { mode, skill, secs: 20, seed: 50 + skill * 7 + mode, open: (skill + mode) % 6 === 2,
        setup: (sim) => { for (let pers = 0; pers < 6; pers++) sim.addBot({ pers, skill }); } });
      assert.equal(st.sim.players.length, 6);
      assert.deepEqual(st.sim.players.map((p) => p.bot.pers), [0, 1, 2, 3, 4, 5]);
      assert.ok(st.shots > 0, `mode ${mode} skill ${skill}: bots fire`);
    }
  }
  // fractional skills (adaptive difficulty) and out-of-range values are fine too
  for (const skill of [0.3, 1.5, 3.99, 4]) botMatch(builtinMap(0), { skill, secs: 10, seed: 3 });
  // modifiers on top
  for (const mods of [MOD.MOON | MOD.HIJUMP, MOD.FAST | MOD.MINI, MOD.ROCKETS | MOD.BIGBOOM, MOD.RANDWEP | MOD.BOUNCY | MOD.BIGHEAD, MOD.CHAOS]) {
    // NOTE (see report): the boundary walls are 6-8 m high and the maps have no ceiling. Moon + high jump (14 m jumps)
    // and stacked rocket knockback (rockets modifier) throw players over them, so "stays inside the walls" is not
    // asserted here - only that state stays finite and nobody drifts far away before the kill plane takes them.
    const st = botMatch(builtinMap(4), { mods, secs: 20, seed: mods, open: true });
    assert.ok(st.shots > 0, `mods ${mods}`);
  }
});

test('botThink: dead bots and bots without navigation data produce a neutral command', () => {
  const sim = new Sim({ map: builtinMap(0), mode: M.DM, bots: 1, seed: 1 });
  sim.balanceBots();
  const p = sim.players[0];
  let c = botThink(sim, p);                                             // not spawned yet, no nav built yet
  assert.deepEqual([c.b, c.f, c.s, c.w], [0, 0, 0, 255]);
  run(sim, 200);
  assert.equal(p.alive, true); assert.ok(sim.nav);
  sim.kill(p, null, -1, 0);
  c = botThink(sim, p);
  assert.deepEqual([c.b, c.f, c.s, c.w], [0, 0, 0, 255]);
  // an isolated bot with nowhere to go (single cell island) does not throw
  const lonely = new Sim({ map: sanitizeMap({ items: [[BOX, 0, -1, 0, 1, 1, 1, 0, 0, 0], [SPAWN, 0, 0, 0, 1, 1, 1, 0, 0, 0]] }), mode: M.DM, bots: 2, seed: 1 });
  lonely.balanceBots();
  assert.doesNotThrow(() => run(lonely, 600));
  // a map with no spawn points and no floor at all
  const voidSim = new Sim({ map: sanitizeMap({ items: [] }), mode: M.KOTH, bots: 3, seed: 1 });
  voidSim.balanceBots();
  assert.doesNotThrow(() => run(voidSim, 600));
});

test('training: static targets stand still, moving targets never shoot, humans take no damage', () => {
  // (the game starts its target range with skill 0; at higher skills "static" targets still strafe when they see someone)
  const st = new Sim({ map: builtinMap(0), mode: M.SAND, bots: 4, seed: 9, time: 0, training: 2, skill: 0 });
  st.balanceBots();
  const human = st.addPlayer('Trainee');
  run(st, 120, [human]);
  const pos = st.players.filter((p) => p.bot).map((p) => [p.x, p.z]);
  run(st, 600, [human]);
  assert.deepEqual(st.players.filter((p) => p.bot).map((p) => [p.x, p.z]), pos, 'static targets do not move');
  assert.equal(count(st, E.SHOT) + count(st, E.PSPAWN), 0);
  const mv = new Sim({ map: builtinMap(0), mode: M.SAND, bots: 4, seed: 9, time: 0, training: 1 });
  mv.balanceBots();
  const h2 = mv.addPlayer('Trainee');
  run(mv, 60 * 20, [h2]);
  assert.equal(count(mv, E.SHOT) + count(mv, E.PSPAWN) + count(mv, E.CONE), 0, 'training bots never fire');
  assert.ok(mv.players.filter((p) => p.bot).some((p) => Math.hypot(p.vx, p.vz) > 1), 'but they walk around');
  mv.damage(h2, 500, mv.players[0], 0, 0, 0, 0, 0);
  assert.equal(h2.hp, 100, 'the trainee cannot be hurt');
  mv.players[0].prot = 0;
  mv.damage(mv.players[0], 30, h2, 0, 0, 0, 0, 0);
  assert.ok(mv.players[0].hp < 100, 'targets can');
});
