// Weapons are pure data: the 12 built-ins and everything made in the Weapon Editor share one schema.
// No code ever travels with a weapon; behaviours are combined from the flags and numbers below.
import { B, MAX_WEAPONS } from './defs.js';
import { clamp, rng, Writer, Reader, b64enc, b64dec, cleanName } from './util.js';

/** Fire mode kinds. */
export const K = { HIT: 0, PROJ: 1, BEAM: 2, CONE: 3, ZOOM: 4 };
/** Projectile behaviour flags. */
// HOOK: sticks to the enemy it hits and reels them in on an energy tether. GLITCH: the blast leaves a field of
// "reality corruption" behind. REACT: a blast inside somebody's corruption field sets off an Error 404.
export const F = { HOMING: 1, STICKY: 2, PULL: 4, PROX: 8, NOIMPACT: 16, HOOK: 32, GLITCH: 64, REACT: 128 };
/** Projectile looks. */
export const PS = { BALL: 0, ROCKET: 1, NADE: 2, DUCK: 3, PLASMA: 4, DISC: 5, VORTEX: 6, STAR: 7, SPIKE: 8, BOMB: 9 };
/** Damage multiplier of a perfect charge. */
export const PERFECT_BONUS = 1.25;
export const BODIES = 14, PARTS = 12, FXS = 9;

// Per-mode numeric fields: [key, min, max, wire scale, default]. Wire value = round(v * scale) in one byte.
const MF = [
  ['k', 0, 4, 1, 0], ['dmg', 0, 250, 1, 10], ['rate', 0.2, 25, 10, 2], ['spread', 0, 25, 10, 1],
  ['n', 1, 12, 1, 1], ['spd', 2, 250, 1, 40], ['grav', 0, 3, 20, 0], ['bnc', 0, 10, 1, 0],
  ['rad', 0, 10, 10, 0], ['knock', -30, 30, 2, 0], ['self', 0, 30, 2, 0], ['life', 0.2, 20, 10, 4],
  ['cost', 1, 20, 1, 1], ['auto', 0, 1, 1, 1], ['flags', 0, 255, 1, 0], ['ps', 0, 11, 1, 0],
  ['psz', 0.1, 4, 20, 0.3], ['head', 1, 4, 10, 1.5], ['rec', 0, 10, 10, 1], ['fx', 0, FXS - 1, 1, 0],
  // procedural sound: waveform, start/end pitch (x10 Hz), duration, noise mix
  ['sw', 0, 4, 1, 1], ['sf0', 3, 250, 1, 60], ['sf1', 1, 250, 1, 10], ['sd', 0.03, 1.5, 100, 0.15], ['sn', 0, 1, 100, 0.3],
  // hold-to-charge time in seconds (0 = fires at once); a charged shot scales damage, blast and size with the charge
  ['chg', 0, 3, 10, 0],
  // chain: a hit arcs on to this many further enemies nearby (each jump weaker); pc: 1 = releasing the charge
  // just as it becomes full is a "perfect charge" with a damage bonus
  ['chain', 0, 3, 1, 0], ['pc', 0, 1, 1, 0],
  // hook: pull speed of the tether (m/s), damage when the catch arrives ("contact combo"), knockback when the
  // catch is dragged into somebody else, al: 1 = the contact hit needs a round left in the magazine (shown being
  // chambered). dur: seconds a tether or a corruption field lasts. bug: % chance of a Critical Bug (Party only)
  ['pull', 0, 40, 1, 0], ['combo', 0, 150, 1, 0], ['ck', 0, 20, 2, 0], ['al', 0, 1, 1, 0], ['dur', 0, 8, 10, 0], ['bug', 0, 50, 1, 0],
  // sub: the blast is replaced by this many bouncing globes that go off one after the other (fuse `dur`);
  // cap: most damage one player can take from the globes of one shot; cr: a globe hit by a shot goes off
  // at once and sets off its siblings within this many metres (Chain Reaction, 0 = cannot be set off)
  ['sub', 0, 8, 1, 0], ['cap', 0, 250, 1, 0], ['cr', 0, 6, 2, 0],
];

function mode(o) {
  const m = {};
  for (const [k, lo, hi, sc, d] of MF) m[k] = o && o[k] != null ? o[k] : d;
  return m;
}
function sanMode(o, alt, mag) {
  if (!o || typeof o !== 'object') return alt ? null : mode();
  const m = {};
  for (const [k, lo, hi, sc, d] of MF) {
    let v = Number(o[k]);
    if (!Number.isFinite(v)) v = d;
    m[k] = Math.round(clamp(v, lo, hi) * sc) / sc + 0;   // snap to wire precision so codes round-trip exactly
  }
  if (m.k === K.ZOOM && !alt) m.k = K.HIT;
  if (m.k === K.ZOOM) { m.chg = 0; m.chain = 0; m.pc = 0; }
  m.cost = Math.min(m.cost, mag);                  // a shot cannot cost more than the magazine (clamp BEFORE the budget, which divides by cost)
  if (m.knock < 0 && m.k !== K.PROJ && m.k !== K.CONE) m.knock = 0;
  // Power budget: keeps custom weapons absurd but playable (no instant-kill machine guns).
  if (m.k !== K.ZOOM) {
    if (m.k === K.CONE) m.rad = 0;                              // shove blasts never explode
    const boom = 1 + m.rad / 3;                                 // explosions count for every kind that can cause them
    const rate = m.chg ? Math.min(m.rate, 1 / m.chg) : m.rate;   // a charged mode cannot fire faster than it charges
    if (m.k === K.CONE) m.chain = 0;
    if (!m.chg) m.pc = 0;
    if (m.k !== K.PROJ) m.flags &= 31;
    const hook = m.flags & F.HOOK;
    if (hook) { m.rad = 0; m.flags &= ~(F.GLITCH | F.REACT); } else m.pull = m.combo = m.ck = m.al = 0;
    if (!(m.flags & F.GLITCH) || !m.rad) m.flags &= ~F.GLITCH;
    if (m.k !== K.PROJ || !m.rad) m.sub = 0;
    if (m.sub) m.flags &= ~(F.STICKY | F.PULL | F.PROX | F.GLITCH); else m.cap = m.cr = 0;
    m.dur = m.flags & (F.HOOK | F.GLITCH) || m.sub ? Math.max(0.5, m.dur) : 0;
    if (!m.rad) m.bug = 0;
    const power = (m.dmg * m.n * (m.sub || 1) + m.combo) * rate * (hook ? 1 : boom) * (1 + 0.45 * m.chain) * (m.pc ? PERFECT_BONUS : 1) * (1 + m.dur / 8) / m.cost * (m.k === K.BEAM ? 1.6 : 1);
    if (power > 420.0001) {
      // scale the damage down; the contact hit then gets whatever budget is left (computed from the floored
      // damage, so that sanitising twice or re-importing a code never shaves it again)
      const unit = power / (m.dmg * m.n * (m.sub || 1) + m.combo);
      m.dmg = Math.max(1, Math.floor(m.dmg * 420 / power));
      if (m.combo) m.combo = Math.max(0, Math.floor(420.0001 / unit - m.dmg * m.n * (m.sub || 1)));
    }
  }
  return m;
}

/** Clamp every field of a weapon definition. Always returns a valid weapon (never throws). */
export function sanitizeWeapon(o) {
  o = o && typeof o === 'object' ? o : {};
  const num = (v, lo, hi, d) => (Number.isFinite(+v) ? clamp(+v, lo, hi) : d);
  const mag = Math.round(num(o.mag, 1, 200, 10));
  const m0 = sanMode(o.modes && o.modes[0], false, mag), m1 = sanMode(o.modes && o.modes[1], true, mag);
  const tog = o.tog && m1 && m1.k !== K.ZOOM ? 1 : 0;
  // am2 / cd2: the special fire has its own rounds and cooldown instead of using the magazine
  const am2 = m1 && m1.k !== K.ZOOM && !m1.chg && !tog ? Math.round(num(o.am2, 0, 9, 0)) : 0;
  // en: Overcharge energy (%) gained per point of damage dealt; ocT seconds of Overcharge; ocB its damage bonus (%) on the main fire
  const en = Math.round(num(o.en, 0, 5, 0) * 20) / 20, ocT = en ? Math.round(num(o.ocT, 0, 10, 0) * 10) / 10 : 0;
  // ocM: 1 = a full gauge waits for the special button (which then starts the mode instead of firing); ocR: fire-rate
  // bonus (%) of the main fire while it lasts; enK: energy (%) per kill, half for an assist; chr: decorative
  // character bits (1 = living magazine, 2 = mascot on top, 4 = it talks: voice and speech bubbles)
  return {
    name: cleanName(o.name, 20) || 'Thing',
    hue: Math.round(num(o.hue, 0, 359, 200)),
    body: Math.round(num(o.body, 0, BODIES - 1, 0)),
    size: Math.round(num(o.size, 0.5, 1.8, 1) * 20) / 20,
    parts: num(o.parts, 0, (1 << PARTS) - 1, 0) | 0,
    mag,
    res: Math.round(num(o.res, 0, 999, 60)),     // 0 = unlimited reserve
    reload: Math.round(num(o.reload, 0.2, 6, 1.5) * 10) / 10,
    // heat: percent of the gauge added per ammo unit fired (0 = the weapon never overheats); cool: percent per second
    heat: Math.round(num(o.heat, 0, 50, 0) * 2) / 2,
    cool: Math.round(num(o.cool, 5, 100, 40)),
    // tog: 1 = the alt button switches between the two modes and fire uses the selected one (shown on the display)
    tog,
    am2, cd2: am2 ? Math.round(num(o.cd2, 0, 20, 0) * 10) / 10 : 0,
    en: ocT ? en : 0, ocT, ocB: ocT ? Math.round(num(o.ocB, 0, 50, 0)) : 0,
    ocM: ocT && am2 && o.ocM ? 1 : 0, ocR: ocT ? Math.round(num(o.ocR, 0, 50, 0)) : 0, enK: ocT ? Math.round(num(o.enK, 0, 50, 0)) : 0,
    chr: num(o.chr, 0, 7, 0) | 0,
    modes: [m0, m1],
  };
}

const VER = 6;                                    // older codes still load: v1 (no charge / heat), v2 (no chain / perfect charge), v3 (no hook / glitch), v4 (no globes / overcharge), v5 (no manual special mode / character)
const SINCE = { chg: 2, chain: 3, pc: 3, pull: 4, combo: 4, ck: 4, al: 4, dur: 4, bug: 4, sub: 5, cap: 5, cr: 5 };        // weapon format version that introduced each mode field
export function encodeWeapon(d) {
  d = sanitizeWeapon(d);
  const w = new Writer(96);
  w.u8(VER).str(d.name).u16(d.hue).u8(d.body).u8(Math.round(d.size * 20)).u16(d.parts).u8(d.mag).u16(d.res).u8(Math.round(d.reload * 10));
  w.u8(Math.round(d.heat * 2)).u8(d.cool).u8(d.tog).u8(d.am2).u8(Math.round(d.cd2 * 10)).u8(Math.round(d.en * 20)).u8(Math.round(d.ocT * 10)).u8(d.ocB).u8(d.ocM).u8(d.ocR).u8(d.enK).u8(d.chr);
  w.u8(d.modes[1] ? 2 : 1);
  for (const m of d.modes) if (m) for (const [k, , , sc] of MF) w.u8(Math.round(m[k] * sc));
  return w.out();
}
/** Decode + sanitize. Throws on truncated or unknown-version data. */
export function decodeWeapon(u8) {
  const r = new Reader(u8);
  const ver = r.u8();
  if (ver < 1 || ver > VER) throw new Error('bad weapon version');
  const d = { name: r.str(), hue: r.u16(), body: r.u8(), size: r.u8() / 20, parts: r.u16(), mag: r.u8(), res: r.u16(), reload: r.u8() / 10, modes: [] };
  if (ver > 1) { d.heat = r.u8() / 2; d.cool = r.u8(); }
  if (ver > 3) d.tog = r.u8();
  if (ver > 4) { d.am2 = r.u8(); d.cd2 = r.u8() / 10; d.en = r.u8() / 20; d.ocT = r.u8() / 10; d.ocB = r.u8(); }
  if (ver > 5) { d.ocM = r.u8(); d.ocR = r.u8(); d.enK = r.u8(); d.chr = r.u8(); }
  const n = r.u8();
  if (n < 1 || n > 2) throw new Error('bad mode count');
  for (let i = 0; i < n; i++) {
    const m = {};
    for (const [k, , , sc] of MF) if (ver >= (SINCE[k] || 1)) m[k] = (k === 'knock' ? r.i8() : r.u8()) / sc;
    d.modes.push(m);
  }
  return sanitizeWeapon(d);
}
export const weaponCode = (d) => 'W' + b64enc(encodeWeapon(d));
export function weaponFromCode(s) {
  s = String(s).trim();
  if (s[0] !== 'W' || s.length > 400) throw new Error('not a weapon code');
  return decodeWeapon(b64dec(s.slice(1)));
}

const W = (name, hue, body, size, parts, mag, res, reload, a, b, extra) =>
  sanitizeWeapon({ name, hue, body, size, parts, mag, res, reload, modes: [mode(a), b ? mode(b) : null], ...extra });
const ZOOM = { k: K.ZOOM };

/** The twelve stock weapons. Index order is also the Gun Game ladder (reversed: strongest first). */
export const WEAPONS = [
  // 0 Blipper: reliable sidearm with unlimited reserve; alt spends 4 shots on a slow splash orb
  W('Blipper', 195, 0, 1, 0x240, 12, 0, 1.0,
    { dmg: 20, rate: 4.5, spread: 0.5, rec: 0.8, sw: 1, sf0: 88, sf1: 30, sd: 0.09, sn: 0.1, fx: 0 },
    { k: 1, dmg: 45, rate: 1, spd: 28, rad: 2.2, knock: 6, cost: 4, ps: 4, psz: 0.4, rec: 2, sw: 0, sf0: 30, sf1: 90, sd: 0.25, sn: 0.1, fx: 4 }),
  // 1 Rattler: all-round assault rifle, alt zooms
  W('Rattler', 35, 1, 1, 0x207, 30, 150, 1.6,
    { dmg: 12, rate: 10, spread: 1.5, rec: 0.6, sw: 2, sf0: 42, sf1: 12, sd: 0.07, sn: 0.5, fx: 0 }, ZOOM),
  // 2 Buzzbee: spray-and-pray SMG, alt fires three ricocheting stingers
  W('Buzzbee', 55, 2, 0.9, 0x20c, 40, 200, 1.3,
    { dmg: 8, rate: 17, spread: 3.2, rec: 0.35, sw: 1, sf0: 120, sf1: 60, sd: 0.04, sn: 0.35, fx: 0 },
    { k: 1, dmg: 12, n: 3, rate: 1.5, spread: 5, spd: 45, bnc: 2, cost: 5, life: 2.5, ps: 7, psz: 0.2, sw: 2, sf0: 140, sf1: 200, sd: 0.12, sn: 0.1, fx: 2 }),
  // 3 Confetti Cannon: close-range shotgun, alt double blast that shoves you backwards (shotgun jump)
  W('Confetti Cannon', 320, 3, 1.05, 0x242, 6, 36, 1.9,
    { dmg: 8, n: 9, rate: 1.15, spread: 6, knock: 4, rec: 3, auto: 0, sw: 4, sf0: 20, sf1: 5, sd: 0.22, sn: 1, fx: 1 },
    { dmg: 8, n: 12, rate: 0.8, spread: 9, knock: 6, self: 10, cost: 2, rec: 5, auto: 0, sw: 4, sf0: 14, sf1: 3, sd: 0.35, sn: 1, fx: 1 }),
  // 4 Longshot: precision rifle, double headshot damage, alt zooms
  W('Longshot', 150, 4, 1.1, 0x203, 4, 20, 2.2,
    { dmg: 80, rate: 0.9, spread: 0, head: 2, knock: 3, rec: 4, auto: 0, sw: 2, sf0: 25, sf1: 4, sd: 0.4, sn: 0.6, fx: 3 }, ZOOM),
  // 5 Fizz Rocket: splash + rocket jumps, alt slow homing rocket
  W('Fizz Rocket', 10, 5, 1.1, 0x230, 4, 16, 2.4,
    { k: 1, dmg: 85, rate: 1, spd: 30, rad: 4.2, knock: 13, ps: 1, psz: 0.35, rec: 3, auto: 0, sw: 4, sf0: 60, sf1: 8, sd: 0.4, sn: 0.8, fx: 5 },
    { k: 1, dmg: 70, rate: 0.7, spd: 13, rad: 3.6, knock: 10, flags: F.HOMING, life: 6, ps: 1, psz: 0.45, rec: 3, auto: 0, sw: 2, sf0: 15, sf1: 40, sd: 0.5, sn: 0.6, fx: 5 }),
  // 6 Lobber: bouncing timed grenades, alt sticky proximity mine
  W('Lobber', 100, 5, 0.95, 0x228, 6, 18, 2.0,
    { k: 1, dmg: 95, rate: 1.3, spd: 22, grav: 1, bnc: 4, life: 2.2, rad: 4.5, knock: 11, flags: F.NOIMPACT, ps: 2, psz: 0.28, rec: 2, auto: 0, sw: 0, sf0: 18, sf1: 9, sd: 0.14, sn: 0.4, fx: 5 },
    { k: 1, dmg: 90, rate: 1, spd: 18, grav: 1, life: 20, rad: 4, knock: 10, flags: F.STICKY | F.PROX | F.NOIMPACT, ps: 5, psz: 0.3, cost: 2, auto: 0, sw: 0, sf0: 12, sf1: 6, sd: 0.14, sn: 0.4, fx: 5 }),
  // 7 Zapline: piercing rail beam, alt zooms
  W('Zapline', 265, 4, 1, 0x341, 3, 15, 2.0,
    { k: 2, dmg: 75, rate: 0.75, knock: 6, rec: 5, auto: 0, sw: 2, sf0: 220, sf1: 20, sd: 0.5, sn: 0.15, fx: 6 }, ZOOM),
  // 8 Goo Blaster: rapid plasma, alt big slow goo ball that eats 10 cells
  W('Goo Blaster', 85, 6, 1, 0x260, 40, 120, 1.8,
    { k: 1, dmg: 15, rate: 8, spd: 48, rad: 1.2, knock: 2, ps: 4, psz: 0.22, rec: 0.4, sw: 0, sf0: 70, sf1: 25, sd: 0.1, sn: 0.05, fx: 4 },
    { k: 1, dmg: 65, rate: 0.8, spd: 16, rad: 3.6, knock: 9, cost: 10, ps: 4, psz: 0.7, rec: 3, auto: 0, sw: 0, sf0: 20, sf1: 55, sd: 0.45, sn: 0.1, fx: 4 }),
  // 9 Yoink: gravity vortex that drags enemies in, alt shove blast that throws them away
  W('Yoink', 285, 7, 1.1, 0x380, 3, 12, 2.2,
    { k: 1, dmg: 30, rate: 0.8, spd: 18, rad: 5, knock: -14, flags: F.PULL, life: 2.2, ps: 6, psz: 0.5, rec: 2, auto: 0, sw: 0, sf0: 8, sf1: 45, sd: 0.6, sn: 0.2, fx: 7 },
    { k: 3, dmg: 8, rate: 1.2, spd: 9, spread: 25, knock: 22, self: 3, auto: 0, rec: 3, sw: 3, sf0: 50, sf1: 6, sd: 0.3, sn: 0.5, fx: 7 }),
  // 10 Pinball: bank shots that bounce six times, alt three-way fan
  W('Pinball', 175, 0, 1.15, 0x450, 10, 60, 1.4,
    { k: 1, dmg: 24, rate: 3.5, spd: 55, bnc: 6, life: 4, ps: 0, psz: 0.2, rec: 1, sw: 3, sf0: 130, sf1: 180, sd: 0.08, sn: 0, fx: 2 },
    { k: 1, dmg: 22, n: 3, rate: 1.2, spread: 9, spd: 50, bnc: 6, life: 4, cost: 3, ps: 0, psz: 0.2, rec: 2, auto: 0, sw: 3, sf0: 100, sf1: 200, sd: 0.14, sn: 0, fx: 2 }),
  // 11 Quackzooka: waddling, bouncing, homing explosive ducks; alt a flock of ducklings
  W('Quackzooka', 48, 5, 1.2, 0xa20, 3, 12, 2.3,
    { k: 1, dmg: 80, rate: 0.9, spd: 16, grav: 0.8, bnc: 4, life: 3.5, rad: 4, knock: 11, flags: F.HOMING | F.NOIMPACT, ps: 3, psz: 0.4, rec: 2, auto: 0, sw: 1, sf0: 55, sf1: 28, sd: 0.2, sn: 0.25, fx: 5 },
    { k: 1, dmg: 18, n: 5, rate: 0.6, spread: 10, spd: 20, grav: 0.8, bnc: 3, life: 2.5, rad: 1.8, knock: 4, flags: F.HOMING | F.NOIMPACT, ps: 3, psz: 0.2, rec: 2, auto: 0, sw: 1, sf0: 90, sf1: 50, sd: 0.15, sn: 0.25, fx: 5 }),
  // 12 R-144 Redline: easy, accurate plasma rifle that overheats when held down; alt is a hold-to-charge
  //    "Redline Overcharge" ball with splash and knockback. Burst, let it breathe, or dump heat into one big shot.
  W('R-144 Redline', 355, 8, 1, 0, 30, 150, 1.8,
    { k: 1, dmg: 18, rate: 8, spread: 1.1, spd: 62, life: 3, ps: 4, psz: 0.2, rec: 0.5, sw: 2, sf0: 150, sf1: 34, sd: 0.11, sn: 0.12, fx: 4 },
    { k: 1, dmg: 75, rate: 1.2, spd: 36, life: 4, rad: 3.6, knock: 13, cost: 6, chg: 1.1, ps: 4, psz: 0.65, rec: 4.5, auto: 0, sw: 0, sf0: 24, sf1: 110, sd: 0.5, sn: 0.15, fx: 4 },
    { heat: 5, cool: 40 }),
  // 13 ARC-X Emerald Storm: energy crossbow. Accurate arc bolts that jump to up to three more enemies;
  //    alt "Emerald Vortex": hold to charge a slow ball that drags enemies in, then bursts. Releasing right
  //    as the charge fills is a Perfect Charge.
  W('ARC-X Emerald Storm', 140, 9, 1, 0, 10, 50, 1.9,
    { k: 1, dmg: 40, rate: 2.3, spread: 0.3, spd: 90, life: 3, chain: 3, ps: 7, psz: 0.22, rec: 0.9, auto: 1, sw: 3, sf0: 190, sf1: 55, sd: 0.16, sn: 0.22, fx: 6 },
    { k: 1, dmg: 60, rate: 1, spd: 9, life: 2.4, rad: 4.6, knock: 7, cost: 3, chg: 1.2, pc: 1, flags: F.PULL, ps: 6, psz: 0.6, rec: 3, auto: 0, sw: 0, sf0: 16, sf1: 70, sd: 0.7, sn: 0.3, fx: 7 }),
  // 14 SPIKE-X "Come Here!": retractable harpoon gun. The spike hooks an enemy and reels them in onto the next
  //    spike, which the magazine has chambered meanwhile (25 + 45). Alt "Spike Shower": dump the spikes left.
  W('SPIKE-X', 95, 10, 1, 0, 4, 20, 2.5,
    { k: 1, dmg: 25, rate: 0.9, spread: 0.2, spd: 70, life: 0.5, flags: F.HOOK, pull: 24, combo: 45, ck: 8, al: 1, dur: 2.5, ps: 8, psz: 0.5, rec: 2.5, auto: 0, sw: 2, sf0: 34, sf1: 150, sd: 0.2, sn: 0.25, fx: 2 },
    { k: 1, dmg: 18, rate: 7, spread: 4.5, spd: 60, life: 0.6, knock: 3, ps: 8, psz: 0.4, rec: 1.6, auto: 1, sw: 2, sf0: 120, sf1: 60, sd: 0.08, sn: 0.3, fx: 2 }),
  // 15 DATA BOMB: a thrown device with a two-digit display. Protocol 20 bounces, counts down and bursts into
  //    data; Protocol 21 leaves a field of harmless "reality corruption". A 20 set off inside a 21 = Error 404.
  W('Data Bomb', 185, 11, 1, 0, 3, 9, 2.2,
    { k: 1, dmg: 65, rate: 1.1, spd: 21, grav: 1, bnc: 3, life: 2, rad: 4.5, knock: 13, flags: F.NOIMPACT | F.REACT, bug: 12, ps: 9, psz: 0.42, rec: 2, auto: 0, sw: 1, sf0: 30, sf1: 12, sd: 0.14, sn: 0.2, fx: 8 },
    { k: 1, dmg: 8, rate: 1.1, spd: 21, grav: 1, bnc: 3, life: 1.5, rad: 5, knock: 2, flags: F.NOIMPACT | F.GLITCH, dur: 4.5, bug: 12, ps: 9, psz: 0.42, rec: 2, auto: 0, sw: 1, sf0: 30, sf1: 12, sd: 0.14, sn: 0.2, fx: 8 },
    { tog: 1 }),
  // 16 VOLT-CLUSTER: multi-role energy rifle. Fast turquoise bolts; alt lobs a grenade from the under-barrel
  //    module that scatters six bouncing globes going off one after the other (at most 90 damage per victim).
  //    Shooting a globe sets it off at once and its neighbours after it (Chain Reaction). Damage dealt fills
  //    the oval core; when full, five seconds of Overcharge (+20% on the bolts).
  W('VOLT-CLUSTER', 160, 12, 1, 0, 30, 120, 2.4,
    { k: 1, dmg: 17, rate: 8, spread: 1, spd: 85, life: 1.2, ps: 4, psz: 0.18, rec: 0.7, sw: 3, sf0: 96, sf1: 44, sd: 0.08, sn: 0.08, fx: 2 },
    { k: 1, dmg: 30, rate: 0.5, spd: 24, grav: 1, life: 1.6, rad: 2.6, knock: 4, sub: 6, cap: 90, cr: 4.5, dur: 1, ps: 4, psz: 0.36, rec: 3, auto: 0, sw: 1, sf0: 22, sf1: 60, sd: 0.22, sn: 0.15, fx: 8 },
    { am2: 2, cd2: 6, en: 0.5, ocT: 5, ocB: 20 }),
  // 17 BLAST-BLAH "Karen's Wrath": a sonic rifle fed by complaints. Fast waves at short and medium range; alt lobs a
  //    shell that opens into six bouncing Mini-Karens (at most 90 damage per victim). Hits, kills and assists fill the
  //    Rage Meter; when it is full the special button calls the manager: six seconds of faster fire (Manager Meltdown).
  W('BLAST-BLAH', 320, 13, 1, 0, 36, 144, 2.6,
    { k: 1, dmg: 13, rate: 10, spread: 2.2, spd: 70, life: 0.9, ps: 10, psz: 0.3, rec: 0.5, sw: 2, sf0: 52, sf1: 30, sd: 0.07, sn: 0.1, fx: 2 },
    { k: 1, dmg: 28, rate: 0.5, spd: 23, grav: 1, life: 1.6, rad: 2.6, knock: 4, sub: 6, cap: 90, dur: 1.1, ps: 11, psz: 0.4, rec: 3, auto: 0, sw: 1, sf0: 24, sf1: 50, sd: 0.2, sn: 0.15, fx: 8 },
    { am2: 2, cd2: 7, en: 0.3, ocT: 6, ocM: 1, ocR: 25, enK: 12, chr: 7 }),
];
export const GLOBE_GAP = 0.12;      // seconds between the fuses of two globes of one shot
export const WI = { PISTOL: 0, RIFLE: 1, SMG: 2, SHOTGUN: 3, SNIPER: 4, ROCKET: 5, NADE: 6, RAIL: 7, PLASMA: 8, GRAV: 9, BOUNCE: 10, DUCK: 11, REDLINE: 12, ARCX: 13, SPIKEX: 14, BOMB: 15, VOLT: 16, BLAH: 17 };

const SYL = ['Zap', 'Bonk', 'Fizz', 'Wob', 'Plop', 'Zing', 'Mega', 'Snug', 'Blorp', 'Hyper', 'Tiny', 'Disco', 'Turbo', 'Soggy', 'Kazoo'];
const NOUN = ['inator', ' Blaster', ' Flinger', ' Noodle', ' Tickler', ' Popper', ' Whacker', ' Tooter', ' 3000', ' Spitter', ' Yeeter'];

/** Generate an original, playable weapon from a seed (the editor's "Random Weapon" button). */
export function randomWeapon(seed) {
  const r = rng(seed), pick = (a) => a[(r() * a.length) | 0], R = (a, b) => a + r() * (b - a);
  const k = pick([0, 0, 1, 1, 1, 2, 3]);
  const rate = k === 2 ? R(0.5, 1.5) : pick([R(0.6, 2), R(2, 6), R(6, 18)]);
  const n = r() < 0.3 ? 2 + ((r() * 8) | 0) : 1;
  const rad = k === 1 && r() < 0.55 ? R(1, 5) : 0;
  const budget = R(90, 190);                       // target damage per second
  const m = {
    k, rate, n, rad,
    dmg: clamp(budget / (rate * n * (1 + rad / 3)), 2, 120),
    spread: n > 1 ? R(3, 10) : R(0, 3),
    spd: pick([R(8, 18), R(20, 45), R(45, 90)]),
    grav: r() < 0.4 ? R(0.3, 1.5) : 0,
    bnc: r() < 0.35 ? 1 + ((r() * 8) | 0) : 0,
    knock: r() < 0.2 ? -R(5, 15) : R(0, 14),
    self: r() < 0.2 ? R(4, 14) : 0,
    life: R(1.5, 5),
    chain: r() < 0.15 ? 1 + ((r() * 3) | 0) : 0,
    flags: (r() < 0.2 ? F.HOMING : 0) | (r() < 0.12 ? F.PULL : 0) | (r() < 0.12 ? F.STICKY | F.PROX : 0) | (r() < 0.3 ? F.NOIMPACT : 0),
    ps: (r() * 8) | 0, psz: R(0.15, 0.9), auto: rate > 3 ? 1 : 0, rec: R(0.3, 4), fx: (r() * FXS) | 0,
    sw: (r() * 5) | 0, sf0: R(8, 200), sf1: R(3, 200), sd: R(0.05, 0.5), sn: r() * 0.8,
  };
  if (k === 3) { m.spd = R(6, 12); m.spread = R(15, 25); m.dmg = R(5, 20); m.knock = pick([-1, 1]) * R(12, 25); }
  const mag = clamp(Math.round(rate * R(2, 5)) * (n > 1 ? 1 : 1), 2, 60);
  return sanitizeWeapon({
    name: pick(SYL) + pick(NOUN), hue: (r() * 360) | 0, body: (r() * BODIES) | 0, size: R(0.8, 1.4),
    parts: (r() * (1 << PARTS)) | 0, mag, res: mag * 5, reload: R(0.8, 2.6),
    modes: [m, r() < 0.5 ? ZOOM : { ...m, n: clamp(n * 3, 1, 12), rate: rate / 3, cost: Math.min(3, mag), spread: m.spread + 6, auto: 0 }],
  });
}

/** Fresh weapon state for a player. */
export function initWeapons(p) {
  p.wi = 0; p.cd = 0; p.rl = 0; p.sw = 0; p.fh = 0; p.zoom = 0; p.own = 0;
  p.heat = 0; p.oh = 0; p.hcd = 0;      // heat gauge 0-100, overheated flag, delay before cooling starts
  p.ch = 0; p.chm = 0;                  // seconds of charge held so far, and for which mode
  p.am2 = new Uint8Array(MAX_WEAPONS); p.cd2 = 0;   // rounds of the special fire per weapon, and its cooldown
  p.en = 0; p.oc = 0;                   // Overcharge energy 0-100 and seconds of Overcharge left
  p.sel = 0; p.tb = 0;                  // selected mode of a two-protocol device; 1 while reeling somebody in (weapon busy)
  p.mag = new Uint8Array(MAX_WEAPONS); p.res = new Uint16Array(MAX_WEAPONS);
}

/** Give weapon i (or top up its ammo). Returns true if anything changed. */
export function giveWeapon(p, defs, i, full) {
  const d = defs[i];
  if (!d) return false;
  const had = (p.own >>> i) & 1, max = d.res, a2 = p.am2[i];
  p.am2[i] = had && !full ? Math.min(d.am2, a2 + 1) : d.am2;
  if (had && p.res[i] >= max) return p.am2[i] !== a2;
  if (!had) { p.own |= 1 << i; p.mag[i] = d.mag; }
  p.res[i] = Math.min(max, p.res[i] + (full ? max : Math.ceil(max / 2)));
  return true;
}

/** Charge needed before a charged shot may be released (fraction of the full charge time). */
export const MIN_CHARGE = 0.25;
/** A full charge is released automatically after being held this many extra seconds. */
export const HOLD_CHARGE = 0.8;
/** Damage multiplier of a perfect charge, and how long after "full" the perfect window stays open (seconds). */
export const perfectWindow = (p) => (p.assist >= 2 ? 0.55 : 0.28);   // Easy Fun gets a wider window
/** An overheated weapon works again once the gauge has fallen to this value. */
export const HEAT_OK = 45;

/**
 * One tick of weapon handling (switching, reloading, charging, heat, firing). Shared by server and
 * client prediction. Callback: fire(mode, charge 0..1) when a shot leaves the barrel,
 * fire(-1) reload started, fire(-2) weapon overheated, fire(-3) weapon cooled down and usable again,
 * fire(-4) the other mode was selected, fire(-5) the special mode was started by hand.
 * inf: unlimited reserve ammo (instagib, training, sandbox).
 */
export function wepStep(p, cmd, dt, defs, fire, inf) {
  if (p.cd > 0) p.cd -= dt;
  if (p.cd2 > 0) p.cd2 -= dt;
  if (p.sw > 0) p.sw -= dt;
  const want = cmd.w;
  if (want !== 255 && want !== p.wi && want < defs.length && (p.own >>> want) & 1) {
    p.wi = want; p.sw = 0.22; p.rl = 0; p.zoom = 0; p.ch = 0;
  }
  const i = p.wi, d = defs[i];
  if (!d) return;
  // heat: cools after a short pause without firing, faster while locked out; the gauge belongs to the
  // player, so swapping weapons does not reset it
  if (p.heat > 0 || p.oh) {
    if (p.hcd > 0) p.hcd -= dt;
    else p.heat = Math.max(0, p.heat - (d.heat ? d.cool : 40) * (p.oh ? 1.5 : 1) * dt);
    if (p.oh && p.heat <= HEAT_OK) { p.oh = 0; fire(-3); }
  }
  const unlimited = inf || !d.res;
  if (p.rl > 0) {
    p.rl -= dt;
    if (p.rl <= 0) {
      const need = d.mag - p.mag[i], take = unlimited ? need : Math.min(need, p.res[i]);
      p.mag[i] += take;
      if (!unlimited) p.res[i] -= take;
      p.rl = 0;
    }
  } else if ((cmd.b & B.RELOAD || p.mag[i] < d.modes[0].cost) && p.mag[i] < d.mag && (unlimited || p.res[i] > 0) && p.sw <= 0 && p.ch <= 0) {
    p.rl = d.reload;
    fire(-1);
  }
  const alt = d.modes[1];
  p.zoom = alt && alt.k === K.ZOOM && cmd.b & B.ALT && p.rl <= 0 ? 1 : 0;
  let mi = -1;
  if (d.tog) {
    if (cmd.b & B.ALT && !(p.fh & 2) && p.ch <= 0) { p.sel ^= 1; fire(-4); }
    if (cmd.b & B.FIRE) mi = p.sel;
  } else if (d.am2 && (p.fh & 8 || (cmd.b & B.ALT && !(p.fh & 2)))) mi = 1;   // a separate launcher can be used while the trigger is held
  else if (cmd.b & B.FIRE) mi = 0;
  else if (cmd.b & B.ALT && alt && alt.k !== K.ZOOM && !d.am2) mi = 1;
  const ready = p.cd <= 0 && p.sw <= 0 && p.rl <= 0 && !(p.oh && d.heat) && !p.tb;
  const shoot = (m, mode, k) => {
    p.mag[i] -= m.cost;
    p.cd = 1 / m.rate / (!mode && p.oc > 0 ? 1 + d.ocR / 100 : 1);     // a running special mode may quicken the main fire
    if (d.heat) {
      p.heat += d.heat * m.cost * (m.chg ? 0.5 + 0.5 * k : 1);
      p.hcd = 0.35;
    }
    fire(mode, k);
    if (d.heat && p.heat >= 100) { p.heat = 100; p.oh = 1; p.hcd = 0.4; fire(-2); }
  };
  // fh bit 4: "charge lock" - after an automatic release the button must be let go before charging again
  let lock = p.fh & 4, pend = 0;
  if (!(cmd.b & (B.FIRE | B.ALT))) lock = 0;
  if (p.ch > 0) {
    // a charge is in progress: keep holding to build it up, let go to fire
    const m = d.modes[p.chm], held = cmd.b & (p.chm && !d.tog ? B.ALT : B.FIRE);
    if (!ready || !m || !m.chg) p.ch = 0;
    else if (held && p.ch < m.chg + HOLD_CHARGE) p.ch += dt;
    else {
      // perfect-charge modes: exactly 1 means "released inside the perfect window"; a late release is a normal full shot
      let k = Math.min(1, p.ch / m.chg);
      if (m.pc && k >= 1 && p.ch > m.chg + perfectWindow(p)) k = 0.99;
      p.ch = 0;
      if (held) lock = 4;
      if (k >= MIN_CHARGE && p.mag[i] >= m.cost) shoot(m, p.chm, k);
    }
  } else if (mi === 1 && d.am2) {
    // special fire with its own rounds and cooldown: one press, one shot. A press that comes between two shots of the
    // primary (fh bit 8: "press pending") goes off as soon as the weapon is ready, even if the button has been let go by then.
    // The launcher is a separate module: it also works while the magazine is being changed or the weapon is venting.
    // ...unless the gauge is full and waiting: then the press starts the special mode and nothing is launched
    if (d.ocM && p.en >= 100 && p.oc <= 0) { if (!(p.fh & 2)) { p.en = 0; p.oc = d.ocT; fire(-5); } }
    else if (p.cd2 <= 0 && (inf || p.am2[i] > 0) && p.sw <= 0 && !p.tb) {
      if (p.cd <= 0) { if (!inf) p.am2[i]--; p.cd2 = d.cd2; p.cd = Math.max(p.cd, 0.3); fire(1, 1); }
      else pend = 8;
    }
  } else if (mi >= 0 && ready) {
    const m = d.modes[mi];
    if (m.chg > 0) {
      // charging starts as soon as the weapon is ready, even if the button was already down
      // (pressed during the cooldown of the previous shot): no need to press again
      if (!lock && p.mag[i] >= m.cost) { p.ch = dt; p.chm = mi; }
    } else if ((m.auto || !((p.fh >> (d.tog ? 0 : mi)) & 1)) && p.mag[i] >= m.cost) shoot(m, mi, 1);
  }
  p.fh = (cmd.b & B.FIRE ? 1 : 0) | (cmd.b & B.ALT ? 2 : 0) | lock | pend;
}

/** Rough usefulness of a weapon at a given distance: lets bots handle custom weapons they never saw. */
export function weaponScore(d, dist) {
  const m = d.modes[0];
  let s = ((m.dmg * m.n + m.combo) * m.rate + 0.6 * m.dmg * m.n) * (1 + 0.25 * m.chain);   // sustained damage plus burst (chains hit more people)
  if (m.k === K.CONE) return dist < m.spd ? 60 : 1;
  if (m.k === K.PROJ) {
    if (m.flags & F.HOOK && dist > m.spd * m.life * 0.85) s *= 0.1;   // a hook that cannot reach is useless
    s *= clamp(1.6 - dist / (m.spd * 0.9), 0.25, 1.2);           // slow projectiles are bad at range
    if (m.rad > 1) s *= dist < m.rad * 0.8 ? 0.15 : 1.25;        // don't blow yourself up
    if (m.grav) s *= dist > 25 ? 0.4 : 1;
  } else {
    s *= clamp(1.5 - m.spread * dist / (m.n > 1 ? 90 : 55), 0.15, 1.3);
    if (m.rate < 1.2 && dist < 6) s *= 0.6;                      // slow hitscan is awkward up close
  }
  return s;
}

/**
 * Reality corruption: counts the status down and, in the chaotic lobbies (hard), swaps the victim's movement
 * directions. Shared by server and client prediction; players on the Easy Fun assist level are spared.
 */
export function glitchCmd(p, c, dt, hard) {
  if (!(p.gl > 0)) return c;
  p.gl -= dt;
  return hard && p.assist < 2 ? { ...c, f: -c.f, s: -c.s } : c;
}
