// Navigation graph, A* path finding and map validation (src/shared/nav.js), plus arena generation validity.
import test from 'node:test';
import assert from 'node:assert/strict';
import { T, PK } from '../src/shared/defs.js';
import { rng } from '../src/shared/util.js';
import { buildWorld, boxFree } from '../src/shared/world.js';
import { buildNav, findPath, edgeType, checkMap, EDGE } from '../src/shared/nav.js';
import { builtinMap, generateArena, sanitizeMap, rangeMap, MAP_NAMES } from '../src/shared/maps.js';

const { BOX, RAMP, PAD, TELE, SPAWN, PICK, DOOR, HAZ } = T;
const mk = (...items) => sanitizeMap({ name: 'nav', theme: 0, items });
const pad = (h, d = 0) => ((d / 2) << 4) | h;
const edge = (nav, a, b) => { const e = nav.adj[a]; for (let i = 0; i < e.length; i += 3) if (e[i] === b) return e[i + 1]; return -1; };
/** A path must start and end at the requested nodes, never repeat a node and only use existing edges. */
function assertPath(nav, path, a, b, what) {
  assert.ok(Array.isArray(path), `${what}: path found`);
  assert.equal(path[0], a, `${what}: starts at the start`);
  assert.equal(path[path.length - 1], b, `${what}: ends at the goal`);
  assert.equal(new Set(path).size, path.length, `${what}: no node visited twice`);
  for (let i = 1; i < path.length; i++) assert.ok(edge(nav, path[i - 1], path[i]) >= 0, `${what}: step ${i} (${path[i - 1]} -> ${path[i]}) is an edge of the graph`);
}
const types = (nav, path) => { const s = new Set(); for (let i = 1; i < path.length; i++) s.add(edgeType(nav, path[i - 1], path[i])); return s; };
const cost = (nav, path) => { let c = 0; for (let i = 1; i < path.length; i++) { const e = nav.adj[path[i - 1]]; let best = Infinity; for (let k = 0; k < e.length; k += 3) if (e[k] === path[i]) best = Math.min(best, e[k + 2]); c += best; } return c; };

test('buildNav: nodes are standable 1 m cells; edges reference valid nodes', () => {
  for (let i = 0; i < 6; i++) {
    const w = buildWorld(builtinMap(i)), nav = buildNav(w);
    const n = nav.x.length;
    assert.ok(n > 300, `${MAP_NAMES[i]}: ${n} nodes`);
    assert.equal(nav.y.length, n); assert.equal(nav.z.length, n); assert.equal(nav.adj.length, n); assert.equal(nav.haz.length, n);
    w.doors.forEach((d) => (d.open = 1));                              // nav treats doors as open passages
    for (let k = 0; k < n; k++) {
      assert.ok(Number.isFinite(nav.x[k] + nav.y[k] + nav.z[k]));
      assert.ok(boxFree(w, nav.x[k], nav.y[k], nav.z[k], 0.36, 1.7), `${MAP_NAMES[i]}: node ${k} is free`);
      const e = nav.adj[k];
      assert.equal(e.length % 3, 0);
      for (let q = 0; q < e.length; q += 3) {
        assert.ok(Number.isInteger(e[q]) && e[q] >= 0 && e[q] < n && e[q] !== k, 'edge target');
        assert.ok(e[q + 1] >= EDGE.WALK && e[q + 1] <= EDGE.TELE, 'edge type');
        assert.ok(e[q + 2] > 0 && Number.isFinite(e[q + 2]), 'edge cost');
        if (e[q + 1] === EDGE.WALK) assert.ok(Math.abs(nav.y[e[q]] - nav.y[k]) <= 0.56 && Math.hypot(nav.x[e[q]] - nav.x[k], nav.z[e[q]] - nav.z[k]) < 1.5, 'walk edges join neighbouring cells of similar height');
      }
    }
    w.doors.forEach((d) => (d.open = 0));
    assert.ok(w.doors.every((d) => d.open === 0));
    // jump pads and teleporters are part of the graph
    for (const p of w.pads) assert.ok(nav.adj[p.node].some((v, q) => q % 3 === 1 && v === EDGE.PAD), `${MAP_NAMES[i]}: pad at ${p.cx},${p.y0},${p.cz} leads somewhere`);
    for (const t of w.teles) assert.ok(nav.adj[t.node].some((v, q) => q % 3 === 1 && v === EDGE.TELE), `${MAP_NAMES[i]}: teleporter is linked`);
  }
});

test('buildNav leaves door state untouched', () => {
  const w = buildWorld(builtinMap(1));
  assert.ok(w.doors.length > 0);
  w.doors[0].open = 0.25;
  buildNav(w);
  assert.equal(w.doors[0].open, 0.25);
  assert.equal(w.doors[1].open, 0);
});

test('nav.nearest: finds the cell under a point, prefers the right floor, gives -1 far outside', () => {
  const w = buildWorld(mk([BOX, -10, -1, -10, 20, 1, 20, 0, 0, 0], [BOX, 2, 3, 2, 4, 0.5, 4, 0, 0, 0]));
  const nav = buildNav(w);
  let n = nav.nearest(-3.2, 0, -4.7);
  assert.deepEqual([nav.x[n], nav.y[n], nav.z[n]], [-3.5, 0, -4.5]);
  n = nav.nearest(4, 0, 4);
  assert.equal(nav.y[n], 0, 'under the platform -> floor node');
  n = nav.nearest(4, 3.5, 4);
  assert.equal(nav.y[n], 3.5, 'on the platform -> platform node');
  n = nav.nearest(4, 3.0, 4);
  assert.equal(nav.y[n], 3.5, 'slightly below the platform top still snaps to it');
  assert.equal(nav.nearest(500, 0, 500), -1);
  n = nav.nearest(12, 0, 0);
  assert.ok(n >= 0 && nav.x[n] === 9.5, 'a point just outside snaps to the nearest edge cell');
});

test('findPath on the built-in maps: every spawn pair is connected by a valid edge sequence', () => {
  for (let i = 0; i < 6; i++) {
    const w = buildWorld(builtinMap(i)), nav = buildNav(w);
    const sn = w.spawns.map((s) => nav.nearest(s.x, s.y, s.z));
    let pairs = 0;
    for (let a = 0; a < sn.length; a++) for (let b = 0; b < sn.length; b++) {
      if ((a * 7 + b * 3) % 3 || a === b) continue;                     // a deterministic sample keeps the test fast
      const path = findPath(nav, sn[a], sn[b]);
      assertPath(nav, path, sn[a], sn[b], `${MAP_NAMES[i]} spawn ${a} -> ${b}`);
      pairs++;
    }
    assert.ok(pairs >= 15, `${pairs} spawn pairs checked`);
    // weapons and the hill are reachable from the first spawn
    for (const p of w.picks) { const g = nav.nearest(p.x, p.y, p.z); assertPath(nav, findPath(nav, sn[0], g), sn[0], g, `${MAP_NAMES[i]} pickup at ${p.x},${p.y},${p.z}`); }
    for (const h of w.hills) { const g = nav.nearest(h.cx, h.cy, h.cz); assertPath(nav, findPath(nav, sn[0], g), sn[0], g, `${MAP_NAMES[i]} hill`); }
    // random node pairs: a path either exists and is valid, or is null in both a second query too (stable)
    const r = rng(100 + i);
    for (let k = 0; k < 60; k++) {
      const a = (r() * nav.x.length) | 0, b = (r() * nav.x.length) | 0;
      const p1 = findPath(nav, a, b), p2 = findPath(nav, a, b);
      assert.deepEqual(p1, p2, 'repeated queries agree (scratch buffers are reset correctly)');
      if (p1) assertPath(nav, p1, a, b, `${MAP_NAMES[i]} random ${a} -> ${b}`);
    }
  }
});

test('findPath basics: trivial, invalid and budget-limited queries', () => {
  const nav = buildNav(buildWorld(mk([BOX, -10, -1, -10, 20, 1, 20, 0, 0, 0])));
  const a = nav.nearest(-9, 0, -9), b = nav.nearest(9, 0, 9);
  assert.deepEqual(findPath(nav, a, a), [a]);
  assert.equal(findPath(nav, -1, b), null);
  assert.equal(findPath(nav, a, -1), null);
  const p = findPath(nav, a, b);
  assertPath(nav, p, a, b, 'open floor');
  assert.equal(p.length, 19, 'straight diagonal across an open 20 x 20 floor: 18 diagonal steps');
  assert.ok(Math.abs(cost(nav, p) - 18 * 1.42) < 1e-3);
  assert.equal(findPath(nav, a, b, 5), null, 'gives up when the expansion budget runs out');
  assertPath(nav, findPath(nav, b, a), b, a, 'and back');
});

test('findPath walks around walls and through doors, and avoids hazards when a detour exists', () => {
  // wall across the floor with a single door
  const m = mk([BOX, -10, -1, -10, 20, 1, 20, 0, 0, 0], [BOX, 0, 0, -10, 1, 4, 8, 0, 0, 0], [DOOR, 0, 0, -2, 1, 3, 3, 0, 0, 0], [BOX, 0, 0, 1, 1, 4, 9, 0, 0, 0], [BOX, 0, 3, -2, 1, 1, 3, 0, 0, 0]);
  const w = buildWorld(m), nav = buildNav(w);
  const a = nav.nearest(-8, 0, 7), b = nav.nearest(8, 0, 7);
  const p = findPath(nav, a, b);
  assertPath(nav, p, a, b, 'through the door');
  assert.ok(p.some((n) => Math.abs(nav.x[n] - 0.5) < 1e-9 && nav.z[n] > -2 && nav.z[n] < 1), 'the path passes through the doorway');
  for (const n of p) assert.ok(boxFree(Object.assign(w, {}), nav.x[n], nav.y[n], nav.z[n], 0.3, 1.6) || (nav.x[n] === 0.5), 'no node inside the wall');
  // the same wall without the door: no way through
  const closed = buildNav(buildWorld(mk([BOX, -10, -1, -10, 20, 1, 20, 0, 0, 0], [BOX, 0, 0, -10, 1, 4, 20, 0, 0, 0])));
  assert.equal(findPath(closed, closed.nearest(-8, 0, 7), closed.nearest(8, 0, 7)), null);
  // hazard strip across the direct route with a gap at one end
  const hz = buildNav(buildWorld(mk([BOX, -10, -1, -10, 20, 1, 20, 0, 0, 0], [HAZ, -1, 0, -10, 2, 0.5, 16, 0, 6, 0])));
  const ha = hz.nearest(-8, 0, -5), hb = hz.nearest(8, 0, -5);
  const hp = findPath(hz, ha, hb);
  assertPath(hz, hp, ha, hb, 'around the hazard');
  assert.ok(hp.every((n) => !hz.haz[n]), 'takes the detour instead of wading through the acid');
  assert.ok(hz.haz.some((v) => v), 'hazard cells are marked');
  // if the hazard cannot be avoided the bot still gets a path
  const forced = buildNav(buildWorld(mk([BOX, -10, -1, -10, 20, 1, 20, 0, 0, 0], [HAZ, -1, 0, -10, 2, 0.5, 20, 0, 6, 0])));
  const fp = findPath(forced, forced.nearest(-8, 0, 0), forced.nearest(8, 0, 0));
  assert.ok(fp && fp.some((n) => forced.haz[n]));
});

test('findPath finds routes that need a jump pad', () => {
  const base = [[BOX, -15, -1, -15, 30, 1, 30, 0, 0, 0], [BOX, 5, 0, -3, 6, 4, 6, 0, 0, 0]];          // 4 m high block: too high to jump
  const withPad = buildNav(buildWorld(mk(...base, [PAD, -1, 0, -1, 2, 0.2, 2, 0, 3, pad(5, 8)])));
  const a = withPad.nearest(-10, 0, 0), b = withPad.nearest(8, 4, 0);
  assert.equal(withPad.y[b], 4);
  const p = findPath(withPad, a, b);
  assertPath(withPad, p, a, b, 'via the pad');
  assert.ok(types(withPad, p).has(EDGE.PAD), 'uses a PAD edge');
  // coming back down is a drop, no pad needed
  const back = findPath(withPad, b, a);
  assertPath(withPad, back, b, a, 'back down');
  assert.ok(types(withPad, back).has(EDGE.DROP) && !types(withPad, back).has(EDGE.PAD));
  const noPad = buildNav(buildWorld(mk(...base)));
  assert.equal(findPath(noPad, noPad.nearest(-10, 0, 0), noPad.nearest(8, 4, 0)), null, 'without the pad the roof is unreachable');
  // vertical pad next to a ledge: the player steers in the air, the graph links to the higher nodes around
  const vert = buildNav(buildWorld(mk([BOX, -15, -1, -15, 30, 1, 30, 0, 0, 0], [BOX, 2, 0, -3, 6, 3, 6, 0, 0, 0], [PAD, -1, 0, -1, 2, 0.2, 2, 0, 3, pad(4, 0)])));
  const vp = findPath(vert, vert.nearest(-10, 0, 0), vert.nearest(5, 3, 0));
  assert.ok(vp && types(vert, vp).has(EDGE.PAD), 'vertical pad route');
});

test('findPath finds routes that need a teleporter', () => {
  const islands = [[BOX, -20, -1, -5, 10, 1, 10, 0, 0, 0], [BOX, 10, -1, -5, 10, 1, 10, 0, 0, 0]];     // 20 m of nothing in between
  const nav = buildNav(buildWorld(mk(...islands, [TELE, -19, 0, -1, 2, 2.5, 2, 0, 14, 1], [TELE, 17, 0, -1, 2, 2.5, 2, 2, 14, 1])));
  const a = nav.nearest(-12, 0, 3), b = nav.nearest(12, 0, -3);
  const p = findPath(nav, a, b);
  assertPath(nav, p, a, b, 'via the teleporter');
  assert.ok(types(nav, p).has(EDGE.TELE));
  const q = findPath(nav, b, a);
  assertPath(nav, q, b, a, 'and back through the paired teleporter');
  assert.ok(types(nav, q).has(EDGE.TELE));
  const none = buildNav(buildWorld(mk(...islands)));
  assert.equal(findPath(none, none.nearest(-12, 0, 3), none.nearest(12, 0, -3)), null, 'unreachable without teleporters');
  // one-way: a lone teleporter channel does not create an edge
  const lone = buildNav(buildWorld(mk(...islands, [TELE, -19, 0, -1, 2, 2.5, 2, 0, 14, 1], [TELE, 17, 0, -1, 2, 2.5, 2, 2, 14, 2])));
  assert.equal(findPath(lone, lone.nearest(-12, 0, 3), lone.nearest(12, 0, -3)), null);
});

test('findPath: drops are one-way, small ledges need a jump, gaps up to 3 m can be jumped', () => {
  // 3 m high platform beside the floor
  const nav = buildNav(buildWorld(mk([BOX, -10, -1, -10, 20, 1, 20, 0, 0, 0], [BOX, 2, 0, -4, 6, 3, 8, 0, 0, 0])));
  const top = nav.nearest(5, 3, 0), floor = nav.nearest(-6, 0, 0);
  const down = findPath(nav, top, floor);
  assertPath(nav, down, top, floor, 'drop');
  assert.ok(types(nav, down).has(EDGE.DROP));
  assert.equal(findPath(nav, floor, top), null, 'cannot climb a 3 m wall');
  // 1 m ledge: jump up, walk/drop down
  const l = buildNav(buildWorld(mk([BOX, -10, -1, -10, 20, 1, 20, 0, 0, 0], [BOX, 2, 0, -4, 6, 1, 8, 0, 0, 0])));
  const up = findPath(l, l.nearest(-6, 0, 0), l.nearest(5, 1, 0));
  assertPath(l, up, l.nearest(-6, 0, 0), l.nearest(5, 1, 0), 'ledge');
  assert.ok(types(l, up).has(EDGE.JUMP), 'needs a JUMP edge');
  // 0.5 m step: plain walking
  const s = buildNav(buildWorld(mk([BOX, -10, -1, -10, 20, 1, 20, 0, 0, 0], [BOX, 2, 0, -4, 6, 0.5, 8, 0, 0, 0])));
  assert.deepEqual([...types(s, findPath(s, s.nearest(-6, 0, 0), s.nearest(5, 0.5, 0)))], [EDGE.WALK]);
  // two platforms with a gap of 2 m (jumpable) and of 6 m (not)
  const gap = (g) => buildNav(buildWorld(mk([BOX, -10, -1, -3, 10, 1, 6, 0, 0, 0], [BOX, g, -1, -3, 10, 1, 6, 0, 0, 0])));
  const g2 = gap(2), p2 = findPath(g2, g2.nearest(-5, 0, 0), g2.nearest(7, 0, 0));
  assertPath(g2, p2, g2.nearest(-5, 0, 0), g2.nearest(7, 0, 0), 'gap jump');
  assert.ok(types(g2, p2).has(EDGE.JUMP));
  const g6 = gap(6);
  assert.equal(findPath(g6, g6.nearest(-5, 0, 0), g6.nearest(11, 0, 0)), null, 'a 6 m gap is too wide');
  // ramps are walked
  const rp = buildNav(buildWorld(mk([BOX, -10, -1, -10, 20, 1, 20, 0, 0, 0], [RAMP, -4, 0, -1, 6, 3, 2, 0, 0, 0], [BOX, 2, 0, -4, 6, 3, 8, 0, 0, 0])));
  const rpath = findPath(rp, rp.nearest(-8, 0, 0), rp.nearest(5, 3, 0));
  assertPath(rp, rpath, rp.nearest(-8, 0, 0), rp.nearest(5, 3, 0), 'ramp');
  assert.deepEqual([...types(rp, rpath)], [EDGE.WALK], 'up the ramp on foot');
});

test('ledges and ramps laid out on half-metre offsets (as the arena generator does) are reachable', () => {
  // everything here has its edges on x.5 coordinates: with 1 m cells centred on x.5 the ledge edges would run
  // exactly through cell centres, leaving a column of cells that is neither "on the ledge" nor "free beside it"
  const m = mk([BOX, -17.5, -1, -17.5, 35, 1, 35, 0, 0, 0], [BOX, -18.5, -1, -18.5, 1, 8, 37, 0, 1, 0], [BOX, 17.5, -1, -18.5, 1, 8, 37, 0, 1, 0], [BOX, -17.5, -1, -18.5, 35, 8, 1, 0, 1, 0], [BOX, -17.5, -1, 17.5, 35, 8, 1, 0, 1, 0],
    [BOX, -2.5, 0, -2.5, 5, 1, 5, 0, 2, 0],                                                   // 1 m dais: hop up
    [BOX, -9.5, 0, 4.5, 5, 2.5, 5, 0, 2, 0], [RAMP, -4.5, 0, 5.5, 6, 2.5, 3, 2, 5, 0],          // platform + ramp up to it
    [SPAWN, -15, 0, -15, 1, 1, 1, 0, 0, 0], [SPAWN, 14, 0, 14, 1, 1, 1, 0, 0, 0],
    [PICK, -0.5, 1, -0.5, 1, 1, 1, 0, 0, PK.MEGA], [PICK, -7.5, 2.5, 6.5, 1, 1, 1, 0, 0, PK.WEAPON + 5]);
  const c = checkMap(m);
  assert.equal(c.ok, true);
  assert.deepEqual(c.warns, [], 'both pickups are reachable');
  const nav = c.nav, from = nav.nearest(-14.5, 0, -14.5);
  const dais = nav.nearest(0, 1, 0), plat = nav.nearest(-7, 2.5, 7);
  assert.equal(nav.y[dais], 1); assert.equal(nav.y[plat], 2.5);
  assertPath(nav, findPath(nav, from, dais), from, dais, 'onto the dais');
  const up = findPath(nav, from, plat);
  assertPath(nav, up, from, plat, 'up the ramp');
  assert.ok(!types(nav, up).has(EDGE.PAD) && !types(nav, up).has(EDGE.TELE));
  assert.ok(up.some((n) => nav.y[n] > 0.3 && nav.y[n] < 2.3), 'the route goes up the ramp');
  // the same layout shifted by half a metre (edges on whole metres) works just as well
  const shifted = checkMap(sanitizeMap({ items: m.items.map((it) => [it[0], it[1] + 0.5, it[2], it[3] + 0.5, ...it.slice(4)]) }));
  assert.equal(shifted.ok, true); assert.deepEqual(shifted.warns, []);
});

test('checkMap: all built-in maps (and the range) are ok', () => {
  for (let i = 0; i < 6; i++) {
    const c = checkMap(builtinMap(i));
    assert.equal(c.ok, true, `${MAP_NAMES[i]}: ${c.errs}`);
    assert.deepEqual(c.errs, []);
    assert.deepEqual(c.warns, [], `${MAP_NAMES[i]} has no warnings (unreachable pickups / hills)`);
    assert.ok(c.nav && c.w);
  }
  const r = checkMap(sanitizeMap(rangeMap()));
  assert.equal(r.ok, true); assert.deepEqual(r.warns, []);
});

test('checkMap reports nofloor, nospawn, spawnblocked, spawnisolated and the warnings', () => {
  const floor = [BOX, -10, -1, -10, 20, 1, 20, 0, 0, 0], sp = (x, z, y = 0) => [SPAWN, x, y, z, 1, 1, 1, 0, 0, 0];
  let c = checkMap(mk());
  assert.equal(c.ok, false); assert.deepEqual(c.errs, ['nofloor', 'nospawn']); assert.equal(c.nav, null);
  c = checkMap(mk(sp(0, 0)));
  assert.deepEqual(c.errs, ['nofloor']);
  c = checkMap(mk(floor));
  assert.deepEqual(c.errs, ['nospawn']); assert.equal(c.ok, false);
  c = checkMap(mk([T.DECO, -10, -1, -10, 20, 1, 20, 0, 0, 0], sp(0, 0)));
  assert.deepEqual(c.errs, ['nofloor'], 'decoration is not a floor');
  // one good spawn
  c = checkMap(mk(floor, sp(0, 0)));
  assert.equal(c.ok, true); assert.deepEqual(c.errs, []); assert.deepEqual(c.warns, ['fewspawns']);
  c = checkMap(mk(floor, sp(0, 0), sp(5, 5)));
  assert.equal(c.ok, true); assert.deepEqual(c.warns, []);
  // spawn buried inside a block / floating in mid-air / outside the map / under a low ceiling
  c = checkMap(mk(floor, sp(0, 0), [BOX, 3, 0, 3, 4, 3, 4, 0, 0, 0], sp(4.5, 4.5)));
  assert.equal(c.ok, false); assert.deepEqual(c.errs, ['spawnblocked:1']);
  c = checkMap(mk(floor, sp(0, 0), sp(5, 5, 6)));
  assert.deepEqual(c.errs, ['spawnblocked:1'], 'floating 6 m up');
  c = checkMap(mk(floor, sp(0, 0), sp(40, 40)));
  assert.deepEqual(c.errs, ['spawnblocked:1'], 'outside the floor');
  c = checkMap(mk(floor, sp(0, 0), [BOX, 3, 1, 3, 4, 1, 4, 0, 0, 0], sp(4.5, 4.5)));
  assert.deepEqual(c.errs, ['spawnblocked:1'], 'no head room');
  c = checkMap(mk(floor, [BOX, 3, 0, 3, 4, 3, 4, 0, 0, 0], sp(4.5, 4.5), sp(0, 0), sp(4, 4)));
  assert.deepEqual(c.errs, ['spawnblocked:0', 'spawnblocked:2'], 'every blocked spawn is listed by index');
  // spawn on a separate island, and in a pit that can be entered but not left
  c = checkMap(mk(floor, sp(0, 0), [BOX, 30, -1, 30, 6, 1, 6, 0, 0, 0], sp(32, 32)));
  assert.equal(c.ok, false); assert.deepEqual(c.errs, ['spawnisolated:1']);
  const pit = [[BOX, -10, -1, -10, 20, 1, 8, 0, 0, 0], [BOX, -10, -1, 2, 20, 1, 8, 0, 0, 0], [BOX, -10, -1, -2, 8, 1, 4, 0, 0, 0], [BOX, 2, -1, -2, 8, 1, 4, 0, 0, 0], [BOX, -2, -5, -2, 4, 1, 4, 0, 0, 0]];
  c = checkMap(mk(...pit, sp(-6, -6), sp(-0.5, -0.5, -4)));
  assert.deepEqual(c.errs, ['spawnisolated:1'], 'pit spawn: reachable by dropping in, but there is no way out');
  c = checkMap(mk(...pit, sp(-6, -6), sp(-0.5, -0.5, -4), [PAD, -2, -4, -2, 2, 0.2, 2, 0, 0, pad(5, 6)]));
  assert.deepEqual(c.errs, [], 'a jump pad out of the pit fixes it');
  // warnings: unreachable pickup and hill do not make the map invalid
  c = checkMap(mk(floor, sp(0, 0), sp(3, 3), [PICK, 32, 0, 32, 1, 1, 1, 0, 0, PK.HP], [PICK, 2, 0, 2, 1, 1, 1, 0, 0, PK.HP], [T.HILL, 30, 0, 30, 4, 3, 4, 0, 0, 0], [PICK, 5, 8, 5, 1, 1, 1, 0, 0, PK.AMMO]));
  assert.equal(c.ok, true);
  assert.deepEqual(c.warns, ['pickup:0', 'pickup:2', 'hill:0']);
});

test('checkMap survives degenerate but sanitised maps', () => {
  const r = rng(808);
  for (let i = 0; i < 60; i++) {
    const items = [];
    for (let k = (r() * 25) | 0; k >= 0; k--) items.push([(r() * 11) | 0, (r() * 40 - 20) | 0, (r() * 6 - 2) | 0, (r() * 40 - 20) | 0, 1 + ((r() * 12) | 0), 1 + ((r() * 4) | 0), 1 + ((r() * 12) | 0), (r() * 4) | 0, 0, (r() * 256) | 0]);
    let c;
    assert.doesNotThrow(() => { c = checkMap(sanitizeMap({ items })); }, `random map ${i}`);
    assert.equal(typeof c.ok, 'boolean');
    assert.equal(c.ok, c.errs.length === 0);
  }
});

test('generateArena: 300 seeds are all valid, have at least 2 spawns and are deterministic', () => {
  for (let seed = 0; seed < 300; seed++) {
    const m = generateArena(seed);
    const c = checkMap(m);
    assert.equal(c.ok, true, `seed ${seed}: ${c.errs}`);
    assert.ok(c.w.spawns.length >= 2, `seed ${seed}: ${c.w.spawns.length} spawns`);
    assert.ok(c.w.spawns.some((s) => s.team === 1) && c.w.spawns.some((s) => s.team === 2), `seed ${seed}: spawns for both teams`);
    // no warnings: the hill, the centre mega health and every weapon platform can be reached by the bots
    assert.deepEqual(c.warns, [], `seed ${seed}: ${c.warns.map((x) => { const p = x.startsWith('pickup') ? c.w.picks[+x.split(':')[1]] : null; return p ? `${x} (kind ${p.kind} at ${p.x},${p.y},${p.z})` : x; })}`);
    for (const p of c.w.picks) for (const s of c.w.solids) assert.ok(!(p.x > s.x0 && p.x < s.x1 && p.z > s.z0 && p.z < s.z1 && p.y + 0.5 > s.y0 && p.y + 0.5 < s.y1), `seed ${seed}: pickup at ${p.x},${p.y},${p.z} is buried inside a solid`);
    if (seed % 10 === 0) assert.deepEqual(generateArena(seed), m, `seed ${seed}: same seed, same arena`);
  }
  // spot-check far-apart seeds as well
  for (const seed of [123456789, 0x7fffffff, 0xffffffff, 2 ** 31, 987654321]) assert.equal(checkMap(generateArena(seed)).ok, true, `seed ${seed}`);
});
