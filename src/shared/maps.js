// Maps: six hand-built arenas (as tiny procedural recipes), a seeded arena generator,
// and the compact binary format used for sharing and for network sync.
import { T, PK } from './defs.js';
import { rng, clamp, Writer, Reader, b64enc, b64dec, cleanName } from './util.js';

/** Visual themes. pal[0..7] vary per theme; 8..15 are shared accent colours. */
const ACC = [0xf5d547, 0x3b6fd6, 0xd64fb0, 0x58b947, 0xffffff, 0x1c1c22, 0x55e0ff, 0x7b55d6];
const TH = (sky, fog, sun, ...p) => ({ sky, fog, sun, pal: [...p, ...ACC] });
//            floor     wall      accent    accent2   dark      trim      hazard    extra
export const THEMES = [
  TH(0x6fb6c9, 0xd9e6dc, 1.0, 0xc9c2b0, 0x8a8f9c, 0x2aa7a0, 0xf28c28, 0x3b3f4a, 0xf1ede0, 0xe6394a, 0xb07a45), // Floppy
  TH(0x0b0d1f, 0x2a1a4a, 0.5, 0x2b2f4a, 0x3c4170, 0xff3ea5, 0x2de2e6, 0x191b30, 0x6a70a8, 0x9dff3a, 0x6b4b8a), // Neon
  TH(0x3a98f5, 0xcfeeff, 1.1, 0x7ecb5f, 0xd9c9a3, 0xff8fa3, 0xffd166, 0x7a6a55, 0xffffff, 0xff5a3c, 0xa9774a), // Sky
  TH(0x6cbcff, 0xffe9c9, 1.05, 0xa7adb5, 0xf3e3c3, 0xe2574c, 0x6fb7e8, 0x5b5f6b, 0xffffff, 0xe6394a, 0x4fae5a), // Town
  TH(0x1d2b36, 0x3d5a6c, 0.75, 0xdfe6ea, 0xb9c7cf, 0x17b8a6, 0xff7a1a, 0x54636e, 0xffffff, 0x7dff5a, 0x8fa3ad), // Lab
  TH(0x120a24, 0x4a1f5c, 0.6, 0x3a2a52, 0x57407a, 0xff7b2e, 0xb96bff, 0x231733, 0x8d77b5, 0xff3d6e, 0x6a4f93), // Pit
];

const { BOX, RAMP, PAD, TELE, SPAWN, PICK, LIGHT, HAZ, HILL, DOOR, DECO } = T;
const WPN = (i) => PK.WEAPON + i;
/** Jump pad arg: apex height h (1-15 m) and horizontal travel d (even metres, 0-30). */
const pad = (h, d = 0) => ((d / 2) << 4) | h;

/** Rotate an item 90 degrees around the vertical axis through the origin: (x,z) -> (-z,x). */
function rot90(it) {
  const [t, x, y, z, sx, sy, sz, r, c, a] = it;
  return [t, -(z + sz), y, x, sz, sy, sx, (r + 1) & 3, c, a];
}
/**
 * Repeat items with n-fold rotational symmetry (n = 2 or 4): fair layouts for free.
 * Team spawns swap sides on odd copies; teleporter channels alternate so mirrored pairs link up
 * (4-fold: diagonal pairs; 2-fold: channels >= 100 stay private to each copy).
 */
function sym(items, n) {
  const out = [];
  for (const it of items) {
    let c = it;
    for (let k = 0; k < 4; k++) {
      if (n === 4 || !(k & 1)) {
        const d = c.slice();
        const j = n === 4 ? k : k >> 1;
        if (d[0] === SPAWN && d[9] && j & 1) d[9] = 3 - d[9];
        if (d[0] === TELE && (n === 4 || d[9] >= 100)) d[9] += n === 4 ? k & 1 : j;
        out.push(d);
      }
      c = rot90(c);
    }
  }
  return out;
}
/** Floor slab plus four boundary walls. */
function shell(hx, hz, wallH, floorCol = 0, wallCol = 1) {
  return [
    [BOX, -hx, -1, -hz, hx * 2, 1, hz * 2, 0, floorCol, 0],
    [BOX, -hx - 1, -1, -hz - 1, 1, wallH + 1, hz * 2 + 2, 0, wallCol, 0],
    [BOX, hx, -1, -hz - 1, 1, wallH + 1, hz * 2 + 2, 0, wallCol, 0],
    [BOX, -hx, -1, -hz - 1, hx * 2, wallH + 1, 1, 0, wallCol, 0],
    [BOX, -hx, -1, hz, hx * 2, wallH + 1, 1, 0, wallCol, 0],
  ];
}

function floppyArena() {
  return {
    name: 'Floppy Arena', theme: 0, items: [
      ...shell(20, 20, 7),
      [BOX, -4, 0, -4, 8, 2, 8, 0, 2, 0],                       // central dais
      [HILL, -4, 2, -4, 8, 3, 8, 0, 8, 0],
      [PICK, -0.5, 2, -0.5, 1, 1, 1, 0, 0, PK.MEGA],
      [LIGHT, -0.5, 6, -0.5, 1, 1, 1, 0, 12, 14],
      [TELE, -1, 0, 18, 2, 2.5, 1.5, 3, 14, 1], [TELE, -1, 0, -19.5, 2, 2.5, 1.5, 1, 14, 1],
      [PICK, 12.5, 3, 14.5, 1, 1, 1, 0, 0, WPN(5)], [PICK, -15.5, 3, 12.5, 1, 1, 1, 0, 0, WPN(3)],
      [PICK, -13.5, 3, -15.5, 1, 1, 1, 0, 0, WPN(7)], [PICK, 14.5, 3, -13.5, 1, 1, 1, 0, 0, WPN(8)],
      ...sym([
        [RAMP, 4, 0, -1.5, 4, 2, 3, 2, 5, 0],                   // ramps up the dais
        [BOX, 12, 0, 12, 8, 3, 8, 0, 1, 0],                     // corner tower
        [RAMP, 6, 0, 14, 6, 3, 3, 0, 5, 0],
        [BOX, 16, 3, -12, 4, 0.5, 24, 0, 4, 0],                 // balcony ring
        [BOX, 10, 0, -3.5, 1, 1.5, 7, 0, 3, 0],                 // low cover wall
        [BOX, 5.5, 0, 5.5, 1.5, 5, 1.5, 0, 2, 1],               // pillar
        [PAD, 13.5, 0, 5, 2, 0.2, 2, 0, 3, pad(5, 2)],          // hop up to the balcony
        [SPAWN, 8.5, 0, 18, 1, 1, 1, 3, 0, 0], [SPAWN, 17.5, 3.5, -1, 1, 1, 1, 2, 0, 0],
        [PICK, 7.5, 0, 9, 1, 1, 1, 0, 0, PK.HP], [PICK, 11.5, 0, -8, 1, 1, 1, 0, 0, PK.AMMO],
        [PICK, 17.5, 3.5, -8, 1, 1, 1, 0, 0, PK.ARMOR],
        [LIGHT, 15, 5, 15, 1, 1, 1, 0, 14, 12], [LIGHT, 12, 4, -0.5, 1, 1, 1, 0, 8, 10],
        [DECO, 19.5, 4.5, -3, 0.5, 2, 6, 0, 2, 0],              // wall stripe ("label")
        [PICK, 2, 0, 12, 1, 1, 1, 0, 0, WPN(1)],
      ], 4),
      [PICK, 2, 2, 2, 1, 1, 1, 0, 0, WPN(12)], [PICK, -3, 2, -3, 1, 1, 1, 0, 0, WPN(14)], [PICK, 2, 2, -3, 1, 1, 1, 0, 0, WPN(16)],   // R-144 Redline, SPIKE-X and VOLT-CLUSTER on the dais
    ],
  };
}

function neonFactory() {
  return {
    name: 'Neon Factory', theme: 1, items: [
      ...shell(26, 18, 8),
      [HAZ, -4, 0, -3, 8, 0.4, 6, 0, 6, 0],                     // acid vat
      [BOX, -4.5, 0, -3.5, 9, 0.6, 0.5, 0, 4, 0], [BOX, -4.5, 0, 3, 9, 0.6, 0.5, 0, 4, 0],
      [BOX, -8, 2.5, -1.5, 16, 0.5, 3, 0, 5, 0],                // bridge over the vat
      [HILL, -5, 3, -1.5, 10, 3, 3, 0, 8, 0],
      [PICK, -0.5, 3, -0.5, 1, 1, 1, 0, 0, PK.MEGA],
      [LIGHT, -0.5, 1, -0.5, 1, 1, 1, 0, 11, 12], [LIGHT, -0.5, 7, -0.5, 1, 1, 1, 0, 10, 16],
      ...sym([
        [RAMP, 8, 0, -1.5, 6, 3, 3, 2, 5, 0],                   // up to the bridge
        [BOX, 15, 0, -18, 1, 5, 8, 0, 1, 0],                    // dividing wall with a door
        [DOOR, 15, 0, -10, 1, 3.5, 3, 0, 3, 0], [BOX, 15, 3.5, -10, 1, 1.5, 3, 0, 1, 0],
        [BOX, 15, 0, -7, 1, 5, 4, 0, 1, 0],
        [BOX, 12, 0, 6, 6, 4, 5, 0, 4, 0],                      // machine block
        [BOX, 13, 4, 7, 1.5, 2, 1.5, 0, 2, 1], [DECO, 16, 4, 8.5, 1, 3, 1, 0, 3, 1],
        [BOX, -20, 3.5, 14, 40, 0.5, 4, 0, 5, 0],               // catwalk along the wall
        [RAMP, 20, 0, 14, 6, 4, 3, 2, 5, 0],
        [BOX, 13.5, 3.5, 11, 3, 0.5, 3, 0, 5, 0],               // plank: machine -> catwalk
        [BOX, 18, 0, 9, 2, 2, 2, 0, 3, 0], [BOX, 18, 0, 11, 2, 1, 1.5, 0, 2, 0],  // crate steps
        [BOX, 19, 0, -12, 2, 2, 2, 0, 3, 0], [BOX, 21, 0, -11, 2, 1, 2, 0, 2, 0],
        [BOX, 4, 0, -12, 4, 1.5, 1, 0, 4, 0], [BOX, 5, 0, 8, 1, 1.5, 4, 0, 4, 0],
        [PAD, 22, 0, -9, 2, 0.2, 2, 3, 2, pad(5, 8)],           // conveyor launch to far catwalk
        [TELE, 23.5, 0, 6, 2, 2.5, 2, 2, 14, 1],
        [SPAWN, 23, 0, -3, 1, 1, 1, 2, 0, 1], [SPAWN, 19, 0, 3, 1, 1, 1, 2, 0, 1],
        [SPAWN, 22, 0, -16, 1, 1, 1, 1, 0, 1], [SPAWN, 10, 4, 15.5, 1, 1, 1, 3, 0, 1],
        [PICK, 14.5, 4, 9.5, 1, 1, 1, 0, 0, WPN(8)], [PICK, 0, 4, 15.5, 1, 1, 1, 0, 0, WPN(4)],
        [PICK, 10, 0, -15, 1, 1, 1, 0, 0, WPN(3)], [PICK, 24, 0, -14, 1, 1, 1, 0, 0, WPN(6)],
        [PICK, 11, 0, 3, 1, 1, 1, 0, 0, PK.HP], [PICK, 20, 0, -6, 1, 1, 1, 0, 0, PK.AMMO],
        [PICK, -12, 4, 15.5, 1, 1, 1, 0, 0, PK.ARMOR], [PICK, 6, 0, -6, 1, 1, 1, 0, 0, WPN(2)], [PICK, 6.5, 3, -0.5, 1, 1, 1, 0, 0, WPN(12)],
        [LIGHT, 20, 5, -10, 1, 1, 1, 0, 10, 14], [LIGHT, 10, 6, 10, 1, 1, 1, 0, 14, 14], [LIGHT, 22, 3, 10, 1, 1, 1, 0, 15, 10],
        [DECO, 25.5, 4, -8, 0.5, 1, 8, 0, 2, 0], [DECO, 6, 7, -17.5, 10, 0.5, 0.5, 0, 3, 0],
      ], 2),
    ],
  };
}

function skyIslands() {
  return {
    name: 'Sky Islands', theme: 2, items: [
      [BOX, -7, -3, -7, 14, 3, 14, 0, 0, 0],                    // central island
      [BOX, -5.5, -5, -5.5, 11, 2, 11, 0, 4, 0], [BOX, -3, -7, -3, 6, 2, 6, 0, 4, 0],
      [BOX, -3, 0, -3, 6, 1.5, 6, 0, 1, 0],
      [HILL, -3, 1.5, -3, 6, 3, 6, 0, 8, 0],
      [PICK, -0.5, 1.5, -0.5, 1, 1, 1, 0, 0, WPN(13)],       // ARC-X on the hill
      [PICK, 20.5, 0.5, -0.5, 1, 1, 1, 0, 0, PK.MEGA], [PICK, -21.5, 0.5, -0.5, 1, 1, 1, 0, 0, PK.ARMOR],
      [PICK, 17.5, 4, 17.5, 1, 1, 1, 0, 0, WPN(4)], [PICK, -18.5, 4, -18.5, 1, 1, 1, 0, 0, WPN(7)],
      [PICK, -18.5, 4, 17.5, 1, 1, 1, 0, 0, WPN(5)], [PICK, 17.5, 4, -18.5, 1, 1, 1, 0, 0, WPN(11)],
      ...sym([
        [RAMP, 3, 0, -1.5, 3, 1.5, 3, 2, 5, 0],
        [BOX, 7, -0.5, -1.5, 10, 0.5, 3, 0, 7, 0],              // bridge
        [BOX, 17, -2.5, -5, 10, 3, 10, 0, 0, 0],                // outer island
        [BOX, 18.5, -4.5, -3.5, 7, 2, 7, 0, 4, 0],
        [BOX, 26, 0.5, -5, 1, 1, 10, 0, 1, 0],                  // safety wall on the far edge
        [BOX, 19, 0.5, -4.5, 3, 1.5, 1, 0, 1, 0],
        [BOX, 14, 3, 14, 8, 1, 8, 0, 3, 0],                     // high diagonal island
        [BOX, 16, 1.5, 16, 4, 1.5, 4, 0, 4, 0],
        [BOX, 19, 1.25, 8, 3, 0.5, 3, 0, 2, 0],                 // stepping stone on the way down
        [PAD, 20, 0.5, 2.5, 2, 0.2, 2, 1, 2, pad(6, 16)],       // outer island -> high island
        [PAD, 4.5, 0, 4.5, 2, 0.2, 2, 0, 2, pad(4, 0)],
        [TELE, 20.5, 4, 20, 1.5, 2.5, 1.5, 3, 14, 1],           // high islands form a teleport ring
        [SPAWN, 23.5, 0.5, -3.5, 1, 1, 1, 2, 0, 0], [SPAWN, 23.5, 0.5, 2.5, 1, 1, 1, 2, 0, 0],
        [PICK, 12, 0, -0.5, 1, 1, 1, 0, 0, PK.AMMO], [PICK, 18, 0.5, 3, 1, 1, 1, 0, 0, PK.HP],
        [PICK, 5, 0, -5.5, 1, 1, 1, 0, 0, WPN(10)],
        [DECO, 24.5, 0.5, 3.5, 1, 3, 1, 0, 7, 5], [DECO, -6.5, 0, 5.5, 1, 2.5, 1, 0, 7, 5],
        [LIGHT, 18, 7, 18, 1, 1, 1, 0, 8, 12],
      ], 4),
    ],
  };
}

function tinyTown() {
  // One enterable house with a roof terrace; rot is the side the door faces... kept simple: door on -z wall.
  const house = (x, z, col) => [
    [BOX, x, 0, z, 0.5, 3.5, 8, 0, col, 0], [BOX, x + 8.5, 0, z, 0.5, 3.5, 8, 0, col, 0],
    [BOX, x + 0.5, 0, z + 7.5, 8, 3.5, 0.5, 0, col, 0],
    [BOX, x + 0.5, 0, z, 2.5, 3.5, 0.5, 0, col, 0], [BOX, x + 6, 0, z, 2.5, 3.5, 0.5, 0, col, 0],
    [DOOR, x + 3, 0, z, 3, 2.5, 0.5, 0, 7, 0], [BOX, x + 3, 2.5, z, 3, 1, 0.5, 0, col, 0],
    [BOX, x, 3.5, z, 9, 0.5, 8, 0, 2, 0],                       // flat roof
    [BOX, x, 4, z, 9, 0.5, 0.5, 0, 5, 0],                       // parapet
    [RAMP, x + 9, 0, z + 1, 7, 4, 2, 2, 5, 0],                  // outside stairs to the roof
    [DECO, x + 6.5, 4, z + 5, 1, 2, 1, 0, 4, 0],                // chimney
    [LIGHT, x + 4, 2.5, z + 4, 1, 1, 1, 0, 8, 7],
  ];
  return {
    name: 'Tiny Town', theme: 3, items: [
      ...shell(24, 24, 6, 0, 4),
      [BOX, -2, 0, -2, 4, 1, 4, 0, 5, 1],                       // fountain
      [BOX, -0.5, 1, -0.5, 1, 1.5, 1, 0, 5, 1], [DECO, -1, 2.5, -1, 2, 1, 2, 0, 14, 3],
      [HILL, -5, 0, -5, 10, 3, 10, 0, 8, 0],
      [PICK, -0.5, 0, 3.5, 1, 1, 1, 0, 0, PK.MEGA],
      ...sym([
        ...house(6, 7, 1),
        [PICK, 10, 0, 11, 1, 1, 1, 0, 0, WPN(3)], [PICK, 9, 4, 12, 1, 1, 1, 0, 0, WPN(6)],
        [BOX, 17.5, 0, 17, 5, 6, 5, 0, 3, 0], [DECO, 17, 6, 16.5, 6, 3, 6, 0, 2, 2],   // tall house + roof
        [BOX, 6, 0, -15, 9, 3, 8, 0, 3, 0],                     // shop, roof by jump pad
        [DECO, 6, 2.2, -7, 9, 0.3, 1.5, 0, 2, 0],               // awning
        [BOX, 6, 3, -15, 9, 0.5, 0.5, 0, 5, 0],
        [PAD, 12, 0, -5.5, 2, 0.2, 2, 3, 3, pad(5, 6)],
        [PICK, 10, 3, -12, 1, 1, 1, 0, 0, WPN(5)], [PICK, 12, 3, -9.5, 1, 1, 1, 0, 0, PK.ARMOR],
        [BOX, 19, 0, -21, 4, 9, 4, 0, 1, 0],                    // clock tower, teleport to the top
        [BOX, 18.5, 9, -21.5, 5, 0.5, 5, 0, 2, 0], [DECO, 22.5, 6, -20, 0.5, 2, 2, 0, 12, 3],
        [TELE, 20, 0, -16.5, 2, 2.5, 1.5, 1, 14, 100], [TELE, 20.5, 9.5, -18, 1.5, 2.5, 1.5, 3, 14, 100],
        [PICK, 19, 9.5, -20.5, 1, 1, 1, 0, 0, WPN(4)],
        [BOX, 3.5, 0, 17, 2, 1.2, 4, 0, 9, 0], [BOX, 3.5, 1.2, 18, 2, 0.6, 2, 0, 12, 0],   // parked car
        [BOX, 16, 0, 2.5, 4, 1.2, 2, 0, 11, 0], [BOX, 17, 1.2, 2.5, 2, 0.6, 2, 0, 12, 0],
        [BOX, 3.5, 0, 5, 1, 3, 1, 0, 7, 1], [DECO, 2.5, 2.5, 4, 3, 3, 3, 0, 11, 3],      // trees
        [BOX, 21, 0, 9, 1, 3, 1, 0, 7, 1], [DECO, 20, 2.5, 8, 3, 3, 3, 0, 11, 3],
        [BOX, 4, 0, -19, 1, 3, 1, 0, 7, 1], [DECO, 3, 2.5, -20, 3, 3, 3, 0, 11, 3],
        [BOX, 15.5, 0, -4, 0.5, 1, 6, 0, 5, 0],                 // fence
        [SPAWN, 20, 0, 13, 1, 1, 1, 2, 0, 1], [SPAWN, 22, 0, -2, 1, 1, 1, 2, 0, 1],
        [SPAWN, 13, 0, 21, 1, 1, 1, 3, 0, 1], [SPAWN, 16, 0, -20, 1, 1, 1, 1, 0, 1],
        [PICK, 1, 0, 14, 1, 1, 1, 0, 0, PK.HP], [PICK, 14, 0, 0, 1, 1, 1, 0, 0, PK.AMMO],
        [PICK, 22, 0, 22, 1, 1, 1, 0, 0, WPN(12)], [PICK, 1, 0, -22, 1, 1, 1, 0, 0, WPN(13)],
        [LIGHT, 2, 4, 10, 1, 1, 1, 0, 8, 9], [LIGHT, 14, 4, -3, 1, 1, 1, 0, 8, 9],
      ], 2),
    ],
  };
}

function retroLab() {
  return {
    name: 'Retro Lab', theme: 4, items: [
      ...shell(22, 22, 6),
      [HAZ, -2.5, 0, -2.5, 5, 0.4, 5, 0, 6, 0],                 // reactor core
      [BOX, -1, 0, -1, 2, 3, 2, 0, 2, 1],
      [BOX, -3, 3, -1, 6, 0.5, 2, 0, 5, 0],                     // bridge straight over the core
      [HILL, -6, 3.5, -6, 12, 3, 12, 0, 8, 0],
      [LIGHT, -0.5, 4, -0.5, 1, 1, 1, 0, 11, 14],
      ...sym([
        [BOX, 3, 3, -6, 3, 0.5, 9, 0, 5, 0],                    // ring walkway around the reactor
        [RAMP, 6, 0, -4.5, 7, 3.5, 3, 2, 5, 0],
        [BOX, 2.5, 0, 2.5, 0.5, 0.6, 0.5, 0, 4, 0],
        [BOX, 6, 0, 6, 1, 5, 6, 0, 1, 0],                       // pinwheel walls with doors
        [DOOR, 6, 0, 12, 1, 3.5, 3, 0, 3, 0], [BOX, 6, 3.5, 12, 1, 1.5, 3, 0, 1, 0],
        [BOX, 6, 0, 15, 1, 5, 7, 0, 1, 0],
        [BOX, 13, 0, 6, 9, 5, 1, 0, 1, 0],
        [BOX, 14, 0, 14, 4, 1, 2, 0, 2, 0], [BOX, 15, 1, 14.5, 1, 1, 1, 0, 3, 1],   // lab bench
        [BOX, 10, 0, 19, 1.5, 2.5, 1.5, 0, 3, 1], [BOX, 12, 0, 19.5, 1.5, 1.5, 1.5, 0, 2, 1],
        [BOX, 18, 0, 8, 3, 2, 3, 0, 4, 0], [BOX, 16, 0, 9, 2, 1, 2, 0, 5, 0],
        [BOX, 14, 0, -3, 1, 1.5, 6, 0, 4, 0],
        [TELE, 19, 0, 19, 2, 2.5, 2, 2, 14, 1],
        [PAD, 18.5, 2, 8.5, 2, 0.2, 2, 2, 2, pad(4, 10)],       // crate pad -> ring walkway
        [SPAWN, 9, 0, 9, 1, 1, 1, 1, 0, 0], [SPAWN, 19, 0, 13, 1, 1, 1, 2, 0, 0],
        [PICK, 9.5, 0, 16, 1, 1, 1, 0, 0, PK.HP], [PICK, 17, 0, -1, 1, 1, 1, 0, 0, PK.AMMO],
        [LIGHT, 14, 4, 14, 1, 1, 1, 0, 14, 12], [LIGHT, 10, 4, 0, 1, 1, 1, 0, 12, 10],
        [DECO, 21.5, 3, 10, 0.5, 1.5, 6, 0, 2, 0],
      ], 4),
      [PICK, -0.5, 3.5, -0.5, 1, 1, 1, 0, 0, PK.MEGA], [PICK, -0.5, 3.5, 4, 1, 1, 1, 0, 0, PK.ARMOR],
      [PICK, 15.5, 0, 17, 1, 1, 1, 0, 0, WPN(8)], [PICK, -16.5, 0, -18, 1, 1, 1, 0, 0, WPN(5)],
      [PICK, -18, 0, 15.5, 1, 1, 1, 0, 0, WPN(7)], [PICK, 17, 0, -16.5, 1, 1, 1, 0, 0, WPN(3)],
      [PICK, 4, 3.5, 4, 1, 1, 1, 0, 0, WPN(12)], [PICK, 4, 3.5, -5, 1, 1, 1, 0, 0, WPN(10)], [PICK, -5, 3.5, -5, 1, 1, 1, 0, 0, WPN(15)], [PICK, -5, 3.5, 4, 1, 1, 1, 0, 0, WPN(16)],
    ],
  };
}

function gravityPit() {
  return {
    name: 'Gravity Pit', theme: 5, items: [
      ...shell(13, 13, 22),
      [BOX, -4, 14.5, -4, 8, 0.5, 8, 0, 2, 0],                  // top platform
      [PICK, -0.5, 15, -0.5, 1, 1, 1, 0, 0, PK.MEGA],
      [HILL, -4, 0, -4, 8, 3, 8, 0, 8, 0],
      [BOX, -1, 0, -1, 2, 1, 2, 0, 3, 1],
      [LIGHT, -0.5, 12, -0.5, 1, 1, 1, 0, 15, 16], [LIGHT, -0.5, 3, -0.5, 1, 1, 1, 0, 8, 12],
      [PICK, 8, 5, 8, 1, 1, 1, 0, 0, WPN(5)], [PICK, -9, 5, -9, 1, 1, 1, 0, 0, WPN(8)],
      [PICK, -9, 5, 8, 1, 1, 1, 0, 0, WPN(3)], [PICK, 8, 5, -9, 1, 1, 1, 0, 0, WPN(11)],
      [PICK, 2.5, 15, 2.5, 1, 1, 1, 0, 0, WPN(7)], [PICK, -3.5, 15, -3.5, 1, 1, 1, 0, 0, WPN(9)], [PICK, -3.5, 15, 2.5, 1, 1, 1, 0, 0, WPN(13)], [PICK, 2.5, 15, -3.5, 1, 1, 1, 0, 0, WPN(17)],
      ...sym([
        [BOX, 5, 4.5, 5, 8, 0.5, 8, 0, 1, 0],                   // level 1: corner decks
        [BOX, -3.5, 9.5, 7, 7, 0.5, 6, 0, 5, 0],                // level 2: side decks
        [PAD, 1, 0, 7.5, 2, 0.2, 2, 0, 2, pad(7, 8)],           // floor -> level 1
        [PAD, 5.5, 5, 8.5, 2, 0.2, 2, 2, 3, pad(7, 8)],         // level 1 -> level 2
        [PAD, -1, 10, 7.5, 2, 0.2, 2, 3, 2, pad(7, 8)],         // level 2 -> top
        [BOX, 6, 0, -1.5, 1, 1.5, 3, 0, 4, 0],
        [BOX, 9, 5, 5, 0.5, 1, 4, 0, 4, 0],
        [RAMP, 9, 0, 9.5, 4, 2, 2.5, 0, 5, 0], [BOX, 10, 0, 6.5, 3, 2, 3, 0, 4, 0],
        [SPAWN, 10.5, 0, -6, 1, 1, 1, 2, 0, 0], [SPAWN, 10, 5, 10, 1, 1, 1, 2, 0, 0],
        [PICK, 3.5, 0, -8, 1, 1, 1, 0, 0, PK.HP], [PICK, 11, 2, 7.5, 1, 1, 1, 0, 0, PK.AMMO],
        [PICK, 0, 10, 11, 1, 1, 1, 0, 0, PK.ARMOR], [PICK, -2.5, 10, 9, 1, 1, 1, 0, 0, WPN(6)],
        [LIGHT, 9, 8, 9, 1, 1, 1, 0, 10, 10],
        [DECO, 12.5, 6, -4, 0.5, 12, 0.5, 0, 3, 0], [DECO, 12.5, 6, 3.5, 0.5, 12, 0.5, 0, 2, 0],
      ], 4),
    ],
  };
}

/** Small private maps used by the tutorial and the training / weapon test range. */
export function rangeMap() {
  return {
    name: 'Range', theme: 4, items: [
      ...shell(14, 20, 6),
      [BOX, -14, 0, 0, 10, 1, 1, 0, 2, 0], [BOX, 4, 0, 0, 10, 1, 1, 0, 2, 0],
      [BOX, -6, 0, 9, 4, 2, 4, 0, 3, 0], [RAMP, -2, 0, 9.5, 4, 2, 3, 2, 5, 0],
      [PAD, 9, 0, -15, 2, 0.2, 2, 1, 3, pad(4, 8)],
      [SPAWN, -0.5, 0, -17, 1, 1, 1, 1, 0, 1],
      [SPAWN, -8, 0, 6, 1, 1, 1, 3, 0, 2], [SPAWN, 0, 0, 12, 1, 1, 1, 3, 0, 2], [SPAWN, 8, 0, 6, 1, 1, 1, 3, 0, 2],
      [SPAWN, -4, 2, 11, 1, 1, 1, 3, 0, 2], [SPAWN, 11, 0, 16, 1, 1, 1, 3, 0, 2], [SPAWN, -11, 0, 16, 1, 1, 1, 3, 0, 2],
      [PICK, -5, 0, -12, 1, 1, 1, 0, 0, PK.HP], [PICK, 4, 0, -12, 1, 1, 1, 0, 0, PK.AMMO], [PICK, -0.5, 0, -8, 1, 1, 1, 0, 0, PK.ARMOR], [PICK, -9, 0, -13, 1, 1, 1, 0, 0, WPN(14)], [PICK, 8, 0, -13, 1, 1, 1, 0, 0, WPN(15)], [PICK, 4, 0, -14.5, 1, 1, 1, 0, 0, WPN(17)],
      [LIGHT, -0.5, 5, -10, 1, 1, 1, 0, 12, 16], [LIGHT, -0.5, 5, 10, 1, 1, 1, 0, 14, 16],
    ],
  };
}

const BUILDERS = [floppyArena, neonFactory, skyIslands, tinyTown, retroLab, gravityPit];
export const MAP_NAMES = ['Floppy Arena', 'Neon Factory', 'Sky Islands', 'Tiny Town', 'Retro Lab', 'Gravity Pit'];
const cache = [];
/** Built-in map by index (built lazily, cached). */
export function builtinMap(i) {
  i = clamp(i | 0, 0, BUILDERS.length - 1);
  return cache[i] || (cache[i] = sanitizeMap(BUILDERS[i]()));
}

/**
 * Seeded arena generator. Lays features on a symmetric grid of 7 m cells so both sides are fair,
 * then the caller validates reachability (see nav.js checkMap) and retries with the next seed if needed.
 */
export function generateArena(seed) {
  const r = rng(seed), G = r() < 0.5 ? 5 : 7, C = 7, H = (G * C) / 2;
  const theme = (r() * THEMES.length) | 0;
  const items = shell(H, H, 7);
  const half = [];
  const cell = Array.from({ length: G }, () => new Array(G).fill(''));
  const mid = (G - 1) / 2;
  const mirror = (i, j) => [G - 1 - i, G - 1 - j];
  const origin = (i, j) => [-H + i * C, -H + j * C];
  cell[mid][mid] = 'c';
  // centre dais with the hill and the best pickup
  items.push([BOX, -2.5, 0, -2.5, 5, 1, 5, 0, 2, 0], [HILL, -3.5, 1, -3.5, 7, 3, 7, 0, 8, 0], [PICK, -0.5, 1, -0.5, 1, 1, 1, 0, 0, PK.MEGA],
    [BOX, -3, 0, -1.5, 0.5, 0.5, 3, 0, 5, 0], [BOX, 2.5, 0, -1.5, 0.5, 0.5, 3, 0, 5, 0], [LIGHT, -0.5, 5, -0.5, 1, 1, 1, 0, 12, 14]);
  const order = [];
  for (let i = 0; i < G; i++) for (let j = 0; j < G; j++) if (i * G + j < (G * G - 1) / 2) order.push([i, j]);
  for (let k = order.length - 1; k > 0; k--) { const q = (r() * (k + 1)) | 0; [order[k], order[q]] = [order[q], order[k]]; }
  const take = (i, j, v) => { cell[i][j] = v; const [a, b] = mirror(i, j); cell[a][b] = v; };
  let spawns = 0, wi = 0;
  const wpn = [5, 3, 8, 7, 4, 6, 11, 9, 10, 2, 1, 12, 13, 14, 15, 16, 17].sort(() => r() - 0.5);
  for (const [i, j] of order) {
    if (cell[i][j]) continue;
    const [x, z] = origin(i, j), edge = i === 0 || j === 0 || i === G - 1 || j === G - 1;
    const roll = r();
    if (edge && spawns < 4 && roll < 0.55) {
      take(i, j, 's'); spawns++;
      const rot = i === 0 ? 0 : j === 0 ? 1 : i === G - 1 ? 2 : 3;
      half.push([SPAWN, x + 3, 0, z + 3, 1, 1, 1, rot, 0, 1], [PICK, x + 1, 0, z + 5, 1, 1, 1, 0, 0, r() < 0.5 ? PK.HP : PK.AMMO]);
    } else if (roll < 0.3) {
      // raised platform with a ramp reaching into a free neighbouring cell
      const dirs = [[1, 0, 2], [0, 1, 3], [-1, 0, 0], [0, -1, 1]].filter(([a, b]) => {
        const ni = i + a, nj = j + b;
        return ni >= 0 && nj >= 0 && ni < G && nj < G && !cell[ni][nj];
      });
      if (!dirs.length) { take(i, j, 'e'); continue; }
      const [a, b, rot] = dirs[(r() * dirs.length) | 0], h = r() < 0.5 ? 2.5 : 3.5;
      take(i, j, 'p'); take(i + a, j + b, 'r');
      half.push([BOX, x + 1, 0, z + 1, 5, h, 5, 0, 1 + ((r() * 3) | 0), 0]);
      const L = 6;
      if (a) half.push([RAMP, a > 0 ? x + 6 : x + 1 - L, 0, z + 2, L, h, 3, rot, 5, 0]);
      else half.push([RAMP, x + 2, 0, b > 0 ? z + 6 : z + 1 - L, 3, h, L, rot, 5, 0]);
      half.push([PICK, x + 3, h, z + 3, 1, 1, 1, 0, 0, WPN(wpn[wi++ % wpn.length])]);
      if (r() < 0.5) half.push([LIGHT, x + 3, h + 3, z + 3, 1, 1, 1, 0, 8 + ((r() * 8) | 0), 10]);
    } else if (roll < 0.48) {
      take(i, j, 'b');
      const s = 2 + ((r() * 3) | 0), hh = r() < 0.5 ? 1.5 : 3;
      half.push([BOX, x + 3.5 - s / 2, 0, z + 3.5 - s / 2, s, hh, s, 0, 2 + ((r() * 3) | 0), r() < 0.3 ? 1 : 0]);
      if (r() < 0.5) half.push([BOX, x + 0.5, 0, z + 5, 2, 1, 1.5, 0, 3, 0]);
    } else if (roll < 0.58) {
      take(i, j, 'h');
      half.push([HAZ, x + 1.5, 0, z + 1.5, 4, 0.4, 4, 0, 6, 0], [BOX, x + 1, 0, z + 1, 5, 0.5, 0.5, 0, 4, 0], [BOX, x + 1, 0, z + 5.5, 5, 0.5, 0.5, 0, 4, 0]);
    } else if (roll < 0.68) {
      // jump pad that tosses you onto a small floating plate with a weapon on it
      take(i, j, 'j');
      half.push([PAD, x + 1.5, 0, z + 2.5, 2, 0.2, 2, 0, 3, pad(5, 4)], [BOX, x + 4.5, 3.5, z + 2, 2.5, 0.5, 3, 0, 5, 0],
        [PICK, x + 5, 4, z + 3, 1, 1, 1, 0, 0, WPN(wpn[wi++ % wpn.length])], [PICK, x + 0.5, 0, z + 0.5, 1, 1, 1, 0, 0, PK.ARMOR]);
    } else if (roll < 0.76 && !cell.flat().includes('t')) {
      take(i, j, 't');
      half.push([TELE, x + 2.5, 0, z + 2.5, 2, 2.5, 2, (r() * 4) | 0, 14, 1]);
    } else {
      take(i, j, 'e');
      const pk = r() < 0.5 ? [PK.HP, PK.AMMO, WPN(1), WPN(2)][(r() * 4) | 0] : -1, wall = r() < 0.3;
      if (pk >= 0) half.push([PICK, x + (wall ? 5 : 3), 0, z + 3, 1, 1, 1, 0, 0, pk]);   // beside the wall, never inside it
      if (wall) half.push([BOX, x + 3, 0, z + 1, 1, 1.5, 5, 0, 4, 0]);
    }
  }
  // guarantee spawn points even on unlucky seeds
  for (let j = 0; spawns < 3 && j < G; j++) {
    if (cell[0][j] === 'e') { half.push([SPAWN, -H + 1.5, 0, -H + j * C + 3, 1, 1, 1, 0, 0, 1]); spawns++; }
  }
  if (!spawns) half.push([SPAWN, -H + 0.5, 0, -H + 0.5, 1, 1, 1, 0, 0, 1]);
  items.push(...sym(half, 2));
  return sanitizeMap({ name: 'Arena #' + (seed >>> 0), theme, seed: seed >>> 0, items });
}

const q = (v) => Math.round(v * 2) / 2;
const MAX_ITEMS = 700;
/** Coerce arbitrary input into a structurally valid map (never throws). */
export function sanitizeMap(o) {
  o = o && typeof o === 'object' ? o : {};
  const items = [];
  for (const it of Array.isArray(o.items) ? o.items.slice(0, MAX_ITEMS) : []) {
    if (!Array.isArray(it)) continue;
    const n = [];
    for (let i = 0; i < 10; i++) n[i] = Number.isFinite(+it[i]) ? +it[i] : 0;   // short items must not leave NaN holes
    const t = n[0] | 0;
    if (t < 0 || t > T.DECO) continue;
    const pt = t === T.SPAWN || t === T.PICK || t === T.LIGHT;
    items.push([
      t, clamp(q(n[1]), -250, 250), clamp(q(n[2]), -60, 120), clamp(q(n[3]), -250, 250),
      pt ? 1 : clamp(q(n[4]), 0.5, 120), pt ? 1 : t === T.PAD ? 0.2 : clamp(q(n[5]), 0.2, 120), pt ? 1 : clamp(q(n[6]), 0.5, 120),
      (n[7] | 0) & 3, clamp(n[8] | 0, 0, 15), clamp(n[9] | 0, 0, 255),
    ]);
  }
  return { name: cleanName(o.name, 24) || 'Untitled', theme: clamp(o.theme | 0, 0, THEMES.length - 1), seed: o.seed >>> 0, items };
}

const MAPVER = 1;
/** Binary map: 12 bytes per item, positions and sizes quantised to half metres. */
export function encodeMap(m) {
  m = sanitizeMap(m);
  const w = new Writer(32 + m.items.length * 12);
  w.u8(MAPVER).u8(m.theme).str(m.name).u32(m.seed).u16(m.items.length);
  for (const [t, x, y, z, sx, sy, sz, rot, col, arg] of m.items) {
    w.u8(t).i16(x * 2).i16(y * 2).i16(z * 2).u8(sx * 2).u8(t === T.PAD ? 0 : sy * 2).u8(sz * 2).u8(rot | (col << 2)).u8(arg);
  }
  return w.out();
}
export function decodeMap(u8) {
  const r = new Reader(u8);
  if (r.u8() !== MAPVER) throw new Error('bad map version');
  const m = { theme: r.u8(), name: r.str(), seed: r.u32(), items: [] };
  const n = r.u16();
  if (n > MAX_ITEMS) throw new Error('map too big');
  for (let i = 0; i < n; i++) {
    const t = r.u8(), x = r.i16() / 2, y = r.i16() / 2, z = r.i16() / 2, sx = r.u8() / 2, sy = r.u8() / 2, sz = r.u8() / 2, rc = r.u8(), arg = r.u8();
    m.items.push([t, x, y, z, sx, sy || 0.2, sz, rc & 3, rc >> 2, arg]);
  }
  return sanitizeMap(m);
}
export const mapCode = (m) => 'M' + b64enc(encodeMap(m));
export function mapFromCode(s) {
  s = String(s).trim();
  if (s[0] !== 'M' || s.length > 12000) throw new Error('not a map code');
  return decodeMap(b64dec(s.slice(1)));
}
