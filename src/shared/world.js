// World geometry: axis-aligned boxes and ramps, character movement, ray casts.
// The same code drives the authoritative server, client-side prediction and the bots.
import { T, B, DX, DZ, MOD } from './defs.js';
import { clamp } from './util.js';

const EPS = 0.001;

/** Base movement tuning (metres, seconds). */
export const PH = {
  hw: 0.4, h: 1.8, hc: 1.15, eye: 1.6, eyeC: 0.95, step: 0.55,
  speed: 7, sprint: 1.38, accel: 11, airAccel: 2.2, fric: 9, grav: 22, jump: 8.2,
};

/** Movement parameters after applying match modifiers. */
export function physFor(mods) {
  return {
    g: PH.grav * (mods & MOD.MOON ? 0.32 : 1),
    speed: PH.speed * (mods & MOD.FAST ? 1.8 : 1),
    jump: PH.jump * (mods & MOD.HIJUMP ? 1.75 : 1),
    scale: mods & MOD.MINI ? 0.6 : 1,
  };
}

/** Turn a map (list of items) into collision structures. */
export function buildWorld(map) {
  const w = {
    map, solids: [], pads: [], teles: [], spawns: [], picks: [], hazards: [], hills: [], doors: [], lights: [],
    x0: 1e9, y0: 1e9, z0: 1e9, x1: -1e9, y1: -1e9, z1: -1e9, killY: -30,
  };
  map.items.forEach((it, idx) => {
    const [t, x, y, z, sx, sy, sz, rot, col, arg] = it;
    const box = { x0: x, y0: y, z0: z, x1: x + sx, y1: y + sy, z1: z + sz };
    const cx = x + sx / 2, cz = z + sz / 2;
    switch (t) {
      case T.BOX: case T.RAMP: case T.DOOR: {
        const s = { ...box, r: t === T.RAMP ? rot & 3 : -1, d: -1, i: idx };
        if (t === T.DOOR) { s.d = w.doors.length; w.doors.push({ s, open: 0, cx, cy: y, cz }); }
        w.solids.push(s);
        w.x0 = Math.min(w.x0, x); w.y0 = Math.min(w.y0, y); w.z0 = Math.min(w.z0, z);
        w.x1 = Math.max(w.x1, box.x1); w.y1 = Math.max(w.y1, box.y1); w.z1 = Math.max(w.z1, box.z1);
        break;
      }
      case T.PAD: // arg: low nibble = apex height (m), high nibble = horizontal travel (x2 m) along rot
        w.pads.push({ ...box, y1: y + sy + 0.6, h: Math.max(1, arg & 15), dist: (arg >> 4) * 2, rot: rot & 3, cx, cz });
        break;
      case T.TELE: w.teles.push({ ...box, y1: y + Math.max(sy, 2), ch: arg, rot: rot & 3, cx, cy: y, cz, dest: -1 }); break;
      case T.SPAWN: w.spawns.push({ x: cx, y, z: cz, team: arg & 3, rot: rot & 3 }); break;
      case T.PICK: w.picks.push({ x: cx, y, z: cz, kind: arg }); break;
      case T.LIGHT: w.lights.push({ x: cx, y: y + sy / 2, z: cz, col, r: arg || 8 }); break;
      case T.HAZ: w.hazards.push(box); break;
      case T.HILL: w.hills.push({ ...box, cx, cy: y, cz }); break;
    }
  });
  // teleporters on the same channel form a ring: A -> B -> C -> A
  w.teles.forEach((a, i) => {
    for (let k = 1; k <= w.teles.length; k++) {
      const j = (i + k) % w.teles.length;
      if (w.teles[j].ch === a.ch) { a.dest = j === i ? -1 : j; break; }
    }
  });
  if (w.solids.length) w.killY = w.y0 - 14;
  return w;
}

/** Height of a ramp's walking surface under point (px,pz). */
export function rampTop(s, px, pz) {
  let t;
  switch (s.r) {
    case 0: t = (px - s.x0) / (s.x1 - s.x0); break;
    case 1: t = (pz - s.z0) / (s.z1 - s.z0); break;
    case 2: t = (s.x1 - px) / (s.x1 - s.x0); break;
    default: t = (s.z1 - pz) / (s.z1 - s.z0);
  }
  return s.y0 + (s.y1 - s.y0) * clamp(t, 0, 1);
}

// Scratch arrays for overlap queries (no per-call allocation).
const HS = [], HT = [];
function gather(w, x0, y0, z0, x1, y1, z1, px, pz) {
  let n = 0;
  const S = w.solids;
  for (let i = 0; i < S.length; i++) {
    const s = S[i];
    if (x1 <= s.x0 || x0 >= s.x1 || z1 <= s.z0 || z0 >= s.z1 || y1 <= s.y0 || y0 >= s.y1) continue;
    if (s.d >= 0 && w.doors[s.d].open > 0.5) continue;
    let top = s.y1;
    if (s.r >= 0) { top = rampTop(s, px, pz); if (y0 >= top) continue; }
    HS[n] = s; HT[n++] = top;
  }
  return n;
}

/** True when a character box standing at (x,y,z) overlaps nothing. */
export function boxFree(w, x, y, z, hw, h) {
  return !gather(w, x - hw, y + EPS, z - hw, x + hw, y + h, z + hw, x, z);
}

/** Highest walkable surface under the footprint between y-down and y (or -Infinity). */
export function groundBelow(w, x, y, z, hw, down) {
  const n = gather(w, x - hw, y - down, z - hw, x + hw, y + EPS * 2, z + hw, x, z);
  let top = -Infinity;
  for (let i = 0; i < n; i++) if (HT[i] <= y + EPS * 2 && HT[i] > top) top = HT[i];
  return top;
}

function slide(w, p, axis, d, hw, h) {
  if (!d) return;
  const old = axis ? p.z : p.x;
  if (axis) p.z += d; else p.x += d;
  let n = gather(w, p.x - hw, p.y + EPS, p.z - hw, p.x + hw, p.y + h, p.z + hw, p.x, p.z);
  if (!n) return;
  // Low obstacles (stairs, ramps, kerbs) are stepped onto instead of blocking.
  let up = p.y, blocked = false;
  for (let i = 0; i < n; i++) {
    const rise = HT[i] - p.y;
    if (rise <= PH.step && (p.ground || HS[i].r >= 0 || (p.vy <= 0 && rise <= 0.35))) { if (HT[i] > up) up = HT[i]; }
    else { blocked = true; break; }
  }
  if (!blocked && !gather(w, p.x - hw, up + EPS, p.z - hw, p.x + hw, up + h, p.z + hw, p.x, p.z)) {
    p.y = up;
    if (p.vy < 0) p.vy = 0;
    p.ground = true;
    return;
  }
  // Blocked: stop at the nearest face, never moving backwards past where we started.
  n = gather(w, p.x - hw, p.y + EPS, p.z - hw, p.x + hw, p.y + h, p.z + hw, p.x, p.z);
  let lim = axis ? p.z : p.x;
  for (let i = 0; i < n; i++) {
    const s = HS[i];
    if (d > 0) lim = Math.min(lim, (axis ? s.z0 : s.x0) - hw - EPS);
    else lim = Math.max(lim, (axis ? s.z1 : s.x1) + hw + EPS);
  }
  lim = d > 0 ? Math.max(old, lim) : Math.min(old, lim);
  if (axis) { p.z = lim; p.vz = 0; } else { p.x = lim; p.vx = 0; }
  // still stuck (e.g. steep ramp side): undo the move entirely
  if (gather(w, p.x - hw, p.y + EPS, p.z - hw, p.x + hw, p.y + h, p.z + hw, p.x, p.z)) { if (axis) p.z = old; else p.x = old; }
}

/** Move a box-shaped body with velocity, resolving collisions. Sets p.ground and p.land (impact speed). */
export function moveBody(w, p, dt, hw, h) {
  const was = p.ground, vy0 = p.vy;
  const dist = Math.hypot(p.vx, p.vy, p.vz) * dt;
  const n = Math.max(1, Math.ceil(dist / 0.3)), sdt = dt / n;
  p.land = 0;
  for (let k = 0; k < n; k++) {
    slide(w, p, 0, p.vx * sdt, hw, h);
    slide(w, p, 1, p.vz * sdt, hw, h);
    const dy = p.vy * sdt;
    p.y += dy;
    p.ground = false;
    const c = gather(w, p.x - hw, p.y + EPS, p.z - hw, p.x + hw, p.y + h, p.z + hw, p.x, p.z);
    if (c) {
      if (p.vy <= 0) {
        let top = -Infinity;
        for (let i = 0; i < c; i++) if (HT[i] - p.y <= -dy + PH.step + 0.1 && HT[i] > top) top = HT[i];
        if (top > -Infinity) { p.y = top; if (p.vy < -3) p.land = -p.vy; p.vy = 0; p.ground = true; }
      } else {
        let bot = Infinity;
        for (let i = 0; i < c; i++) bot = Math.min(bot, HS[i].y0);
        p.y = bot - h - EPS; p.vy = 0;
      }
    }
  }
  // Stay glued to stairs and ramps when walking down them.
  if (was && !p.ground && vy0 <= 0) {
    const g = groundBelow(w, p.x, p.y, p.z, hw, PH.step);
    if (g > -Infinity) { p.y = g; p.vy = 0; p.ground = true; }
  }
}

/**
 * One tick of player movement. Deterministic given (world, p, cmd): the client predicts with this
 * exact function and the server replays the same commands.
 * p: {x,y,z,vx,vy,vz,ground,crouch,coy,tcd,yaw,pitch}  cmd: {b,f,s,yaw,pitch}
 * Sets p.fx bits for cosmetic feedback: 1=jumped 2=landed 4=pad 8=teleported
 */
export function pmove(w, p, cmd, dt, ph) {
  p.fx = 0;
  p.yaw = cmd.yaw; p.pitch = cmd.pitch;
  const sc = ph.scale, hw = PH.hw * sc;
  if (cmd.b & B.CROUCH) p.crouch = 1;
  else if (p.crouch && boxFree(w, p.x, p.y, p.z, hw, PH.h * sc)) p.crouch = 0;
  const h = (p.crouch ? PH.hc : PH.h) * sc;

  const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw);
  let f = cmd.f / 127, s = cmd.s / 127;
  let wx = cy * f - sy * s, wz = sy * f + cy * s;
  let wl = Math.hypot(wx, wz);
  if (wl > 1) { wx /= wl; wz /= wl; wl = 1; }
  const max = ph.speed * (cmd.b & B.SPRINT && f > 0.3 && !p.crouch ? PH.sprint : 1) * (p.crouch && p.ground ? 0.5 : 1);
  const wish = max * wl;
  if (wl > 0) { wx /= wl; wz /= wl; }

  if (p.ground) {
    const sp = Math.hypot(p.vx, p.vz);
    if (sp > 0) {
      const k = Math.max(0, sp - Math.max(sp, 2) * PH.fric * dt) / sp;
      p.vx *= k; p.vz *= k;
    }
  }
  const add = wish - (p.vx * wx + p.vz * wz);
  if (add > 0) {
    const a = Math.min((p.ground ? PH.accel : PH.airAccel) * dt * ph.speed, add);
    p.vx += wx * a; p.vz += wz * a;
  }

  p.coy = p.ground ? 0.12 : p.coy - dt;
  if (cmd.b & B.JUMP && p.coy > 0 && p.vy <= 0.01) {
    p.vy = ph.jump; p.ground = false; p.coy = 0; p.fx |= 1;
  }
  if (!p.ground) p.vy -= ph.g * dt;
  moveBody(w, p, dt, hw, h);
  if (p.land > 6) p.fx |= 2;

  // jump pads
  for (let i = 0; i < w.pads.length; i++) {
    const a = w.pads[i];
    if (p.x + hw > a.x0 && p.x - hw < a.x1 && p.z + hw > a.z0 && p.z - hw < a.z1 && p.y >= a.y0 - 0.1 && p.y < a.y1 && p.vy <= 0.5) {
      p.vy = Math.sqrt(2 * ph.g * (a.h + 0.4));
      if (a.dist) {
        const hv = a.dist / ((2 * p.vy) / ph.g);
        p.vx = DX[a.rot] * hv; p.vz = DZ[a.rot] * hv;
      }
      p.ground = false; p.coy = 0; p.fx |= 4;
    }
  }
  // teleporters
  if (p.tcd > 0) p.tcd -= dt;
  else for (let i = 0; i < w.teles.length; i++) {
    const a = w.teles[i];
    if (a.dest >= 0 && p.x > a.x0 && p.x < a.x1 && p.z > a.z0 && p.z < a.z1 && p.y + h > a.y0 && p.y < a.y1) {
      const d = w.teles[a.dest];
      p.x = d.cx + DX[d.rot] * 1.2; p.z = d.cz + DZ[d.rot] * 1.2; p.y = d.cy + 0.05;
      const sp = Math.max(3, Math.hypot(p.vx, p.vz));
      p.vx = DX[d.rot] * sp; p.vz = DZ[d.rot] * sp; p.vy = 0;
      p.yaw = d.rot * Math.PI / 2;       // callers copy this back to the view (p.fx & 8)
      p.tcd = 0.8; p.fx |= 8;
      break;
    }
  }
}

/** Energy tether: steer body v toward (x,y,z) at speed sp. Runs on the server and in the victim's prediction. */
export function tug(v, x, y, z, sp) {
  const dx = x - v.x, dy = y - v.y, dz = z - v.z, d = Math.hypot(dx, dy, dz) || 1;
  v.vx = dx / d * sp; v.vz = dz / d * sp;
  if (dy > 0.4) { v.vy = Math.max(v.vy, dy / d * sp + 2); v.ground = false; v.coy = 0; }   // lifted over ledges
}

/** Doors slide open while any living player is close. Deterministic from player positions. */
export function updateDoors(w, players, dt) {
  for (const d of w.doors) {
    let near = false;
    for (const p of players) {
      if (p.alive && Math.abs(p.x - d.cx) < 3.2 && Math.abs(p.z - d.cz) < 3.2 && p.y > d.cy - 2 && p.y < d.s.y1 + 0.5) { near = true; break; }
    }
    d.open = clamp(d.open + (near ? 4 : -2.5) * dt, 0, 1);
  }
}

/** Result of the last rayWorld call. */
export const hit = { nx: 0, ny: 0, nz: 0, s: null };

/**
 * Cast a ray (unit direction) against the world. Returns the hit distance or maxT.
 * Ramps are clipped against their slanted plane so shots follow the visible wedge.
 */
export function rayWorld(w, ox, oy, oz, dx, dy, dz, maxT) {
  let best = maxT;
  hit.s = null;
  const S = w.solids;
  for (let i = 0; i < S.length; i++) {
    const s = S[i];
    if (s.d >= 0 && w.doors[s.d].open > 0.5) continue;
    let t0 = 0, t1 = best, nx = 0, ny = 0, nz = 0, a, b;
    if (dx) {
      a = (s.x0 - ox) / dx; b = (s.x1 - ox) / dx;
      if (a > b) { const c = a; a = b; b = c; }
      if (a > t0) { t0 = a; nx = dx > 0 ? -1 : 1; ny = nz = 0; }
      if (b < t1) t1 = b;
    } else if (ox <= s.x0 || ox >= s.x1) continue;
    if (t0 > t1) continue;
    if (dy) {
      a = (s.y0 - oy) / dy; b = (s.y1 - oy) / dy;
      if (a > b) { const c = a; a = b; b = c; }
      if (a > t0) { t0 = a; ny = dy > 0 ? -1 : 1; nx = nz = 0; }
      if (b < t1) t1 = b;
    } else if (oy <= s.y0 || oy >= s.y1) continue;
    if (t0 > t1) continue;
    if (dz) {
      a = (s.z0 - oz) / dz; b = (s.z1 - oz) / dz;
      if (a > b) { const c = a; a = b; b = c; }
      if (a > t0) { t0 = a; nz = dz > 0 ? -1 : 1; nx = ny = 0; }
      if (b < t1) t1 = b;
    } else if (oz <= s.z0 || oz >= s.z1) continue;
    if (t0 > t1) continue;
    if (s.r >= 0) {
      // half-space under the slope: n . (p - p0) <= 0
      const H = s.y1 - s.y0;
      let px, pz, qx, qz;
      if (s.r === 0) { qx = -H; qz = 0; px = s.x0; pz = 0; }
      else if (s.r === 2) { qx = H; qz = 0; px = s.x1; pz = 0; }
      else if (s.r === 1) { qx = 0; qz = -H; px = 0; pz = s.z0; }
      else { qx = 0; qz = H; px = 0; pz = s.z1; }
      const L = s.r & 1 ? s.z1 - s.z0 : s.x1 - s.x0, len = Math.hypot(H, L);
      qx /= len; qz /= len;
      const qy = L / len;
      const den = qx * dx + qy * dy + qz * dz;
      const num = qx * (ox - px) + qy * (oy - s.y0) + qz * (oz - pz);
      if (den < 0) { const t = -num / den; if (t > t0) { t0 = t; nx = qx; ny = qy; nz = qz; } }
      else if (den > 0) { const t = -num / den; if (t < t1) t1 = t; }
      else if (num > 0) continue;
      if (t0 > t1) continue;
    }
    if (t0 < best) { best = t0; hit.nx = nx; hit.ny = ny; hit.nz = nz; hit.s = s; }
  }
  return best;
}

/** Line of sight between two points. */
export function los(w, ax, ay, az, bx, by, bz) {
  const dx = bx - ax, dy = by - ay, dz = bz - az, d = Math.hypot(dx, dy, dz);
  if (d < 0.01) return true;
  return rayWorld(w, ax, ay, az, dx / d, dy / d, dz / d, d) >= d - 0.01;
}

/** Ray vs axis-aligned box; returns entry distance or -1. */
export function rayBox(ox, oy, oz, dx, dy, dz, x0, y0, z0, x1, y1, z1, maxT) {
  let t0 = 0, t1 = maxT, a, b;
  if (dx) { a = (x0 - ox) / dx; b = (x1 - ox) / dx; if (a > b) { const c = a; a = b; b = c; } if (a > t0) t0 = a; if (b < t1) t1 = b; }
  else if (ox < x0 || ox > x1) return -1;
  if (dy) { a = (y0 - oy) / dy; b = (y1 - oy) / dy; if (a > b) { const c = a; a = b; b = c; } if (a > t0) t0 = a; if (b < t1) t1 = b; }
  else if (oy < y0 || oy > y1) return -1;
  if (dz) { a = (z0 - oz) / dz; b = (z1 - oz) / dz; if (a > b) { const c = a; a = b; b = c; } if (a > t0) t0 = a; if (b < t1) t1 = b; }
  else if (oz < z0 || oz > z1) return -1;
  return t0 <= t1 ? t0 : -1;
}
