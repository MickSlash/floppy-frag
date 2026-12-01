// Movement and collision tests for src/shared/world.js (pmove, moveBody, rays, doors).
import test from 'node:test';
import assert from 'node:assert/strict';
import { T, B, DT, DX, DZ, MOD } from '../src/shared/defs.js';
import { rng } from '../src/shared/util.js';
import {
  PH, physFor, buildWorld, rampTop, boxFree, groundBelow, moveBody, pmove, updateDoors, rayWorld, rayBox, los, hit,
} from '../src/shared/world.js';
import { sanitizeMap, builtinMap } from '../src/shared/maps.js';

const { BOX, RAMP, PAD, TELE, DOOR } = T;
const PH0 = physFor(0);
const FLOOR = [BOX, -40, -1, -40, 80, 1, 80, 0, 0, 0];
/** World from raw items (no 0.5 m grid snapping) plus a big floor whose top is y = 0. */
const raw = (...items) => buildWorld({ items: [FLOOR, ...items] });
/** World from items passed through sanitizeMap, as a real map would be. */
const grid = (...items) => buildWorld(sanitizeMap({ name: 't', theme: 0, items: [FLOOR, ...items] }));
const body = (x = 0, y = 0, z = 0) => ({ x, y, z, vx: 0, vy: 0, vz: 0, ground: false, crouch: 0, coy: 0, tcd: 0, yaw: 0, pitch: 0, fx: 0, land: 0 });
const cmd = (o) => ({ b: 0, f: 0, s: 0, yaw: 0, pitch: 0, w: 255, ...o });
function run(w, p, c, ticks, ph = PH0, each) {
  for (let i = 0; i < ticks; i++) { pmove(w, p, c, DT, ph); if (each) each(p, i); }
  return p;
}
const settle = (w, p, ph = PH0) => run(w, p, cmd({ yaw: p.yaw }), 10, ph);
const hspeed = (p) => Math.hypot(p.vx, p.vz);
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || 'value'}: expected ${b} +- ${tol}, got ${a}`);

// ------------------------------------------------------------------ movement

test('walking reaches the configured speed and friction stops the player', () => {
  const w = raw(), p = settle(w, body());
  assert.equal(p.ground, true);
  near(p.y, 0, 1e-9, 'standing height');
  run(w, p, cmd({ f: 127 }), 60);
  near(hspeed(p), PH.speed, 0.05, 'walk speed');
  near(p.vx, PH.speed, 0.05, 'forward is +x at yaw 0');
  const x1 = p.x;
  run(w, p, cmd({ f: 127 }), 60);
  near(p.x - x1, PH.speed, 0.1, 'distance covered in one second');
  run(w, p, cmd(), 30);
  assert.equal(hspeed(p), 0, 'friction brings the player to a complete stop within half a second');
});

test('movement direction follows yaw and strafe; diagonal input is not faster', () => {
  const w = raw();
  for (const [yaw, f, s, ex, ez] of [[0, 127, 0, 1, 0], [Math.PI / 2, 127, 0, 0, 1], [Math.PI, 127, 0, -1, 0], [-Math.PI / 2, 127, 0, 0, -1], [0, 0, 127, 0, 1], [0, 0, -127, 0, -1], [0, -127, 0, -1, 0]]) {
    const p = settle(w, body());
    run(w, p, cmd({ yaw, f, s }), 60);
    near(p.vx, ex * PH.speed, 0.05, `vx yaw=${yaw} f=${f} s=${s}`);
    near(p.vz, ez * PH.speed, 0.05, `vz yaw=${yaw} f=${f} s=${s}`);
  }
  const p = settle(w, body());
  run(w, p, cmd({ f: 127, s: 127 }), 60);
  near(hspeed(p), PH.speed, 0.05, 'diagonal speed');
  const q = settle(w, body());
  run(w, q, cmd({ f: 64 }), 60);
  near(hspeed(q), PH.speed * 64 / 127, 0.05, 'analog half speed');
});

test('sprint is faster than walking, only forwards; crouch is slower', () => {
  const w = raw();
  const p = settle(w, body());
  run(w, p, cmd({ f: 127, b: B.SPRINT }), 90);
  // NOTE: the nominal sprint factor (PH.sprint = 1.38 -> 9.66 m/s) is never reached on the ground: acceleration
  // and friction balance out at accel/fric * speed = 8.56 m/s, so the effective factor is ~1.22 (see report).
  const sprintSpeed = hspeed(p);
  assert.ok(sprintSpeed > PH.speed * 1.15, `sprint is clearly faster than walking: ${sprintSpeed}`);
  assert.ok(sprintSpeed <= PH.speed * PH.sprint + 1e-9, 'and never above the configured sprint speed');
  run(w, p, cmd({ f: 127, b: B.SPRINT }), 30);
  near(hspeed(p), sprintSpeed, 1e-4, 'sprint speed is steady');
  const back = settle(w, body());
  run(w, back, cmd({ f: -127, b: B.SPRINT }), 90);
  near(hspeed(back), PH.speed, 0.05, 'no sprinting backwards');
  const c = settle(w, body());
  run(w, c, cmd({ f: 127, b: B.CROUCH }), 90);
  assert.equal(c.crouch, 1);
  near(hspeed(c), PH.speed * 0.5, 0.05, 'crouch speed');
  const cs = settle(w, body());
  run(w, cs, cmd({ f: 127, b: B.CROUCH | B.SPRINT }), 90);
  near(hspeed(cs), PH.speed * 0.5, 0.05, 'crouch cancels sprint');
});

test('jump apex is about 1.5 m and the player lands again', () => {
  const w = raw(), p = settle(w, body());
  let top = 0, air = 0, jumped = 0;
  pmove(w, p, cmd({ b: B.JUMP }), DT, PH0);
  assert.ok(p.fx & 1, 'jump feedback bit');
  assert.equal(p.ground, false);
  run(w, p, cmd(), 120, PH0, (q) => { top = Math.max(top, q.y); if (!q.ground) air++; if (q.fx & 1) jumped++; });
  assert.ok(top > 1.3 && top < 1.6, `apex ${top}`);
  near(top, PH.jump * PH.jump / (2 * PH.grav), 0.1, 'apex vs v^2/2g');
  assert.equal(p.ground, true);
  near(p.y, 0, 1e-9, 'back on the floor');
  near(air * DT, 2 * PH.jump / PH.grav, 0.05, 'air time');
  assert.equal(jumped, 0);
});

test('holding jump re-jumps only after landing (no double jump in the air)', () => {
  const w = raw(), p = settle(w, body());
  let jumps = 0, maxY = 0;
  run(w, p, cmd({ b: B.JUMP }), 180, PH0, (q) => { if (q.fx & 1) jumps++; maxY = Math.max(maxY, q.y); });
  assert.ok(jumps >= 3 && jumps <= 5, `bunny hops in 3 s: ${jumps}`);
  assert.ok(maxY < 1.6, 'never higher than a single jump');
});

test('determinism: the same command sequence replayed twice gives bit-identical state', () => {
  for (const mi of [0, 2, 5]) {
    const traces = [];
    for (let rep = 0; rep < 2; rep++) {
      const w = buildWorld(builtinMap(mi)), s = w.spawns[0], r = rng(1234 + mi);
      const p = body(s.x, s.y + 0.02, s.z), tr = [];
      let c = cmd();
      for (let i = 0; i < 2400; i++) {
        if (i % 20 === 0) {
          c = cmd({ f: Math.max(-127, Math.min(127, Math.round((r() * 2 - 0.6) * 127))), s: Math.round((r() * 2 - 1) * 127), yaw: r() * 6.283, pitch: r() - 0.5,
            b: (r() < 0.3 ? B.JUMP : 0) | (r() < 0.5 ? B.SPRINT : 0) | (r() < 0.15 ? B.CROUCH : 0) });
        }
        pmove(w, p, c, DT, PH0);
        if (p.y < w.killY) { p.x = s.x; p.y = s.y + 0.02; p.z = s.z; p.vx = p.vy = p.vz = 0; }
        tr.push(p.x, p.y, p.z, p.vx, p.vy, p.vz, p.ground ? 1 : 0, p.crouch, p.coy, p.tcd, p.fx);
      }
      traces.push(tr);
    }
    assert.equal(traces[0].length, traces[1].length);
    for (let i = 0; i < traces[0].length; i++) {
      if (!Object.is(traces[0][i], traces[1][i])) assert.fail(`map ${mi}: state diverged at tick ${Math.floor(i / 11)} field ${i % 11}`);
      assert.ok(Number.isFinite(traces[0][i]), 'finite state');
    }
    // the script actually moved around (otherwise this test would prove nothing)
    let moved = 0;
    for (let i = 11; i < traces[0].length; i += 11) moved += Math.hypot(traces[0][i] - traces[0][i - 11], traces[0][i + 2] - traces[0][i - 9]);
    assert.ok(moved > 50, `travelled ${moved} m`);
  }
});

test('coyote time: a jump is still possible just after walking off a ledge, not later', () => {
  const mk = () => raw([BOX, -10, 0, -3, 10, 5, 6, 0, 0, 0]);          // platform top y=5, edge at x=0
  const leave = (w) => {
    const p = settle(w, body(-2, 5, 0));
    let n = 0;
    while (p.ground && n++ < 200) pmove(w, p, cmd({ f: 127 }), DT, PH0);
    assert.ok(!p.ground && p.x > 0.39, 'walked off the edge');
    return p;
  };
  // 3 ticks (0.05 s) after leaving the ground: still inside the 0.12 s window
  let w = mk(), p = leave(w);
  run(w, p, cmd({ f: 127 }), 3);
  assert.ok(p.vy < 0, 'already falling');
  pmove(w, p, cmd({ f: 127, b: B.JUMP }), DT, PH0);
  assert.ok(p.fx & 1, 'coyote jump accepted');
  assert.ok(p.vy > 7, 'full jump velocity');
  // 0.25 s after leaving: too late
  w = mk(); p = leave(w);
  run(w, p, cmd({ f: 127 }), 15);
  pmove(w, p, cmd({ f: 127, b: B.JUMP }), DT, PH0);
  assert.equal(p.fx & 1, 0, 'late jump rejected');
  assert.ok(p.vy < 0);
  // the coyote jump cannot be used twice
  w = mk(); p = leave(w);
  pmove(w, p, cmd({ f: 127, b: B.JUMP }), DT, PH0);
  assert.ok(p.fx & 1);
  let again = 0;
  run(w, p, cmd({ f: 127, b: B.JUMP }), 30, PH0, (q) => { if (q.fx & 1) again++; });
  assert.equal(again, 0);
});

test('air control: steering in the air works but is much weaker than on the ground', () => {
  const w = raw(), p = settle(w, body());
  pmove(w, p, cmd({ b: B.JUMP }), DT, PH0);
  run(w, p, cmd({ f: 127 }), 10);
  assert.equal(p.ground, false);
  assert.ok(p.vx > 1 && p.vx < 4, `air speed gained in 10 ticks: ${p.vx}`);
  const g = settle(w, body());
  run(w, g, cmd({ f: 127 }), 10);
  assert.ok(g.vx > p.vx * 2, 'ground acceleration is far stronger');
  // momentum is kept in the air (no air friction) and can be redirected only slowly
  const q = settle(w, body());
  run(w, q, cmd({ f: 127 }), 60);
  pmove(w, q, cmd({ f: 127, b: B.JUMP }), DT, PH0);
  run(w, q, cmd(), 20);
  near(q.vx, PH.speed, 0.05, 'no air friction');
  run(w, q, cmd({ f: -127 }), 10);
  assert.ok(q.vx > 3 && q.vx < PH.speed, `air braking is gradual: ${q.vx}`);
});

test('physFor modifiers change movement in the right direction', () => {
  const w = raw();
  const apex = (ph) => { const p = settle(w, body(), ph); let top = 0; pmove(w, p, cmd({ b: B.JUMP }), DT, ph); run(w, p, cmd(), 400, ph, (q) => { top = Math.max(top, q.y); }); assert.equal(p.ground, true); return top; };
  const speed = (ph) => hspeed(run(w, settle(w, body(), ph), cmd({ f: 127 }), 90, ph));
  const a0 = apex(PH0), s0 = speed(PH0);
  assert.ok(apex(physFor(MOD.MOON)) > a0 * 2.5, 'moon gravity: much higher jump');
  assert.ok(apex(physFor(MOD.HIJUMP)) > a0 * 2.5, 'high jump');
  near(apex(physFor(MOD.FAST)), a0, 1e-9, 'fast does not change jump height');
  near(speed(physFor(MOD.FAST)), s0 * 1.8, 0.1, 'fast: 1.8x speed');
  near(speed(physFor(MOD.MOON)), s0, 1e-9, 'moon does not change walk speed');
  assert.equal(physFor(MOD.MINI).scale, 0.6);
  assert.equal(physFor(0).scale, 1);
  // mini players fit through a 1.2 m gap that blocks normal standing players
  const low = raw([BOX, 2, 1.2, -3, 4, 1, 6, 0, 0, 0]);
  const big = run(low, settle(low, body()), cmd({ f: 127 }), 120);
  assert.ok(big.x <= 2 - PH.hw + 1e-6, 'full-size player is blocked');
  const mini = run(low, settle(low, body(), physFor(MOD.MINI)), cmd({ f: 127 }), 120, physFor(MOD.MINI));
  assert.ok(mini.x > 8, 'mini player walks underneath');
  // and a mini player's narrower body fits a 0.6 m wide corridor
  const slit = raw([BOX, 2, 0, -5, 2, 3, 4.7, 0, 0, 0], [BOX, 2, 0, 0.3, 2, 3, 4.7, 0, 0, 0]);
  assert.ok(run(slit, settle(slit, body()), cmd({ f: 127 }), 120).x < 2, 'normal player does not fit 0.6 m');
  assert.ok(run(slit, settle(slit, body(), physFor(MOD.MINI)), cmd({ f: 127 }), 120, physFor(MOD.MINI)).x > 5, 'mini fits');
});

test('crouch lowers the body; standing up under a low ceiling is refused until there is room', () => {
  const w = raw([BOX, 2, 1.4, -3, 6, 0.5, 6, 0, 0, 0]);             // ceiling 1.4 m above the floor, x 2..8
  const tall = run(w, settle(w, body()), cmd({ f: 127 }), 120);
  assert.ok(tall.x <= 2 - PH.hw + 1e-6, `standing player (1.8 m) is blocked, x=${tall.x}`);
  const p = settle(w, body());
  run(w, p, cmd({ f: 127, b: B.CROUCH }), 60);
  assert.ok(p.x > 2.5 && p.x < 7.5, `crouched player (1.15 m) is under the ceiling, x=${p.x}`);
  assert.equal(p.crouch, 1);
  run(w, p, cmd(), 30);                                             // release crouch while underneath
  assert.equal(p.crouch, 1, 'cannot stand up under the ceiling');
  assert.ok(boxFree(w, p.x, p.y, p.z, PH.hw, PH.hc) && !boxFree(w, p.x, p.y, p.z, PH.hw, PH.h));
  let jumpedInto = false;
  run(w, p, cmd({ b: B.JUMP }), 30, PH0, (q) => { if (q.y + PH.hc > 1.4) jumpedInto = true; });
  assert.equal(jumpedInto, false, 'jumping while crouched under the ceiling never enters it');
  run(w, p, cmd({ f: 127 }), 240);
  assert.ok(p.x > 8.4, 'walked out the other side');
  assert.equal(p.crouch, 0, 'stands up as soon as there is room');
});

// ------------------------------------------------------------------ collisions

test('walls block movement from all four directions (and diagonally)', () => {
  const w = grid([BOX, 5, 0, -5, 0.5, 4, 10, 0, 0, 0], [BOX, -5, 0, 5, 10, 4, 0.5, 0, 0, 0]);
  const lim = PH.hw - 1e-6;
  for (const b of [0, B.SPRINT, B.JUMP | B.SPRINT]) {
    let p = run(w, settle(w, body(0, 0, 0)), cmd({ f: 127, b }), 200);
    assert.ok(p.x <= 5 - lim && p.x > 4.5, `+x blocked at ${p.x}`);
    p = run(w, settle(w, body(10, 0, 0)), cmd({ f: 127, yaw: Math.PI, b }), 200);
    assert.ok(p.x >= 5.5 + lim && p.x < 6, `-x blocked at ${p.x}`);
    p = run(w, settle(w, body(0, 0, 0)), cmd({ f: 127, yaw: Math.PI / 2, b }), 200);
    assert.ok(p.z <= 5 - lim && p.z > 4.5, `+z blocked at ${p.z}`);
    p = run(w, settle(w, body(0, 0, 10)), cmd({ f: 127, yaw: -Math.PI / 2, b }), 200);
    assert.ok(p.z >= 5.5 + lim && p.z < 6, `-z blocked at ${p.z}`);
  }
  // diagonal into the corner: slides along but never ends up inside either wall
  const p = settle(w, body(0, 0, 0));
  run(w, p, cmd({ f: 127, yaw: Math.PI / 4, b: B.SPRINT }), 300, PH0, (q) => assert.ok(boxFree(w, q.x, q.y, q.z, PH.hw, PH.h), 'never inside geometry'));
  assert.ok(p.x <= 5 - lim && p.z <= 5 - lim);
  // sliding: walking at 45 degrees into a wall keeps the tangential motion
  const s = settle(w, body(0, 0, -4));
  run(w, s, cmd({ f: 127, yaw: Math.PI / 4 }), 60);
  assert.ok(s.x <= 5 - lim && s.z > -1, `slides along the wall, z=${s.z}`);
});

test('no tunnelling: 80 m/s (and 250 m/s) into a 0.5 m wall or floor stops at the surface', () => {
  const w = grid([BOX, 5, 0, -5, 0.5, 6, 10, 0, 0, 0], [BOX, -5, 0, 5, 10, 6, 0.5, 0, 0, 0], [BOX, -30, 6, -30, 10, 0.5, 10, 0, 0, 0]);
  for (const v of [80, 250]) {
    for (const air of [false, true]) {
      const mk = (x, z) => { const p = settle(w, body(x, 0, z)); if (air) { p.y = 1; p.ground = false; } return p; };
      let p = mk(3, 0); p.vx = v; run(w, p, cmd({ f: 127 }), 5);
      assert.ok(p.x <= 5 - PH.hw + 1e-6, `+x v=${v} air=${air}: x=${p.x}`);
      p = mk(8, 0); p.vx = -v; run(w, p, cmd({ f: 127, yaw: Math.PI }), 5);
      assert.ok(p.x >= 5.5 + PH.hw - 1e-6, `-x v=${v} air=${air}: x=${p.x}`);
      p = mk(0, 3); p.vz = v; run(w, p, cmd({ f: 127, yaw: Math.PI / 2 }), 5);
      assert.ok(p.z <= 5 - PH.hw + 1e-6, `+z v=${v} air=${air}: z=${p.z}`);
      p = mk(0, 8); p.vz = -v; run(w, p, cmd({ f: 127, yaw: -Math.PI / 2 }), 5);
      assert.ok(p.z >= 5.5 + PH.hw - 1e-6, `-z v=${v} air=${air}: z=${p.z}`);
      // diagonal high speed
      p = mk(3, 3); p.vx = v; p.vz = v; run(w, p, cmd(), 5);
      assert.ok(p.x <= 5 - PH.hw + 1e-6 && p.z <= 5 - PH.hw + 1e-6, `diagonal v=${v}`);
    }
    // falling fast onto a thin platform, and flying up fast into it
    const f = body(-25, 12, -25); f.vy = -v; run(w, f, cmd(), 10);
    assert.equal(f.ground, true); near(f.y, 6.5, 1e-6, `landed on the 0.5 m platform at v=${v}`);
    const u = settle(w, body(-25, 0, -25)); u.vy = v; u.ground = false; run(w, u, cmd(), 3);
    assert.ok(u.y + PH.h <= 6 + 1e-6, `head stopped below the platform at v=${v}: ${u.y}`);
  }
  // moveBody directly with one very long step
  const p = settle(w, body(0, 0, 0)); p.vx = 200; moveBody(w, p, 0.1, PH.hw, PH.h);
  assert.ok(p.x <= 5 - PH.hw + 1e-6);
  assert.equal(p.vx, 0, 'velocity into the wall is cancelled');
});

test('steps up to 0.55 m are climbed, taller ones block', () => {
  for (const [h, climbs] of [[0.25, true], [0.5, true], [0.55, true], [0.6, false], [1, false]]) {
    const w = raw([BOX, 3, 0, -3, 6, h, 6, 0, 0, 0]);
    const p = run(w, settle(w, body()), cmd({ f: 127 }), 45);
    if (climbs) { assert.ok(p.x > 4, `h=${h} climbed`); near(p.y, h, 1e-6, `standing on the ${h} m step`); assert.equal(p.ground, true); }
    else { assert.ok(p.x <= 3 - PH.hw + 1e-6, `h=${h} blocks, x=${p.x}`); near(p.y, 0, 1e-6, 'still on the floor'); }
  }
  // a 1 m ledge can be jumped onto (jump apex ~1.5 m)
  const w = raw([BOX, 3, 0, -3, 6, 1, 6, 0, 0, 0]);
  const p = settle(w, body(1.5, 0, 0));
  run(w, p, cmd({ f: 127, b: B.JUMP }), 30);
  run(w, p, cmd(), 60);
  assert.ok(p.x > 3 && Math.abs(p.y - 1) < 1e-6, `jumped onto the ledge: x=${p.x} y=${p.y}`);
  // sanitised maps (0.5 m grid): 0.5 climbs, 1.0 blocks
  const g = grid([BOX, 3, 0, -3, 2, 0.5, 6, 0, 0, 0], [BOX, 5, 0, -3, 2, 1.5, 6, 0, 0, 0], [BOX, 7, 0, -3, 2, 3, 6, 0, 0, 0]);
  const q = run(g, settle(g, body()), cmd({ f: 127 }), 200);
  assert.ok(q.x > 3 && q.x <= 5 - PH.hw + 1e-6, `staircase 0.5 / 1.5: stops before the 1 m riser, x=${q.x}`);
  near(q.y, 0.5, 1e-6, 'stands on the first step');
});

test('stairs: walking up climbs every step, walking down stays glued to the ground', () => {
  const items = [[BOX, -6, 0, -2, 6, 3, 4, 0, 0, 0]];
  for (let i = 0; i < 5; i++) items.push([BOX, i, 0, -2, 1, 2.5 - 0.5 * i, 4, 0, 0, 0]);   // tops 2.5, 2, 1.5, 1, 0.5
  const w = raw(...items);
  for (const b of [0, B.SPRINT]) {
    const p = settle(w, body(-3, 3, 0));
    let airborne = 0;
    run(w, p, cmd({ f: 127, b }), 120, PH0, (q) => { if (!q.ground) airborne++; assert.ok(q.vy <= 0, 'never bounces upwards'); });
    assert.ok(p.x > 6, 'reached the bottom');
    near(p.y, 0, 1e-6, 'on the floor');
    assert.equal(airborne, 0, `ticks airborne while walking down (sprint=${!!b})`);
    run(w, p, cmd({ f: 127, yaw: Math.PI, b }), 150);
    assert.ok(p.x < -1, 'walked back up');
    near(p.y, 3, 1e-6, 'on the top platform again');
  }
});

test('ramps: feet follow the slope going up and down, in all four rot directions', () => {
  for (let r = 0; r < 4; r++) {
    const ux = DX[r], uz = DZ[r];                                    // uphill direction
    // ramp spans 0..6 along the uphill axis and -1.5..1.5 across; a 3 m high platform continues for another 6 m
    const span = (a0, a1) => { const xs = [ux * a0 + uz * -1.5, ux * a1 + uz * 1.5], zs = [uz * a0 + ux * -1.5, uz * a1 + ux * 1.5]; return [Math.min(...xs), Math.min(...zs), Math.abs(xs[1] - xs[0]), Math.abs(zs[1] - zs[0])]; };
    const [rx, rz, rsx, rsz] = span(0, 6), [px, pz, psx, psz] = span(6, 12);
    for (const mk of [raw, grid]) {
      const w = mk([RAMP, rx, 0, rz, rsx, 3, rsz, r, 0, 0], [BOX, px, 0, pz, psx, 3, psz, 0, 0, 0]);
      const s = w.solids.find((q) => q.r >= 0);
      assert.equal(s.r, r);
      near(rampTop(s, ux * 0.001, uz * 0.001), 0, 0.01, 'low end'); near(rampTop(s, ux * 5.999, uz * 5.999), 3, 0.01, 'high end');
      near(rampTop(s, ux * 3, uz * 3), 1.5, 1e-9, 'middle');
      const along = (p) => p.x * ux + p.z * uz;
      for (const b of [0, B.SPRINT]) {
        const p = settle(w, body(-3 * ux, 0, -3 * uz));
        let onRamp = 0;
        const check = (q) => {
          const a = along(q);
          // (within hw of the top the footprint already overlaps the platform and the player steps onto it)
          if (a > 0 && a < 6 - PH.hw - 0.01) { onRamp++; near(q.y, rampTop(s, q.x, q.z), 0.02, `rot ${r}: feet on the slope at a=${a.toFixed(2)}`); assert.equal(q.ground, true, `rot ${r}: grounded on the ramp at a=${a.toFixed(2)}`); }
          assert.ok(q.y >= -1e-6 && q.y <= 3 + 1e-6);
          if (a > 0 && a < 6) assert.ok(q.y >= rampTop(s, q.x, q.z) - 0.02, 'never below the slope');
        };
        for (let i = 0; i < 300 && along(p) < 8; i++) run(w, p, cmd({ f: 127, yaw: r * Math.PI / 2, b }), 1, PH0, check);
        assert.ok(along(p) > 7, `rot ${r}: reached the top platform (a=${along(p)})`);
        near(p.y, 3, 1e-6, 'on the platform');
        const up = onRamp;
        for (let i = 0; i < 300 && along(p) > -2; i++) run(w, p, cmd({ f: 127, yaw: r * Math.PI / 2 + Math.PI, b }), 1, PH0, check);
        assert.ok(along(p) < -1, `rot ${r}: back at the bottom`);
        near(p.y, 0, 1e-6, 'on the floor');
        assert.ok(up > 20 && onRamp - up > 20, 'the ramp was actually walked both ways');
      }
      // the high part of the wedge's side is a wall: approach it from the side at a = 5 (surface 2.5 m up)
      const cx = Math.abs(uz), cz = Math.abs(ux);                       // cross axis unit vector
      const side = settle(w, body(ux * 5 + cx * 4, 0, uz * 5 + cz * 4));
      run(w, side, cmd({ f: 127, yaw: Math.atan2(-cz, -cx) }), 120);
      const across = side.x * cx + side.z * cz;
      assert.ok(across >= 1.5 + PH.hw - 1e-6, `rot ${r}: the 2.5 m high side of the ramp blocks (across=${across})`);
    }
  }
});

test('ceilings stop jumps', () => {
  const w = raw([BOX, -3, 2.3, -3, 6, 0.5, 6, 0, 0, 0]);
  const p = settle(w, body());
  let top = 0, hitTick = -1;
  pmove(w, p, cmd({ b: B.JUMP }), DT, PH0);
  run(w, p, cmd(), 90, PH0, (q, i) => { top = Math.max(top, q.y); if (hitTick < 0 && q.vy === 0 && !q.ground) hitTick = i; });
  assert.ok(top + PH.h <= 2.3 + 1e-9, `head never enters the ceiling (top of head ${top + PH.h})`);
  near(top + PH.h, 2.3, 0.01, 'reached the ceiling');
  assert.ok(hitTick >= 0, 'upward velocity was cancelled on impact');
  assert.equal(p.ground, true);
  near(p.y, 0, 1e-9, 'fell back down');
});

test('jump pads launch to roughly the configured apex and distance (all directions, also on the moon)', () => {
  const padArg = (h, d) => ((d / 2) << 4) | h;
  for (const ph of [PH0, physFor(MOD.MOON)]) {
    for (let r = 0; r < 4; r++) {
      for (const [h, d] of [[5, 8], [3, 4], [7, 16], [4, 0]]) {
        const w = grid([PAD, -1, 0, -1, 2, 0.2, 2, r, 0, padArg(h, d)]);
        assert.equal(w.pads.length, 1);
        const p = body(0, 0.01, 0);
        let top = 0, launched = false, landed = false, fxPad = 0, lx = 0, lz = 0;
        for (let i = 0; i < 1200 && !landed; i++) {
          pmove(w, p, cmd(), DT, ph);
          if (p.fx & 4) { fxPad++; launched = true; }
          top = Math.max(top, p.y);
          if (launched && p.ground && !(p.fx & 4)) { landed = true; lx = p.x; lz = p.z; }
          if (launched && d === 0 && p.vy < 0 && p.y < 1) break;        // vertical pad: would bounce forever
        }
        assert.ok(launched, 'pad triggered');
        assert.ok(top > h - 0.2 && top < h + 0.8, `apex for h=${h}: ${top} (g=${ph.g})`);
        if (d) {
          assert.ok(landed, 'landed');
          assert.equal(fxPad, 1, 'launched exactly once');
          near(lx, DX[r] * d, 0.9, `landing x for d=${d} rot=${r}`);
          near(lz, DZ[r] * d, 0.9, `landing z for d=${d} rot=${r}`);
        } else near(Math.hypot(p.x, p.z), 0, 1e-6, 'vertical pad does not move sideways');
      }
    }
  }
});

test('teleporters move the player to the destination, set the exit yaw and do not bounce back', () => {
  const w = grid([TELE, -11, 0, -1, 2, 2.5, 2, 0, 14, 1], [TELE, 9, 0, 4, 2, 2.5, 2, 1, 14, 1], [TELE, 20, 0, 20, 2, 2.5, 2, 2, 14, 7]);
  assert.deepEqual(w.teles.map((t) => t.dest), [1, 0, -1], 'pairs link both ways; a lone channel leads nowhere');
  const p = settle(w, body(-14, 0, 0));
  let tele = 0, at = -1;
  run(w, p, cmd({ f: 127 }), 60, PH0, (q, i) => {
    if (!(q.fx & 8)) return;
    tele++; at = i;
    assert.equal(q.yaw, Math.PI / 2, 'exit yaw is reported in p.yaw on the teleport tick');
    near(q.x, 10, 1e-9, 'x'); near(q.z, 5 + 1.2, 1e-9, 'z'); near(q.y, 0.05, 1e-9, 'y');
    assert.ok(q.vz >= 3 && Math.abs(q.vx) < 1e-9 && q.vy === 0, 'leaves along the exit direction');
  });
  assert.equal(tele, 1, 'teleported exactly once');
  assert.ok(at > 5 && at < 40);
  // being back on the destination pad within the cooldown does nothing, afterwards it works
  const q = settle(w, body(-14, 0, 0));
  let n = 0;
  run(w, q, cmd({ f: 127 }), 30, PH0, (b) => { if (b.fx & 8) n++; });
  assert.equal(n, 1);
  q.x = 10; q.z = 5; q.vx = q.vz = 0;                                   // shove the player back onto the exit pad
  run(w, q, cmd(), 20, PH0, (b) => { if (b.fx & 8) n++; });
  assert.equal(n, 1, 'cooldown prevents an immediate return trip');
  run(w, q, cmd(), 60, PH0, (b) => { if (b.fx & 8) n++; });
  assert.equal(n, 2, 'after the cooldown the pad works again');
  // the lone teleporter is inert
  const l = settle(w, body(21, 0, 21));
  run(w, l, cmd(), 30, PH0, (b) => assert.equal(b.fx & 8, 0));
  // three on one channel form a ring
  const ring = grid([TELE, 0, 0, 0, 2, 2.5, 2, 0, 0, 3], [TELE, 10, 0, 0, 2, 2.5, 2, 0, 0, 3], [TELE, 20, 0, 0, 2, 2.5, 2, 0, 0, 3]);
  assert.deepEqual(ring.teles.map((t) => t.dest), [1, 2, 0]);
});

test('kill plane sits 14 m below the lowest solid (-30 without geometry)', () => {
  assert.equal(raw().killY, -15);
  assert.equal(buildWorld({ items: [] }).killY, -30);
  assert.equal(buildWorld(builtinMap(2)).killY, -7 - 14);
  // a body with no floor keeps falling past it (the Sim turns that into a death; see sim.test.js)
  const w = raw(), p = body(100, 0, 100);
  run(w, p, cmd(), 200);
  assert.ok(p.y < w.killY);
});

test('boxFree and groundBelow', () => {
  const w = raw([BOX, 2, 0, -1, 2, 1, 2, 0, 0, 0], [RAMP, 10, 0, -1, 4, 2, 2, 0, 0, 0]);
  assert.equal(boxFree(w, 0, 0, 0, PH.hw, PH.h), true, 'standing exactly on the floor is free');
  assert.equal(boxFree(w, 0, -0.01, 0, PH.hw, PH.h), false, 'sunk into the floor');
  assert.equal(boxFree(w, 3, 0, 0, PH.hw, PH.h), false, 'inside the box');
  assert.equal(boxFree(w, 3, 1, 0, PH.hw, PH.h), true, 'on top of the box');
  assert.equal(boxFree(w, 1.61, 0, 0, PH.hw, PH.h), false, 'overlapping the box side');
  assert.equal(boxFree(w, 1.59, 0, 0, PH.hw, PH.h), true, 'just beside the box is free');
  assert.equal(boxFree(w, 12, 1, 0, PH.hw, PH.h), true, 'on the ramp surface (top at centre = 1)');
  assert.equal(boxFree(w, 12, 0.9, 0, PH.hw, PH.h), false, 'below the ramp surface');
  assert.equal(groundBelow(w, 0, 0.3, 0, 0.3, 2.5), 0);
  assert.equal(groundBelow(w, 3, 1.3, 0, 0.3, 2.5), 1);
  assert.equal(groundBelow(w, 12, 1.2, 0, 0.3, 2.5), 1);
  assert.equal(groundBelow(w, 100, 0.3, 0, 0.3, 2.5), -Infinity, 'nothing below outside the map');
  assert.equal(groundBelow(w, 0, 5, 0, 0.3, 2.5), -Infinity, 'floor further than `down` away');
});

// ------------------------------------------------------------------ rays

test('rayWorld vs boxes: distances and normals from all six sides', () => {
  const w = buildWorld({ items: [[BOX, 2, 1, 3, 2, 2, 2, 0, 0, 0]] });   // x 2..4, y 1..3, z 3..5
  const cases = [
    [[0, 2, 4], [1, 0, 0], 2, [-1, 0, 0]], [[7, 2, 4], [-1, 0, 0], 3, [1, 0, 0]],
    [[3, -4, 4], [0, 1, 0], 5, [0, -1, 0]], [[3, 9, 4], [0, -1, 0], 6, [0, 1, 0]],
    [[3, 2, 0], [0, 0, 1], 3, [0, 0, -1]], [[3, 2, 9], [0, 0, -1], 4, [0, 0, 1]],
  ];
  for (const [o, d, t, n] of cases) {
    near(rayWorld(w, ...o, ...d, 100), t, 1e-9, `distance from ${o}`);
    assert.deepEqual([hit.nx, hit.ny, hit.nz], n, `normal from ${o}`);
    assert.equal(hit.s, w.solids[0]);
    assert.equal(rayWorld(w, ...o, ...d, t - 0.5), t - 0.5, 'maxT shorter than the hit distance: miss');
    assert.equal(hit.s, null);
    assert.equal(rayWorld(w, ...o, -d[0], -d[1], -d[2], 50), 50, 'pointing away: miss');
  }
  // oblique ray: hits the -x face first
  const l = Math.hypot(4, 1), t = rayWorld(w, 0, 1.5, 4.5, 4 / l, 1 / l, 0, 100);
  near(t, 2 * l / 4, 1e-9, 'oblique distance');
  assert.deepEqual([hit.nx, hit.ny, hit.nz], [-1, 0, 0]);
  // oblique ray that enters through the top
  const l2 = Math.hypot(1, 2), t2 = rayWorld(w, 2.5, 5, 4, 1 / l2, -2 / l2, 0, 100);
  near(t2, l2, 1e-9, 'oblique from above');
  assert.deepEqual([hit.nx, hit.ny, hit.nz], [0, 1, 0]);
  // axis-parallel rays that pass beside the box (zero direction components) miss
  assert.equal(rayWorld(w, 0, 2, 5.5, 1, 0, 0, 100), 100);
  assert.equal(rayWorld(w, 0, 3.5, 4, 1, 0, 0, 100), 100);
  assert.equal(rayWorld(w, 1.5, -4, 4, 0, 1, 0, 100), 100);
  assert.equal(rayWorld(w, 3, 0.5, 0, 0, 0, 1, 100), 100);
  assert.equal(hit.s, null);
  // a ray starting inside a solid reports an immediate hit (the projectile spawn check relies on this)
  assert.equal(rayWorld(w, 3, 2, 4, 1, 0, 0, 100), 0);
  assert.equal(hit.s, w.solids[0]);
  assert.equal(rayWorld(w, 3, 2, 4, 0, 0, -1, 100), 0);
  // nearest of several solids wins, regardless of order
  const w2 = buildWorld({ items: [[BOX, 10, 0, -1, 1, 2, 2, 0, 0, 0], [BOX, 5, 0, -1, 1, 2, 2, 0, 0, 0], [BOX, 20, 0, -1, 1, 2, 2, 0, 0, 0]] });
  assert.equal(rayWorld(w2, 0, 1, 0, 1, 0, 0, 100), 5);
  assert.equal(hit.s, w2.solids[1]);
  assert.equal(rayWorld(w2, 30, 1, 0, -1, 0, 0, 100), 9);
  assert.equal(hit.s, w2.solids[2]);
  // empty world
  assert.equal(rayWorld(buildWorld({ items: [] }), 0, 0, 0, 1, 0, 0, 42), 42);
});

test('rayWorld vs ramps: the slanted surface is hit, in all four rot directions', () => {
  for (let r = 0; r < 4; r++) {
    const ux = DX[r], uz = DZ[r], cx = Math.abs(uz), cz = Math.abs(ux);   // uphill and cross-axis unit vectors
    const xs = [ux * 0 + cx * -2, ux * 8 + cx * 2], zs = [uz * 0 + cz * -2, uz * 8 + cz * 2];
    const w = buildWorld({ items: [[RAMP, Math.min(...xs), 0, Math.min(...zs), Math.abs(xs[1] - xs[0]), 4, Math.abs(zs[1] - zs[0]), r, 0, 0]] });   // 8 long, 4 high, 4 wide
    const s = w.solids[0], len = Math.hypot(8, 4);
    // straight down at several points: distance matches rampTop, normal is the slope normal (tilted downhill)
    for (const a of [0.5, 2, 4, 6, 7.5]) for (const c of [-1.5, 0, 1.5]) {
      const x = ux * a + cx * c, z = uz * a + cz * c;
      const t = rayWorld(w, x, 10, z, 0, -1, 0, 100);
      near(t, 10 - rampTop(s, x, z), 1e-9, `rot ${r} vertical ray at a=${a}`);
      near(10 - t, a / 2, 1e-9, 'height = half the distance along');
      near(hit.nx, -ux * 4 / len, 1e-9, 'nx'); near(hit.ny, 8 / len, 1e-9, 'ny'); near(hit.nz, -uz * 4 / len, 1e-9, 'nz');
    }
    // horizontal ray travelling uphill at height 1 hits the slope where the surface is 1 m high (a = 2)
    let t = rayWorld(w, -ux * 3, 1, -uz * 3, ux, 0, uz, 100);
    near(t, 5, 1e-9, `rot ${r}: uphill ray`);
    near(hit.ny, 8 / len, 1e-9, 'slope normal');
    // from behind, the tall back face is a plain wall at a = 8
    t = rayWorld(w, ux * 12, 1, uz * 12, -ux, 0, -uz, 100);
    near(t, 4, 1e-9, `rot ${r}: back face`);
    assert.deepEqual([hit.nx + 0, hit.ny + 0, hit.nz + 0], [ux + 0, 0, uz + 0]);
    // a ray skimming above the slope, parallel to it, misses
    assert.equal(rayWorld(w, -ux * 2, 0.2, -uz * 2, ux * 8 / len, 4 / len, uz * 8 / len, 50), 50, `rot ${r}: parallel above the slope`);
    // a ray through the empty upper half of the ramp's bounding box misses
    assert.equal(rayWorld(w, ux * 1 - cx * 5, 3, uz * 1 - cz * 5, cx, 0, cz, 50), 50, `rot ${r}: above the low end, crossing sideways`);
    // ...but lower down it hits the side face
    t = rayWorld(w, ux * 6 - cx * 5, 1, uz * 6 - cz * 5, cx, 0, cz, 50);
    near(t, 3, 1e-9, `rot ${r}: side face`);
    // starting inside the wedge: immediate hit; starting in the bbox but above the slope: free until the slope
    assert.equal(rayWorld(w, ux * 6, 1, uz * 6, 0, 1, 0, 50), 0, 'inside the wedge');
    near(rayWorld(w, ux * 2, 3, uz * 2, 0, -1, 0, 50), 2, 1e-9, 'above the slope inside the bbox');
    assert.equal(rayWorld(w, ux * 2, 3, uz * 2, 0, 1, 0, 50), 50, 'upwards from above the slope: free');
    // los agrees
    assert.equal(los(w, -ux * 3, 0.5, -uz * 3, ux * 12, 0.5, uz * 12), false);
    assert.equal(los(w, -ux * 3, 0.5, -uz * 3, ux * 1, 3, uz * 1), true, 'point above the low end is visible');
  }
});

test('rayBox', () => {
  const bx = [1, 1, 1, 3, 3, 3];
  near(rayBox(-2, 2, 2, 1, 0, 0, ...bx, 100), 3, 1e-12, 'entry distance');
  near(rayBox(2, 2, 9, 0, 0, -1, ...bx, 100), 6, 1e-12, 'from +z');
  near(rayBox(2, -5, 2, 0, 1, 0, ...bx, 100), 6, 1e-12, 'from below');
  assert.equal(rayBox(-2, 2, 2, 1, 0, 0, ...bx, 2.9), -1, 'beyond maxT');
  assert.equal(rayBox(-2, 2, 2, -1, 0, 0, ...bx, 100), -1, 'pointing away');
  assert.equal(rayBox(-2, 5, 2, 1, 0, 0, ...bx, 100), -1, 'parallel, outside the slab');
  assert.equal(rayBox(-2, 2, 3.5, 1, 0, 0, ...bx, 100), -1, 'parallel, beside');
  assert.equal(rayBox(2, 2, 2, 1, 0, 0, ...bx, 100), 0, 'origin inside');
  assert.equal(rayBox(2, 2, 2, 0, 0, 0, ...bx, 100), 0, 'zero direction inside');
  assert.equal(rayBox(9, 9, 9, 0, 0, 0, ...bx, 100), -1, 'zero direction outside');
  const l = Math.hypot(1, 1, 1);
  near(rayBox(0, 0, 0, 1 / l, 1 / l, 1 / l, ...bx, 100), l, 1e-12, 'through the corner diagonal');
  assert.equal(rayBox(0, 0, 0, 1 / l, 1 / l, -1 / l, ...bx, 100), -1);
  // randomised cross-check against dense sampling along the ray
  const r = rng(99), inside = (x, y, z, e) => x >= 1 - e && x <= 3 + e && y >= 1 - e && y <= 3 + e && z >= 1 - e && z <= 3 + e;
  let hits = 0;
  for (let i = 0; i < 500; i++) {
    const o = [r() * 8 - 2, r() * 8 - 2, r() * 8 - 2]; let d = [r() * 5 - 0.5 - o[0], r() * 5 - 0.5 - o[1], r() * 5 - 0.5 - o[2]];
    const dl = Math.hypot(...d); d = d.map((v) => v / dl);
    const t = rayBox(...o, ...d, ...bx, 20);
    let first = -1;
    for (let s = 0; s <= 20 && first < 0; s += 0.01) if (inside(o[0] + d[0] * s, o[1] + d[1] * s, o[2] + d[2] * s, 0)) first = s;
    if (first >= 0) { hits++; assert.ok(t >= 0, 'sampling found the box, rayBox must too'); near(t, first, 0.011, 'entry distance vs sampling'); }
    else if (t >= 0) assert.ok(inside(o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t, 1e-6), 'a grazing hit missed by sampling must still lie on the box');
  }
  assert.ok(hits > 50, 'the random rays did hit the box often enough');
});

test('los: walls block, gaps do not, order of the end points does not matter', () => {
  const w = grid([BOX, 5, 0, -5, 0.5, 4, 10, 0, 0, 0]);
  assert.equal(los(w, 0, 1.6, 0, 10, 1.6, 0), false);
  assert.equal(los(w, 10, 1.6, 0, 0, 1.6, 0), false);
  assert.equal(los(w, 0, 1.6, 0, 4, 1.6, 0), true);
  assert.equal(los(w, 0, 1.6, 0, 10, 1.6, 12), true, 'around the end of the wall');
  assert.equal(los(w, 0, 5, 0, 10, 5, 0), true, 'over the wall');
  assert.equal(los(w, 0, 1.6, 0, 10, 0.5, 0), false);
  assert.equal(los(w, 0, 1.6, 0, 0, 1.6, 0), true, 'same point');
  assert.equal(los(w, 0, 1.6, 0, 0, -0.5, 0), false, 'into the floor');
  assert.equal(los(w, 0, 1.6, 0, 0, 0.02, 0), true, 'down to just above the floor');
});

test('doors block movement and rays when closed and neither when open', () => {
  const mk = () => grid([BOX, 5, 0, -10, 0.5, 4, 8, 0, 0, 0], [DOOR, 5, 0, -2, 0.5, 3, 4, 0, 0, 0], [BOX, 5, 0, 2, 0.5, 4, 8, 0, 0, 0], [BOX, 5, 3, -2, 0.5, 1, 4, 0, 0, 0]);
  let w = mk();
  assert.equal(w.doors.length, 1);
  assert.equal(w.doors[0].open, 0);
  assert.equal(rayWorld(w, 0, 1.5, 0, 1, 0, 0, 50), 5, 'closed door stops the ray');
  assert.equal(los(w, 0, 1.5, 0, 10, 1.5, 0), false);
  let p = run(w, settle(w, body()), cmd({ f: 127 }), 120);
  assert.ok(p.x <= 5 - PH.hw + 1e-6, 'closed door stops the player');
  w.doors[0].open = 1;
  assert.equal(rayWorld(w, 0, 1.5, 0, 1, 0, 0, 50), 50, 'open door lets the ray through');
  assert.equal(los(w, 0, 1.5, 0, 10, 1.5, 0), true);
  assert.equal(rayWorld(w, 0, 3.5, 0, 1, 0, 0, 50), 5, 'the lintel above is still solid');
  p = run(w, settle(w, body()), cmd({ f: 127 }), 120);
  assert.ok(p.x > 8, 'open door lets the player through');
  // updateDoors: opens for a living player nearby, ignores dead and distant ones, closes again
  w = mk();
  const d = w.doors[0];
  updateDoors(w, [{ alive: false, x: 4, y: 0, z: 0 }, { alive: true, x: -20, y: 0, z: 0 }, { alive: true, x: 4, y: 9, z: 0 }], 0.5);
  assert.equal(d.open, 0);
  const pl = [{ alive: true, x: 3, y: 0, z: 0 }];
  let ticks = 0;
  while (rayWorld(w, 0, 1.5, 0, 1, 0, 0, 50) < 50 && ticks < 100) { updateDoors(w, pl, DT); ticks++; }
  assert.ok(ticks > 3 && ticks < 20, `passable ${ticks} ticks after approaching`);
  for (let i = 0; i < 60; i++) updateDoors(w, pl, DT);
  assert.equal(d.open, 1);
  pl[0].x = -20;
  for (let i = 0; i < 60; i++) updateDoors(w, pl, DT);
  assert.equal(d.open, 0, 'closes when everyone has left');
  assert.equal(rayWorld(w, 0, 1.5, 0, 1, 0, 0, 50), 5);
  // walking at a closed door with the per-tick update lets a player pass
  w = mk();
  const q = settle(w, body(-3, 0, 0)); q.alive = true;
  run(w, q, cmd({ f: 127 }), 180, PH0, () => updateDoors(w, [q], DT));
  assert.ok(q.x > 8, 'a player who walks at a door gets through');
});

test('built-in maps: every spawn point is free and stands on solid ground', () => {
  for (let i = 0; i < 6; i++) {
    const w = buildWorld(builtinMap(i));
    assert.ok(w.spawns.length >= 4);
    w.spawns.forEach((s, k) => {
      assert.ok(boxFree(w, s.x, s.y + 0.02, s.z, PH.hw, PH.h), `map ${i} spawn ${k} is not inside geometry`);
      near(groundBelow(w, s.x, s.y + 0.02, s.z, PH.hw, 0.5), s.y, 1e-6, `map ${i} spawn ${k} ground height`);
      const p = settle(w, body(s.x, s.y + 0.02, s.z));
      near(p.y, s.y, 1e-6, `map ${i} spawn ${k}: player rests at spawn height`);
    });
  }
});
