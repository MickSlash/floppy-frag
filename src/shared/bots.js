// Bot AI. A bot is an ordinary player whose input command is produced here every tick, so it obeys
// the same movement, weapons and line-of-sight rules as humans: no wall hacks, no perfect aim.
import { DT, B, M, PK, PHASE } from './defs.js';
import { clamp, angDiff, lerp } from './util.js';
import { los, PH, groundBelow } from './world.js';
import { findPath, edgeType, EDGE } from './nav.js';
import { weaponScore, K, F } from './weapons.js';

export const PERS = { AGGRO: 0, DEFENSIVE: 1, SNIPER: 2, CHAOTIC: 3, SUPPORT: 4, COWARD: 5 };
export const PERS_NAMES = ['aggressive', 'defensive', 'sniper', 'chaotic', 'support', 'coward'];
export const SKILL_NAMES = ['beginner', 'easy', 'normal', 'hard', 'nightmare'];

// Skill tables, indexed 0..4 (Beginner..Nightmare) and interpolated for adaptive difficulty.
const TAB = {
  react: [1.1, 0.75, 0.5, 0.3, 0.16],     // seconds before reacting to a new target
  err: [0.2, 0.13, 0.085, 0.045, 0.02],     // aim wobble (radians)
  turn: [2.2, 3.6, 5.5, 8, 12],             // max turn rate (rad/s)
  spread: [5, 3, 1.5, 0.6, 0],              // extra weapon spread (degrees)
  dmg: [0.3, 0.42, 0.55, 0.75, 1],          // damage dealt (bots hit softer than people)
  fov: [0.5, 0.34, 0.17, 0, -0.2],          // cos of half field of view
  mem: [1, 2, 3, 4, 5],                     // seconds a lost target is remembered
  dodge: [0, 0.3, 0.6, 0.85, 1],            // how much it strafes in a fight
  hold: [0.7, 0.45, 0.25, 0.1, 0],          // pause between bursts
};
const tab = (k, s) => { const i = Math.min(3, Math.floor(s)); return lerp(TAB[k][i], TAB[k][i + 1], s - i); };

export function newBrain(pers, skill, rnd) {
  return {
    pers: pers | 0, skill, rnd, path: null, pi: 0, goalT: 0, goalKind: 0, tgt: -1, vis: false, seenT: 0, sx: 0, sy: 0, sz: 0,
    react: 0, errY: 0, errP: 0, errT: 0, tErrY: 0, tErrP: 0, strafe: 1, strafeT: 0, think: rnd() * 0.2, stuckT: 0, lx: 0, lz: 0,
    burstT: 0, lobT: 0, fireTog: 0, wantW: 255, wepT: 0, taste: Array.from({ length: 30 }, () => 0.6 + rnd() * 1.0), spreadAdd: 0, dmgScale: 1, hopT: 0, s: skill,
    cmd: { b: 0, f: 0, s: 0, yaw: 0, pitch: 0, w: 255 },
  };
}

/** Pick somewhere to go and plan a path there. */
function plan(sim, p, b, tx, ty, tz, kind, secs) {
  const nav = sim.nav, a = nav.nearest(p.x, p.y, p.z), g = nav.nearest(tx, ty, tz);
  const path = findPath(nav, a, g);
  b.goalT = secs;
  b.goalKind = kind;
  if (!path) { b.path = null; return false; }
  b.path = path; b.pi = path.length > 1 ? 1 : 0;
  return true;
}

function nearestPickup(sim, p, want) {
  let best = null, bd = 1e9;
  for (const k of sim.picks) {
    if (k.t > 1.5 || !want(k.kind)) continue;
    const d = Math.hypot(k.x - p.x, k.z - p.z) + Math.abs(k.y - p.y) * 2;
    if (d < bd) { bd = d; best = k; }
  }
  return best;
}

/** Find a nearby node that the enemy cannot see (reload / low health). */
function findCover(sim, p, e) {
  const nav = sim.nav, start = nav.nearest(p.x, p.y, p.z);
  if (start < 0) return -1;
  const seen = new Set([start]), q = [start];
  const ey = sim.eyeY(e);
  for (let i = 0; i < q.length && i < 90; i++) {
    const n = q[i];
    if (i > 0 && !los(sim.w, e.x, ey, e.z, nav.x[n], nav.y[n] + 1.4, nav.z[n])) return n;
    const adj = nav.adj[n];
    for (let k = 0; k < adj.length; k += 3) if (adj[k + 1] === EDGE.WALK && !seen.has(adj[k])) { seen.add(adj[k]); q.push(adj[k]); }
  }
  return -1;
}

function decide(sim, p, b) {
  const rnd = b.rnd, w = sim.w, nav = sim.nav;
  const s = (b.s = clamp(b.skill + (p.mob ? 0 : sim.adapt), 0, 4));
  b.spreadAdd = tab('spread', s); b.dmgScale = tab('dmg', s);
  const dtk = b.think;

  // ---- perception: only enemies in view (or very close / just hurt us / firing nearby) with a clear line
  const ex = p.x, ey = sim.eyeY(p), ez = p.z, fovc = tab('fov', s);
  const fx = Math.cos(p.yaw), fz = Math.sin(p.yaw);
  let best = null, bd = 1e9;
  if (sim.phase === PHASE.PLAY) for (const q of sim.players) {
    if (!q.alive || q === p || sim.ally(p, q)) continue;
    const dx = q.x - ex, dz = q.z - ez, d = Math.hypot(dx, dz, q.y - p.y);
    if (d > 60) continue;
    const dot = (dx * fx + dz * fz) / (Math.hypot(dx, dz) || 1);
    const noticed = dot > fovc || d < 4 || (q.cd > 0 && d < 20) || (p.lastBy === q.id && p.lastByT > 6.5) || q.id === b.tgt;
    if (!noticed || !los(w, ex, ey, ez, q.x, q.y + 1.2 * sim.ph.scale, q.z)) continue;
    const score = d * (b.pers === PERS.AGGRO ? 0.5 + q.hp / 200 : 1) - (q.id === b.tgt ? 4 : 0);
    if (score < bd) { bd = score; best = q; }
  }
  if (best) {
    if (b.tgt !== best.id) b.react = tab('react', s) * (0.7 + rnd() * 0.6);
    b.tgt = best.id; b.vis = true; b.seenT = tab('mem', s);
    b.sx = best.x; b.sy = best.y; b.sz = best.z;
  } else {
    b.vis = false;
    b.seenT -= dtk;
    if (b.seenT <= 0) b.tgt = -1;
  }
  const tgt = b.tgt >= 0 ? sim.byId(b.tgt) : null;
  if (b.tgt >= 0 && (!tgt || !tgt.alive)) { b.tgt = -1; b.vis = false; }
  const dist = tgt ? Math.hypot(tgt.x - p.x, tgt.y - p.y, tgt.z - p.z) : 99;

  // ---- weapon choice: scored from the weapon's numbers, so custom weapons work too
  b.wepT -= dtk;
  if (b.wepT <= 0) {
    b.wepT = 1 + rnd();
    let bw = p.wi, bs = -1;
    for (let i = 0; i < sim.defs.length; i++) {
      if (!((p.own >>> i) & 1)) continue;
      const d = sim.defs[i];
      if (p.mag[i] < d.modes[0].cost && d.res && !p.res[i] && !sim.inf) continue;
      let sc = weaponScore(d, tgt ? dist : 15) * b.taste[i];      // every bot has favourite toys
      if (i === p.wi && p.oc > 0) sc *= 2;                         // an overcharged weapon stays in the hands
      if (b.pers === PERS.SNIPER && d.modes[0].spread < 1 && d.modes[0].k !== K.PROJ) sc *= 1.6;
      if (b.pers === PERS.CHAOTIC) sc *= 0.4 + rnd() * 1.6 + (d.modes[0].rad ? 0.5 : 0);
      if (sc > bs) { bs = sc; bw = i; }
    }
    b.wantW = bw;
  }

  // ---- goals
  b.goalT -= dtk;
  const low = p.hp < (b.pers === PERS.COWARD ? 65 : b.pers === PERS.DEFENSIVE ? 45 : 28);
  const done = !b.path || b.pi >= b.path.length;
  if (sim.cfg.training) {
    if (sim.cfg.training === 2) { b.path = null; return; }      // static targets
    if (done || b.goalT <= 0) { const n = (rnd() * nav.x.length) | 0; plan(sim, p, b, nav.x[n], nav.y[n], nav.z[n], 0, 6); }
    return;
  }
  // duck behind cover while reloading or when hurt and under fire
  if (tgt && b.vis && b.goalKind !== 5 && (low || p.rl > 0.4 || p.oh) && b.pers !== PERS.AGGRO && !p.mob && s >= 1) {
    const c = findCover(sim, p, tgt);
    if (c >= 0) { plan(sim, p, b, nav.x[c], nav.y[c], nav.z[c], 5, 1.8); return; }
  }
  if (low && b.goalKind !== 2) {
    const k = nearestPickup(sim, p, (kind) => kind === PK.HP || kind === PK.MEGA);
    if (k && plan(sim, p, b, k.x, k.y, k.z, 2, 6)) return;
  }
  if (!done && b.goalT > 0 && !(tgt && b.goalKind === 0)) {
    // keep chasing a moving target: refresh the path now and then
    if (b.goalKind === 1 && tgt && b.goalT < 2.2) plan(sim, p, b, b.sx, b.sy, b.sz, 1, 3);
    return;
  }
  if (sim.mode === M.KOTH && (!tgt || rnd() < 0.6)) {
    const h = w.hills[sim.hill % w.hills.length];
    const inside = p.x > h.x0 && p.x < h.x1 && p.z > h.z0 && p.z < h.z1 && Math.abs(p.y - h.cy) < 2.5;
    if (!inside) { if (plan(sim, p, b, h.cx + (rnd() - 0.5) * 3, h.cy, h.cz + (rnd() - 0.5) * 3, 3, 5)) return; }
    else if (!tgt) { b.path = null; b.goalT = 1; b.goalKind = 3; return; }
  }
  // grab something useful that is close by, even in the middle of a fight
  let owned = 0;
  for (let i = 0; i < 30; i++) owned += (p.own >>> i) & 1;
  if (!p.mob && b.goalKind !== 2 && (owned < 3 || rnd() < 0.3)) {
    const k = nearestPickup(sim, p, (kind) => (kind >= PK.WEAPON ? !((p.own >>> (kind - PK.WEAPON)) & 1) && sim.mode !== M.GG && sim.mode !== M.INSTA && !(sim.mods & 36) : kind === PK.ARMOR ? p.armor < 50 : kind === PK.MEGA));
    if (k && Math.hypot(k.x - p.x, k.z - p.z) < (owned < 3 ? 26 : 12) && plan(sim, p, b, k.x, k.y, k.z, 2, 5)) return;
  }
  if (tgt) {
    const pref = b.pers === PERS.AGGRO || p.mob ? 3 : b.pers === PERS.SNIPER ? 24 : b.pers === PERS.COWARD ? 16 : 9;
    if (!b.vis || dist > pref + 4 || b.pers === PERS.AGGRO) { if (plan(sim, p, b, b.sx, b.sy, b.sz, 1, 3)) return; }
    else if (dist < pref - 4 && b.pers !== PERS.DEFENSIVE) {
      // back away: head for a node roughly opposite the enemy
      const ax = p.x + (p.x - tgt.x) / dist * 8, az = p.z + (p.z - tgt.z) / dist * 8;
      if (plan(sim, p, b, ax, p.y, az, 4, 1.5)) return;
    }
    b.path = null; b.goalT = 0.6; b.goalKind = 4;
    return;
  }
  if (sim.teams && b.pers === PERS.SUPPORT) {
    let mate = null, md = 1e9;
    for (const q of sim.players) if (q.alive && sim.ally(p, q)) { const d = Math.hypot(q.x - p.x, q.z - p.z) - (q.bot ? 0 : 30); if (d < md) { md = d; mate = q; } }
    if (mate && Math.hypot(mate.x - p.x, mate.z - p.z) > 5 && plan(sim, p, b, mate.x, mate.y, mate.z, 6, 3)) return;
  }
  // collect: weapons we do not own, armour, ammo when short
  if (!p.mob && rnd() < 0.75) {
    const short = sim.defs[p.wi].res && p.res[p.wi] < sim.defs[p.wi].mag;
    const k = nearestPickup(sim, p, (kind) => (kind >= PK.WEAPON ? !((p.own >>> (kind - PK.WEAPON)) & 1) && sim.mode !== M.GG && sim.mode !== M.INSTA
      : kind === PK.ARMOR ? p.armor < 50 : kind === PK.AMMO ? short : kind === PK.MEGA ? p.hp < 150 : p.hp < 70));
    if (k && Math.hypot(k.x - p.x, k.z - p.z) < 45 && plan(sim, p, b, k.x, k.y, k.z, 2, 8)) return;
  }
  // roam: wander to a random spawn or pickup
  const pts = w.spawns.length + sim.picks.length;
  if (pts) {
    const i = (rnd() * pts) | 0, t = i < w.spawns.length ? w.spawns[i] : sim.picks[i - w.spawns.length];
    plan(sim, p, b, t.x, t.y, t.z, 0, 7);
  }
}

/** Produce this tick's input command for bot p. */
export function botThink(sim, p) {
  const b = p.bot, cmd = b.cmd, nav = sim.nav, rnd = b.rnd;
  cmd.b = 0; cmd.f = 0; cmd.s = 0; cmd.w = 255;
  if (!p.alive || !nav) return cmd;
  b.think -= DT;
  if (b.think <= 0) { b.think = 0.14 + rnd() * 0.1; decide(sim, p, b); }
  const s = b.s, tgt = b.tgt >= 0 ? sim.byId(b.tgt) : null;
  cmd.w = b.wantW;

  // ---- path following
  let mx = 0, mz = 0, wantJump = false, sprint = false, lookX = 0, lookZ = 0;
  if (b.path && b.pi < b.path.length) {
    const n = b.path[b.pi], prev = b.path[b.pi - 1];
    const dx = nav.x[n] - p.x, dz = nav.z[n] - p.z, d = Math.hypot(dx, dz), dy = nav.y[n] - p.y;
    const et = prev != null ? edgeType(nav, prev, n) : EDGE.WALK;
    if (d < 0.5 && Math.abs(dy) < 1.3) b.pi++;
    else {
      mx = dx / (d || 1); mz = dz / (d || 1);
      if (et === EDGE.TELE && d > 3) {                           // not teleported yet (cooldown): wait in the teleporter, do not walk toward the far end
        const ex = nav.x[prev] - p.x, ez = nav.z[prev] - p.z, el = Math.hypot(ex, ez);
        mx = el > 0.2 ? ex / el : 0; mz = el > 0.2 ? ez / el : 0;
      }
      if (et === EDGE.JUMP && p.ground) {
        const pd = Math.hypot(nav.x[prev] - p.x, nav.z[prev] - p.z);
        if (dy > 0.5) wantJump = d < 1.6;                       // hop up a ledge
        else { sprint = true; wantJump = pd > 0.25 || d < 2; }   // running jump over a gap
      }
      if (et === EDGE.JUMP || et === EDGE.PAD) sprint = sprint || !p.ground;
      if (d > 7 && et === EDGE.WALK && p.ground) { b.path = null; }   // knocked far off the path: replan
    }
    lookX = mx; lookZ = mz;
  }
  // ---- stuck handling
  if (mx || mz) {
    b.stuckT += DT;
    if (b.stuckT > 0.7) {
      if (Math.hypot(p.x - b.lx, p.z - b.lz) < 0.35) { wantJump = true; b.stuckN = (b.stuckN || 0) + 1; if (b.stuckN > 2) { b.path = null; b.goalT = 0; b.stuckN = 0; } }
      else b.stuckN = 0;
      b.stuckT = 0; b.lx = p.x; b.lz = p.z;
    }
  }

  // ---- aiming
  let wantYaw = p.yaw, wantPitch = 0, canFire = false;
  const def = sim.defs[p.wi], m = def.modes[def.tog ? p.sel : 0], hook = m.flags & F.HOOK;
  // ---- corruption fields: step out of an enemy one (from Easy up); a tether cannot be outrun, so no special case there
  if (s >= 1) for (const f of sim.fields) {
    const o = sim.byId(f.o), dx = p.x - f.x, dz = p.z - f.z, d = Math.hypot(dx, dz);
    if (o !== p && !(o && sim.ally(o, p)) && d < f.r + 1.5 && Math.abs(p.y - f.y) < f.r) { mx += dx / (d || 1) * 2; mz += dz / (d || 1) * 2; }
  }
  // ---- cluster launcher (special fire with its own rounds): the bot aims the lob for a moment before letting go
  const lobM = def.am2 && def.modes[1] && def.modes[1].k === K.PROJ ? def.modes[1] : null, lobOk = lobM && p.am2[p.wi] > 0 && p.cd2 <= 0;
  let lobNow = false;
  if (b.lobT > 0) b.lobT -= DT;
  // ---- live globes on the ground are plain to see: step out of their blast (from Easy up)
  if (s >= 1 && sim.nsub > 0) for (const g of sim.proj) {
    if (!g.sub) continue;
    const dx = p.x - g.x, dz = p.z - g.z, d = Math.hypot(dx, dz);
    if (d < g.m.rad + 1.5 && Math.abs(p.y - g.y) < 3) { mx += dx / (d || 1) * 2.5; mz += dz / (d || 1) * 2.5; }
  }
  // ---- incoming spikes: good bots sidestep a hook that is flying at them (the better the bot, the more often)
  if (p.ground && rnd() < tab('dodge', s) * 0.25) for (const pr of sim.proj) {
    if (!(pr.m.flags & F.HOOK) || pr.o === p.id) continue;
    const dx = p.x - pr.x, dz = p.z - pr.z, d = Math.hypot(dx, dz), sp = Math.hypot(pr.vx, pr.vz) || 1;
    if (d < 14 && (dx * pr.vx + dz * pr.vz) / (d * sp) > 0.96) { mx += -pr.vz / sp * b.strafe * 3; mz += pr.vx / sp * b.strafe * 3; if (s >= 3) wantJump = true; }
  }
  if (tgt && tgt.alive && b.vis) {
    const sc = sim.ph.scale;
    const am = b.lobT > 0 && lobM ? lobM : m;                           // what the aim is computed for
    let tx = tgt.x - p.x, ty = tgt.y + (am.rad > 1.5 && tgt.ground ? 0.1 : 1.15) * sc - sim.eyeY(p), tz = tgt.z - p.z;
    const dist = Math.hypot(tx, ty, tz) || 1;
    if (am.k === K.PROJ && s >= 1) {
      const t = Math.min(1.2, dist / am.spd) * clamp(s / 3, 0.3, 1);    // lead moving targets
      tx += tgt.vx * t; tz += tgt.vz * t; ty += 0.5 * PH.grav * am.grav * t * t * 1.0;
    }
    // Chain Reaction (Hard and up): one of my own globes is lying next to the target, so shoot the globe instead
    if (s >= 3 && lobM && lobM.cr && b.lobT <= 0 && sim.nsub > 0) for (const g of sim.proj) {
      if (!g.sub || g.o !== p.id || g.trig || g.life < 0.25 || Math.hypot(g.x - tgt.x, g.z - tgt.z) > g.m.rad * 1.2) continue;
      tx = g.x - p.x; ty = g.y - sim.eyeY(p); tz = g.z - p.z;
      break;
    }
    b.errT -= DT;
    if (b.errT <= 0) {
      b.errT = 0.25 + rnd() * 0.35;
      const e = tab('err', s) * (1 + Math.hypot(tgt.vx, tgt.vz) * 0.08) * (p.zoom ? 0.6 : 1);
      b.tErrY = (rnd() - rnd()) * e; b.tErrP = (rnd() - rnd()) * e * 0.6;
    }
    b.errY += (b.tErrY - b.errY) * 6 * DT; b.errP += (b.tErrP - b.errP) * 6 * DT;
    wantYaw = Math.atan2(tz, tx) + b.errY;
    wantPitch = Math.atan2(ty, Math.hypot(tx, tz)) + b.errP;
    if (b.react > 0) b.react -= DT;
    const off = Math.abs(angDiff(p.yaw, Math.atan2(tz, tx))) + Math.abs(p.pitch - Math.atan2(ty, Math.hypot(tx, tz)));
    const tol = 0.05 + tab('err', s) * 1.3 + (m.rad > 1 ? 0.08 : 0) + (m.spread * m.n > 10 ? 0.1 : 0) + 0.6 / dist;
    canFire = b.react <= 0 && off < tol && !(m.rad > 1 && dist < m.rad * 0.7) && !(m.k === K.CONE && dist > m.spd) && !p.tb;
    // fight movement: strafe, keep distance, avoid walking off edges
    const dodge = tab('dodge', s);
    b.strafeT -= DT;
    if (b.strafeT <= 0) { b.strafeT = 0.35 + rnd() * 0.9; b.strafe = rnd() < 0.5 ? -1 : 1; if (b.pers === PERS.CHAOTIC && rnd() < 0.5) wantJump = true; }
    if (dodge > 0 && p.ground && !p.mob) {
      const rx = -tz / dist * b.strafe, rz = tx / dist * b.strafe;
      if (groundBelow(sim.w, p.x + rx * 1.1, p.y + 0.3, p.z + rz * 1.1, 0.3, 2.5) > -Infinity) { mx += rx * dodge; mz += rz * dodge; }
      else b.strafe = -b.strafe;
    }
    if (b.pers === PERS.COWARD || b.pers === PERS.SNIPER) sprint = false;
  } else if (tgt && lobOk && s >= 2 && !sim.cfg.training && b.seenT < tab('mem', s) - 0.3 && b.seenT > tab('mem', s) - 1.6
    && Math.hypot(b.sx - p.x, b.sz - p.z) > Math.max(7, lobM.rad * 2.5) && Math.hypot(b.sx - p.x, b.sz - p.z) < 22) {
    // the target has just slipped out of sight: lob the cluster at the passage it took (Normal and up)
    const tx = b.sx - p.x, tz = b.sz - p.z, d = Math.hypot(tx, tz), t = d / lobM.spd;
    wantYaw = Math.atan2(tz, tx);
    wantPitch = Math.atan2(b.sy + 0.2 - sim.eyeY(p) + 0.5 * PH.grav * lobM.grav * t * t, d);
    lobNow = Math.abs(angDiff(p.yaw, wantYaw)) + Math.abs(p.pitch - wantPitch) < 0.12;
  } else if (lookX || lookZ) {
    wantYaw = Math.atan2(lookZ, lookX);
    if (tgt && !b.vis) { /* looking where we are going while hunting */ }
  } else if (b.goalKind === 3 || b.goalKind === 4) {
    b.hopT -= DT;
    if (b.hopT <= 0) { b.hopT = 1 + rnd() * 2; b.scan = p.yaw + (rnd() - 0.5) * 3; }
    wantYaw = b.scan != null ? b.scan : p.yaw;
  }
  const turn = tab('turn', s) * DT;
  cmd.yaw = p.yaw + clamp(angDiff(p.yaw, wantYaw), -turn, turn);
  cmd.pitch = clamp(p.pitch + clamp(wantPitch - p.pitch, -turn, turn), -1.5, 1.5);

  // ---- firing: bursts with pauses at low skill; tap for semi-auto weapons; charged shots are held, then released;
  //      weapons that overheat are given time to cool (better bots stop before the gauge is full)
  const alt = def.modes[1], dist3 = tgt ? Math.hypot(tgt.x - p.x, tgt.y - p.y, tgt.z - p.z) : 0;
  if (def.heat) { if (p.heat > (s >= 2 ? 82 : 101)) b.cooling = true; else if (p.heat < 40) b.cooling = false; } else b.cooling = false;
  if (p.ch > 0) {
    // already charging: keep holding until full, as long as the target is still worth it; letting go fires
    const cm = def.modes[p.chm];
    if (cm && p.ch < cm.chg * (cm.pc && s >= 2.5 ? 1.04 : 0.98) && tgt && tgt.alive && (b.vis || p.ch < cm.chg * 0.5)) cmd.b |= p.chm ? B.ALT : B.FIRE;
  } else if (canFire && !sim.cfg.training && !p.oh && !b.cooling) {
    b.burstT -= DT;
    if (b.burstT < -tab('hold', s) * (1 + rnd())) b.burstT = 0.4 + rnd() * 0.8;
    if (p.oc > 0 && s >= 1) b.burstT = Math.max(b.burstT, 0.3);      // overcharged: no pauses while it lasts
    if (b.burstT > 0) {
      const window = (sim.tick + p.id * 37) % 240 < 40;
      // a charged special is worth it at medium range (never where its own blast would hurt), or to dump heat-free damage
      // a vortex (pulling shot) is for groups: count the enemies standing close to the target
      let crowd = 0;
      if (alt && alt.flags & 4) for (const q of sim.players) if (q.alive && q !== p && !sim.ally(p, q) && Math.hypot(q.x - tgt.x, q.z - tgt.z) < 7) crowd++;
      const charged = alt && alt.chg > 0 && alt.k !== K.ZOOM && p.mag[p.wi] >= alt.cost && dist3 > Math.max(5, alt.rad * 1.3) && dist3 < 45
        && (alt.flags & 4 ? crowd >= 2 || (window && crowd >= 1 && rnd() < 0.3) : window || (b.pers === PERS.SNIPER && (sim.tick + p.id * 37) % 240 < 110));
      let useAlt = charged || (alt && alt.k !== K.ZOOM && !alt.chg && (b.pers === PERS.CHAOTIC || b.pers === PERS.AGGRO) && window && p.mag[p.wi] >= alt.cost);
      let hold = false;
      if (def.tog) {
        // two protocols: corrupt a group (or, for the playful, anybody); blast a single target, and blast into a live field
        // for the Error 404 reaction. Beginners never switch. ALT is the switch, so it is tapped, never fired.
        let near = 0, field = false;
        for (const q of sim.players) if (q.alive && q !== p && !sim.ally(p, q) && Math.hypot(q.x - tgt.x, q.z - tgt.z) < 6) near++;
        for (const f of sim.fields) if (Math.hypot(f.x - tgt.x, f.z - tgt.z) < f.r + 2) field = true;
        const want = s < 1 || !alt ? p.sel : field ? (s >= 2 ? 0 : p.sel) : near >= 2 || ((b.pers === PERS.CHAOTIC || b.pers === PERS.SUPPORT) && window) ? 1 : 0;
        useAlt = false;
        if (want !== p.sel) { hold = true; if (b.fireTog ^= 1) cmd.b |= B.ALT; }
      } else if (lobM) {
        // cluster shell: for a group, or now and then for a lone target; never where the globes would land on the bot itself.
        // Beginners never use it. The aim switches to the lob first, the shell goes a moment later.
        let near = 0;
        for (const q of sim.players) if (q.alive && q !== p && !sim.ally(p, q) && Math.hypot(q.x - tgt.x, q.z - tgt.z) < lobM.rad * 2) near++;
        if (s >= 1 && lobOk && b.lobT <= 0 && dist3 > lobM.rad * 2.2 && dist3 < 26 && (near >= 2 || (window && (s >= 2 || rnd() < 0.02)))) b.lobT = 0.55;
        useAlt = lobOk && b.lobT > 0 && b.lobT < 0.3;
      } else if (hook && alt) {
        // hook the lone target in reach; empty the magazine instead when it is too close, already immune, or there is a crowd
        let near = 0;
        for (const q of sim.players) if (q.alive && q !== p && !sim.ally(p, q) && Math.hypot(q.x - p.x, q.z - p.z) < 7) near++;
        const reach = m.spd * m.life * 0.85;
        useAlt = dist3 < 3.5 || (s >= 2 && (tgt.hkT > 0 || tgt.prot > 0 || near >= 2)) || dist3 > reach;
        if (dist3 > reach * 1.4) hold = true;
      }
      const mm = useAlt ? alt : m;
      if (!hold) b.fireTog ^= 1;
      if (!hold && (mm.auto || mm.chg || b.fireTog)) cmd.b |= useAlt ? B.ALT : B.FIRE;
      if (alt && alt.k === K.ZOOM && b.pers === PERS.SNIPER && Math.hypot(tgt.x - p.x, tgt.z - p.z) > 14) cmd.b |= B.ALT;
    }
  }

  const ml = Math.hypot(mx, mz);
  if (ml > 0.01) {
    mx /= ml; mz /= ml;
    const cy = Math.cos(cmd.yaw), sy = Math.sin(cmd.yaw);
    cmd.f = Math.round((mx * cy + mz * sy) * 127);
    cmd.s = Math.round((-mx * sy + mz * cy) * 127);
  }
  if (lobNow) cmd.b |= B.ALT;
  // a full gauge that waits for the button (Manager Meltdown): one clean press as soon as there is somebody to shoot at
  if (def.ocM && p.en >= 100 && p.oc <= 0 && s >= 1 && tgt && b.vis) cmd.b = p.fh & 2 ? cmd.b & ~B.ALT : cmd.b | B.ALT;
  if (wantJump) cmd.b |= B.JUMP;
  if (sprint || (!tgt && b.goalKind !== 5 && s >= 1)) cmd.b |= B.SPRINT;
  return cmd;
}
