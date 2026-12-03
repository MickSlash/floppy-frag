// Visual effects: pooled particles, beams/tracers and tumbling debris. Everything is batched into
// two dynamic quad buffers (additive glow + alpha) so effects cost two draw calls in total.
import { groundBelow } from '../shared/world.js';

const MAXP = 1400;
const HUES = [[1, 0.85, 0.3], [1, 0.3, 0.5], [0.3, 0.9, 1], [0.5, 1, 0.4], [1, 0.55, 0.15], [0.8, 0.5, 1]];

export class Fx {
  constructor() {
    // particle pool (struct of arrays): position, velocity, colour, size, life, flags
    this.n = 0;
    this.p = new Float32Array(MAXP * 12);        // x y z vx vy vz r g b size life maxLife
    this.f = new Uint8Array(MAXP * 2);           // [0]: 1 = alpha (not additive), 2 = square "pixel"  [1]: gravity x10
    this.beams = [];
    this.rings = [];                             // expanding shock rings, drawn by the game: {x, y, z, r0, r1, col, life, max}
    this.debris = [];
    this.add = new Float32Array(MAXP * 54);
    this.alp = new Float32Array(600 * 54);
    this.shake = 0;
    this.budget = 1;                             // particle density (graphics preset)
  }
  spark(x, y, z, vx, vy, vz, c, size, life, grav = 0, alpha = false, sq = false) {
    let i = this.n;
    if (i >= MAXP) i = (Math.random() * MAXP) | 0; else this.n++;
    const p = this.p, o = i * 12;
    p[o] = x; p[o + 1] = y; p[o + 2] = z; p[o + 3] = vx; p[o + 4] = vy; p[o + 5] = vz;
    p[o + 6] = c[0]; p[o + 7] = c[1]; p[o + 8] = c[2]; p[o + 9] = size; p[o + 10] = life; p[o + 11] = life;
    this.f[i * 2] = (alpha ? 1 : 0) | (sq ? 2 : 0); this.f[i * 2 + 1] = grav * 10;
  }
  /** Radial burst of n particles. */
  burst(x, y, z, n, speed, c, size, life, grav = 0, alpha = false, up = 0, sq = false) {
    n = Math.ceil(n * this.budget);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, b = Math.acos(Math.random() * 2 - 1), s = speed * (0.3 + Math.random() * 0.7);
      this.spark(x, y, z, Math.sin(b) * Math.cos(a) * s, Math.cos(b) * s + up, Math.sin(b) * Math.sin(a) * s, c || HUES[i % 6], size * (0.6 + Math.random() * 0.8), life * (0.5 + Math.random() * 0.7), grav, alpha, sq);
    }
  }
  /** Impact effect by weapon fx preset (0-7) with the weapon's glow colour. */
  impact(kind, x, y, z, col, nx = 0, ny = 1, nz = 0) {
    switch (kind) {
      case 1: this.burst(x, y, z, 7, 4, null, 0.07, 0.9, 1.2, true, 1.5); break;             // confetti
      case 2: this.burst(x, y, z, 5, 3, col, 0.08, 0.3); this.spark(x, y, z, 0, 0, 0, col, 0.35, 0.12); break;
      case 3: this.burst(x, y, z, 4, 1.2, [0.7, 0.7, 0.7], 0.14, 0.6, -0.1, true); this.burst(x, y, z, 4, 5, [1, 0.9, 0.6], 0.04, 0.25, 1); break;
      case 4: this.burst(x, y, z, 6, 2.5, col, 0.12, 0.35, 0.5); this.spark(x, y, z, 0, 0, 0, col, 0.5, 0.15); break;
      case 6: this.burst(x, y, z, 10, 6, [0.8, 0.9, 1], 0.05, 0.3); this.spark(x, y, z, 0, 0, 0, col, 0.7, 0.18); break;
      case 7: this.burst(x, y, z, 8, 2, [0.7, 0.4, 1], 0.1, 0.5, -0.3); break;
      case 8: this.burst(x, y, z, 6, 3, col, 0.07, 0.4, 0.6, false, 0, true); break;                 // pixels
      default: for (let i = 0; i < 5 * this.budget; i++) this.spark(x, y, z, nx * 3 + (Math.random() - 0.5) * 5, ny * 3 + Math.random() * 3, nz * 3 + (Math.random() - 0.5) * 5, [1, 0.85, 0.4], 0.04, 0.25 + Math.random() * 0.2, 1);
    }
  }
  explosion(x, y, z, r, col, kind, flashOk) {
    const k = r / 4;
    this.spark(x, y, z, 0, 0, 0, [1, 0.95, 0.8], r * (flashOk ? 1.1 : 0.6), 0.16);
    this.spark(x, y, z, 0, 0, 0, col, r * 1.5, 0.3);
    if (kind === 7) { this.burst(x, y, z, 30, -r * 1.2, [0.7, 0.4, 1], 0.14, 0.5); return; }
    // digital: the device bursts into square pixels of data, with a flat shock ring
    if (kind === 8) { this.burst(x, y, z, 36 * k + 10, r * 3.4, col, 0.13, 0.75, 0.7, false, 1, true); this.burst(x, y, z, 10 * k, r * 2, [1, 1, 1], 0.07, 0.5, 0.4, false, 0, true); this.ring(x, y, z, 0.3, r, col, 0.45); return; }
    this.burst(x, y, z, 26 * k + 8, r * 3.2, kind === 4 ? col : [1, 0.6, 0.15], 0.16, 0.45, 0.6);
    this.burst(x, y, z, 14 * k + 4, r * 4.5, [1, 0.9, 0.5], 0.05, 0.6, 1.2);
    this.burst(x, y + 0.2, z, 10 * k + 3, r * 0.9, [0.35, 0.33, 0.36], 0.5, 1.1, -0.15, true, 0.8);
  }
  /** Procedural lightning: a jagged chain of short beams from a to b (plus an occasional side branch). */
  bolt(ax, ay, az, bx, by, bz, col, width = 0.05, life = 0.22, jag = 0.35) {
    const n = Math.max(2, Math.min(7, Math.round(Math.hypot(bx - ax, by - ay, bz - az) / 1.2)));
    let px = ax, py = ay, pz = az;
    for (let i = 1; i <= n; i++) {
      const k = i / n, j = i < n ? jag : 0;
      const x = ax + (bx - ax) * k + (Math.random() - 0.5) * j, y = ay + (by - ay) * k + (Math.random() - 0.5) * j, z = az + (bz - az) * k + (Math.random() - 0.5) * j;
      this.beam(px, py, pz, x, y, z, col, width, life);
      this.beam(px, py, pz, x, y, z, [1, 1, 1], width * 0.35, life * 0.7);
      if (i < n && Math.random() < 0.35 * this.budget) this.beam(x, y, z, x + (Math.random() - 0.5) * 0.9, y + (Math.random() - 0.5) * 0.9, z + (Math.random() - 0.5) * 0.9, col, width * 0.5, life * 0.6);
      px = x; py = y; pz = z;
    }
  }
  /** A beam for this frame only (tethers, aim previews): redrawn by the caller every frame. */
  line(ax, ay, az, bx, by, bz, col, width) { if (this.beams.length < 200) this.beams.push({ ax, ay, az, bx, by, bz, col, width, life: 1, max: 1, once: 1 }); }
  ring(x, y, z, r0, r1, col, life) { if (this.rings.length < 16) this.rings.push({ x, y, z, r0, r1, col, life, max: life }); }
  beam(ax, ay, az, bx, by, bz, col, width, life) { if (this.beams.length < 120) this.beams.push({ ax, ay, az, bx, by, bz, col, width, life, max: life }); }
  /** A body part flying off: mesh + ballistic motion + spin. */
  chunk(mesh, x, y, z, vx, vy, vz, world, scale) {
    if (this.debris.length > 60) this.debris.shift();
    const g = groundBelow(world, x, y + 0.5, z, 0.1, 30);
    this.debris.push({ mesh, x, y, z, vx, vy, vz, yaw: Math.random() * 6, pitch: 0, roll: 0, sp: (Math.random() - 0.5) * 14, sr: (Math.random() - 0.5) * 14, life: 6, floor: g > -1e9 ? g : -999, scale });
  }

  update(dt, cam) {
    const p = this.p, f = this.f;
    for (let i = 0; i < this.n; i++) {
      const o = i * 12;
      p[o + 10] -= dt;
      if (p[o + 10] <= 0) {                      // swap-remove
        const l = --this.n, lo = l * 12;
        for (let k = 0; k < 12; k++) p[o + k] = p[lo + k];
        f[i * 2] = f[l * 2]; f[i * 2 + 1] = f[l * 2 + 1];
        i--;
        continue;
      }
      p[o + 4] -= f[i * 2 + 1] * 0.1 * 14 * dt;
      p[o] += p[o + 3] * dt; p[o + 1] += p[o + 4] * dt; p[o + 2] += p[o + 5] * dt;
      const d = 1 - 1.8 * dt;
      p[o + 3] *= d; p[o + 5] *= d;
    }
    for (let i = this.beams.length - 1; i >= 0; i--) if (this.beams[i].once || (this.beams[i].life -= dt) <= 0) this.beams.splice(i, 1);
    for (let i = this.rings.length - 1; i >= 0; i--) if ((this.rings[i].life -= dt) <= 0) this.rings.splice(i, 1);
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.life -= dt;
      if (d.life <= 0) { this.debris.splice(i, 1); continue; }
      d.vy -= 20 * dt; d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
      d.pitch += d.sp * dt; d.roll += d.sr * dt;
      if (d.y < d.floor + 0.12) {
        d.y = d.floor + 0.12;
        if (d.vy < -2) { d.vy *= -0.45; d.vx *= 0.6; d.vz *= 0.6; d.sp *= 0.5; d.sr *= 0.5; }
        else { d.vy = 0; d.vx *= 0.8; d.vz *= 0.8; d.sp = d.sr = 0; }
      }
    }
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * 2.2);
    void cam;
  }

  /** Fill the two quad buffers for this frame. Returns [additiveCount, alphaCount]. */
  build(cam) {
    const r = cam.right, u = cam.up, p = this.p;
    let na = 0, nb = 0;
    const quad = (buf, n, cx, cy, cz, ax, ay, az, bx, by, bz, c0, c1, c2, a, uvx) => {
      // corners: c -a -b, c +a -b, c +a +b, c -a +b
      let o = n * 54;
      const put = (sa, sb, tu, tv) => {
        buf[o++] = cx + ax * sa + bx * sb; buf[o++] = cy + ay * sa + by * sb; buf[o++] = cz + az * sa + bz * sb;
        buf[o++] = uvx === 1 ? 2 : tu * (uvx ? 0.24 : 1); buf[o++] = tv * (uvx ? 0.24 : 1); buf[o++] = c0; buf[o++] = c1; buf[o++] = c2; buf[o++] = a;
      };
      put(-1, -1, -1, -1); put(1, -1, 1, -1); put(1, 1, 1, 1); put(-1, -1, -1, -1); put(1, 1, 1, 1); put(-1, 1, -1, 1);
    };
    for (let i = 0; i < this.n; i++) {
      const o = i * 12, k = p[o + 10] / p[o + 11], s = p[o + 9] * (this.f[i * 2] ? 1 : 0.5 + k * 0.5);
      if (this.f[i * 2] & 1) { if (nb < 600) quad(this.alp, nb++, p[o], p[o + 1], p[o + 2], r[0] * s, r[1] * s, r[2] * s, u[0] * s, u[1] * s, u[2] * s, p[o + 6], p[o + 7], p[o + 8], Math.min(1, k * 2) * 0.85, 0); }
      else quad(this.add, na++, p[o], p[o + 1], p[o + 2], r[0] * s, r[1] * s, r[2] * s, u[0] * s, u[1] * s, u[2] * s, p[o + 6], p[o + 7], p[o + 8], k, this.f[i * 2] & 2);
    }
    for (const b of this.beams) {
      if (na >= MAXP) break;
      // ribbon facing the camera
      const dx = b.bx - b.ax, dy = b.by - b.ay, dz = b.bz - b.az;
      const mx = (b.ax + b.bx) / 2, my = (b.ay + b.by) / 2, mz = (b.az + b.bz) / 2;
      const ex = cam.x - mx, ey = cam.y - my, ez = cam.z - mz;
      let sx = dy * ez - dz * ey, sy = dz * ex - dx * ez, sz = dx * ey - dy * ex;
      const l = Math.hypot(sx, sy, sz) || 1, w = b.width * (0.4 + 0.6 * b.life / b.max);
      sx = sx / l * w; sy = sy / l * w; sz = sz / l * w;
      quad(this.add, na++, mx, my, mz, dx / 2, dy / 2, dz / 2, sx, sy, sz, b.col[0], b.col[1], b.col[2], b.life / b.max, 1);
      // cables and previews must also read against a bright floor: a solid ribbon underneath the glow
      if (b.once && nb < 600) quad(this.alp, nb++, mx, my, mz, dx / 2, dy / 2, dz / 2, sx, sy, sz, b.col[0] * 0.7, b.col[1] * 0.7, b.col[2] * 0.7, 0.9, 1);
    }
    return [na, nb];
  }
  /** Blob shadow / ground decal quad into the alpha buffer. */
  static blob(buf, n, x, y, z, r, a) {
    let o = n * 54;
    for (const [sa, sb] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) {
      buf[o++] = x + sa * r; buf[o++] = y; buf[o++] = z + sb * r; buf[o++] = sa; buf[o++] = sb; buf[o++] = 0; buf[o++] = 0; buf[o++] = 0; buf[o++] = a;
    }
  }
}
