// Automatic navigation data for bots. Works on any map, including editor and generated ones:
// sample every standable 1 m cell, connect neighbours (walk / drop / jump / gap-jump),
// trace jump pads ballistically and link teleporters. Then plain A*.
import { DX, DZ } from './defs.js';
import { boxFree, rampTop, rayWorld, PH, buildWorld } from './world.js';

export const EDGE = { WALK: 0, DROP: 1, JUMP: 2, PAD: 3, TELE: 4 };
const HW = 0.36, HH = 1.7;

export function buildNav(w) {
  // Maps sit on a 0.5 m grid but cells are 1 m: shift the cell grid by half a metre on an axis when most solid
  // edges there lie on x.5 coordinates, so that edges fall between cells instead of through their centres
  // (a centre exactly on a ledge edge is neither on the ledge nor free beside it, which cuts the ledge off).
  let hx = 0, hz = 0;
  for (const s of w.solids) {
    hx += ((s.x0 % 1 ? 1 : -1) + (s.x1 % 1 ? 1 : -1)) * (s.z1 - s.z0);   // weighted by edge length
    hz += ((s.z0 % 1 ? 1 : -1) + (s.z1 % 1 ? 1 : -1)) * (s.x1 - s.x0);
  }
  const ox = Math.floor(w.x0) - (hx > 0 ? 1.5 : 1), oz = Math.floor(w.z0) - (hz > 0 ? 1.5 : 1);
  const nx = Math.max(0, Math.ceil(w.x1 - ox) + 1), nz = Math.max(0, Math.ceil(w.z1 - oz) + 1);   // 0 x 0 for a map without solids
  const nav = { ox, oz, nx, nz, x: [], y: [], z: [], haz: [], adj: [], cells: new Array(nx * nz) };
  const doors = w.doors.map((d) => d.open);
  w.doors.forEach((d) => (d.open = 1));              // bots treat doors as passages (they open on approach)

  const tops = [];
  for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
    const cx = ox + ix + 0.5, cz = oz + iz + 0.5;
    tops.length = 0;
    for (const s of w.solids) {
      if (s.d >= 0 || cx <= s.x0 || cx >= s.x1 || cz <= s.z0 || cz >= s.z1) continue;
      const t = s.r >= 0 ? rampTop(s, cx, cz) : s.y1;
      if (!tops.includes(t)) tops.push(t);
    }
    // doorways: the floor under a door is found via the solid below it, nothing to add
    const list = [];
    for (const t of tops) {
      if (!boxFree(w, cx, t, cz, HW, HH)) continue;
      const id = nav.x.length;
      nav.x.push(cx); nav.y.push(t); nav.z.push(cz); nav.adj.push([]);
      nav.haz.push(w.hazards.some((h) => cx > h.x0 && cx < h.x1 && cz > h.z0 && cz < h.z1 && t >= h.y0 - 0.1 && t < h.y1 + 0.6) ? 1 : 0);
      list.push(id);
    }
    if (list.length) nav.cells[iz * nx + ix] = list;
  }
  const at = (ix, iz) => (ix < 0 || iz < 0 || ix >= nx || iz >= nz ? null : nav.cells[iz * nx + ix]);
  const link = (a, b, type, cost) => nav.adj[a].push(b, type, cost + (nav.haz[b] ? 25 : 0));
  const near = (list, y, tol) => { if (list) for (const i of list) if (Math.abs(nav.y[i] - y) <= tol) return i; return -1; };

  for (let iz = 0; iz < nz; iz++) for (let ix = 0; ix < nx; ix++) {
    const here = at(ix, iz);
    if (!here) continue;
    for (const a of here) {
      const ay = nav.y[a];
      for (let d = 0; d < 8; d++) {
        const diag = d >= 4;
        const dx = diag ? (d & 1 ? 1 : -1) : DX[d], dz = diag ? (d & 2 ? 1 : -1) : DZ[d];
        const there = at(ix + dx, iz + dz);
        if (diag) {
          // diagonals only on flat ground with both side cells walkable (no corner cutting)
          const b = near(there, ay, 0.3);
          if (b >= 0 && near(at(ix + dx, iz), ay, 0.3) >= 0 && near(at(ix, iz + dz), ay, 0.3) >= 0) link(a, b, EDGE.WALK, 1.42);
          continue;
        }
        let walked = false;
        if (there) for (const b of there) {
          const dy = nav.y[b] - ay;
          const mx = nav.x[a] + dx * 0.5, mz = nav.z[a] + dz * 0.5;
          if (Math.abs(dy) <= PH.step) {
            if (boxFree(w, mx, Math.max(ay, nav.y[b]) + 0.02, mz, 0.3, HH - 0.1)) { link(a, b, EDGE.WALK, 1); walked = true; }
          } else if (dy < 0 && dy > -14) {
            if (boxFree(w, nav.x[b], ay + 0.02, nav.z[b], HW, HH)) { link(a, b, EDGE.DROP, 1.5 - dy * 0.1); walked = true; }
          } else if (dy > 0 && dy <= 1.35) {
            if (boxFree(w, nav.x[a], ay + dy, nav.z[a], HW, HH) && boxFree(w, nav.x[b], nav.y[b] + 0.02, nav.z[b], HW, HH)) link(a, b, EDGE.JUMP, 2.5);
          }
        }
        if (walked) continue;
        // running jump across a gap of 1-3 empty cells
        for (let k = 2; k <= 4; k++) {
          const mx = nav.x[a] + dx * (k - 1), mz = nav.z[a] + dz * (k - 1);
          if (!boxFree(w, mx, ay + 0.4, mz, HW, HH)) break;
          const far = at(ix + dx * k, iz + dz * k);
          let b = -1;
          if (far) for (const c of far) if (nav.y[c] - ay <= 0.5 && nav.y[c] - ay > -5 && (b < 0 || nav.y[c] > nav.y[b])) b = c;
          if (b >= 0) { if (boxFree(w, nav.x[b], Math.max(ay, nav.y[b]) + 0.4, nav.z[b], HW, HH)) link(a, b, EDGE.JUMP, k + 2); break; }
        }
      }
    }
  }

  nav.nearest = (x, y, z) => {
    const ix = Math.floor(x - ox), iz = Math.floor(z - oz);
    let best = -1, bd = 1e9;
    for (let r = 0; r <= 3 && best < 0; r++) {
      for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue;
        const l = at(ix + i, iz + j);
        if (l) for (const n of l) {
          const dy = nav.y[n] - y;
          const d = Math.hypot(nav.x[n] - x, nav.z[n] - z) + Math.abs(dy) * (dy > 0.6 ? 4 : 1.2);
          if (d < bd) { bd = d; best = n; }
        }
      }
    }
    return best;
  };

  // jump pads: follow the ballistic arc until it comes down onto a node
  const g = PH.grav;
  for (const p of w.pads) {
    const a = nav.nearest(p.cx, p.y0, p.cz);
    if (a < 0) continue;
    let x = p.cx, y = p.y0 + 0.2, z = p.cz, vy = Math.sqrt(2 * g * (p.h + 0.4));
    const hv = p.dist ? p.dist / ((2 * vy) / g) : 0, vx = DX[p.rot] * hv, vz = DZ[p.rot] * hv;
    for (let t = 0; t < 6; t += 0.04) {
      const py = y;
      vy -= g * 0.04; x += vx * 0.04; y += vy * 0.04; z += vz * 0.04;
      if (vy >= 0) continue;
      const b = near(at(Math.floor(x - ox), Math.floor(z - oz)), y, py - y + 0.25);
      if (b >= 0 && b !== a && nav.y[b] <= py + 0.1) { link(a, b, EDGE.PAD, 3); p.land = b; break; }
      if (!boxFree(w, x, y, z, 0.2, 0.5) || y < w.killY) break;
    }
    if (p.land == null && !p.dist) {
      // vertical pad: the player steers in the air, so link to any higher node within reach
      const top = p.y0 + p.h;
      for (let i = 0; i < nav.x.length; i++) {
        const d = Math.hypot(nav.x[i] - p.cx, nav.z[i] - p.cz);
        if (nav.y[i] > p.y0 + 1.3 && nav.y[i] <= top && d < 5.5 && d > 0.5) link(a, i, EDGE.PAD, 4);
      }
    }
    p.node = a;
  }
  for (const t of w.teles) {
    if (t.dest < 0) continue;
    const d = w.teles[t.dest];
    const a = nav.nearest(t.cx, t.cy, t.cz), b = nav.nearest(d.cx + DX[d.rot] * 1.2, d.cy, d.cz + DZ[d.rot] * 1.2);
    if (a >= 0 && b >= 0) { link(a, b, EDGE.TELE, 2); t.node = a; }
  }
  w.doors.forEach((d, i) => (d.open = doors[i]));
  return nav;
}

/** A* over the nav graph. Returns node ids from a to b inclusive, or null. */
export function findPath(nav, a, b, maxExpand = 4000) {
  if (a < 0 || b < 0) return null;
  if (a === b) return [a];
  const n = nav.x.length;
  const g = nav._g || (nav._g = new Float32Array(n)), from = nav._f || (nav._f = new Int32Array(n)), mark = nav._m || (nav._m = new Uint32Array(n));
  const stamp = (nav._s = (nav._s || 0) + 2);
  const heap = [], hk = [];
  const push = (id, k) => {
    let i = heap.length; heap.push(id); hk.push(k);
    while (i > 0) { const p = (i - 1) >> 1; if (hk[p] <= k) break; heap[i] = heap[p]; hk[i] = hk[p]; i = p; }
    heap[i] = id; hk[i] = k;
  };
  const pop = () => {
    const top = heap[0], id = heap.pop(), k = hk.pop(), len = heap.length;
    if (len) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= len) break;
        if (c + 1 < len && hk[c + 1] < hk[c]) c++;
        if (hk[c] >= k) break;
        heap[i] = heap[c]; hk[i] = hk[c]; i = c;
      }
      heap[i] = id; hk[i] = k;
    }
    return top;
  };
  const h = (i) => Math.abs(nav.x[i] - nav.x[b]) + Math.abs(nav.z[i] - nav.z[b]) + Math.abs(nav.y[i] - nav.y[b]) * 0.5;
  g[a] = 0; mark[a] = stamp; from[a] = -1;
  push(a, h(a));
  let exp = 0;
  while (heap.length && exp++ < maxExpand) {
    const c = pop();
    if (c === b) {
      const path = [];
      for (let i = b; i >= 0; i = from[i]) path.push(i);
      return path.reverse();
    }
    if (mark[c] === stamp + 1) continue;
    mark[c] = stamp + 1;                              // closed
    const e = nav.adj[c];
    for (let i = 0; i < e.length; i += 3) {
      const t = e[i], ng = g[c] + e[i + 2];
      if (mark[t] >= stamp && ng >= g[t]) continue;
      if (mark[t] === stamp + 1) continue;
      g[t] = ng; from[t] = c; mark[t] = stamp;
      push(t, ng + h(t));
    }
  }
  return null;
}

/** Edge type between consecutive path nodes. */
export function edgeType(nav, a, b) {
  const e = nav.adj[a];
  for (let i = 0; i < e.length; i += 3) if (e[i] === b) return e[i + 1];
  return EDGE.WALK;
}

/** All nodes reachable from start (forward) or that can reach start (reverse). */
function flood(nav, start, rev) {
  const n = nav.x.length, seen = new Uint8Array(n), stack = [start];
  let radj = null;
  if (rev) {
    radj = Array.from({ length: n }, () => []);
    for (let a = 0; a < n; a++) for (let i = 0; i < nav.adj[a].length; i += 3) radj[nav.adj[a][i]].push(a);
  }
  seen[start] = 1;
  while (stack.length) {
    const c = stack.pop();
    if (rev) { for (const t of radj[c]) if (!seen[t]) { seen[t] = 1; stack.push(t); } }
    else for (let i = 0; i < nav.adj[c].length; i += 3) { const t = nav.adj[c][i]; if (!seen[t]) { seen[t] = 1; stack.push(t); } }
  }
  return seen;
}

/**
 * Validity + reachability report for a map (used by the editor, the generator and the server).
 * errs make a map unplayable; warns are shown to the author but allowed.
 */
export function checkMap(map) {
  const errs = [], warns = [];
  const w = buildWorld(map);
  if (!w.solids.length) errs.push('nofloor');
  if (!w.spawns.length) errs.push('nospawn');
  if (errs.length) return { ok: false, errs, warns, w, nav: null };
  const nav = buildNav(w);
  const sn = w.spawns.map((s) => nav.nearest(s.x, s.y, s.z));
  const bad = (s, n) => n < 0 || Math.hypot(nav.x[n] - s.x, nav.z[n] - s.z) > 1.5 || Math.abs(nav.y[n] - s.y) > 1.2;
  w.spawns.forEach((s, i) => { if (bad(s, sn[i])) errs.push('spawnblocked:' + i); });
  if (errs.length) return { ok: false, errs, warns, w, nav };
  const fwd = flood(nav, sn[0], false), back = flood(nav, sn[0], true);
  sn.forEach((n, i) => { if (!fwd[n] || !back[n]) errs.push('spawnisolated:' + i); });
  if (w.spawns.length < 2) warns.push('fewspawns');
  w.picks.forEach((p, i) => { const n = nav.nearest(p.x, p.y, p.z); if (n < 0 || !fwd[n] || Math.abs(nav.y[n] - p.y) > 1.6) warns.push('pickup:' + i); });
  w.hills.forEach((p, i) => { const n = nav.nearest(p.cx, p.cy, p.cz); if (n < 0 || !fwd[n]) warns.push('hill:' + i); });
  return { ok: !errs.length, errs, warns, w, nav };
}
