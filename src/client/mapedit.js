// In-browser map editor: 3D orbit view + top-down orthographic view, tap-to-place pieces on a 0.5 m grid,
// select / move / resize / rotate / colour, undo history, live bot-navigation validation (shared/nav.js),
// saved slots, .ffmap files, share codes, an arena generator and a one-tap "Test now".
// Everything is reachable with one finger; the keyboard and mouse only add shortcuts.
import { T, PK, DX, DZ } from '../shared/defs.js';
import { THEMES, sanitizeMap, mapCode, mapFromCode, generateArena } from '../shared/maps.js';
import { checkMap } from '../shared/nav.js';
import { buildWorld, rayBox, PH } from '../shared/world.js';
import { WEAPONS } from '../shared/weapons.js';
import { camera, trs, m4, rgb } from './gl.js';
import { buildLevel, pickupMesh, unitBox, weaponMesh } from './models.js';
import { h } from './ui.js';
import { t } from './i18n.js';

const MAXI = 700, FOV = 1.0, PI = Math.PI;
const S = (v) => Math.round(v * 2) / 2;                               // snap to the 0.5 m grid
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const POINT = (ty) => ty === T.SPAWN || ty === T.PICK || ty === T.LIGHT;   // fixed 1 m markers
const DIRS = (ty) => ty === T.RAMP || ty === T.PAD || ty === T.TELE || ty === T.SPAWN;
/** Toolbar kind of an item: its type, except pillars (cylinder-look boxes) which get their own button. */
const KIND = (it) => (it[0] === T.BOX && it[9] === 1 ? 11 : it[0]);
const TOOLS = [0, 11, 1, 9, 2, 3, 4, 5, 6, 7, 8, 10], ICON = ['■', '◢', '⇪', '◎', '⚑', '✚', '💡', '☠', '♛', '🚪', '✿', '◍'];
const TEAM = [[1, 0.85, 0.2, 0], [1, 0.25, 0.25, 0], [0.3, 0.5, 1, 0]];
const LOOKS = ['Floppy', 'Neon', 'Sky', 'Town', 'Lab', 'Pit'];
/** checkMap codes -> message key, and the item type an indexed code ("pickup:3") refers to. */
const MSG = { nospawn: 'e_nospawn', nofloor: 'e_nofloor', spawnblocked: 'e_spawnblocked', spawnisolated: 'e_spawnisolated', fewspawns: 'me_few', pickup: 'me_pick', hill: 'me_hill' };
const REF = { spawnblocked: T.SPAWN, spawnisolated: T.SPAWN, pickup: T.PICK, hill: T.HILL };
/** Quick block shapes: [key, sx, sy, sz, colour, placed below the working height]. */
const SHAPES = [['me_wall', 4, 3, 0.5, 1, 0], ['me_floor', 8, 0.5, 8, 0, 1], ['me_plat', 4, 0.5, 4, 5, 0], ['me_crate', 2, 2, 2, 3, 0]];

/** Default piece per toolbar kind (same layout as a map item). */
const defaults = () => ({
  0: [T.BOX, 0, 0, 0, 2, 2, 2, 0, 3, 0], 11: [T.BOX, 0, 0, 0, 1.5, 4, 1.5, 0, 2, 1], 1: [T.RAMP, 0, 0, 0, 4, 2, 3, 0, 5, 0],
  9: [T.DOOR, 0, 0, 0, 0.5, 3, 3, 0, 3, 0], 2: [T.PAD, 0, 0, 0, 2, 0.2, 2, 0, 3, 5], 3: [T.TELE, 0, 0, 0, 2, 2.5, 2, 0, 14, 1],
  4: [T.SPAWN, 0, 0, 0, 1, 1, 1, 0, 0, 0], 5: [T.PICK, 0, 0, 0, 1, 1, 1, 0, 0, PK.HP], 6: [T.LIGHT, 0, 0, 0, 1, 1, 1, 0, 12, 12],
  7: [T.HAZ, 0, 0, 0, 4, 0.4, 4, 0, 6, 0], 8: [T.HILL, 0, 0, 0, 6, 3, 6, 0, 8, 0], 10: [T.DECO, 0, 0, 0, 1, 2, 1, 0, 2, 0],
});

/** Starter maps: 0 = empty room (floor, four walls, two start points), 1 = the same with an upper floor. */
function template(k) {
  const B = T.BOX, it = [[B, -12, -1, -12, 24, 1, 24, 0, 0, 0], [B, -13, -1, -13, 1, 6, 26, 0, 1, 0], [B, 12, -1, -13, 1, 6, 26, 0, 1, 0],
    [B, -12, -1, -13, 24, 6, 1, 0, 1, 0], [B, -12, -1, 12, 24, 6, 1, 0, 1, 0], [T.SPAWN, -10, 0, -0.5, 1, 1, 1, 0, 0, 0], [T.SPAWN, 9, 0, -0.5, 1, 1, 1, 2, 0, 0]];
  if (k) it.push([B, 4, 3, -12, 8, 0.5, 24, 0, 5, 0], [T.RAMP, -4, 0, -2, 8, 3.5, 4, 0, 5, 0], [T.PICK, 7.5, 3.5, -0.5, 1, 1, 1, 0, 0, PK.ARMOR],
    [T.SPAWN, 9, 3.5, 8, 1, 1, 1, 3, 0, 0], [T.LIGHT, -0.5, 4, -0.5, 1, 1, 1, 0, 12, 16]);
  return sanitizeMap({ name: t('me_my'), theme: k ? 4 : 0, seed: 0, items: it });
}

/** Box used for picking and highlighting (markers are drawn smaller / taller than their 1 m cell). */
function ibox(it, o) {
  const [ty, x, y, z, sx, sy, sz] = it;
  o[0] = x; o[1] = y; o[2] = z; o[3] = x + sx; o[4] = y + sy; o[5] = z + sz;
  if (ty === T.SPAWN) { o[0] += 0.15; o[2] += 0.15; o[3] -= 0.15; o[5] -= 0.15; o[4] = y + 1.7; }
  else if (ty === T.PICK) o[4] = y + 1.3;
  else if (ty === T.HILL) o[4] = y + 0.15;                           // only the base slab, so things inside stay clickable
  return o;
}

const QMAX = 8000, QI = [0, 1, 2, 0, 2, 3], QU = [-1, -1, 1, -1, 1, 1, -1, 1], P4 = new Float32Array(12);
/** Batch of camera-facing dots and lines for R.quads (grid, arrows, outlines, nav dots). */
class Quads {
  constructor() { this.d = new Float32Array(QMAX * 54); this.n = 0; }
  put(round, c, a) {                                                  // corners are in P4
    if (this.n >= QMAX) return;
    const d = this.d;
    let o = this.n++ * 54;
    for (const i of QI) {
      d[o++] = P4[i * 3]; d[o++] = P4[i * 3 + 1]; d[o++] = P4[i * 3 + 2];
      d[o++] = round ? QU[i * 2] * 0.9 : 2; d[o++] = round ? QU[i * 2 + 1] * 0.9 : 0;
      d[o++] = c[0]; d[o++] = c[1]; d[o++] = c[2]; d[o++] = a;
    }
  }
  dot(cam, x, y, z, r, c, a) {
    const R = cam.right, U = cam.up;
    for (let i = 0; i < 4; i++) for (let k = 0; k < 3; k++) P4[i * 3 + k] = [x, y, z][k] + (R[k] * QU[i * 2] + U[k] * QU[i * 2 + 1]) * r;
    this.put(1, c, a);
  }
  /** Line of world width w; flat = lying in the horizontal plane (grid), otherwise turned toward the camera. */
  line(cam, ax, ay, az, bx, by, bz, w, c, a, flat) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    let sx = dz, sy = 0, sz = -dx;
    if (!flat) {
      const o = cam.ortho, vx = o ? cam.fwd[0] : (ax + bx) / 2 - cam.x, vy = o ? cam.fwd[1] : (ay + by) / 2 - cam.y, vz = o ? cam.fwd[2] : (az + bz) / 2 - cam.z;
      sx = dy * vz - dz * vy; sy = dz * vx - dx * vz; sz = dx * vy - dy * vx;
    }
    const l = w / 2 / (Math.hypot(sx, sy, sz) || 1);
    sx *= l; sy *= l; sz *= l;
    P4.set([ax - sx, ay - sy, az - sz, bx - sx, by - sy, bz - sz, bx + sx, by + sy, bz + sz, ax + sx, ay + sy, az + sz]);
    this.put(0, c, a);
  }
}
// the 12 edges of a unit cube (pairs of corners)
const EDGES = [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 0, 0, 1, 1, 0, 1, 0, 1, 1, 1, 1, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1, 1, 1, 1, 0, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1, 1, 1, 0, 1, 1, 1];
const BX = new Float32Array(6);

export class MapEditor {
  constructor(app) {
    this.app = app;
    this.map = null;                    // the map being edited (always kept in sanitizeMap form)
    this.sel = [];                      // selected item indices
    this.undo = []; this.redo = [];     // JSON snapshots
    this.clipb = [];
    this.view = 0;                      // 0 = 3D orbit, 1 = top-down
    this.v = { x: 0, z: 0, yaw: -2.2, pitch: -0.75, dist: 38, zoom: 16 };
    this.level = 0;                     // working height: new pieces land here, the grid is drawn here
    this.tool = -1;                     // -1 = select, otherwise the kind being placed
    this.pan = false; this.multi = false; this.dots = false; this.clip = false;
    this.left = ''; this.pp = false;    // open panels: left = '' | 'file' | 'val', pp = properties
    this.defs = defaults(); this.drop = false;
    this.cam = {}; this.q = new Quads(); this.mc = new Map(); this.M = m4();
    this.pts = new Map(); this.drag = null; this.pinch = null; this.hover = null;
    this.chk = null; this.bad = new Set(); this.seed = 1; this.code = ''; this.ask = -1;
  }

  // ---------------------------------------------------------------- open / close

  open() {
    const app = this.app, cv = (this.cv = app.R.canvas);
    if (!this.map) {
      const d = app.set.meDraft;                                      // unsaved work from the last visit
      this.map = d && Array.isArray(d.items) && d.items.length ? sanitizeMap(d) : template(0);
      this.pp = innerWidth > 900;
      this.fit();
    }
    this.build();
    app.ui.show('mapedit', this.root);
    app.editor = this;
    app.editorKey = (e) => this.key(e);
    this.ev = [['pointerdown', (e) => this.down(e)], ['pointermove', (e) => this.move(e)], ['pointerup', (e) => this.up(e)], ['pointercancel', (e) => this.up(e, 1)],
      ['pointerleave', () => { this.hover = null; }], ['wheel', (e) => { e.preventDefault(); this.zoomBy(Math.exp(clamp(e.deltaY, -300, 300) * 0.0015)); }]];
    for (const [n, f] of this.ev) cv.addEventListener(n, f, { passive: false });
    this.dirty = true;
    this.validate();
    this.refresh();
  }
  /** Detach from the canvas and the main loop; all editing state stays in memory for the next open(). */
  close() {
    const app = this.app;
    for (const [n, f] of this.ev || []) this.cv.removeEventListener(n, f);
    this.ev = null;
    clearTimeout(this.vt);
    this.pts.clear(); this.drag = this.pinch = this.hover = null;
    app.editor = null; app.editorKey = null;
    app.set.meDraft = this.map; app.saveSet();
  }
  exit() { this.close(); this.app.ui.main(); }

  /** Play the map right now against bots; Back (pause menu / end screen) returns here. */
  testNow() {
    const app = this.app, map = sanitizeMap(this.map), c = checkMap(map);
    if (!c.ok) { this.setChk(c); this.left = 'val'; this.refresh(); app.ui.toast(this.msg(c.errs[0]), 3500); return false; }
    this.close();
    app.startLocal({ map, mode: 0, mods: 0, bots: 4, skill: 1, adaptive: true, time: 0, seed: 1 });
    app.editorReturn = () => { app.quitGame(); this.open(); };
    return true;
  }

  // ---------------------------------------------------------------- editing core

  get items() { return this.map.items; }
  snap() { return JSON.stringify({ m: this.map, s: this.sel }); }
  /** Remember the current state for undo (call before changing anything). */
  push() { this.undo.push(this.snap()); if (this.undo.length > 200) this.undo.shift(); this.redo.length = 0; }
  /** Run a change as one undoable step. */
  edit(fn) { this.push(); fn(); this.commit(); }
  commit() {
    this.map = sanitizeMap(this.map);
    this.sel = this.sel.filter((i) => i < this.items.length);
    this.dirty = true;
    clearTimeout(this.vt);
    this.vt = setTimeout(() => this.validate(), 300);                 // live validation, debounced
    this.refresh();
  }
  restore(from, to) {
    if (!from.length) return;
    to.push(this.snap());
    const o = JSON.parse(from.pop());
    this.map = o.m; this.sel = o.s;
    this.commit();
  }
  undoDo() { this.restore(this.undo, this.redo); }
  redoDo() { this.restore(this.redo, this.undo); }

  /** Pieces the property panel acts on: the selection, or the piece about to be placed. */
  targets() { return this.sel.length ? this.sel.map((i) => this.items[i]) : this.tool >= 0 ? [this.defs[this.tool]] : []; }
  /** Change the targets: an undoable edit for placed pieces, a plain tweak for the piece about to be placed. */
  apply(fn) {
    if (!this.sel.length) { if (this.tool >= 0) { fn(this.targets()); this.refresh(); } return; }
    this.edit(() => fn(this.targets()));
    const it = this.items[this.sel[0]];                               // the next placed piece looks like the one just tuned
    if (it && this.sel.length === 1 && KIND(it) === this.tool) for (let k = 4; k < 10; k++) this.defs[this.tool][k] = it[k];
  }
  nudge(dx, dy, dz) { if (this.sel.length) this.apply((a) => a.forEach((it) => { it[1] += dx; it[2] += dy; it[3] += dz; })); }
  grow(ax, d) { this.apply((a) => a.forEach((it) => { if (!POINT(it[0]) && !(ax === 1 && it[0] === T.PAD)) it[4 + ax] = clamp(it[4 + ax] + d, 0.5, 120); })); }
  setArg(fn) { this.apply((a) => a.forEach((it) => { it[9] = fn(it[9]); })); }
  setCol(c) { this.apply((a) => a.forEach((it) => { it[8] = c; })); }
  /** Quarter turn: a single piece turns in place, a group turns around its common centre. */
  rotate() {
    this.apply((a) => {
      let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
      for (const it of a) { x0 = Math.min(x0, it[1]); z0 = Math.min(z0, it[3]); x1 = Math.max(x1, it[1] + it[4]); z1 = Math.max(z1, it[3] + it[6]); }
      const cx = S((x0 + x1) / 2), cz = S((z0 + z1) / 2);
      for (const it of a) {
        const x = it[1], z = it[3], sx = it[4];
        it[1] = cx - (z - cz) - it[6]; it[3] = cz + (x - cx); it[4] = it[6]; it[6] = sx; it[7] = (it[7] + 1) & 3;
      }
    });
  }
  del() { if (this.sel.length) this.edit(() => { this.map.items = this.items.filter((_, i) => !this.sel.includes(i)); this.sel = []; }); }
  copy() { if (this.sel.length) { this.clipb = this.sel.map((i) => this.items[i].slice()); this.refresh(); } }
  /** Paste (or duplicate) one metre to the side of the originals; repeated pastes keep stepping. */
  paste(src = this.clipb) {
    if (!src.length) return;
    if (this.items.length + src.length > MAXI) return this.app.ui.toast('me_max');
    this.edit(() => {
      const n = this.items.length;
      for (const it of src) { it[1] += 1; it[3] += 1; this.items.push(it.slice()); }
      this.sel = src.map((_, i) => n + i);
    });
  }
  dup() { this.paste(this.sel.map((i) => this.items[i].slice())); }
  /** Put the current tool's piece on the working plane, centred on (px, pz). */
  place(px, pz) {
    if (this.tool < 0) return;
    if (this.items.length >= MAXI) return this.app.ui.toast('me_max');
    const it = this.ghost(px, pz);
    this.edit(() => { this.items.push(it); this.sel = [this.items.length - 1]; });
  }
  ghost(px, pz) {
    const it = this.defs[this.tool].slice();
    it[1] = S(px - it[4] / 2); it[3] = S(pz - it[6] / 2);
    it[2] = this.level + (it[0] === T.LIGHT ? 3 : this.tool === 0 && this.drop ? -it[5] : 0);
    return it;
  }
  setTool(k) { this.tool = k; this.sel = []; this.hover = null; this.refresh(); }
  setLevel(y) { this.level = clamp(S(y), -60, 120); this.refresh(); }
  /** Replace the whole map (load, generate, template, import) as one undoable step. */
  load(m) { this.edit(() => { this.map = sanitizeMap(m); this.sel = []; }); this.level = 0; this.fit(); this.refresh(); }
  /** Frame the whole map in both views. */
  fit() {
    let x0 = -8, z0 = -8, x1 = 8, z1 = 8;
    for (const it of this.items) { x0 = Math.min(x0, it[1]); z0 = Math.min(z0, it[3]); x1 = Math.max(x1, it[1] + it[4]); z1 = Math.max(z1, it[3] + it[6]); }
    const v = this.v, r = Math.max(x1 - x0, z1 - z0);
    v.x = (x0 + x1) / 2; v.z = (z0 + z1) / 2; v.zoom = clamp(r * 0.6, 6, 150); v.dist = clamp(r * 1.25, 12, 300);
  }
  focus(i) { const it = this.items[i]; if (it) { this.v.x = it[1] + it[4] / 2; this.v.z = it[3] + it[6] / 2; this.sel = [i]; this.refresh(); } }

  // ---------------------------------------------------------------- validation (shared/nav.js does the real work)

  validate() { clearTimeout(this.vt); this.setChk(checkMap(this.map)); this.refresh(1); return this.chk; }
  setChk(c) {
    this.chk = c; this.bad = new Set();
    for (const e of [...c.errs, ...c.warns]) { const i = this.ref(e); if (i >= 0) this.bad.add(i); }
  }
  /** Item index behind a code such as "spawnblocked:2" (the 3rd start point), or -1. */
  ref(e) {
    const [k, n] = e.split(':'), ty = REF[k];
    let c = +n;
    return ty == null ? -1 : this.items.findIndex((it) => it[0] === ty && c-- === 0);
  }
  msg(e) { return t(MSG[e.split(':')[0]] || 'e_bad'); }

  // ---------------------------------------------------------------- files, codes, slots

  save() {
    const app = this.app, maps = app.set.maps, m = sanitizeMap(this.map), i = maps.findIndex((x) => x.name === m.name);
    if (i >= 0) maps[i] = m;
    else if (maps.length >= 20) return app.ui.toast('me_full', 3500);
    else maps.push(m);
    app.set.maps = maps.slice(0, 20); app.saveSet();
    app.ui.toast('e_saved'); this.refresh();
  }
  delSlot(i) {
    if (this.ask !== i) { this.ask = i; return this.refresh(); }     // second tap confirms
    this.ask = -1; this.app.set.maps.splice(i, 1); this.app.saveSet(); this.refresh();
  }
  generate(seed) {
    seed = (Number.isFinite(+seed) ? +seed : 1) >>> 0;
    for (let i = 0; i < 20; i++) {
      const m = generateArena(seed + i);
      if (checkMap(m).ok) { this.seed = m.seed; this.load(m); return true; }
    }
    this.app.ui.toast('e_badmap');
    return false;
  }
  fileText() { return JSON.stringify({ ffmap: 1, ...sanitizeMap(this.map) }); }
  exportFile() {
    const url = URL.createObjectURL(new Blob([this.fileText()], { type: 'application/json' }));
    const a = h('a', { href: url, download: (this.map.name.replace(/[^\w-]+/g, '_') || 'map') + '.ffmap' });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  /** Load a share code or the text of a .ffmap file. Never throws: bad input gives a toast and false. */
  importText(s, err = 'e_badcode') {
    let m = null;
    try {
      s = String(s).trim();
      if (s.length > 400000) throw 0;
      if (s[0] === '{') { const o = JSON.parse(s); if (o && Array.isArray(o.items) && o.items.every(Array.isArray)) m = sanitizeMap(o); }
      else m = mapFromCode(s);
    } catch (e) { m = null; }
    if (!m || !m.items.length) { this.app.ui.toast(err, 3000); return false; }
    this.load(m);
    return true;
  }
  importFile(f) {
    if (!f) return;
    if (f.size > 400000) return this.app.ui.toast('me_badfile', 3000);
    const r = new FileReader();
    r.onload = () => this.importText(r.result, 'me_badfile');
    r.onerror = () => this.app.ui.toast('me_badfile', 3000);
    r.readAsText(f);
  }

  // ---------------------------------------------------------------- camera, rays, picking

  setCam() {
    const cv = this.cv, c = this.cam, v = this.v, asp = cv.clientWidth / Math.max(1, cv.clientHeight);
    if (this.view) {                                                  // straight down: screen right = +x, screen down = +z
      c.ortho = v.zoom;
      camera(c, v.x, this.clip ? this.level + 2.9 : 240, v.z, -PI / 2, -PI / 2 + 0.001, 0, FOV, asp, 0.1, 600);
    } else {                                                          // orbit around a point on the working plane
      c.ortho = 0;
      const cp = Math.cos(v.pitch);
      camera(c, v.x - Math.cos(v.yaw) * cp * v.dist, this.level - Math.sin(v.pitch) * v.dist, v.z - Math.sin(v.yaw) * cp * v.dist, v.yaw, v.pitch, 0, FOV, asp, 0.1, 900);
    }
    return c;
  }
  /** World ray under a screen point (client pixels). */
  ray(px, py) {
    const c = this.setCam(), cv = this.cv, nx = (px / cv.clientWidth) * 2 - 1, ny = 1 - (py / cv.clientHeight) * 2, f = c.fwd, r = c.right, u = c.up;
    if (c.ortho) { const a = nx * c.ortho * c.aspect, b = ny * c.ortho; return { x: c.x + r[0] * a + u[0] * b, y: c.y + r[1] * a + u[1] * b, z: c.z + r[2] * a + u[2] * b, dx: f[0], dy: f[1], dz: f[2] }; }
    const a = nx * c.tan * c.aspect, b = ny * c.tan;
    const dx = f[0] + r[0] * a + u[0] * b, dy = f[1] + r[1] * a + u[1] * b, dz = f[2] + r[2] * a + u[2] * b, l = Math.hypot(dx, dy, dz);
    return { x: c.x, y: c.y, z: c.z, dx: dx / l, dy: dy / l, dz: dz / l };
  }
  /** Where a ray crosses the horizontal plane at height y (or null). */
  onPlane(r, y) {
    if (r.dy > -1e-4) return null;
    const k = (y - r.y) / r.dy;
    return k < 0 || k > 2000 ? null : { x: r.x + r.dx * k, z: r.z + r.dz * k };
  }
  /** Items under a ray, nearest first: [{i, t}]. */
  pick(r) {
    const out = [];
    this.items.forEach((it, i) => {
      ibox(it, BX);
      const k = rayBox(r.x, r.y, r.z, r.dx, r.dy, r.dz, BX[0], BX[1], BX[2], BX[3], BX[4], BX[5], 2000);
      if (k >= 0) out.push({ i, t: k });
    });
    return out.sort((a, b) => a.t - b.t);
  }
  /** World size of one screen pixel at a point (keeps lines and dots readable at any zoom). */
  px(x, y, z) {
    const c = this.cam, H = Math.max(1, this.cv.clientHeight), f = c.fwd;
    return c.ortho ? (2 * c.ortho) / H : (2 * c.tan * Math.max(0.5, (x - c.x) * f[0] + (y - c.y) * f[1] + (z - c.z) * f[2])) / H;
  }
  zoomBy(k) { const v = this.v; if (this.view) v.zoom = clamp(v.zoom * k, 3, 150); else v.dist = clamp(v.dist * k, 3, 300); }
  /** Slide the view by screen pixels ("grab the ground"). */
  panBy(dx, dy) {
    const v = this.v, H = Math.max(1, this.cv.clientHeight);
    if (this.view) { const k = (2 * v.zoom) / H; v.x -= dx * k; v.z -= dy * k; return; }
    const k = (2 * Math.tan(FOV / 2) * v.dist) / H, c = Math.cos(v.yaw), s = Math.sin(v.yaw);
    v.x += s * dx * k + c * dy * k * 1.4; v.z += -c * dx * k + s * dy * k * 1.4;
  }

  // ---------------------------------------------------------------- pointer input (mouse, pen, touch)

  down(e) {
    try { this.cv.setPointerCapture(e.pointerId); } catch (x) { /* synthetic pointers cannot be captured */ }
    this.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pts.size > 1) {                                          // second finger: pinch / two-finger pan
      if (this.drag && this.drag.pushed) this.commit();
      this.drag = null; this.pinch = this.pts.size === 2 ? this.pinchNow() : this.pinch;
      return;
    }
    this.pinch = null;
    this.drag = { x0: e.clientX, y0: e.clientY, btn: e.button, mode: '', hits: this.pick(this.ray(e.clientX, e.clientY)), shift: e.shiftKey, slop: e.pointerType === 'touch' ? 10 : 5 };
  }
  pinchNow() { const [a, b] = [...this.pts.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
  move(e) {
    const p = this.pts.get(e.pointerId), x = e.clientX, y = e.clientY;
    if (!p) {                                                         // mouse hover: preview of the piece about to be placed
      this.hover = this.tool >= 0 && e.pointerType === 'mouse' ? this.onPlane(this.ray(x, y), this.level) : null;
      return;
    }
    const mx = x - p.x, my = y - p.y;
    p.x = x; p.y = y;
    if (this.pinch) {
      if (this.pts.size < 2) return;
      const n = this.pinchNow(), o = this.pinch;
      this.zoomBy(o.d / n.d); this.panBy(n.x - o.x, n.y - o.y);
      this.pinch = n;
      return;
    }
    const d = this.drag, v = this.v;
    if (!d) return;
    if (!d.mode) {
      if (Math.hypot(x - d.x0, y - d.y0) < d.slop) return;
      const pan = d.btn > 0 || this.pan, top = d.hits[0];
      if (!pan && this.tool < 0 && top && this.sel.includes(top.i)) {  // drag a selected piece: move the selection
        const r = this.ray(d.x0, d.y0);
        d.mode = 'move'; d.py = r.y + r.dy * top.t; d.p0 = this.onPlane(r, d.py); d.orig = this.sel.map((i) => this.items[i].slice()); d.lx = d.lz = 0;
        if (!d.p0) d.mode = 'none';
      } else if (this.view) d.mode = pan || this.tool >= 0 ? 'pan' : 'rect';
      else d.mode = pan ? 'pan' : 'orbit';
    }
    if (d.mode === 'pan') this.panBy(mx, my);
    else if (d.mode === 'orbit') { v.yaw += mx * 0.008; v.pitch = clamp(v.pitch - my * 0.008, -1.5, -0.08); }
    else if (d.mode === 'rect') d.x1 = x, d.y1 = y;
    else if (d.mode === 'move') {
      const q = this.onPlane(this.ray(x, y), d.py);
      if (!q) return;
      const ax = clamp(S(q.x - d.p0.x), -200, 200), az = clamp(S(q.z - d.p0.z), -200, 200);
      if (ax === d.lx && az === d.lz) return;
      if (!d.pushed) { this.push(); d.pushed = true; }
      d.lx = ax; d.lz = az;
      this.sel.forEach((i, k) => { this.items[i][1] = d.orig[k][1] + ax; this.items[i][3] = d.orig[k][3] + az; });
      this.dirty = true;
    }
  }
  up(e, cancel) {
    this.pts.delete(e.pointerId);
    if (this.pinch) { if (!this.pts.size) this.pinch = null; return; }
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (d.mode === 'move') { if (d.pushed) this.commit(); return; }
    if (cancel) return;
    if (d.mode === 'rect' && d.x1 != null) return this.rectSel(d);
    if (d.mode || d.btn) return;
    // a plain click / tap
    if (this.tool >= 0) { const p = this.onPlane(this.ray(d.x0, d.y0), this.level); if (p) this.place(p.x, p.z); return; }
    const ids = d.hits.map((q) => q.i);
    let i = ids.length ? ids[0] : -1;
    if (this.multi || d.shift) { if (i >= 0) this.sel = this.sel.includes(i) ? this.sel.filter((k) => k !== i) : [...this.sel, i]; }
    else {
      if (this.sel.length === 1 && ids.includes(this.sel[0]) && ids.length > 1) i = ids[(ids.indexOf(this.sel[0]) + 1) % ids.length];   // click again: the piece behind
      this.sel = i < 0 ? [] : [i];
    }
    this.refresh();
  }
  /** Top view rubber band: select every piece whose footprint touches the rectangle. */
  rectSel(d) {
    const a = this.ray(d.x0, d.y0), b = this.ray(d.x1, d.y1), top = this.cam.y;
    const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), z0 = Math.min(a.z, b.z), z1 = Math.max(a.z, b.z), s = [];
    this.items.forEach((it, i) => { if (it[1] < x1 && it[1] + it[4] > x0 && it[3] < z1 && it[3] + it[6] > z0 && it[2] < top) s.push(i); });
    this.sel = this.multi || d.shift ? [...new Set([...this.sel, ...s])] : s;
    this.refresh();
  }

  /** Keyboard shortcuts (all optional). Returns true when the key was used. */
  key(e) {
    const c = e.ctrlKey || e.metaKey, k = e.code, sh = e.shiftKey;
    const A = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[k];
    if (c) {
      if (k === 'KeyZ') sh ? this.redoDo() : this.undoDo();
      else if (k === 'KeyY') this.redoDo();
      else if (k === 'KeyC') this.copy();
      else if (k === 'KeyV') this.paste();
      else if (k === 'KeyD') this.dup();
      else return false;
    } else if (A) sh ? this.grow(A[0] ? 0 : 2, (A[0] + A[1]) * 0.5) : this.nudge(A[0] * 0.5, 0, A[1] * 0.5);     // arrows move, Shift+arrows resize
    else if (k === 'PageUp' || k === 'PageDown') { const s = k === 'PageUp' ? 0.5 : -0.5; sh ? this.grow(1, s) : this.nudge(0, s, 0); }
    else if (k === 'Delete' || k === 'Backspace') this.del();
    else if (k === 'KeyR') this.rotate();
    else if (k === 'KeyQ' || k === 'KeyE') this.setLevel(this.level + (k === 'KeyE' ? 0.5 : -0.5));
    else if (k === 'Tab') { this.view ^= 1; this.refresh(); }
    else if (k === 'Escape') { if (this.tool >= 0) this.setTool(-1); else { this.sel = []; this.refresh(); } }
    else return false;
    return true;
  }

  // ---------------------------------------------------------------- rendering

  mesh(key, make) { let m = this.mc.get(key); if (!m) { m = this.app.R.mesh(make()); this.mc.set(key, m); } return m; }
  /** Rebuild the level mesh after edits (at most once per frame) and free the old GPU buffers. */
  rebuild() {
    const R = this.app.R, m = this.map, lv = buildLevel(m, buildWorld(m)), th = THEMES[m.theme], dark = th.sun < 0.8;
    if (this.lv) { R.free(this.lv.solid); R.free(this.lv.glow); }
    this.lv = { solid: R.mesh(lv.solid), glow: R.mesh(lv.glow) };
    const sd = [0.45, 0.8, 0.35], l = Math.hypot(...sd);             // same lighting as the game, with thinner fog
    this.env = { sky: rgb(th.sky), fog: rgb(th.fog), sunDir: sd.map((v) => v / l), amb: dark ? 0.5 : 0.42, sun: th.sun * 0.55, hemi: 0.28, fogK: 1 / 500, stars: dark ? 1 : 0 };
    this.ink = dark ? [1, 1, 1] : [0.08, 0.1, 0.25];                  // grid colour that contrasts with the theme
    this.dirty = false;
  }
  arrow(x, y, z, r, len, c) {
    const q = this.q, cam = this.cam, dx = DX[r], dz = DZ[r], w = Math.max(0.07, this.px(x, y, z) * 3), tx = x + dx * len, tz = z + dz * len;
    q.line(cam, x, y, z, tx, y, tz, w, c, 1);
    q.line(cam, tx, y, tz, tx - dx * 0.45 - dz * 0.3, y, tz - dz * 0.45 + dx * 0.3, w, c, 1);
    q.line(cam, tx, y, tz, tx - dx * 0.45 + dz * 0.3, y, tz - dz * 0.45 - dx * 0.3, w, c, 1);
  }
  wire(b, c) {
    const q = this.q, cam = this.cam, sx = b[3] - b[0], sy = b[4] - b[1], sz = b[5] - b[2], w = this.px(b[0] + sx / 2, b[1] + sy / 2, b[2] + sz / 2) * 2;
    for (let i = 0; i < 72; i += 6) q.line(cam, b[0] + EDGES[i] * sx, b[1] + EDGES[i + 1] * sy, b[2] + EDGES[i + 2] * sz, b[0] + EDGES[i + 3] * sx, b[1] + EDGES[i + 4] * sy, b[2] + EDGES[i + 5] * sz, w, c, 1);
  }
  grid() {
    const v = this.v, q = this.q, cam = this.cam, y = this.level + 0.03;
    const ext = this.view ? Math.max(v.zoom * cam.aspect, v.zoom) + 4 : Math.min(90, v.dist * 1.6 + 8), st = ext > 60 ? 4 : ext > 28 ? 2 : 1;
    const w = this.px(v.x, y, v.z) * 1.3, x0 = Math.floor((v.x - ext) / 4) * 4, z0 = Math.floor((v.z - ext) / 4) * 4, x1 = x0 + Math.ceil(ext / 2) * 4, z1 = z0 + Math.ceil(ext / 2) * 4;
    for (let x = x0; x <= x1; x += st) { const big = x % 4 === 0; q.line(cam, x, y, z0, x, y, z1, w * (big ? 2 : 1), this.ink, big ? 0.5 : 0.22, 1); }
    for (let z = z0; z <= z1; z += st) { const big = z % 4 === 0; q.line(cam, x0, y, z, x1, y, z, w * (big ? 2 : 1), this.ink, big ? 0.5 : 0.22, 1); }
  }

  /** One frame: called by the main loop instead of the game while the editor is open. */
  frame() {
    const R = this.app.R, q = this.q, M = this.M, m = this.map, sel = this.sel;
    if (this.dirty || !this.lv) this.rebuild();
    const cam = this.setCam(), env = this.env, P = THEMES[m.theme].pal, ub = this.mesh('ub', () => unitBox([1, 1, 1], 0.6));
    const tint = (c) => { const k = rgb(P[c]); return [k[0], k[1], k[2], 0]; };
    const box = (b, c, a, g = 0) => { trs(M, b[0] - g, b[1] - g, b[2] - g, 0, 0, 0, b[3] - b[0] + 2 * g, b[4] - b[1] + 2 * g, b[5] - b[2] + 2 * g); R.draw(ub, M, c, a); };
    q.n = 0;
    R.begin(env); R.sky(cam, env); R.solid(cam.vp);
    trs(M, 0, 0, 0); R.draw(this.lv.solid, M, null, 1);
    this.grid();
    // markers for everything that is not part of the level mesh
    m.items.forEach((it, i) => {
      const [ty, x, y, z, sx, sy, sz, rot, col, arg] = it, cx = x + sx / 2, cz = z + sz / 2, on = sel.includes(i);
      if (ty === T.DOOR) box(ibox(it, BX), tint(col), 1);
      else if (ty === T.SPAWN) { box(ibox(it, BX), TEAM[arg] || TEAM[0], 1); this.arrow(cx, y + 1.75, cz, rot, 1.2, TEAM[arg] || TEAM[0]); }
      else if (ty === T.PICK) {
        const w = arg >= PK.WEAPON && WEAPONS[arg - PK.WEAPON];
        if (w) { trs(M, cx - 0.25, y + 0.7, cz, 0.6, 0.3, 0, 1.7); R.draw(this.mesh('w' + arg, () => weaponMesh(w)), M, null, 1); }
        else { trs(M, cx, y + 0.7, cz, 0.6, 0, 0, 1.4); R.draw(this.mesh('k' + Math.min(arg, 3), () => pickupMesh(Math.min(arg, 3))), M, null, 1); }
        q.dot(cam, cx, y + 0.05, cz, 0.5, [0.3, 1, 0.5], 0.35);
      } else if (ty === T.LIGHT) q.dot(cam, cx, y + 0.5, cz, Math.max(0.4, this.px(cx, y, cz) * 7), rgb(P[col]), 0.95);
      else if (ty === T.TELE) this.arrow(cx, y + 1, cz, rot, 1.6, rgb(P[col]));
      else if (ty === T.RAMP && on) this.arrow(cx, y + sy + 0.1, cz, rot, 1.2, [1, 1, 1]);
      else if (ty === T.PAD) {                                        // dotted flight path: shows height and distance
        const g = PH.grav, vy = Math.sqrt(2 * g * ((arg & 15 || 1) + 0.4)), tt = (2 * vy) / g, hv = ((arg >> 4) * 2) / tt;
        for (let k = 1; k <= 12; k++) { const s = (k / 12) * tt, d = hv * s; q.dot(cam, cx + DX[rot] * d, y + 0.2 + vy * s - g * s * s / 2, cz + DZ[rot] * d, Math.max(0.1, this.px(cx, y, cz) * 2.5), [1, 1, 1], 0.8); }
      }
    });
    // translucent pass: hazards and portals, hill zones, problems, selection, placement preview
    R.blend(1); R.cull(false);
    trs(M, 0, 0, 0); R.draw(this.lv.glow, M, null, 0.6);
    for (const it of m.items) if (it[0] === T.HILL) { ibox(it, BX); BX[4] = it[2] + it[5]; box(BX, [1, 0.85, 0.2, 0], 0.22); this.wire(BX, [1, 0.85, 0.2]); }
    for (const i of this.bad) if (m.items[i]) box(ibox(m.items[i], BX), [1, 0.1, 0.1, 0.2], 0.55, 0.08);
    sel.forEach((i, n) => { const b = ibox(m.items[i], BX); if (m.items[i][0] === T.HILL) b[4] = m.items[i][2] + m.items[i][5]; box(b, [1, 0.9, 0.2, 0.25], 0.38, 0.03); if (n < 80) this.wire(b, [1, 1, 0.4]); });
    if (this.tool >= 0 && this.hover) {
      const it = this.ghost(this.hover.x, this.hover.z);
      box(ibox(it, BX), tint(it[8]), 0.5);
      if (DIRS(it[0])) this.arrow(it[1] + it[4] / 2, it[2] + it[5] + 0.1, it[3] + it[6] / 2, it[7], 1.2, [1, 1, 1]);
    }
    R.cull(true); R.blend(0);
    const nav = this.dots && this.chk && this.chk.nav;
    if (nav) for (let i = 0, r = Math.max(0.1, this.px(this.v.x, this.level, this.v.z) * 2); i < nav.x.length; i++) q.dot(cam, nav.x[i], nav.y[i] + 0.12, nav.z[i], r, nav.haz[i] ? [1, 0.3, 0.2] : [0.2, 1, 0.5], 0.9);
    const d = this.drag;
    if (d && d.mode === 'rect' && d.x1 != null) {                     // rubber band, drawn just under the top camera
      const a = this.ray(d.x0, d.y0), b = this.ray(d.x1, d.y1), y = cam.y - 1, w = this.px(0, 0, 0) * 2, c = [1, 1, 0.4];
      q.line(cam, a.x, y, a.z, b.x, y, a.z, w, c, 1, 1); q.line(cam, b.x, y, a.z, b.x, y, b.z, w, c, 1, 1);
      q.line(cam, b.x, y, b.z, a.x, y, b.z, w, c, 1, 1); q.line(cam, a.x, y, b.z, a.x, y, a.z, w, c, 1, 1);
    }
    R.quads(q.d, q.n, cam.vp, false);
  }

  // ---------------------------------------------------------------- DOM: toolbars and panels

  build() {
    const ui = this.app.ui, b = (this.bt = {});
    const B = (id, ic, key, fn) => (b[id] = h('button', { title: t(key), onclick: () => { ui.click(); fn(); } }, ic, h('span.me-l', ' ' + t(key))));
    const side = (s) => { this.left = this.left === s ? '' : s; if (this.left && innerWidth < 900) this.pp = false; this.refresh(); };
    const flip = (k) => { this[k] = !this[k]; this.refresh(); };
    const top = h('div.bar',
      B('file', '☰', 'me_file', () => side('file')), B('undo', '↶', 'e_undo', () => this.undoDo()), B('redo', '↷', 'e_redo', () => this.redoDo()), h('span.sep'),
      B('v0', '◩', 'e_3d', () => { this.view = 0; this.refresh(); }), B('v1', '▦', 'e_top', () => { this.view = 1; this.refresh(); }),
      B('pan', '✋', 'me_pan', () => flip('pan')), B('multi', '☑', 'e_multi', () => flip('multi')), h('span.sep'),
      B('ld', '−', 'e_level', () => this.setLevel(this.level - 0.5)), (this.lvEl = h('b.me-lv', { title: t('e_level') })), B('lu', '+', 'e_level', () => this.setLevel(this.level + 0.5)), h('span.sep'),
      B('val', '…', 'e_ok', () => side('val')), B('test', '▶', 'e_test', () => this.testNow()),
      B('pp', '⚙', 'me_props', () => { this.pp = !this.pp; if (this.pp && innerWidth < 900) this.left = ''; this.refresh(); }), B('exit', '✕', 'back', () => this.exit()));
    b.ld.lastChild.remove(); b.lu.lastChild.remove(); b.val.lastChild.remove();
    const tb = (k, ic, key) => (b['t' + k] = h('button', { onclick: () => { ui.click(); this.setTool(k); } }, ic + ' ' + t(key)));
    const bottom = h('div.bar.me-tools', tb(-1, '↖', 'e_sel'), h('span.sep'), TOOLS.map((k) => tb(k, ICON[k], 'it' + k)));
    this.fileEl = h('div.side.left'); this.valEl = h('div.side.left.me-val'); this.propEl = h('div.side');
    this.root = h('div.ed.me', top, this.fileEl, this.valEl, this.propEl, bottom);
  }
  /** Sync the toolbars and re-render open panels. part = only the validation bits (safe while typing in a field). */
  refresh(part) {
    if (!this.root) return;
    const b = this.bt, c = this.chk, on = (e, v) => e.classList.toggle('on', !!v);
    const fill = (el, show, fn) => { on(el, show); if (show) { const s = el.scrollTop; el.replaceChildren(...fn().flat(9).filter(Boolean)); el.scrollTop = s; } };
    b.val.firstChild.textContent = !c ? '…' : c.ok ? '✔' + (c.warns.length ? ' ' + c.warns.length : '') : '⚠ ' + c.errs.length;
    b.val.className = !c || c.ok ? (c && c.warns.length ? 'me-w' : '') : 'me-e';
    on(b.val, this.left === 'val');
    fill(this.valEl, this.left === 'val', () => this.valPanel());
    if (part) return;
    b.undo.disabled = !this.undo.length; b.redo.disabled = !this.redo.length;
    on(b.v0, !this.view); on(b.v1, this.view); on(b.pan, this.pan); on(b.multi, this.multi); on(b.file, this.left === 'file'); on(b.pp, this.pp);
    this.lvEl.textContent = '⇕ ' + this.level.toFixed(1);
    for (const k of [-1, ...TOOLS]) on(b['t' + k], this.tool === k);
    fill(this.fileEl, this.left === 'file', () => this.filePanel());
    fill(this.propEl, this.pp, () => this.propPanel());
  }
  btn(label, fn, cls = '') { return h('button' + cls, { onclick: () => { this.app.ui.click(); fn(); } }, label); }

  valPanel() {
    const c = this.chk, chip = (k, key) => this.btn(t(key), () => { this[k] = !this[k]; this.refresh(1); }, '.chip' + (this[k] ? '.on' : ''));
    const line = (e, cls) => h('button.ghost.' + cls, { onclick: () => this.focus(this.ref(e)) }, (cls === 'me-e' ? '⚠ ' : '• ') + this.msg(e));
    return [
      !c ? h('p', '…') : c.ok ? h('p.me-ok', '✔ ' + t('e_ok')) : h('p.me-e', t('e_bad') + ':'),
      c && c.errs.map((e) => line(e, 'me-e')), c && c.warns.map((e) => line(e, 'me-w')),
      c && c.nav && c.ok ? h('p.me-ok', t('me_nav', c.nav.x.length)) : null,
      h('div.chips', chip('dots', 'me_dots'), chip('clip', 'me_clip')),
    ];
  }

  filePanel() {
    const app = this.app, m = this.map, maps = app.set.maps;
    const name = h('input', { type: 'text', maxLength: 24, value: m.name, onchange: () => this.edit(() => { this.map.name = name.value; }) });
    const look = h('select', { onchange: () => this.edit(() => { this.map.theme = +look.value; }) }, LOOKS.map((n, i) => h('option', { value: i, selected: i === m.theme }, n)));
    const seed = h('input', { type: 'text', inputMode: 'numeric', maxLength: 10, value: String(this.seed), oninput: () => { this.seed = seed.value; } });
    const code = h('textarea', { readOnly: true, rows: 3, value: mapCode(m), onfocus: () => code.select() });
    const paste = h('input', { type: 'text', placeholder: t('e_paste'), value: this.code, oninput: () => { this.code = paste.value; } });
    const file = h('input', { type: 'file', accept: '.ffmap,.json,.txt', style: 'display:none', onchange: () => { this.importFile(file.files[0]); file.value = ''; } });
    const copy = () => (navigator.clipboard ? navigator.clipboard.writeText(code.value) : Promise.reject()).then(() => app.ui.toast('copied'), () => { code.focus(); code.select(); });
    return [
      h('label.row', h('span', t('e_name')), name), h('label.row', h('span', t('e_theme')), look),
      h('div.me-g', this.btn(t('e_save'), () => this.save(), '.big'), this.btn(t('e_export'), () => this.exportFile()), this.btn(t('e_import'), () => file.click()), file),
      h('h3', t('me_slots')),
      maps.length ? maps.map((s, i) => h('div.me-st', h('span', String(s.name)), this.btn(t('e_load'), () => this.load(s)), this.btn(this.ask === i ? t('e_del') + '?' : '🗑', () => this.delSlot(i), this.ask === i ? '.me-e' : '.ghost'))) : h('small.help', t('me_empty')),
      h('h3', t('e_new')),
      h('div.me-g', this.btn(t('me_tpl0'), () => this.load(template(0))), this.btn(t('me_tpl1'), () => this.load(template(1)))),
      h('div.me-st', h('span', t('me_seed')), seed, this.btn('🎲', () => this.generate((Math.random() * 1e9) | 0))),
      this.btn(t('e_gen'), () => this.generate(this.seed)),
      h('h3', t('e_code')), code, this.btn(t('e_copy'), copy),
      h('div.me-st', paste, this.btn(t('e_load'), () => { if (this.importText(this.code)) this.code = ''; })),
    ];
  }

  propPanel() {
    const a = this.targets(), n = this.sel.length, out = [];
    const acts = h('div.me-g', n ? this.btn(t('e_copy'), () => this.copy()) : null, this.clipb.length ? this.btn(t('e_pastei'), () => this.paste()) : null,
      n ? this.btn(t('me_dup'), () => this.dup()) : null, n ? this.btn('🗑 ' + t('e_del'), () => this.del(), '.me-e') : null);
    if (!a.length) return [h('p.help', t('me_none')), acts];
    const it = a[0], k = KIND(it), ty = it[0], same = a.every((x) => KIND(x) === k);
    const st = (lab, val, fn) => h('div.me-st', h('span', lab), this.btn('−', () => fn(-1)), h('b', String(val)), this.btn('+', () => fn(1)));
    const pickr = (opts, fn) => { const s = h('select', { onchange: () => fn(+s.value) }, opts.map(([v, l]) => h('option', { value: v, selected: v === it[9] }, l))); return s; };
    out.push(h('h3', n > 1 ? t('me_n', n) : (n ? '' : t('e_place') + ': ') + t('it' + k)));
    if (n) {
      const N = (ic, x, y, z) => this.btn(ic, () => this.nudge(x, y, z));
      out.push(h('div.me-g', N('←', -0.5, 0, 0), N('→', 0.5, 0, 0), N('↑', 0, 0, -0.5), N('↓', 0, 0, 0.5), N('⤒', 0, 0.5, 0), N('⤓', 0, -0.5, 0)),
        h('div.me-g', this.btn(t('me_top'), () => this.setLevel(it[2] + (POINT(ty) || ty === T.HILL || ty === T.HAZ ? 0 : it[5])), '.ghost')));
    } else if (k === 0) {
      out.push(h('div.chips', SHAPES.map(([key, sx, sy, sz, col, drop]) => this.btn(t(key), () => { it[4] = sx; it[5] = sy; it[6] = sz; it[8] = col; this.drop = !!drop; this.refresh(); }, '.chip'))));
    }
    if (same && !POINT(ty)) ['X', 'Y', 'Z'].forEach((ax, i) => { if (i !== 1 || ty !== T.PAD) out.push(st(t('e_size') + ' ' + ax, it[4 + i], (d) => this.grow(i, d * 0.5))); });
    out.push(h('div.me-g', this.btn('⟳ ' + t('e_rot') + (same && DIRS(ty) ? '  ' + '→↓←↑'[it[7]] : ''), () => this.rotate())));
    if (same) {
      if (ty === T.PAD) out.push(st(t('me_h'), (it[9] & 15 || 1) + ' m', (d) => this.setArg((v) => (v & 240) | clamp((v & 15) + d, 1, 15))), st(t('me_d'), (it[9] >> 4) * 2 + ' m', (d) => this.setArg((v) => (clamp((v >> 4) + d, 0, 15) << 4) | (v & 15))));
      else if (ty === T.TELE) out.push(st(t('me_ch'), it[9], (d) => this.setArg((v) => clamp(v + d, 0, 255))), h('small.help', t('me_chd')));
      else if (ty === T.SPAWN) out.push(h('label.row', h('span', t('team')), pickr([0, 1, 2].map((i) => [i, t('t' + i)]), (v) => this.setArg(() => v))));
      else if (ty === T.PICK) out.push(h('label.row', h('span', t('it5')), pickr([[0, t('hp')], [1, t('me_mega')], [2, t('armor')], [3, t('ammo')], ...WEAPONS.map((w, i) => [PK.WEAPON + i, w.name])], (v) => this.setArg(() => v))));
      else if (ty === T.LIGHT) out.push(st(t('me_rad'), (it[9] || 8) + ' m', (d) => this.setArg((v) => clamp((v || 8) + d * 2, 2, 40))));
      else if (ty === T.DECO) out.push(h('label.row', h('span', t('me_shape')), pickr([0, 1, 2, 3, 5].map((i) => [i, t('me_s' + i)]), (v) => this.setArg(() => v))));
    }
    if (ty !== T.SPAWN && ty !== T.PICK) {
      out.push(h('h3', t('e_col')), h('div', THEMES[this.map.theme].pal.map((c, i) => h('span.sw' + (it[8] === i ? '.on' : ''), { style: 'background:#' + c.toString(16).padStart(6, '0'), onclick: () => this.setCol(i) }))));
    }
    out.push(acts);
    return out;
  }
}
