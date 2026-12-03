// Weapon Editor: build absurd weapons without programming. A weapon is pure data (see shared/weapons.js);
// this screen only edits numbers and flags, shows a live 3D preview on the shared canvas and always displays
// the values that survive sanitizeWeapon(), so the power budget is visible to the player.
// Weapon names are untrusted text: everything goes through h()/textContent, never innerHTML.
import { WEAPONS, K, F, PARTS, BODIES, FXS, sanitizeWeapon, weaponCode, weaponFromCode, randomWeapon } from '../shared/weapons.js';
import { weaponMesh, projMesh } from './models.js';
import { camera, m4, trs, MB } from './gl.js';
import { h } from './ui.js';
import { t } from './i18n.js';

const MAX = 24;                                    // saved weapons kept on this device
const HIT = 1, PROJ = 2, BEAM = 4, CONE = 8, ALL = 15;   // bit = 1 << fire mode kind

// Per-mode sliders: [field, label key, min, max, step, kinds it applies to]. Ranges mirror the schema.
const FIELDS = [
  ['dmg', 'w_dmg', 0, 250, 1, ALL], ['rate', 'w_rate', 0.2, 25, 0.1, ALL], ['n', 'w_n', 1, 12, 1, HIT | PROJ | BEAM],
  ['spread', 'w_spread', 0, 25, 0.1, ALL], ['rec', 'w_rec', 0, 10, 0.1, ALL], ['spd', 'w_spd', 2, 250, 1, PROJ | CONE],
  ['grav', 'w_grav', 0, 3, 0.05, PROJ], ['bnc', 'w_bnc', 0, 10, 1, PROJ], ['life', 'w_life', 0.2, 20, 0.1, PROJ],
  ['rad', 'w_rad', 0, 10, 0.1, HIT | PROJ], ['knock', 'w_knock', -30, 30, 0.5, ALL], ['self', 'w_self', 0, 30, 0.5, ALL],
  ['cost', 'w_cost', 1, 20, 1, ALL], ['head', 'w_head', 1, 4, 0.1, HIT | BEAM], ['chg', 'w_chg', 0, 3, 0.1, ALL], ['pc', 'w_pc', 0, 1, 1, ALL], ['chain', 'w_chain', 0, 3, 1, HIT | PROJ | BEAM],
  // the hook, tether and device components (sanitizeWeapon zeroes the ones a mode cannot use)
  ['pull', 'w_pull', 0, 40, 1, PROJ], ['combo', 'w_combo', 0, 150, 1, PROJ], ['ck', 'w_ck', 0, 20, 0.5, PROJ], ['al', 'w_al', 0, 1, 1, PROJ], ['dur', 'w_dur', 0, 8, 0.1, PROJ], ['bug', 'w_bug', 0, 50, 1, PROJ], ['sub', 'w_sub', 0, 8, 1, PROJ], ['cap', 'w_cap', 0, 250, 5, PROJ], ['cr', 'w_cr', 0, 6, 0.5, PROJ],
];
// Values given to fields that the chosen type ignores, so nothing invisible keeps acting.
const NEUTRAL = { n: 1, grav: 0, bnc: 0, rad: 0, head: 1.5 };
const SOUND = [['sf0', 'w_sf0', 3, 250, 1], ['sf1', 'w_sf1', 1, 250, 1], ['sd', 'w_sd', 0.03, 1.5, 0.01], ['sn', 'w_sn', 0, 1, 0.01]];

// One-tap recipes: raw definitions that become real weapons through sanitizeWeapon (names come from i18n).
const RECIPES = [
  // 0 shotgun that fires a fan of small rockets
  { hue: 20, body: 3, size: 1.1, parts: 0x242, mag: 6, res: 36, reload: 1.8, modes: [{ k: 1, dmg: 14, n: 6, rate: 1, spread: 7, spd: 38, rad: 1.5, knock: 4, life: 3, auto: 0, ps: 1, psz: 0.25, rec: 3.5, fx: 3, sw: 4, sf0: 30, sf1: 6, sd: 0.3, sn: 1 }, null] },
  // 1 pistol whose shots bounce ten times
  { hue: 130, body: 0, size: 1, parts: 0x140, mag: 10, res: 0, reload: 1, modes: [{ k: 1, dmg: 30, rate: 3.5, spread: 0.5, spd: 60, bnc: 10, life: 8, auto: 0, ps: 0, psz: 0.2, rec: 0.8, fx: 2, sw: 1, sf0: 150, sf1: 60, sd: 0.08, sn: 0.1 }, null] },
  // 2 cannon that launches the shooter backwards
  { hue: 0, body: 5, size: 1.5, parts: 0x4b0, mag: 2, res: 20, reload: 2.4, modes: [{ k: 1, dmg: 90, rate: 0.7, spd: 45, grav: 0.3, rad: 4, knock: 14, self: 28, life: 5, auto: 0, ps: 2, psz: 0.6, rec: 8, fx: 5, sw: 4, sf0: 25, sf1: 3, sd: 0.6, sn: 1 }, null] },
  // 3 pulls opponents in: suction blast, plus a sticky vortex on special fire
  { hue: 275, body: 7, size: 1.2, parts: 0x1a0, mag: 8, res: 0, reload: 1.5, modes: [{ k: 3, dmg: 6, rate: 1.2, spread: 22, spd: 14, knock: -26, rec: 1, fx: 7, sw: 0, sf0: 20, sf1: 90, sd: 0.4, sn: 0.3 },
    { k: 1, dmg: 20, rate: 0.5, spd: 14, rad: 3, knock: -20, life: 4, cost: 4, auto: 0, flags: F.PULL | F.STICKY, ps: 6, psz: 0.7, fx: 7, sw: 2, sf0: 12, sf1: 60, sd: 0.7, sn: 0.2 }] },
  // 4 machine gun that shoots (enemy-seeking, hopping) ducks
  { hue: 48, body: 2, size: 1.1, parts: 0x80c, mag: 40, res: 200, reload: 1.6, modes: [{ k: 1, dmg: 9, rate: 11, spread: 2.5, spd: 30, grav: 0.6, bnc: 2, life: 4, flags: F.HOMING, ps: 3, psz: 0.4, rec: 0.5, fx: 1, sw: 1, sf0: 70, sf1: 110, sd: 0.07, sn: 0.2 }, { k: 4 }] },
  // 5 rifle firing giant, very slow projectiles
  { hue: 205, body: 4, size: 1.3, parts: 0x103, mag: 3, res: 15, reload: 2.5, modes: [{ k: 1, dmg: 110, rate: 0.6, spd: 4, rad: 3, knock: 10, life: 20, auto: 0, ps: 4, psz: 4, rec: 4, fx: 4, sw: 0, sf0: 40, sf1: 5, sd: 0.9, sn: 0.1 }, { k: 4 }] },
];

// Showroom lighting for the preview: starry night sky, warm key light.
const ENV = { sky: [0.1, 0.11, 0.26], fog: [0.3, 0.26, 0.5], sunDir: [0.42, 0.75, 0.5], amb: 0.5, sun: 0.62, hemi: 0.3, fogK: 0, stars: 1 };
const cam = {}, M0 = m4();
const fmt = (v) => String(Math.round(v * 100) / 100);

export class WeaponEditor {
  constructor(app) {
    this.app = app;
    this.w = null;          // what the player asked for (slider positions)
    this.d = null;          // sanitizeWeapon(w): what the game will really use
    this.slot = -1;         // index in app.set.weapons, -1 = not saved yet
    this.open_ = { w_look: 1, w_pri: 1 };   // which sections are unfolded
    this.yaw = 2.2; this.pitch = -0.25; this.drag = null; this.time = 0;
    this.mesh = this.pmesh = this.ped = null; this.mk = this.pk = null;
    this.syncs = [];
  }

  // ---------------------------------------------------------------- lifecycle

  open() {
    const app = this.app, set = app.set, ui = app.ui;
    // whatever is in storage is re-validated: the saved list is always exact sanitizeWeapon output
    set.weapons = (Array.isArray(set.weapons) ? set.weapons : []).slice(0, MAX).map(sanitizeWeapon);
    if (this.slot >= set.weapons.length) this.slot = -1;
    if (!this.w) this.w = sanitizeWeapon({ ...WEAPONS[0], name: t('we_new') });
    this.d = sanitizeWeapon(this.w);
    const bt = (label, fn, cls, key) => h('button' + (cls ? '.' + cls : ''), { 'data-a': key, onclick: () => { ui.click(); fn(); } }, label);
    this.view = h('div.we-view');
    this.statEl = h('div.we-stats');
    this.panel = h('div.we-panel');
    this.root = h('div.we',
      h('div.we-left',
        h('div.bar', h('button.ghost', { 'data-a': 'back', title: t('back'), 'aria-label': t('back'), onclick: () => { ui.click(); this.exit(); } }, '←'), bt('🎲 ' + t('w_random'), () => this.random(), '', 'random'),
          bt('▶ ' + t('w_range'), () => this.test(), '', 'test'), bt('💾 ' + t('e_save'), () => this.save(), '', 'save')),
        this.view, this.statEl),
      this.panel);
    // drag on the preview (mouse or touch) turns the weapon by hand
    const v = this.view;
    v.onpointerdown = (e) => { this.drag = [e.clientX, e.clientY]; try { v.setPointerCapture(e.pointerId); } catch (x) { /* synthetic event */ } };
    v.onpointermove = (e) => {
      if (!this.drag) return;
      this.yaw -= (e.clientX - this.drag[0]) * 0.012;
      this.pitch = Math.max(-1.3, Math.min(1.3, this.pitch - (e.clientY - this.drag[1]) * 0.01));
      this.drag = [e.clientX, e.clientY];
    };
    v.onpointerup = v.onpointercancel = () => { this.drag = null; };
    app.editor = this;
    ui.show('wepedit', this.root);
    this.visual();
    this.build();
  }
  /** Stop drawing and release GPU buffers (the weapon being edited is kept in memory). */
  close() {
    const R = this.app.R;
    if (this.app.editor === this) this.app.editor = null;
    for (const k of ['mesh', 'pmesh', 'ped']) { R.free(this[k]); this[k] = null; }
    this.mk = this.pk = null; this.drag = null;
  }
  exit() { this.close(); this.app.ui.main(); }

  // ---------------------------------------------------------------- state changes

  /** Replace the weapon being edited (template, recipe, random, import, saved weapon). */
  load(def, slot = -1) {
    this.w = sanitizeWeapon(def);
    this.slot = slot;
    this.changed(true);
  }
  /** Call after any edit: re-sanitize, refresh the preview and either the numbers or the whole panel. */
  changed(rebuild) {
    this.d = sanitizeWeapon(this.w);
    if (this.app.editor === this) this.visual();
    if (rebuild) this.build(); else for (const f of this.syncs) f();
  }
  /** (Re)build GPU meshes when something visible changed. */
  visual() {
    const d = this.d, R = this.app.R, m = d.modes[0];
    const mk = [d.hue, d.body, d.size, d.parts].join(), pk = m.k === K.PROJ ? m.ps + ',' + d.hue : '';
    if (mk !== this.mk) { R.free(this.mesh); this.mesh = R.mesh(weaponMesh(d)); this.mk = mk; }
    if (pk !== this.pk) { R.free(this.pmesh); this.pmesh = pk ? R.mesh(projMesh(m.ps, d, 0)) : null; this.pk = pk; }
    if (!this.ped) {                                          // turntable under the weapon
      const b = new MB();
      b.cyl(0, -0.025, 0, 0.36, 0.4, 0.05, 24, [0.2, 0.22, 0.42]); b.cyl(0, 0.004, 0, 0.3, 0.3, 0.008, 24, [0.16, 0.65, 0.63], 0.6);
      this.ped = R.mesh(b.data());
    }
  }
  /** Change the type of fire mode i (k = -1 removes the special fire). */
  setKind(i, k) {
    const w = this.w;
    let m = w.modes[i];
    if (k < 0) w.modes[1] = null;
    else {
      if (!m || m.k === K.ZOOM) m = w.modes[i] = sanitizeWeapon({}).modes[0];      // fresh mode with defaults
      m.k = k;
      for (const [f, , , , , kinds] of FIELDS) if (f in NEUTRAL && !(kinds >> k & 1)) m[f] = NEUTRAL[f];
      if (k !== K.PROJ) m.flags = 0;
      if (k !== K.PROJ && k !== K.CONE) m.knock = Math.max(0, m.knock);
    }
    this.changed(true);
  }
  random() {
    let s;
    do s = (Math.random() * 4294967296) >>> 0; while (s === this.seed);
    this.seed = s;
    this.load(randomWeapon(s));
  }
  recipe(i) { this.load({ ...RECIPES[i], name: t('we_rec' + i) }); }

  // ---------------------------------------------------------------- my weapons

  save() {
    const app = this.app, L = app.set.weapons, d = sanitizeWeapon(this.w);
    if (this.slot >= 0 && this.slot < L.length) L[this.slot] = d;
    else if (L.length >= MAX) return app.ui.toast('we_full');
    else this.slot = L.push(d) - 1;
    app.saveSet();
    app.ui.toast('e_saved');
    this.build();
  }
  duplicate() {
    const app = this.app, L = app.set.weapons;
    if (L.length >= MAX) return app.ui.toast('we_full');
    const d = sanitizeWeapon({ ...this.d, name: this.d.name.slice(0, 16) + ' 2' });
    L.push(d); app.saveSet();
    this.load(d, L.length - 1);
  }
  remove() {
    const app = this.app, L = app.set.weapons;
    if (this.slot < 0 || this.slot >= L.length) return;
    L.splice(this.slot, 1); app.saveSet();
    this.slot = -1;
    this.build();
  }

  // ---------------------------------------------------------------- test range

  test() {
    const app = this.app, d = sanitizeWeapon(this.w);
    this.close();
    app.startRange([...WEAPONS, d], () => { app.quitGame(); this.open(); });
    app.game.holdW = WEAPONS.length;      // the game keeps asking for the new weapon until the player holds it
  }

  // ---------------------------------------------------------------- import / export

  /** Load a weapon from the text of a .ffweapon file. Anything suspicious is refused; the rest is sanitized. */
  importText(s) {
    let o = null;
    try { if (typeof s === 'string' && s.length <= 20000) o = JSON.parse(s); } catch (e) { /* not JSON */ }
    if (!o || typeof o !== 'object' || Array.isArray(o) || !Array.isArray(o.modes) || typeof o.name !== 'string' || o.name.length > 200) {
      this.app.ui.toast('we_badfile', 3000);
      return false;
    }
    this.load(sanitizeWeapon(o));        // only known fields are read, each one clamped; the name is stripped of markup
    this.app.ui.toast('we_loaded');
    return true;
  }
  exportFile() {
    const d = this.d, a = h('a', { download: (d.name.replace(/[^\w-]+/g, '_') || 'weapon') + '.ffweapon' });
    a.href = URL.createObjectURL(new Blob([JSON.stringify(d)], { type: 'application/json' }));
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  useCode(s) {
    try { this.load(weaponFromCode(s)); this.app.ui.toast('we_loaded'); return true; } catch (e) { this.app.ui.toast('e_badcode', 3000); return false; }
  }

  // ---------------------------------------------------------------- controls

  /** Resolve 'hue' or 'm1.dmg' against a definition: [object, key]. */
  ref(def, path) {
    const p = path.split('.');
    return p[1] ? [def.modes[+p[0][1]], p[1]] : [def, p[0]];
  }
  /** Slider with a label, the sanitized value and -/+ buttons for fine steps on touch screens. */
  num(path, label, min, max, step, unit = '') {
    const [o, k] = this.ref(this.w, path), out = h('b');
    const set = (v) => { o[k] = Math.max(min, Math.min(max, v)); i.value = o[k]; o[k] = +i.value; this.changed(); };
    const i = h('input', { type: 'range', min, max, step, value: o[k], 'data-k': path, 'aria-label': t(label), oninput: () => set(+i.value) });
    const nudge = (s) => h('button.chip', { onclick: () => set(Math.round((o[k] + s * step) * 100) / 100) }, s < 0 ? '−' : '+');
    this.syncs.push(() => {
      const [so, sk] = this.ref(this.d, path), v = so ? so[sk] : o[k];
      out.textContent = fmt(v) + unit;
      out.classList.toggle('we-cut', v < o[k] - 1e-6);                 // the budget (or a limit) lowered it
    });
    return h('div.we-n', h('div', h('span', t(label)), out), h('div', nudge(-1), i, nudge(1)));
  }
  /** One-of-many chips. */
  pick(path, labels, rebuild) {
    const [o, k] = this.ref(this.w, path);
    const box = h('div.chips', { 'data-k': path }, labels.map((l, v) => h('button.chip' + (o[k] === v ? '.on' : ''), { onclick: () => {
      this.app.ui.click();
      o[k] = v;
      [...box.children].forEach((e, j) => e.classList.toggle('on', j === v));
      this.changed(rebuild);
    } }, l)));
    return box;
  }
  /** Toggle chips for a bitmask: items = [[bit value, label], ...]. */
  bits(path, items) {
    const [o, k] = this.ref(this.w, path);
    return h('div.chips', { 'data-k': path }, items.map(([b, l]) => {
      const e = h('button.chip' + (o[k] & b ? '.on' : ''), { onclick: () => { this.app.ui.click(); o[k] ^= b; e.classList.toggle('on', !!(o[k] & b)); this.changed(); } }, l);
      return e;
    }));
  }
  sec(key, ...kids) {
    return h('details', { open: !!this.open_[key], 'data-s': key }, h('summary', t(key)), ...kids);
  }
  lab(key) { return h('h3', t(key)); }

  /** All controls of fire mode i (0 primary, 1 special). */
  modeSec(i) {
    const w = this.w, m = w.modes[i], p = 'm' + i + '.', kinds = i ? [-1, 4, 0, 1, 2, 3] : [0, 1, 2, 3], cur = m ? m.k : -1;
    const sel = h('select', { 'data-k': p + 'k', onchange: () => this.setKind(i, +sel.value) },
      kinds.map((k) => h('option', { value: k, selected: k === cur }, t('wk' + (k < 0 ? 5 : k)))));
    const kids = [h('label.row', h('span', t('w_kind')), sel)];
    if (m && m.k !== K.ZOOM) {
      const bit = 1 << m.k;
      for (const [f, label, lo, hi, step, on] of FIELDS) {
        if (!(on & bit)) continue;
        // a shove blast reaches `spd` metres; only flying shots and blasts can pull (negative push)
        kids.push(this.num(p + f, f === 'spd' && m.k === K.CONE ? 'we_reach' : label, f === 'knock' && !(bit & (PROJ | CONE)) ? 0 : lo, hi, step));
      }
      const auto = h('input', { type: 'checkbox', checked: !!m.auto, 'data-k': p + 'auto', onchange: () => { m.auto = auto.checked ? 1 : 0; this.changed(); } });
      kids.push(h('label.row.chk', auto, h('span', t('w_auto'))));
      if (m.k === K.PROJ) {
        kids.push(this.lab('w_ps'), this.pick(p + 'ps', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((j) => t('ps' + j))), this.num(p + 'psz', 'w_psz', 0.1, 4, 0.05),
          this.lab('we_behave'), this.bits(p + 'flags', [1, 2, 4, 8, 16, 32, 64, 128].map((b) => [b, t('w_f' + b)])));
      }
      kids.push(this.lab('w_fx'), this.pick(p + 'fx', Array.from({ length: FXS }, (x, j) => t('we_fx' + j))),
        this.lab('w_sound'), this.pick(p + 'sw', [0, 1, 2, 3, 4].map((j) => t('we_sw' + j))),
        ...SOUND.map(([f, label, lo, hi, step]) => this.num(p + f, label, lo, hi, step)),
        h('button', { 'data-a': 'hear' + i, onclick: () => this.hear(i) }, '🔊 ' + t('w_hear')));
    }
    return this.sec(i ? 'w_sec' : 'w_pri', ...kids);
  }
  hear(i) {
    const snd = this.app.snd, m = this.d.modes[i];
    snd.unlock();
    if (m) snd.shot(m, null);
  }

  /** Rebuild the parameter panel from the current weapon (keeps scroll position and open sections). */
  build() {
    if (!this.panel) return;
    const app = this.app, ui = app.ui, w = this.w, L = app.set.weapons, top = this.panel.scrollTop;
    for (const e of this.panel.children) this.open_[e.dataset.s] = e.open;     // remember which sections are unfolded
    this.syncs = [];
    const bt = (label, fn, key, cls = '') => h('button' + cls, { 'data-a': key, onclick: () => { ui.click(); fn(); } }, t(label));
    const name = h('input', { type: 'text', maxLength: 20, value: w.name, 'data-k': 'name', oninput: () => { w.name = name.value; this.changed(); }, onchange: () => { name.value = w.name = this.d.name; } });
    const sw = h('span.sw'), code = h('textarea.we-code', { readOnly: true, rows: 3, 'data-k': 'code' });
    const paste = h('input', { type: 'text', placeholder: t('e_paste'), 'data-k': 'paste', maxLength: 400 });
    const file = h('input', { type: 'file', accept: '.ffweapon,.json,application/json', 'data-k': 'file', style: 'display:none', onchange: () => {
      const f = file.files[0];
      file.value = '';
      if (!f) return;
      if (f.size > 20000) return this.importText(null);
      f.text().then((s) => this.importText(s), () => this.importText(null));
    } });
    const base = h('select', { 'data-k': 'base', onchange: () => { if (base.value !== '') this.load(WEAPONS[+base.value]); } },
      h('option', { value: '' }, '…'), WEAPONS.map((d, i) => h('option', { value: i }, d.name)));
    this.syncs.push(() => {
      const d = this.d;
      sw.style.background = `hsl(${d.hue},72%,52%)`;
      code.value = weaponCode(d);
      this.stats();
    });
    this.panel.replaceChildren(
      this.sec('w_mine',
        h('div.chips', { 'data-k': 'mine' }, L.map((d, i) => h('button.chip' + (i === this.slot ? '.on' : ''), { onclick: () => { ui.click(); this.load(d, i); } }, d.name))),
        h('div.chips', bt('e_new', () => this.load({ ...WEAPONS[0], name: t('we_new') }), 'new', '.chip'), bt('e_save', () => this.save(), 'save2', '.chip'),
          bt('we_dup', () => this.duplicate(), 'dup', '.chip'), this.slot >= 0 ? bt('e_del', () => this.remove(), 'del', '.chip') : null)),
      this.sec('we_ideas',
        h('label.row', h('span', t('w_base')), base),
        h('div.chips', { 'data-k': 'recipes' }, RECIPES.map((r, i) => bt('we_rec' + i, () => this.recipe(i), 'rec' + i, '.chip')))),
      this.sec('w_look',
        h('label.row', h('span', t('w_name')), name),
        h('div.we-hue', this.num('hue', 'w_hue', 0, 359, 1), sw),
        this.lab('w_shape'), this.pick('body', Array.from({ length: BODIES }, (x, i) => t('we_body' + i))),
        this.num('size', 'w_sizeW', 0.5, 1.8, 0.05),
        this.lab('w_parts'), this.bits('parts', Array.from({ length: PARTS }, (x, i) => [1 << i, t('we_part' + i)])),
        this.bits('chr', [1, 2, 4].map((b) => [b, t('w_chr' + b)]))),
      this.sec('w_ammo', this.num('mag', 'w_mag', 1, 200, 1), this.num('res', 'w_res', 0, 999, 1), this.num('reload', 'w_reload', 0.2, 6, 0.1, ' s'), this.num('heat', 'w_heat', 0, 50, 0.5, ' %'), this.num('cool', 'w_cool', 5, 100, 1, ' %/s'), this.num('tog', 'w_tog', 0, 1, 1),
        this.num('am2', 'w_am2', 0, 9, 1), this.num('cd2', 'w_cd2', 0, 20, 0.5, ' s'), this.num('en', 'w_en', 0, 5, 0.05, ' %'), this.num('ocT', 'w_ocT', 0, 10, 0.5, ' s'), this.num('ocB', 'w_ocB', 0, 50, 1, ' %'),
        this.num('ocR', 'w_ocR', 0, 50, 1, ' %'), this.num('enK', 'w_enK', 0, 50, 1, ' %'), this.num('ocM', 'w_ocM', 0, 1, 1)),
      this.modeSec(0), this.modeSec(1),
      this.sec('e_code',
        code, h('div.chips', bt('e_copy', () => {
          const ok = () => ui.toast('copied'), sel = () => { code.focus(); code.select(); try { document.execCommand('copy'); ok(); } catch (e) { /* user copies by hand */ } };
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code.value).then(ok, sel); else sel();
        }, 'copy', '.chip')),
        h('div.rng', paste, bt('e_load', () => this.useCode(paste.value), 'usecode', '.chip')),
        h('div.chips', bt('e_export', () => this.exportFile(), 'export', '.chip'), bt('e_import', () => file.click(), 'import', '.chip'), file)));
    this.panel.scrollTop = top;
    for (const f of this.syncs) f();
  }

  /** Compact readout computed from the sanitized definition, with a notice when the budget cut the damage. */
  stats() {
    const d = this.d, m = d.modes[0], kids = [h('b', d.name), ' · '];
    const reach = m.k === K.CONE ? m.spd : m.k === K.PROJ ? m.spd * m.life * (m.grav ? 0.5 : 1) : m.spread < 1.5 ? 99 : m.spread < 5 ? 30 : 10;
    kids.push(`${t('we_dps')} `, h('b', { 'data-k': 'dps' }, fmt(Math.round(m.dmg * m.n * m.rate))),
      ` · ${t('we_clip')} `, h('b', fmt(Math.round(Math.floor(d.mag / m.cost) / m.rate * 10) / 10) + '\u00a0s'),
      ` · ${t('we_rng')} `, h('b', t('we_r' + (reach > 50 ? 2 : reach > 15 ? 1 : 0)) + (m.k === K.CONE ? ` (${fmt(m.spd)} m)` : '')));
    d.modes.forEach((sm, i) => {
      const want = this.w.modes[i];
      if (sm && want && sm.k !== K.ZOOM && sm.dmg < want.dmg) kids.push(h('span.we-warn', { 'data-k': 'budget' + i }, `⚠ ${t(i ? 'w_sec' : 'w_pri')}: ${t('we_budget', fmt(want.dmg), fmt(sm.dmg))}`));
    });
    this.statEl.replaceChildren(...kids);
  }

  // ---------------------------------------------------------------- live preview

  /** Called by the main loop instead of the game while the editor is open. */
  frame(dt) {
    const app = this.app, R = app.R, cv = R.canvas, d = this.d;
    if (app.ui.screen !== 'wepedit') return this.close();      // another screen took over
    this.time += dt;
    if (!this.drag) this.yaw += dt * 0.5;
    // Orbit camera, shifted sideways so the weapon sits in the middle of the free area next to the panel.
    const W = cv.clientWidth || 1, H = cv.clientHeight || 1, b = this.view.getBoundingClientRect();
    const aspect = cv.width / cv.height, fov = 0.6, tn = Math.tan(fov / 2), yaw = this.yaw, pitch = this.pitch;
    const fw = Math.max(0.1, b.width / W), fh = Math.max(0.1, b.height / H);
    const D = 0.66 * d.size / (tn * Math.min(aspect * fw, fh));                    // far enough for the whole weapon
    const hw = D * tn * aspect, hh = D * tn;
    const ox = ((b.left + b.width / 2) / W * 2 - 1) * hw, oy = (1 - (b.top + b.height / 2) / H * 2) * hh;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const f = [cy * cp, sp, sy * cp], r = [-sy, 0, cy], u = [-cy * sp, cp, -sy * sp];
    const P = (a, c, e) => [a * r[0] + c * u[0] + e * f[0], a * r[1] + c * u[1] + e * f[1], a * r[2] + c * u[2] + e * f[2]];
    const eye = P(-ox, -oy, -D);
    camera(cam, eye[0], eye[1] + 0.03 * d.size, eye[2], yaw, pitch, 0, fov, aspect, 0.05, 200);
    R.begin(ENV);
    R.sky(cam, ENV);
    R.solid(cam.vp);
    if (this.mesh) { trs(M0, -0.25 * d.size, 0, 0); R.draw(this.mesh, M0, null, 1); }
    if (this.ped) { trs(M0, 0, -0.27 * d.size, 0, 0, 0, 0, d.size); R.draw(this.ped, M0, null, 1); }
    if (this.pmesh) {                                          // the shot it fires, spinning in a corner
      const m = d.modes[0], q = P(-hw * fw * 0.62, hh * fh * 0.5, 0), s = Math.min(hw * fw, hh * fh) * 0.2 * Math.max(0.6, Math.min(1.7, Math.sqrt(m.psz / 0.4)));
      trs(M0, q[0], q[1], q[2], this.time * 1.6, 0.25, 0, s);
      R.draw(this.pmesh, M0, null, 1);
    }
  }
}
