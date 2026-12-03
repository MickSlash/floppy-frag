// Binary wire protocol shared by client and server. See docs/PROTOCOL.md for the byte layouts.
// Positions are 16-bit fixed point (1/32 m), angles 16/8 bit; snapshots are delta-compressed per client.
import { E, S, MAX_WEAPONS } from './defs.js';
import { Writer, Reader, clamp } from './util.js';
import { encodeMap, decodeMap } from './maps.js';
import { encodeWeapon, decodeWeapon } from './weapons.js';

const Q = 32;
const TAU = Math.PI * 2;
const qp = (v) => clamp(Math.round(v * Q), -32768, 32767);

/** Match configuration <-> bytes (sent once in S.START). */
export function encodeCfg(c, w = new Writer(2048)) {
  w.u8(c.mode).u16(c.mods | 0).u16(c.time == null ? 65535 : c.time).u16(c.score | 0).u8(c.maxAssist == null ? 2 : c.maxAssist);
  w.u8((c.training | 0) | (c.adaptive ? 4 : 0)).u8(Math.round((c.skill == null ? 2 : c.skill) * 10)).u8(c.bots | 0).u32(c.seed | 0);
  w.blob(encodeMap(c.map));
  const ws = c.weapons || [];
  w.u8(ws.length);
  for (const d of ws) w.blob(encodeWeapon(d));
  return w;
}
export function decodeCfg(r) {
  const c = { mode: r.u8(), mods: r.u16(), time: r.u16(), score: r.u16(), maxAssist: r.u8() };
  if (c.time === 65535) c.time = null;
  const f = r.u8();
  c.training = f & 3; c.adaptive = !!(f & 4);
  c.skill = r.u8() / 10; c.bots = r.u8(); c.seed = r.u32();
  c.map = decodeMap(r.blob());
  c.weapons = [];
  for (let n = r.u8(); n > 0; n--) c.weapons.push(decodeWeapon(r.blob()));
  return c;
}

const P3 = (w, e, i) => w.i16(qp(e[i])).i16(qp(e[i + 1])).i16(qp(e[i + 2]));
const R3 = (r, o) => { o.push(r.i16() / Q, r.i16() / Q, r.i16() / Q); };

export function writeEvent(w, e) {
  w.u8(e[0]);
  switch (e[0]) {
    case E.SHOT: { const pts = e[4]; w.u8(e[1]).u8(e[2]).u8(e[3]).u8(pts.length / 3); for (let i = 0; i < pts.length; i += 3) P3(w, pts, i); break; }
    case E.HIT: w.u8(e[1]).u8(e[2]).u8(e[3]).u8(e[4]); P3(w, e, 5); break;
    case E.KILL: w.u8(e[1]).u8(e[2]).u8(e[3]).u16(e[4]); break;
    case E.BOOM: P3(w, e, 1); w.u8(clamp(Math.round(e[4] * 10), 0, 255)).u8(e[5] < 0 ? 255 : e[5]); break;
    case E.PSPAWN: w.u16(e[1]).u8(e[2]).u8(e[3]).u8(e[4]); P3(w, e, 5); P3(w, e, 8); w.u8(Math.round((e[11] == null ? 1 : e[11]) * 255)); break;
    case E.PEND: w.u16(e[1]); P3(w, e, 2); w.u8(e[5]); break;
    case E.PBOUNCE: w.u16(e[1]); P3(w, e, 2); P3(w, e, 5); break;
    case E.PICK: w.u8(e[1]).u16(e[2]).u8(e[3]); break;
    case E.PRESP: w.u16(e[1]); break;
    case E.SPAWN: w.u8(e[1]).u8(e[2]); break;
    case E.PAD: case E.LEAVE: case E.VENT: w.u8(e[1]); break;
    case E.TELE: w.u8(e[1]); P3(w, e, 2); break;
    case E.INFO: w.u8(e[1]).u8(e[2]).u8(e[3]).u16(e[4]).str(e[5]); break;
    case E.SAY: w.u8(e[1]).u8(e[2]).u8(e[3]); break;
    case E.END: w.u8(e[1]).u8(e[2]); break;
    case E.CONE: w.u8(e[1]).u8(e[2]).u8(e[3]); break;
    case E.CHAIN: { const pts = e[2]; w.u8(e[1]).u8(pts.length / 3); for (let i = 0; i < pts.length; i += 3) P3(w, pts, i); break; }
    case E.HOOK: case E.BUG: case E.OC: w.u8(e[1]).u8(e[2]); break;
    case E.REACT: w.u8(e[1]).u8(e[2]).u16(e[3]); break;
    case E.UNHOOK: case E.BONK: w.u8(e[1]).u8(e[2]).u8(e[3]); break;
    case E.FIELD: P3(w, e, 1); w.u8(Math.round(e[4] * 10)).u8(Math.round(e[5] * 10)).u8(e[6]); break;
    case E.ERR: P3(w, e, 1); break;
  }
}
export function readEvent(r) {
  const t = r.u8(), e = [t];
  switch (t) {
    case E.SHOT: { e.push(r.u8(), r.u8(), r.u8()); const pts = []; for (let n = r.u8(); n > 0; n--) R3(r, pts); e.push(pts); break; }
    case E.HIT: e.push(r.u8(), r.u8(), r.u8(), r.u8()); R3(r, e); break;
    case E.KILL: e.push(r.u8(), r.u8(), r.u8(), r.u16()); break;
    case E.BOOM: R3(r, e); e.push(r.u8() / 10, r.u8()); break;
    case E.PSPAWN: e.push(r.u16(), r.u8(), r.u8(), r.u8()); R3(r, e); R3(r, e); e.push(r.u8() / 255); break;
    case E.PEND: e.push(r.u16()); R3(r, e); e.push(r.u8()); break;
    case E.PBOUNCE: e.push(r.u16()); R3(r, e); R3(r, e); break;
    case E.PICK: e.push(r.u8(), r.u16(), r.u8()); break;
    case E.PRESP: e.push(r.u16()); break;
    case E.SPAWN: e.push(r.u8(), r.u8()); break;
    case E.PAD: case E.LEAVE: case E.VENT: e.push(r.u8()); break;
    case E.TELE: e.push(r.u8()); R3(r, e); break;
    case E.INFO: e.push(r.u8(), r.u8(), r.u8(), r.u16(), r.str()); break;
    case E.SAY: e.push(r.u8(), r.u8(), r.u8()); break;
    case E.END: e.push(r.u8(), r.u8()); break;
    case E.CONE: e.push(r.u8(), r.u8(), r.u8()); break;
    case E.CHAIN: { e.push(r.u8()); const pts = []; for (let n = r.u8(); n > 0; n--) R3(r, pts); e.push(pts); break; }
    case E.HOOK: case E.BUG: case E.OC: e.push(r.u8(), r.u8()); break;
    case E.REACT: e.push(r.u8(), r.u8(), r.u16()); break;
    case E.UNHOOK: case E.BONK: e.push(r.u8(), r.u8(), r.u8()); break;
    case E.FIELD: R3(r, e); e.push(r.u8() / 10, r.u8() / 10, r.u8()); break;
    case E.ERR: R3(r, e); break;
    default: throw new Error('bad event ' + t);
  }
  return e;
}

/** Quantised public state of a player, in delta groups: [pos x3][yaw,pitch][flags,weapon][hp,armor][score...]. */
function quant(p, o) {
  o[0] = qp(p.x); o[1] = qp(p.y); o[2] = qp(p.z);
  o[3] = Math.round((((p.yaw % TAU) + TAU) % TAU) / TAU * 65535) & 65535; o[4] = clamp(Math.round(p.pitch * 80), -127, 127);
  o[5] = (p.alive ? 1 : 0) | (p.ground ? 2 : 0) | (p.crouch ? 4 : 0) | (p.prot > 0 ? 8 : 0) | (p.zoom ? 16 : 0) | (p.rl > 0 ? 32 : 0) | (p.ch > 0 ? 64 : 0) | (p.oh ? 128 : 0);
  o[6] = p.wi;
  o[7] = clamp(Math.ceil(p.hp), 0, 255); o[8] = clamp(Math.ceil(p.armor), 0, 255);
  o[9] = p.score; o[10] = p.kills; o[11] = p.deaths; o[12] = Math.min(255, p.streak); o[13] = p.ggl; o[14] = Math.min(255, p.ping >> 2);
  return o;
}
const GROUPS = [[0, 3], [3, 5], [5, 7], [7, 9], [9, 15]];
const tmp = [];

/**
 * Write a snapshot for one client. `last` (Map id -> quantised state) is that client's delta baseline;
 * WebSocket delivery is reliable and ordered, so the previous snapshot is always a valid baseline.
 */
export function writeSnap(w, sim, me, ack, last, events) {
  w.u8(S.SNAP).u32(sim.tick).u16(ack).u8(sim.phase).u16(Math.ceil(sim.time)).u16(sim.mods);
  w.i16(sim.ts[1]).i16(sim.ts[2]).u8(sim.hill).u8(sim.hillOwner == null ? 255 : sim.hillOwner).u8(sim.wave).u8(sim.lives).u8(Math.min(255, sim.mobsLeft));
  // own player: full precision, everything prediction needs to restart from
  if (me) {
    w.u8(1 | (me.ground ? 2 : 0) | (me.crouch ? 4 : 0) | (me.ammoDirty ? 8 : 0) | (me.alive ? 16 : 0) | (me.oh ? 32 : 0) | (me.chm ? 64 : 0) | (me.sel ? 128 : 0));
    w.f32(me.x).f32(me.y).f32(me.z).f32(me.vx).f32(me.vy).f32(me.vz).f32(me.coy).f32(me.tcd);
    w.u8(me.wi).f32(me.cd).f32(me.rl).f32(me.sw).u8(me.fh).u8(clamp(Math.ceil(me.prot * 20), 0, 255)).u8(clamp(Math.ceil(me.respawn * 20), 0, 255));
    w.f32(me.heat).f32(me.hcd).f32(me.ch);                 // heat gauge, cooling delay, charge held (prediction state)
    // tether: 255 = reeling somebody in (weapon busy), n + 1 = being reeled in by player n at the given speed; then the glitch status
    const t = sim.teth.find((t) => t.v === me.id);
    w.u8(me.tb ? 255 : t ? t.o + 1 : 0).u8(t ? Math.round(sim.pullSpeed(t) * 4) : 0).u8(clamp(Math.ceil(me.gl * 20), 0, 255));
    // special-fire rounds of the weapon in hand and their cooldown; Overcharge energy and time left
    w.u8(me.am2[me.wi]).u8(clamp(Math.ceil(me.cd2 * 10), 0, 255)).u8(Math.round(clamp(me.en, 0, 100) * 2)).u8(clamp(Math.ceil(me.oc * 20), 0, 255));
    if (me.ammoDirty) {
      w.u32(me.own);
      for (let i = 0; i < MAX_WEAPONS; i++) if ((me.own >>> i) & 1) w.u8(me.mag[i]).u16(me.res[i]);
      me.ammoDirty = false;
    }
  } else w.u8(0);
  const cnt = w.p;
  w.u8(0);
  let n = 0;
  for (const p of sim.players) {
    quant(p, tmp);
    let prev = last.get(p.id), mask = 0;
    if (!prev) { prev = []; last.set(p.id, prev); mask = 31; }
    else for (let g = 0; g < 5; g++) for (let i = GROUPS[g][0]; i < GROUPS[g][1]; i++) if (prev[i] !== tmp[i]) { mask |= 1 << g; break; }
    if (!mask) continue;
    n++;
    w.u8(p.id).u8(mask);
    if (mask & 1) w.i16(tmp[0]).i16(tmp[1]).i16(tmp[2]);
    if (mask & 2) w.u16(tmp[3]).i8(tmp[4]);
    if (mask & 4) w.u8(tmp[5]).u8(tmp[6]);
    if (mask & 8) w.u8(tmp[7]).u8(tmp[8]);
    if (mask & 16) w.i16(tmp[9]).u16(tmp[10]).u16(tmp[11]).u8(tmp[12]).u8(tmp[13]).u8(tmp[14]);
    for (let i = 0; i < 15; i++) prev[i] = tmp[i];
  }
  w.b[cnt] = n;
  w.u16(events.length);
  for (const e of events) writeEvent(w, e);
  return w;
}

/** Decode a snapshot (after the type byte). Player entries only carry the groups that changed. */
export function readSnap(r) {
  const s = {
    tick: r.u32(), ack: r.u16(), phase: r.u8(), time: r.u16(), mods: r.u16(),
    ts: [0, r.i16(), r.i16()], hill: r.u8(), hillOwner: r.u8(), wave: r.u8(), lives: r.u8(), mobsLeft: r.u8(), me: null, pl: [], ev: [],
  };
  const f = r.u8();
  if (f & 1) {
    const m = (s.me = { ground: !!(f & 2), crouch: f & 4 ? 1 : 0, alive: !!(f & 16), oh: f & 32 ? 1 : 0, chm: f & 64 ? 1 : 0, sel: f & 128 ? 1 : 0 });
    m.x = r.f32(); m.y = r.f32(); m.z = r.f32(); m.vx = r.f32(); m.vy = r.f32(); m.vz = r.f32(); m.coy = r.f32(); m.tcd = r.f32();
    m.wi = r.u8(); m.cd = r.f32(); m.rl = r.f32(); m.sw = r.f32(); m.fh = r.u8(); m.prot = r.u8() / 20; m.respawn = r.u8() / 20;
    m.heat = r.f32(); m.hcd = r.f32(); m.ch = r.f32();
    const h = r.u8();
    m.tb = h === 255 ? 1 : 0; m.hk = h && h < 255 ? h - 1 : -1; m.hkS = r.u8() / 4; m.gl = r.u8() / 20;
    m.a2 = r.u8(); m.cd2 = r.u8() / 10; m.en = r.u8() / 2; m.oc = r.u8() / 20;
    for (const k in m) if (typeof m[k] === 'number' && !Number.isFinite(m[k])) throw new RangeError('bad snapshot');
    if (f & 8) {
      m.own = r.u32(); m.mag = []; m.res = [];
      for (let i = 0; i < MAX_WEAPONS; i++) if ((m.own >>> i) & 1) { m.mag[i] = r.u8(); m.res[i] = r.u16(); }
    }
  }
  for (let n = r.u8(); n > 0; n--) {
    const p = { id: r.u8(), mask: r.u8() };
    if (p.mask & 1) { p.x = r.i16() / Q; p.y = r.i16() / Q; p.z = r.i16() / Q; }
    if (p.mask & 2) { p.yaw = r.u16() / 65535 * TAU; p.pitch = r.i8() / 80; }
    if (p.mask & 4) { p.flags = r.u8(); p.wi = r.u8(); }
    if (p.mask & 8) { p.hp = r.u8(); p.armor = r.u8(); }
    if (p.mask & 16) { p.score = r.i16(); p.kills = r.u16(); p.deaths = r.u16(); p.streak = r.u8(); p.ggl = r.u8(); p.ping = r.u8() * 4; }
    s.pl.push(p);
  }
  for (let n = r.u16(); n > 0; n--) s.ev.push(readEvent(r));
  return s;
}

/** Input command <-> 8 bytes. */
export function writeCmd(w, c) {
  w.u8(c.b).u8(c.w).i8(c.f).i8(c.s).u16(Math.round((((c.yaw % TAU) + TAU) % TAU) / TAU * 65535) & 65535).i16(clamp(Math.round(c.pitch * 20000), -32000, 32000));
}
export function readCmd(r) {
  const c = { b: r.u8() & 63, w: r.u8(), f: r.i8(), s: r.i8(), yaw: r.u16() / 65535 * TAU, pitch: clamp(r.i16() / 20000, -1.55, 1.55) };
  if (c.f === -128) c.f = -127;
  if (c.s === -128) c.s = -127;
  return c;
}
/** Angles as the server will see them, so prediction uses bit-identical input. */
export function quantCmd(c) {
  c.yaw = (Math.round((((c.yaw % TAU) + TAU) % TAU) / TAU * 65535) & 65535) / 65535 * TAU;
  c.pitch = clamp(Math.round(c.pitch * 20000), -32000, 32000) / 20000;
  return c;
}
