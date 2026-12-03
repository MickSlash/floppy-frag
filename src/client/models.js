// Every model in the game is generated here from a handful of primitives: the level mesh,
// the "Floppies" (disk-headed robots), weapons assembled from reusable parts, projectiles and pickups.
import { T, DX, DZ, PK } from '../shared/defs.js';
import { THEMES } from '../shared/maps.js';
import { MB, hsl, rgb, m4, trs } from './gl.js';
import { rng } from '../shared/util.js';

const GREY = [0.32, 0.34, 0.4], DARK = [0.13, 0.14, 0.18], WHITE = [0.95, 0.95, 0.92], METAL = [0.72, 0.75, 0.8];
const mul = (c, k) => [c[0] * k, c[1] * k, c[2] * k];

/**
 * Static level geometry. Returns {solid, glow} vertex arrays: `glow` holds translucent emissive pieces
 * (hazards, portals). Doors and pickups are separate dynamic objects.
 */
export function buildLevel(map, world) {
  const th = THEMES[map.theme], pal = th.pal, a = new MB(), g = new MB();
  map.items.forEach((it, idx) => {
    const [t, x, y, z, sx, sy, sz, rot, col, arg] = it;
    const k = 0.94 + ((idx * 2654435761) >>> 24) / 255 * 0.12;        // per-piece brightness jitter
    const c = mul(rgb(pal[col]), k), cx = x + sx / 2, cz = z + sz / 2;
    switch (t) {
      case T.BOX:
        if (arg === 1) a.cyl(cx, y + sy / 2, cz, Math.min(sx, sz) / 2, Math.min(sx, sz) / 2, sy, 12, c);
        else a.box(x, y, z, sx, sy, sz, c, 0, true);
        break;
      case T.RAMP: a.ramp(x, y, z, sx, sy, sz, rot, c, true); break;
      case T.PAD: {
        a.box(x, y, z, sx, sy, sz, DARK, 0);
        a.box(x + 0.15, y + sy, z + 0.15, sx - 0.3, 0.04, sz - 0.3, c, 1);
        const d = arg >> 4 ? rot : -1;                                   // chevrons show the launch direction
        for (let i = 0; i < 2; i++) {
          const o = 0.3 + i * 0.45;
          if (d < 0) a.box(cx - o / 1.2, y + sy + 0.04, cz - o / 1.2, o / 0.6, 0.03, o / 0.6, i ? c : WHITE, 1);
          else a.box(cx + DX[d] * (o - 0.5) - (DX[d] ? 0.1 : 0.5), y + sy + 0.04, cz + DZ[d] * (o - 0.5) - (DZ[d] ? 0.1 : 0.5), DX[d] ? 0.2 : 1, 0.03, DZ[d] ? 0.2 : 1, WHITE, 1);
        }
        break;
      }
      case T.TELE: {
        const w = rot & 1 ? sx : sz, along = rot & 1;                     // frame faces the exit direction
        const px = (o) => (along ? [x + o, z + sz / 2 - 0.1] : [x + sx / 2 - 0.1, z + o]);
        for (const o of [0, w - 0.2]) { const [bx, bz] = px(o); a.box(bx, y, bz, 0.2, sy, 0.2, DARK); }
        const [tx, tz] = px(0);
        a.box(tx, y + sy - 0.2, tz, along ? w : 0.2, 0.2, along ? 0.2 : w, c, 1);
        g.box(along ? x + 0.2 : cx - 0.05, y + 0.05, along ? cz - 0.05 : z + 0.2, along ? w - 0.4 : 0.1, sy - 0.25, along ? 0.1 : w - 0.4, c, 1);
        break;
      }
      case T.HAZ: g.box(x, y, z, sx, sy, sz, c, 1); a.box(x, y, z, sx, 0.05, sz, mul(c, 0.5), 1); break;
      case T.LIGHT: a.ball(cx, y + sy / 2, cz, 0.22, 0.22, 0.22, c, 1, 6); a.box(cx - 0.03, y + sy / 2, cz - 0.03, 0.06, 0.5, 0.06, DARK); break;
      case T.DECO: {
        const cy = y + sy / 2;
        if (arg === 1) a.cyl(cx, cy, cz, Math.min(sx, sz) / 2, Math.min(sx, sz) / 2, sy, 10, c, 0.6);
        else if (arg === 2) { // pyramid roof
          const p = [cx, y + sy, cz];
          a.tri([x, y, z + sz], [x + sx, y, z + sz], p, c).tri([x + sx, y, z], [x, y, z], p, mul(c, 0.85))
            .tri([x + sx, y, z + sz], [x + sx, y, z], p, mul(c, 0.92)).tri([x, y, z], [x, y, z + sz], p, mul(c, 0.8));
        } else if (arg === 3) a.ball(cx, cy, cz, sx / 2, sy / 2, sz / 2, c, 0.15);
        else if (arg === 5) { a.cyl(cx, y + sy * 0.2, cz, 0.15, 0.12, sy * 0.4, 6, pal[7]); a.cyl(cx, y + sy * 0.65, cz, Math.min(sx, sz) * 0.7, 0, sy * 0.7, 7, pal[0]); }
        else a.box(x, y, z, sx, sy, sz, c, 0.7);
        break;
      }
    }
  });
  a.bake(world.lights, pal);
  return { solid: a.data(), glow: g.data() };
}

/** A unit door slab (scaled per door at draw time). */
export function doorMesh(col) {
  const m = new MB();
  m.box(0, 0, 0, 1, 1, 1, col, 0);
  m.box(0.1, 0.45, -0.02, 0.8, 0.1, 1.04, WHITE, 0.6);
  return m.data();
}

/**
 * Floppy robot parts, in local space with +X forward and the origin at each part's pivot.
 * Returns {body, head, arm, leg, hat} vertex arrays. Mobs ("Glitches") are darker with angry eyes.
 */
export function floppyParts(hue, mob, team) {
  const main = mob ? [0.2, 0.08, 0.25] : hsl(hue, 0.7, 0.52), dark = mul(main, 0.55);
  const trim = team === 1 ? [0.95, 0.25, 0.25] : team === 2 ? [0.25, 0.5, 1] : mul(main, 1.35);
  const P = {};
  let m = new MB();                                           // torso: pivot at the hips
  m.cbox(0, 0.3, 0, 0.3, 0.5, 0.46, main);
  m.cbox(0, 0.06, 0, 0.32, 0.1, 0.48, trim);                  // belt shows the team colour
  m.cbox(0.16, 0.36, 0, 0.02, 0.2, 0.26, WHITE, 0.3);          // chest label
  m.cbox(0.17, 0.4, 0, 0.02, 0.03, 0.2, dark); m.cbox(0.17, 0.33, 0, 0.02, 0.03, 0.2, dark);
  m.cbox(-0.19, 0.34, 0, 0.1, 0.32, 0.3, dark);               // backpack
  P.body = m.data();
  m = new MB();                                               // head: a 3.5" floppy disk, pivot at the neck
  m.cbox(0, 0.36, 0, 0.16, 0.66, 0.66, main);
  m.cbox(0.085, 0.52, 0.02, 0.02, 0.26, 0.36, METAL);         // metal shutter
  m.cbox(0.095, 0.52, 0.09, 0.02, 0.2, 0.1, DARK);            // shutter window
  m.cbox(0.085, 0.17, 0, 0.02, 0.24, 0.5, WHITE, 0.25);       // label = face
  const eye = mob ? [1, 0.1, 0.2] : DARK;
  for (const s of [-1, 1]) {
    m.cbox(0.1, 0.2, s * 0.13, 0.02, mob ? 0.06 : 0.11, 0.09, eye, mob ? 1 : 0);
    if (!mob) m.cbox(0.112, 0.225, s * 0.13 + 0.02, 0.01, 0.035, 0.03, WHITE, 1);
  }
  m.cbox(0.1, 0.09, 0, 0.02, 0.025, mob ? 0.3 : 0.14, mob ? eye : [0.85, 0.3, 0.3], mob ? 1 : 0);   // mouth
  m.cbox(0, 0.66, -0.27, 0.17, 0.08, 0.1, dark);              // write-protect notch
  P.head = m.data();
  m = new MB();                                               // arm: pivot at the shoulder, hangs down
  m.cbox(0, -0.16, 0, 0.12, 0.34, 0.12, dark);
  m.cbox(0.02, -0.36, 0, 0.15, 0.13, 0.15, WHITE);
  P.arm = m.data();
  m = new MB();                                               // leg: pivot at the hip
  m.cbox(0, -0.2, 0, 0.14, 0.4, 0.15, dark);
  m.cbox(0.05, -0.4, 0, 0.28, 0.1, 0.18, GREY);
  P.leg = m.data();
  m = new MB();                                               // hat variants by hue so players are recognisable
  const kind = mob ? 3 : ((hue / 7) | 0) % 4;
  if (kind === 0) { m.cbox(0, 0.76, 0.2, 0.03, 0.2, 0.03, GREY); m.ball(0, 0.9, 0.2, 0.06, 0.06, 0.06, trim, 1, 5); }
  else if (kind === 1) { m.cbox(0.02, 0.72, 0, 0.3, 0.06, 0.5, trim); m.cbox(0.2, 0.7, 0, 0.16, 0.03, 0.4, trim); }
  else if (kind === 2) { m.cbox(0, 0.74, 0, 0.04, 0.1, 0.04, GREY); m.cbox(0, 0.8, 0, 0.5, 0.02, 0.07, WHITE); m.cbox(0, 0.8, 0, 0.07, 0.02, 0.5, WHITE); }
  else for (const s of [-1, 1]) m.cyl(0, 0.78, s * 0.2, 0.07, 0, 0.2, 4, [1, 0.1, 0.3], 0.6);
  P.hat = m.data();
  return P;
}

/** Colours used by a weapon (also by its projectiles, tracers and particles). */
export function weaponColors(def) {
  // the Redline body (8) carries energy cells in the complementary colour: red hull, cyan plasma
  return { main: hsl(def.hue, 0.72, 0.52), acc: hsl((def.hue + 40) % 360, 0.85, 0.6), glow: hsl((def.hue + (def.body === 8 ? 190 : def.body === 9 ? 25 : def.body === 12 ? 18 : def.body === 13 ? 220 : 0)) % 360, 0.95, 0.65) };
}

/** Light colour of a two-protocol device for mode 0 / 1 (the second sits 135 degrees round the colour wheel). */
export const modeCol = (def, mi) => hsl((def.hue + (mi ? 135 : 0)) % 360, 0.95, 0.62);

/** Length from grip to muzzle for each body shape (before size scaling). */
const MUZZLE = [0.3, 0.62, 0.42, 0.56, 0.86, 0.5, 0.42, 0.46, 0.93, 1.16, 1.12, 0.42, 1.02, 1.08];
export const muzzleOf = (def) => MUZZLE[def.body] * def.size;

/**
 * Weapon model built from a body shape plus optional parts (bitmask), pointing along +X with the
 * grip at the origin. Built-in and editor-made weapons use exactly the same generator.
 */
export function weaponMesh(def, lod = 0, part = 0) {
  if (def.body === 13) return part > (lod ? 2 : 14) ? null : blah(def, lod, part);
  // any weapon may carry the decorative characters (def.chr): pieces 6-14, or merged into the whole model
  if (part > 5) return def.chr && !lod ? blah(def, lod, part) : null;
  const b = bodyMesh(def, lod, part);
  if (!b || !def.chr || !(part === 0 || (lod && part === 1))) return b;
  const k = blah(def, lod, -1), o = new Float32Array(b.length + k.length);
  o.set(b); o.set(k, b.length);
  return o;
}
function bodyMesh(def, lod, part) {
  if (def.body === 8) return part > 2 ? null : redline(def, lod, part);
  if (def.body === 9) return arcx(def, lod, part);
  if (def.body === 12) return part > 4 ? null : volt(def, lod, part);
  if (def.body > 9) return part > 2 ? null : (def.body > 10 ? bombGun : spikex)(def, lod, part);
  if (part >= 2) return null;
  const { main, acc, glow } = weaponColors(def), m = new MB(), s = m4();
  trs(s, 0, 0, 0, 0, 0, 0, def.size);
  m.at(s);
  const L = MUZZLE[def.body], p = def.parts;
  m.cbox(-0.02, -0.09, 0, 0.07, 0.16, 0.05, DARK);                       // grip
  switch (def.body) {
    case 0: m.cbox(0.1, 0.03, 0, 0.3, 0.1, 0.06, main); m.cbox(0.27, 0.03, 0, 0.06, 0.06, 0.04, GREY); break;
    case 1: m.cbox(0.12, 0.03, 0, 0.42, 0.11, 0.07, main); m.cyl(0.47, 0.04, 0, 0.022, 0.022, 0.3, 6, GREY, 0, 'x'); m.cbox(0.3, -0.03, 0, 0.16, 0.05, 0.06, DARK); break;
    case 2: m.cbox(0.1, 0.03, 0, 0.34, 0.13, 0.07, main); m.cyl(0.33, 0.04, 0, 0.03, 0.03, 0.18, 6, GREY, 0, 'x'); m.cbox(0.22, -0.07, 0, 0.05, 0.1, 0.05, DARK); break;
    case 3: for (const z of [-0.03, 0.03]) m.cyl(0.3, 0.05, z, 0.034, 0.034, 0.52, 7, GREY, 0, 'x'); m.cbox(0.06, 0.03, 0, 0.26, 0.12, 0.09, main); m.cbox(0.3, -0.02, 0, 0.16, 0.06, 0.11, acc); break;
    case 4: m.cbox(0.1, 0.03, 0, 0.36, 0.09, 0.06, main); m.cyl(0.55, 0.04, 0, 0.018, 0.018, 0.62, 6, GREY, 0, 'x'); m.cbox(0.4, 0.04, 0, 0.1, 0.05, 0.05, acc); break;
    case 5: m.cyl(0.14, 0.07, 0, 0.085, 0.085, 0.66, 8, main, 0, 'x'); m.cyl(0.47, 0.07, 0, 0.1, 0.1, 0.06, 8, DARK, 0, 'x'); m.cyl(-0.2, 0.07, 0, 0.1, 0.07, 0.06, 8, GREY, 0, 'x'); break;
    case 6: m.ball(0.1, 0.06, 0, 0.16, 0.12, 0.1, main, 0, 7); m.cyl(0.32, 0.06, 0, 0.07, 0.035, 0.22, 7, acc, 0, 'x'); m.ball(0.02, 0.15, 0, 0.06, 0.06, 0.06, glow, 1, 5); break;
    default: m.cbox(0.06, 0.04, 0, 0.26, 0.12, 0.09, main); m.cyl(0.32, 0.05, 0, 0.04, 0.17, 0.28, 8, acc, 0.2, 'x'); m.ball(0.3, 0.05, 0, 0.05, 0.05, 0.05, glow, 1, 5);
  }
  if (p & 1) { m.cyl(0.1, 0.13, 0, 0.03, 0.03, 0.2, 6, DARK, 0, 'x'); m.cyl(0.21, 0.13, 0, 0.034, 0.034, 0.02, 6, glow, 1, 'x'); }   // scope
  if (p & 2) { m.cbox(-0.2, 0.02, 0, 0.24, 0.07, 0.05, DARK); m.cbox(-0.31, -0.01, 0, 0.04, 0.14, 0.06, main); }                       // stock
  if (p & 4) m.cbox(0.12, -0.1, 0, 0.07, 0.18, 0.04, acc);                                                                              // magazine
  if (p & 8) m.cyl(0.14, -0.08, 0, 0.09, 0.09, 0.06, 8, acc, 0, 'z');                                                                   // drum
  if (p & 16) for (const [y, z, sy, sz] of [[0.18, 0, 0.12, 0.015], [0.07, 0.11, 0.015, 0.12], [0.07, -0.11, 0.015, 0.12]]) m.cbox(-0.14, y, z, 0.14, sy, sz, acc);   // fins
  if (p & 32) { m.cyl(0.02, 0.15, 0.05, 0.045, 0.045, 0.2, 6, glow, 0.8, 'x'); m.cyl(0.02, 0.15, -0.05, 0.045, 0.045, 0.2, 6, acc, 0, 'x'); }   // tanks
  if (p & 64) m.cyl(L - 0.03, MUZZLE[def.body] > 0.45 ? 0.05 : 0.04, 0, 0.06, 0.06, 0.03, 8, acc, 0.5, 'x');                             // muzzle ring
  if (p & 128) { m.cbox(-0.06, 0.2, 0.03, 0.012, 0.26, 0.012, GREY); m.ball(-0.06, 0.34, 0.03, 0.025, 0.025, 0.025, glow, 1, 5); }     // antenna
  if (p & 256) for (let i = 0; i < 3; i++) m.cyl(0.24 + i * 0.07, 0.045, 0, 0.055, 0.055, 0.025, 8, glow, 1, 'x');                       // coils
  if (p & 512) m.cbox(0.2, 0.03, 0, 0.14, 0.03, 0.085, acc);                                                                             // side stripe
  if (p & 1024) m.cyl(L + 0.06, 0.0, 0, 0.02, 0, 0.16, 4, METAL, 0, 'x');                                                                // spike
  if (p & 2048) { m.ball(0.05, 0.2, 0, 0.07, 0.065, 0.065, [1, 0.85, 0.1], 0.1, 6); m.cyl(0.13, 0.19, 0, 0.03, 0, 0.07, 4, [1, 0.5, 0.1], 0, 'x'); m.cbox(0.08, 0.22, 0.05, 0.02, 0.02, 0.02, DARK); m.cbox(0.08, 0.22, -0.05, 0.02, 0.02, 0.02, DARK); }   // rubber duck mascot
  return m.data();
}

/** Extrude a convex polygon drawn counter-clockwise in the X-Y plane from z0 to z1. */
function prism(m, pts, z0, z1, col, e = 0) {
  const n = pts.length, side = mul(col, 0.84);
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    m.quad([a[0], a[1], z1], [a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], side, e);
  }
  for (let i = 1; i < n - 1; i++) {
    m.tri([pts[0][0], pts[0][1], z1], [pts[i][0], pts[i][1], z1], [pts[i + 1][0], pts[i + 1][1], z1], col, e);
    m.tri([pts[0][0], pts[0][1], z0], [pts[i + 1][0], pts[i + 1][1], z0], [pts[i][0], pts[i][1], z0], col, e);
  }
}
/** Scale a polygon about a centre (window frame -> glow ring -> dark glass). */
const inset = (pts, cx, cy, k) => pts.map(([x, y]) => [cx + (x - cx) * k, cy + (y - cy) * k]);

/**
 * R-144 Redline plasma rifle (weapon body 8), modelled after the author's concept drawing:
 * long angular red hull, white side armour with two windows, black core, open triangular rear
 * handle, raised sight, rectangular barrel and cyan energy cells.
 *   lod 0: full model (first person, pickups, editor)   lod 1: simplified (other players)
 *   part 0: everything   1: hull only   2: energy cells only (drawn separately so they can change colour)
 */
function redline(def, lod, part) {
  const c = weaponColors(def), RED = c.main, RED2 = mul(c.main, 0.78), CY = c.glow, m = new MB(), s = m4();
  trs(s, 0.13 * def.size, 0.07 * def.size, 0, 0, 0, 0, def.size);        // the hand holds the rear handle
  m.at(s);
  const hull = part !== 2, cells = part !== 1, B = (x0, y0, x1, y1, z, col, e) => m.box(x0, y0, -z, x1 - x0, y1 - y0, z * 2, col, e);
  const both = (fn) => { fn(1); fn(-1); };
  if (hull) {
    prism(m, [[-0.17, 0], [-0.05, -0.02], [-0.03, 0.135], [-0.13, 0.135], [-0.185, 0.085]], -0.042, 0.042, RED);            // rear cap
    prism(m, [[-0.13, 0.085], [0.6, 0.085], [0.625, 0.11], [0.585, 0.138], [-0.1, 0.138]], -0.04, 0.04, RED);               // top spine
    prism(m, [[-0.1, 0.03], [-0.04, -0.036], [0.36, -0.036], [0.5, 0.03], [0.44, 0.086], [-0.03, 0.086]], -0.048, 0.048, WHITE);   // side armour
    B(0.36, -0.036, 0.62, 0.086, 0.04, DARK);                                                                                // black core
    prism(m, [[0.6, -0.062], [0.665, -0.04], [0.665, 0.1], [0.63, 0.132], [0.6, 0.132]], -0.045, 0.045, RED);               // nose
    B(0.4, -0.062, 0.62, -0.036, 0.043, RED2);                                                                               // lower rail
    // rectangular barrel: red top, dark underside, red end cap
    B(0.665, 0.022, 0.8, 0.05, 0.026, RED); B(0.665, -0.03, 0.8, 0.0, 0.026, DARK); B(0.79, -0.034, 0.815, 0.054, 0.029, RED2);
    // open triangular handle
    prism(m, [[-0.262, -0.172], [-0.03, -0.172], [-0.042, -0.14], [-0.238, -0.14]], -0.024, 0.024, RED);              // long bottom bar
    prism(m, [[-0.262, -0.172], [-0.238, -0.14], [-0.158, 0.008], [-0.19, 0.008]], -0.024, 0.024, RED2);              // slanted rear bar
    prism(m, [[-0.03, -0.172], [0.012, -0.036], [-0.022, -0.03], [-0.066, -0.14]], -0.024, 0.024, RED2);              // front bar up to the armour
    // raised sight
    prism(m, [[-0.065, 0.138], [0.0, 0.138], [0.02, 0.192], [-0.03, 0.192]], -0.016, 0.016, RED);
    B(-0.035, 0.192, 0.1, 0.216, 0.03, RED);
    if (!lod) {
      B(-0.085, 0.138, 0.045, 0.156, 0.03, DARK); B(0.02, 0.174, 0.09, 0.192, 0.024, DARK);
      B(0.1, 0.138, 0.5, 0.158, 0.03, DARK);                                                                                 // top rail + ribs
      for (let i = 0; i < 7; i++) B(0.12 + i * 0.054, 0.158, 0.146 + i * 0.054, 0.167, 0.03, GREY);
      B(0.5, 0.138, 0.565, 0.166, 0.034, RED);
      B(0.2, -0.058, 0.31, -0.036, 0.03, RED2);                                                                              // tag under the armour
      both((k) => {
        const z0 = k > 0 ? 0.048 : -0.053, z1 = z0 + 0.005;
        prism(m, [[-0.15, 0.03], [-0.11, 0.03], [-0.13, 0.072]], k > 0 ? 0.042 : -0.046, k > 0 ? 0.046 : -0.042, WHITE);   // emblem
        for (let i = 0; i < 3; i++) { const x = 0.355 + i * 0.03; prism(m, [[x, 0.0], [x + 0.012, 0.0], [x + 0.042, 0.06], [x + 0.03, 0.06]], z0, z1, RED); }   // three slashes
      });
    }
  }
  // the two side windows: red frame, glowing ring, dark glass
  const HEX = [[0.015, 0.025], [0.04, -0.016], [0.16, -0.016], [0.185, 0.025], [0.16, 0.066], [0.04, 0.066]];
  const REC = [[0.225, -0.004], [0.315, -0.004], [0.315, 0.062], [0.225, 0.062]];
  both((k) => {
    const z = (a, b) => (k > 0 ? [0.048 + a, 0.048 + b] : [-0.048 - b, -0.048 - a]);
    for (const [P, cx, cy] of [[HEX, 0.1, 0.025], [REC, 0.27, 0.029]]) {
      if (hull && !lod) prism(m, P, ...z(0, 0.006), RED);
      if (cells) prism(m, inset(P, cx, cy, lod ? 0.9 : 0.8), ...z(0, lod ? 0.006 : 0.0075), CY, 1);
      if (hull && !lod) prism(m, inset(P, cx, cy, 0.6), ...z(0, 0.009), DARK);
    }
  });
  if (cells) {
    B(0.675, 0.0, 0.79, 0.022, 0.027, CY, 1);                                                                                // barrel strip
    B(0.815, -0.012, 0.82, 0.034, 0.014, CY, 1);                                                                             // muzzle emitter
    B(0.2, 0.076, 0.44, 0.087, 0.0495, CY, 1);                                                                               // long strip under the spine
    if (!lod) {
      B(-0.15, 0.092, -0.085, 0.104, 0.0435, CY, 1);
      for (let i = 0; i < 3; i++) B(0.5 + i * 0.032, 0.03, 0.524 + i * 0.032, 0.046, 0.0415, CY, 1);
    }
  }
  return m.data();
}

/**
 * ARC-X Emerald Storm energy crossbow (weapon body 9), after the author's concept drawing: long open
 * frame made of an upper and a lower beam, rectangular rear grip, two energy cells hanging in the gap,
 * and the big forward arc with a glowing arrow tip.
 *   lod 0 full / 1 simplified;  part 0 everything, 1 hull, 2 energy cells (incl. the arc's inner glow),
 *   3-5 three alternative lightning shapes inside the arc (swapped every few frames = animated electricity)
 */
function arcx(def, lod, part) {
  const c = weaponColors(def), EM = mul(c.main, 0.62), GR = hsl((def.hue + 345) % 360, 0.8, 0.5), IV = [0.93, 0.86, 0.72], GL = c.glow, m = new MB(), s = m4();
  trs(s, 0.11 * def.size, 0.08 * def.size, 0, 0, 0, 0, def.size);        // the hand holds the rear grip
  m.at(s);
  const hull = part === 0 || part === 1, cells = part === 0 || part === 2;
  const B = (x0, y0, x1, y1, z, col, e) => m.box(x0, y0, -z, x1 - x0, y1 - y0, z * 2, col, e);
  const CX = 0.7, RO = 0.3, RI = 0.245, N = lod ? 4 : 6;                 // arc centre, outer / inner radius, segments
  const arc = (a, r) => [CX + Math.cos(a) * r * 1.08, Math.sin(a) * r];
  if (part >= 3) {
    // a jagged bolt from the top of the arc through the emitter to the bottom
    const r = rng(part * 7919 + 13), J = () => (r() - 0.5) * 0.07;
    let p = arc(1.45, RI);
    for (const q of [[CX + 0.1 + J(), 0.13 + J()], [CX + 0.02 + J(), 0.03 + J()], [CX + 0.12 + J(), -0.08 + J()], arc(-1.45, RI)]) {
      const dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1, nx = -dy / l * 0.006, ny = dx / l * 0.006;
      prism(m, [[p[0] - nx, p[1] - ny], [q[0] - nx, q[1] - ny], [q[0] + nx, q[1] + ny], [p[0] + nx, p[1] + ny]], -0.005, 0.005, GL, 1);
      p = q;
    }
    return m.data();
  }
  if (hull) {
    // upper beam: ivory rail with an emerald cover; lower beam: ivory with green slashes
    B(-0.02, 0.105, 0.6, 0.14, 0.035, IV); B(0.16, 0.14, 0.6, 0.168, 0.03, EM); B(0.42, 0.14, 0.6, 0.172, 0.032, GR);
    prism(m, [[0.0, -0.13], [0.5, -0.13], [0.54, -0.1], [0.54, -0.075], [0.06, -0.075], [0.0, -0.1]], -0.03, 0.03, IV);
    // rear grip block: dark grip inside an emerald + ivory frame
    B(-0.2, -0.2, -0.09, 0.02, 0.028, DARK); B(-0.09, -0.21, -0.03, 0.06, 0.03, EM); B(-0.23, -0.235, -0.03, -0.2, 0.03, IV);
    B(-0.2, 0.02, 0.02, 0.105, 0.036, IV); B(-0.24, 0.105, -0.06, 0.15, 0.034, GR);
    // sight block on top
    B(0.0, 0.14, 0.16, 0.19, 0.026, GR); B(0.03, 0.19, 0.2, 0.225, 0.022, EM);
    // front housing between the beams and the arc
    prism(m, [[0.52, -0.075], [0.66, -0.05], [0.7, 0.0], [0.66, 0.085], [0.52, 0.105]], -0.04, 0.04, IV);
    B(0.47, -0.02, 0.53, 0.06, 0.034, DARK);
    if (!lod) {
      B(0.24, -0.132, 0.3, -0.073, 0.031, GR); B(0.31, -0.132, 0.35, -0.073, 0.031, GR);       // slashes on the lower beam
      B(0.5, -0.19, 0.56, -0.1, 0.026, EM); B(-0.17, -0.02, -0.03, 0.02, 0.038, EM);
    }
    // two energy cells hanging in the open frame (struts + housings)
    for (const x of lod ? [0.3] : [0.19, 0.4]) { B(x + 0.015, 0.04, x + 0.035, 0.105, 0.012, IV); B(x - 0.012, -0.035, x + 0.062, 0.045, 0.034, x < 0.3 ? EM : IV); }
    // the big forward arc: alternating ivory / green segments, plus the two rear stubs
    for (let i = 0; i < N; i++) {
      const a0 = Math.PI / 2 - (i / N) * Math.PI, a1 = Math.PI / 2 - ((i + 1) / N) * Math.PI;
      prism(m, [arc(a0, RI), arc(a1, RI), arc(a1, RO), arc(a0, RO)], -0.028, 0.028, i % 2 ? GR : IV);
    }
    for (const k of [1, -1]) { B(CX - 0.05, k > 0 ? 0.2 : -0.31, CX + 0.005, k > 0 ? 0.31 : -0.2, 0.03, DARK); B(CX - 0.06, k > 0 ? 0.1 : -0.21, CX - 0.02, k > 0 ? 0.21 : -0.1, 0.022, GR); }
    // arrow tip
    prism(m, [[CX + 0.26, -0.085], [CX + 0.4, 0], [CX + 0.26, 0.085]], -0.03, 0.03, GR);
    B(CX + 0.2, -0.06, CX + 0.27, 0.06, 0.034, EM);
  }
  if (cells) {
    for (const x of lod ? [0.3] : [0.19, 0.4]) for (let i = 0; i < 3; i++) B(x, -0.022 + i * 0.022, x + 0.05, -0.01 + i * 0.022, 0.0355, GL, 1);   // cell bars
    for (let i = 0; i < N; i++) {                                                                                                       // inner glow of the arc
      const a0 = Math.PI / 2 - (i / N) * Math.PI, a1 = Math.PI / 2 - ((i + 1) / N) * Math.PI;
      prism(m, [arc(a0, RI - 0.02), arc(a1, RI - 0.02), arc(a1, RI), arc(a0, RI)], -0.016, 0.016, GL, 1);
    }
    prism(m, [[CX + 0.285, -0.045], [CX + 0.355, 0], [CX + 0.285, 0.045]], -0.0315, 0.0315, GL, 1);                                      // glowing triangle in the tip
    B(0.56, 0.0, 0.66, 0.03, 0.0415, GL, 1);                                                                                             // housing light
    if (!lod) {
      B(-0.21, 0.12, -0.09, 0.136, 0.0355, GL, 1); B(0.02, 0.2, 0.17, 0.214, 0.0235, GL, 1);
      for (let i = 0; i < 3; i++) B(0.3 + i * 0.03, 0.147, 0.318 + i * 0.03, 0.163, 0.0315, GL, 1);
      B(0.1, -0.085, 0.22, -0.073, 0.0315, GL, 1);
    }
  }
  return m.data();
}

/** One spike, 1 long, pointing along +X: glowing shaft, flat triangular head. The gun's spikes and its shots share it. */
function spike(m, main, glow) {
  m.box(-0.5, -0.035, -0.035, 0.7, 0.07, 0.07, glow, 1);
  m.box(-0.5, -0.06, -0.06, 0.12, 0.12, 0.12, DARK);
  prism(m, [[0.14, -0.2], [0.5, 0], [0.14, 0.2]], -0.035, 0.035, main, 0.35);
}
/**
 * Where the SPIKE-X carries its spikes, in model units: [x, y, length]. 0 = the chambered spike at the muzzle,
 * 1-3 = the spares in front of the magazine. They are drawn as separate meshes so they can move.
 */
export const SPIKES = [[0.9, 0.19, 0.44], [0.69, 0.03, 0.27], [0.69, -0.06, 0.27], [0.69, -0.15, 0.27]];

/**
 * SPIKE-X retractable harpoon gun (weapon body 10), after the author's concept drawing: triangular stock,
 * slanted grip, rectangular body with two sights and a long energy slot, the big magazine underneath with
 * three vertical energy grooves, the main spike at the muzzle and three spare spikes in front of the magazine.
 *   part 0: everything (spikes included)   1: hull   2: energy parts (slot + grooves)
 *   The spare spikes are part of the lod 1 hull; in first person every spike is drawn separately.
 */
function spikex(def, lod, part) {
  const c = weaponColors(def), LIME = c.main, GL = c.glow, YEL = [0.95, 0.85, 0.2], m = new MB(), s = m4();
  trs(s, 0, 0, 0, 0, 0, 0, def.size);
  m.at(s);
  const B = (x0, y0, x1, y1, z, col, e) => m.box(x0, y0, -z, x1 - x0, y1 - y0, z * 2, col, e);
  if (part !== 2) {
    prism(m, [[-0.46, -0.1], [-0.41, -0.13], [-0.08, 0.09], [-0.08, 0.24], [-0.46, 0.24]], -0.036, 0.036, WHITE);          // triangular stock
    prism(m, [[-0.46, -0.1], [-0.41, -0.13], [-0.08, 0.09], [-0.12, 0.125]], -0.04, 0.04, LIME);                          // its green edge
    prism(m, [[-0.11, 0.1], [-0.045, 0.1], [0.015, 0.26], [-0.05, 0.26]], -0.047, 0.047, LIME);                           // slanted band
    prism(m, [[-0.1, -0.11], [-0.02, -0.13], [0.06, 0.1], [-0.03, 0.1]], -0.03, 0.03, DARK);                              // slanted grip
    B(-0.05, 0.1, 0.66, 0.26, 0.045, WHITE);                                                                              // body
    B(0.66, 0.13, 0.72, 0.24, 0.036, DARK);                                                                               // muzzle block
    for (const x of [0.02, 0.54]) { B(x, 0.26, x + 0.05, 0.29, 0.02, DARK); B(x + 0.012, 0.29, x + 0.038, 0.345, 0.013, GREY); }   // two sights
    prism(m, [[0.2, -0.22], [0.55, -0.22], [0.6, 0.1], [0.25, 0.1]], -0.052, 0.052, DARK);                                // magazine
    if (!lod) {
      prism(m, [[-0.045, 0.1], [-0.02, 0.1], [0.04, 0.26], [0.015, 0.26]], -0.0475, 0.0475, YEL);
      B(0.1, 0.26, 0.5, 0.275, 0.04, [0.8, 0.8, 0.78]); B(0.17, 0.15, 0.6, 0.215, 0.0465, DARK);                          // top plate, slot frame
      B(0.19, -0.245, 0.56, -0.22, 0.054, LIME);                                                                          // magazine rim
      for (const k of [1, -1]) { m.cyl(-0.34, 0.1, k * 0.037, 0.05, 0.05, 0.006, 8, DARK, 0, 'z'); m.cyl(-0.34, 0.1, k * 0.04, 0.03, 0.03, 0.006, 6, WHITE, 0, 'z'); }   // emblem
    }
  }
  if (part !== 1) {
    B(0.2, 0.165, 0.5, 0.2, 0.048, GL, 1);                                                                                // long energy slot
    for (let i = 0; i < 3; i++) prism(m, [[0.29 + i * 0.085, -0.19], [0.325 + i * 0.085, -0.19], [0.36 + i * 0.085, 0.06], [0.325 + i * 0.085, 0.06]], -0.0535, 0.0535, GL, 1);   // grooves
  }
  if (part !== 2 && (lod || !part)) SPIKES.forEach(([x, y, l], i) => { if (i || !part) { trs(s, x * def.size, y * def.size, 0, 0, 0, 0, l * def.size); spike(m, LIME, GL); } });
  return m.data();
}

/**
 * VOLT-CLUSTER (weapon body 12), after the author's drawing: long rifle with a geometric stock, an angular
 * grip, a curved magazine, a big glowing oval core in the middle of the body, a long energy module on top,
 * a second oval above the front, a grenade launcher under the barrel and a raised block at the muzzle.
 *   part 0: everything   1: hull (first person: without magazine and launcher, which move on their own)
 *   2: energy (core, top strip, front oval)   3: magazine   4: launcher
 */
function volt(def, lod, part) {
  const c = weaponColors(def), EM = mul(c.main, 0.8), LIME = hsl((def.hue + 285) % 360, 0.8, 0.55), IV = [0.93, 0.9, 0.8], GL = c.glow, m = new MB(), s = m4();
  trs(s, 0, 0, 0, 0, 0, 0, def.size);
  m.at(s);
  const B = (x0, y0, x1, y1, z, col, e) => m.box(x0, y0, -z, x1 - x0, y1 - y0, z * 2, col, e);
  const oval = (cx, cy, rx, ry, z, col, e, n = lod ? 6 : 10) => prism(m, Array.from({ length: n }, (_, i) => [cx + Math.cos(i / n * 6.2832) * rx, cy + Math.sin(i / n * 6.2832) * ry]), -z, z, col, e);
  const all = !part || (lod && part === 1);
  if (part < 2) {
    prism(m, [[-0.52, -0.07], [-0.46, -0.1], [-0.16, 0.05], [-0.16, 0.21], [-0.52, 0.21]], -0.034, 0.034, IV);            // geometric stock
    prism(m, [[-0.52, -0.07], [-0.46, -0.1], [-0.16, 0.05], [-0.2, 0.085]], -0.038, 0.038, LIME);                        // its lime edge
    prism(m, [[-0.14, -0.15], [-0.06, -0.17], [0.03, 0.06], [-0.07, 0.06]], -0.03, 0.03, DARK);                          // angular grip
    B(-0.16, 0.06, 0.5, 0.22, 0.044, IV);                                                                               // body
    prism(m, [[-0.03, 0], [0.44, 0], [0.5, 0.075], [-0.06, 0.075]], -0.047, 0.047, EM);                                  // lower receiver
    oval(0.15, 0.14, 0.125, 0.092, 0.05, DARK);                                                                         // core housing
    B(-0.02, 0.22, 0.54, 0.275, 0.032, EM);                                                                             // long top module
    B(0.5, 0.1, 0.72, 0.2, 0.034, IV);                                                                                  // barrel shroud
    m.cyl(0.84, 0.15, 0, 0.026, 0.026, 0.26, lod ? 5 : 8, DARK, 0, 'x');                                                // barrel
    B(0.94, 0.115, 1.02, 0.2, 0.03, LIME); B(0.96, 0.2, 1, 0.245, 0.012, DARK);                                         // raised block at the muzzle
    B(0.54, 0.2, 0.68, 0.245, 0.024, DARK); oval(0.61, 0.275, 0.062, 0.042, 0.03, EM);                                  // front oval and its mount
    if (!lod) {
      prism(m, [[-0.46, 0], [-0.26, 0.1], [-0.46, 0.15]], -0.037, 0.037, DARK);                                         // stock cut-out
      B(-0.52, 0.21, -0.16, 0.228, 0.036, EM); B(-0.535, -0.07, -0.52, 0.23, 0.04, DARK);                               // cheek rest, butt plate
      B(0.03, 0.02, 0.2, 0.035, 0.008, DARK); B(0.185, 0.02, 0.2, 0.075, 0.008, DARK);                                  // trigger guard
      B(-0.02, 0.275, 0.02, 0.292, 0.034, DARK); B(0.5, 0.275, 0.54, 0.292, 0.034, DARK);                               // module end caps
      B(0.3, 0.1, 0.48, 0.118, 0.0455, LIME); B(0.3, 0.15, 0.48, 0.168, 0.0455, EM);                                    // side stripes
      B(0.56, 0.135, 0.7, 0.165, 0.0355, DARK);                                                                         // shroud vent
    }
  }
  if (part === 2 || !part) {
    oval(0.15, 0.14, 0.098, 0.066, 0.054, GL, 1);                                                                       // the core
    B(0.04, 0.236, 0.48, 0.262, 0.0345, GL, 1);                                                                         // top strip
    oval(0.61, 0.275, 0.04, 0.024, 0.033, GL, 1);                                                                       // front oval
  }
  if (part === 3 || all) {
    prism(m, [[0.2, 0.01], [0.34, 0.01], [0.385, -0.12], [0.255, -0.135]], -0.038, 0.038, DARK);                         // curved magazine, upper half
    prism(m, [[0.255, -0.135], [0.385, -0.12], [0.47, -0.235], [0.35, -0.275]], -0.038, 0.038, DARK);                    // lower half
    if (!lod) { prism(m, [[0.345, -0.29], [0.48, -0.245], [0.47, -0.235], [0.35, -0.275]], -0.042, 0.042, LIME); prism(m, [[0.275, -0.11], [0.315, -0.105], [0.385, -0.21], [0.35, -0.225]], -0.0395, 0.0395, GL, 1); }
  }
  if (part === 4 || all) {
    m.cyl(0.64, 0.035, 0, 0.05, 0.05, 0.3, lod ? 6 : 10, EM, 0, 'x');                                                   // launcher tube
    m.cyl(0.8, 0.035, 0, 0.058, 0.058, 0.03, lod ? 6 : 10, DARK, 0, 'x');                                               // its mouth
    B(0.52, 0.07, 0.58, 0.1, 0.026, DARK); B(0.7, 0.07, 0.74, 0.1, 0.02, DARK);                                         // clamps
    if (!lod) { m.cyl(0.817, 0.035, 0, 0.036, 0.036, 0.004, 8, GL, 1, 'x'); m.cyl(0.6, 0.035, 0, 0.054, 0.054, 0.025, 10, GL, 1, 'x'); B(0.5, -0.03, 0.56, 0.02, 0.03, DARK); }
  }
  return m.data();
}

/** Block letters for writing on models: per letter, rectangles "x y w h" in half cells of a 3x5 grid (base 36). */
const FONT = { B: '002a28322432203246224222', L: '002a2042', A: '002a402a28222422', H: '002a402a2422', O: '002a402a28222022', R: '002a2842442424223024', M: '002a402a2623', N: '002a402a2424', I: '202a', '!': '24262022', K: '002a242246244024', E: '002a284224322042' };
/** Write on the plane z of a model, letters h tall. On a negative z the text runs toward -x, so it reads from that side. */
function word(m, str, x, y, z, h, col) {
  const u = h / 5, d = z < 0 ? -1 : 1;
  [...str].forEach((ch, i) => {
    const f = FONT[ch] || '';
    for (let j = 0; j < f.length; j += 4) {
      const [a, b, w, hh] = [0, 1, 2, 3].map((k) => parseInt(f[j + k], 36) / 2 * u), x0 = x + d * (i * 4 * u + a);
      m.quad([x0, y + b, z], [x0 + d * w, y + b, z], [x0 + d * w, y + b + hh, z], [x0, y + b + hh, z], col);
    }
  });
}
/** BLAST-BLAH: where its moving pieces hinge (model units): magazine, then neck and shoulders inside the magazine, mascot, tassel, canister. */
export const BLAH_AT = { mag: [0.17, 0.04], neck: [0, -0.13], armL: [0.072, -0.165], armR: [-0.072, -0.178], face: [0, 0.055], masc: [-0.04, 0.275], tas: [-0.52, 0.15], can: [0.86, 0.13] };
/** The same hinges for a weapon of any shape that carries the characters (rough: under the body, on top of it). */
/** The magazine person is built this much bigger than drawn in the numbers above; hinges inside it scale with it. */
export const KS = 1.35;
export const chrAt = (def) => (def.body === 13 ? BLAH_AT : { ...BLAH_AT, mag: [0.14, -0.03], masc: [0, 0.1] });
/**
 * BLAST-BLAH. Parts: 0 everything at rest, 1 hull, 2 lights, 3 canister, 4 tassel, 6 magazine bust, 7 head,
 * 8 mouth, 9 eyebrows, 10 / 11 arms, 12 glasses, 13 earrings, 14 mascot (3-14 are built round their own hinge).
 * lod 1 (other players): part 1 is the whole weapon, simplified. part -1: only the characters, at rest.
 * The magazine person (6-13) needs def.chr bit 1 and the mascot bit 2; other weapon shapes can carry them too.
 */
function blah(def, lod, part) {
  const c = weaponColors(def), FU = c.main, LIME = hsl((def.hue + 140) % 360, 0.8, 0.55), EM = hsl((def.hue + 200) % 360, 0.7, 0.36), GL = c.glow;
  const IV = [0.93, 0.87, 0.72], SKIN = [0.97, 0.76, 0.6], BLOND = [1, 0.82, 0.22], PINK = [1, 0.35, 0.65], RED = [0.5, 0.08, 0.12], m = new MB(), s = m4(), P = chrAt(def), own = def.body === 13 && part >= 0;
  const B = (x0, y0, x1, y1, z, col, e) => m.box(x0, y0, -z, x1 - x0, y1 - y0, z * 2, col, e);
  // a flat four-sided patch on the plane z, facing outward whichever way its corners were listed
  const Q = (p, z, col, e) => {
    if (((p[1][0] - p[0][0]) * (p[3][1] - p[0][1]) - (p[1][1] - p[0][1]) * (p[3][0] - p[0][0]) > 0) !== z > 0) p = [p[0], p[3], p[2], p[1]];
    m.quad(...p.map(([x, y]) => [x, y, z]), col, e);
  };
  const R = (x0, y0, x1, y1, z, col, e) => Q([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], z, col, e);
  const all = part <= 0 || (lod && part === 1);
  // start a piece: at its hinge when it is drawn alone, in place when it is part of the whole model
  const on = (n, x, y) => { if ((part !== n && !all) || (n < 5 ? !own : !(def.chr & (n > 13 ? 2 : 1)))) return 0; trs(s, part === n ? 0 : x * def.size, part === n ? 0 : y * def.size, 0, 0, 0, 0, def.size * (n > 5 && n < 14 ? KS : 1)); m.at(s); return 1; };
  const mx = P.mag[0], my = P.mag[1], nx = mx + P.neck[0] * KS, ny = my + P.neck[1] * KS;
  if (on(1, 0, 0)) {
    prism(m, [[-0.52, -0.07], [-0.2, 0.02], [-0.2, 0.2], [-0.52, 0.2]], -0.034, 0.034, IV);                              // stock
    prism(m, [[-0.14, -0.15], [-0.06, -0.17], [0.03, 0.05], [-0.07, 0.05]], -0.03, 0.03, DARK);                          // grip
    B(-0.2, 0.04, 0.56, 0.2, 0.045, IV);                                                                                // body
    B(-0.12, 0.2, 0.52, 0.232, 0.03, DARK);                                                                             // top rail
    B(-0.14, 0.232, 0.06, 0.275, 0.032, LIME);                                                                          // rear block (the mascot's seat)
    prism(m, [[0.23, 0.3], [0.3, 0.2], [0.46, 0.2], [0.53, 0.3], [0.46, 0.4], [0.3, 0.4]], -0.05, 0.05, LIME);           // hexagonal module
    B(0.56, 0.07, 0.66, 0.19, 0.04, DARK);                                                                              // neck of the canister
    B(0.3, -0.05, 0.5, 0.04, 0.047, EM);                                                                                // emerald panel
    if (!lod) {
      prism(m, [[-0.52, -0.07], [-0.2, 0.02], [-0.24, 0.05], [-0.5, -0.03]], -0.038, 0.038, LIME);                       // lime edge of the stock
      B(-0.535, -0.07, -0.52, 0.21, 0.04, DARK);                                                                        // butt plate
      for (const z of [-0.051, 0.051]) {
        R(0.29, 0.23, 0.47, 0.37, z, DARK);                                                                             // dark window of the module
        Q([[0.37, 0.03], [0.42, 0.03], [0.4, 0], [0.44, 0], [0.4, -0.04], [0.41, -0.01], [0.37, -0.01]].filter((_, i) => i < 4), z * 0.93, IV);     // lightning mark
        for (let i = 0; i < 3; i++) R(0.04 + i * 0.07, 0.205, 0.07 + i * 0.07, 0.227, z * 0.6, LIME);                    // hazard stripes on the rail
      }
      B(-0.44, -0.045, -0.21, 0.035, 0.052, IV); word(m, 'ORMONI!', -0.228, -0.022, -0.0525, 0.034, RED);               // the tag
    }
  }
  if (own && (part === 2 || !part)) {
    on(2, 0, 0);
    for (const z of [-0.0525, 0.0525]) for (let i = 0; i < 6; i++) { const x = 0.33 + (i % 3) * 0.05 + (i > 2 ? 0 : 0), y = i > 2 ? 0.265 : 0.335; Q([[x - 0.02, y], [x, y - 0.026], [x + 0.02, y], [x, y + 0.026]], z, GL, 1); }   // six lights
    B(-0.1, 0.24, 0.02, 0.262, 0.0335, GL, 1);                                                                          // rear strip
    B(0.585, 0.1, 0.635, 0.16, 0.0415, GL, 1);                                                                          // neck light
  }
  if (on(3, P.can[0], P.can[1])) {
    const n = lod ? 6 : 8;
    m.cyl(0, 0, 0, 0.125, 0.125, 0.44, n, IV, 0, 'x');                                                                  // the oversized canister
    m.cyl(-0.2, 0, 0, 0.137, 0.137, 0.05, n, LIME, 0, 'x'); m.cyl(0.2, 0, 0, 0.137, 0.137, 0.05, n, FU, 0, 'x');        // collars
    B(-0.15, -0.075, 0.15, 0.075, 0.128, IV);                                                                           // label panel
    for (const z of [-0.1292, 0.1292]) {
      if (lod) { R(-0.09, 0.012, 0.09, 0.05, z, DARK); R(-0.07, -0.05, 0.11, -0.012, z, DARK); }
      else { word(m, 'BLAH', z < 0 ? 0.1 : -0.1, 0.008, z, 0.052, DARK); word(m, 'BLAH', z < 0 ? 0.075 : -0.075, -0.062, z, 0.052, DARK); }
    }
    if (!lod) m.cyl(0.226, 0, 0, 0.085, 0.085, 0.006, 8, DARK, 0, 'x');                                                  // the mouth
  }
  if (on(4, P.tas[0], P.tas[1])) {
    const T = [0.86, 0.74, 0.52];
    for (let i = 0; i < (lod ? 2 : 4); i++) { const x = -i * 0.035 * (lod ? 2 : 1), w = lod ? 0.06 : 0.032; prism(m, [[x - w, -0.2 - (i % 2) * 0.03], [x - w * 0.2, -0.22 - (i % 2) * 0.03], [0.012, 0], [-0.015, 0.03]], -0.03 + (i % 2) * 0.01, 0.03 - (i % 2) * 0.012, i % 2 ? mul(T, 0.88) : T); }   // the tuft of hair on the stock
  }
  if (on(14, P.masc[0], P.masc[1])) {
    m.cbox(0, 0.03, 0, 0.065, 0.06, 0.055, WHITE);                                                                      // mascot: body
    m.cbox(0, 0.095, 0, 0.085, 0.07, 0.065, WHITE);                                                                     // head
    R(-0.04, 0.09, 0.04, 0.115, -0.034, DARK);                                                                          // sunglasses
    if (!lod) {
      for (const x of [-0.028, 0.028]) m.cbox(x, 0.15, 0, 0.022, 0.045, 0.02, x < 0 ? PINK : WHITE);                     // ears
      m.cbox(-0.05, 0.075, -0.01, 0.022, 0.07, 0.022, WHITE); m.cbox(-0.05, 0.135, -0.01, 0.012, 0.055, 0.012, PINK);   // the raised arm and its one finger
    }
  }
  if (on(6, mx, my)) {
    B(-0.08, -0.25, 0.08, -0.13, 0.042, FU);                                                                            // magazine: the bust
    R(-0.05, -0.145, 0.05, -0.128, -0.043, WHITE, 0.3);                                                                 // pearls
    if (!lod) { B(-0.065, -0.29, 0.065, -0.25, 0.046, IV); word(m, 'KAREN', 0.052, -0.282, -0.0465, 0.024, DARK); }     // name plate
  }
  if (on(7, nx, ny)) {
    m.cbox(0, 0.06, 0, 0.11, 0.115, 0.085, SKIN);                                                                       // head
    m.cbox(0, 0.13, 0.004, 0.15, 0.045, 0.105, BLOND);                                                                  // hair: the top...
    if (!lod) for (const x of [-0.065, 0.065]) m.cbox(x, 0.06, 0.008, 0.035, 0.12, 0.1, mul(BLOND, 0.92));               // ...and the two geometric sides
  }
  const F = P.face[1];
  if (on(8, nx, ny + 0.03 * KS)) Q([[-0.024, 0.008], [0.024, 0.008], [0.018, -0.012], [-0.018, -0.012]], -0.0432, RED);       // mouth (stretched when it opens)
  if (!lod && on(9, nx, ny + (F + 0.045) * KS)) for (const d of [-1, 1]) Q([[d * 0.008, -0.006], [d * 0.05, 0.012], [d * 0.05, 0.024], [d * 0.008, 0.006]], -0.0445, mul(BLOND, 0.55));   // angry eyebrows
  if (!lod) for (const [n, d, q] of [[10, 1, P.armL], [11, -1, P.armR]]) if (on(n, mx + q[0] * KS, my + q[1] * KS)) {
    m.box(d > 0 ? -0.12 : 0, -0.02, -0.075, 0.12, 0.04, 0.035, mul(FU, 0.85)); m.box(d > 0 ? -0.15 : 0.12, -0.018, -0.073, 0.03, 0.036, 0.03, SKIN);   // an arm folded across the chest, and its hand
  }
  if (on(12, nx, ny + (F + 0.012) * KS)) for (const d of [-1, 1]) {
    Q([[d * 0.006, -0.02], [d * 0.05, -0.02], [d * 0.066, 0.024], [d * 0.006, 0.008]], -0.0445, PINK, 0.2);              // pointed pink glasses
    if (!lod) Q([[d * 0.013, -0.014], [d * 0.044, -0.014], [d * 0.05, 0.006], [d * 0.013, 0.002]], -0.0452, [0.25, 0.05, 0.2]);
  }
  if (!lod && on(13, nx, ny + 0.045 * KS)) for (const x of [-0.088, 0.088]) for (const z of [-0.012, 0.012]) Q([[x - 0.014, -0.02], [x, -0.04], [x + 0.014, -0.02], [x, 0]], z, [1, 0.72, 0.12], 0.3);   // gold earrings
  return m.data();
}

/** Seven-segment patterns (bit 0 = top, then clockwise, bit 6 = middle) for the Data Bomb display. */
const SEG = { 0: 63, 1: 6, 2: 91, 3: 79, 4: 102, 5: 109, 6: 125, 7: 7, 8: 127, 9: 111, E: 121, R: 80, B: 124, U: 62, G: 61 };
/** One display character, 0.6 wide and 1 tall, in the X-Y plane; white, so the draw call can tint it. */
export function glyphMesh(ch) {
  const m = new MB(), k = SEG[ch] || 0, w = 0.1;
  [[0.05, 0.9, 0.5, w], [0.5, 0.5, w, 0.45], [0.5, 0.05, w, 0.45], [0.05, 0, 0.5, w], [0, 0.05, w, 0.45], [0, 0.5, w, 0.45], [0.05, 0.45, 0.5, w]]
    .forEach(([x, y, sx, sy], i) => { if (k >> i & 1) m.box(x, y, 0, sx, sy, 0.02, [1, 1, 1], 1); });
  return m.data();
}
/** A zigzag line 1 wide (the display's "data" lines); phase 0/1 are mirror images, swapping them animates it. */
export function zigMesh(phase) {
  const m = new MB();
  for (let i = 0; i < 6; i++) { const a = (i + phase) % 2 ? 0.12 : 0, b = 0.12 - a, x = i / 6; prism(m, [[x, a], [x + 1 / 6, b], [x + 1 / 6, b + 0.07], [x, a + 0.07]], 0, 0.02, [1, 1, 1], 1); }
  return m.data();
}
/**
 * The Data Bomb (weapon body 11 and projectile look 9), after the author's two drawings: compact rectangular
 * device with a reinforced frame, chamfered corners, a big display, side lights, a small handle on top and
 * yellow inserts. Built facing +Z, 0.46 wide; `lit` is the colour of the lights (null = hull only).
 *   part 0: everything   1: hull   2: lights (white, tinted per protocol when drawn)
 */
function bomb(m, part, lit) {
  const FR = [0.3, 0.32, 0.44], BZ = [0.62, 0.64, 0.74], YEL = [0.98, 0.78, 0.15], L = lit || [1, 1, 1];
  const oct = (w, h, c) => [[-w + c, -h], [w - c, -h], [w, -h + c], [w, h - c], [w - c, h], [-w + c, h], [-w, h - c], [-w, -h + c]];
  const B = (x0, y0, x1, y1, z, col, e) => m.box(x0, y0, -z, x1 - x0, y1 - y0, z * 2, col, e);
  if (part !== 2) {
    prism(m, oct(0.23, 0.18, 0.05), -0.06, 0.06, FR);                                 // reinforced frame
    prism(m, oct(0.19, 0.14, 0.03), -0.068, 0.068, BZ);                               // bezel
    B(-0.155, -0.105, 0.155, 0.105, 0.072, [0.04, 0.05, 0.09]);                       // display glass
    B(-0.11, 0.18, -0.08, 0.26, 0.022, FR); B(0.08, 0.18, 0.11, 0.26, 0.022, FR); B(-0.11, 0.25, 0.11, 0.28, 0.026, BZ);   // handle
    B(-0.2, 0.15, -0.12, 0.185, 0.064, YEL); B(0.09, -0.185, 0.2, -0.15, 0.064, YEL);                                     // yellow inserts
    for (let i = 0; i < 4; i++) B(-0.11 + i * 0.045, -0.2, -0.08 + i * 0.045, -0.17, 0.05, BZ);                           // teeth
  }
  if (part !== 1) {
    for (const k of [1, -1]) B(k * 0.205 - 0.012, -0.09, k * 0.205 + 0.012, 0.09, 0.066, L, 1);    // side lights
    B(-0.06, 0.18, 0.06, 0.2, 0.03, L, 1);                                                          // light under the handle
  }
}
/** The Data Bomb as a held weapon: the display faces the player (and, on the back, everybody else). */
export const BOMB_AT = [0.3, 0.06];
function bombGun(def, lod, part) {
  const m = new MB(), s = m4();
  trs(s, BOMB_AT[0] * def.size, BOMB_AT[1] * def.size, 0, Math.PI / 2, 0, 0, def.size);
  m.at(s);
  bomb(m, part, part ? null : weaponColors(def).glow);
  return m.data();
}

/** Projectile looks (unit size, +X forward); colour comes from the weapon. */
export function projMesh(ps, def, mi) {
  const { main, glow } = weaponColors(def), m = new MB();
  switch (ps) {
    case 1: m.cyl(0, 0, 0, 0.35, 0.35, 1.3, 7, WHITE, 0, 'x'); m.cyl(0.95, 0, 0, 0.35, 0, 0.6, 7, main, 0, 'x'); for (const [y, z] of [[0.4, 0], [-0.4, 0], [0, 0.4], [0, -0.4]]) m.cbox(-0.55, y, z, 0.4, y ? 0.5 : 0.06, z ? 0.5 : 0.06, main); m.cyl(-0.75, 0, 0, 0.25, 0.25, 0.1, 6, [1, 0.7, 0.2], 1, 'x'); break;
    case 2: m.ball(0, 0, 0, 0.5, 0.5, 0.5, DARK, 0, 7); m.cyl(0, 0, 0, 0.53, 0.53, 0.14, 8, main, 0.7); m.cbox(0, 0.5, 0, 0.14, 0.2, 0.14, METAL); break;
    case 3: { const Y = [1, 0.85, 0.1]; m.ball(0, 0, 0, 0.55, 0.42, 0.42, Y, 0.1, 7); m.ball(0.38, 0.42, 0, 0.3, 0.28, 0.28, Y, 0.1, 6); m.cyl(0.72, 0.38, 0, 0.13, 0.06, 0.24, 4, [1, 0.45, 0.1], 0, 'x'); m.cyl(-0.5, 0.15, 0, 0.2, 0, 0.3, 4, Y, 0, 'x'); for (const z of [-0.2, 0.2]) m.cbox(0.5, 0.5, z, 0.08, 0.08, 0.08, DARK); break; }
    case 4: m.ball(0, 0, 0, 0.5, 0.5, 0.5, glow, 1, 6); break;
    case 5: m.cyl(0, 0, 0, 0.55, 0.55, 0.16, 8, DARK); m.cyl(0, 0.1, 0, 0.2, 0.2, 0.06, 6, glow, 1); break;
    case 6: m.ball(0, 0, 0, 0.42, 0.42, 0.42, mul(glow, 0.7), 1, 6); m.cyl(0, 0, 0, 0.75, 0.75, 0.05, 10, glow, 1); m.cyl(0, 0, 0, 0.75, 0.75, 0.05, 10, glow, 1, 'z'); break;
    case 7: m.cyl(0, 0, 0, 0.5, 0, 1, 4, glow, 1, 'x'); m.cyl(0, 0, 0, 0.5, 0, 1, 4, main, 1, 'y'); m.cyl(0, 0, 0, 0.5, 0, 1, 4, glow, 1, 'z'); break;
    case 8: spike(m, main, glow); break;
    case 9: bomb(m, 0, modeCol(def, mi)); break;
    // a sound wave: three rings, the widest in front
    case 10: for (let i = 0; i < 3; i++) m.cyl(i * 0.4 - 0.4, 0, 0, 0.2 + i * 0.2, 0.3 + i * 0.2, 0.07, 6, i % 2 ? main : glow, 1, 'x'); break;
    // a Mini-Karen: an angry little face (bright eyes, frown, open mouth), white so the draw call colours it
    case 11: m.ball(0, 0, 0, 0.5, 0.5, 0.5, [0.85, 0.85, 0.85], 0.5, 6); for (const d of [-1, 1]) { m.quad([d * 0.08, 0.02, -0.5], [d * 0.3, 0.2, -0.47], [d * 0.3, 0.02, -0.47], [d * 0.08, -0.06, -0.5], [2, 2, 2], 1); m.cbox(d * 0.28, 0.42, 0, 0.3, 0.14, 0.5, [1, 0.85, 0.3], 0.4); } m.cbox(0, -0.24, -0.42, 0.3, 0.14, 0.12, [0.1, 0, 0.05]); break;
    default: m.ball(0, 0, 0, 0.5, 0.5, 0.5, main, 0.7, 6);
  }
  return m.data();
}

/** Non-weapon pickups: recognisable by shape as well as colour. */
export function pickupMesh(kind) {
  const m = new MB();
  if (kind === PK.HP || kind === PK.MEGA) {
    const big = kind === PK.MEGA, c = big ? [1, 0.8, 0.15] : WHITE, x = big ? [1, 0.3, 0.6] : [0.9, 0.15, 0.2];
    m.cbox(0, 0, 0, 0.5, 0.5, 0.5, c, big ? 0.4 : 0.1);
    m.cbox(0, 0, 0, 0.54, 0.34, 0.12, x, 0.8); m.cbox(0, 0, 0, 0.54, 0.12, 0.34, x, 0.8);
    m.cbox(0, 0, 0, 0.12, 0.34, 0.54, x, 0.8); m.cbox(0, 0, 0, 0.34, 0.12, 0.54, x, 0.8);
    m.cbox(0, 0, 0, 0.12, 0.54, 0.34, x, 0.8); m.cbox(0, 0, 0, 0.34, 0.54, 0.12, x, 0.8);
    if (big) m.cyl(0, 0, 0, 0.5, 0.5, 0.05, 10, [1, 0.9, 0.3], 1);
  } else if (kind === PK.ARMOR) {
    const c = [0.25, 0.55, 1];
    m.cbox(0, 0.08, 0, 0.14, 0.4, 0.5, c, 0.3); m.cyl(0, -0.2, 0, 0.26, 0, 0.3, 4, c, 0.3, 'y'); m.at(null);
    m.cbox(0.075, 0.08, 0, 0.02, 0.26, 0.1, WHITE, 0.8); m.cbox(0.075, 0.1, 0, 0.02, 0.1, 0.3, WHITE, 0.8);
  } else {
    m.cbox(0, 0, 0, 0.5, 0.36, 0.36, [0.3, 0.6, 0.25], 0.1); m.cbox(0, 0.19, 0, 0.52, 0.04, 0.38, DARK);
    for (const z of [-0.1, 0, 0.1]) { m.cyl(0.1, 0.27, z, 0.035, 0.035, 0.12, 5, [1, 0.8, 0.2], 0.5); m.cyl(0.1, 0.35, z, 0.035, 0, 0.05, 5, [0.8, 0.4, 0.1], 0.3); }
  }
  return m.data();
}

/** Glowing ring under pickups and the King-of-the-Hill zone marker (unit radius). */
export function ringMesh(col, n = 16) {
  const m = new MB();
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 6.2832, b = ((i + 1) / n) * 6.2832, r0 = 0.82, r1 = 1;
    m.quad([Math.cos(a) * r0, 0, Math.sin(a) * r0], [Math.cos(a) * r1, 0, Math.sin(a) * r1], [Math.cos(b) * r1, 0, Math.sin(b) * r1], [Math.cos(b) * r0, 0, Math.sin(b) * r0], rgb(col), 1);
  }
  return m.data();
}
export function unitBox(col, e) { return new MB().box(0, 0, 0, 1, 1, 1, col, e).data(); }
