// Input: keyboard + mouse (pointer lock, with a drag-to-look fallback where lock is unavailable,
// e.g. iPhone Safari), multitouch virtual controls with a customisable layout, and gamepads.
import { B } from '../shared/defs.js';
import { clamp } from '../shared/util.js';
import { t } from './i18n.js';

/** Default touch button layout: [x, y] as screen fractions (right-handed), size in px. */
const BTN = {
  fire: [0.84, 0.6, 92], jump: [0.93, 0.82, 66], alt: [0.73, 0.83, 58], reload: [0.94, 0.4, 50], next: [0.84, 0.33, 50], crouch: [0.72, 0.6, 46],
};
const BIT = { fire: B.FIRE, alt: B.ALT, jump: B.JUMP, reload: B.RELOAD };

export class Input {
  constructor(app) {
    this.app = app;
    this.keys = new Set();
    this.mb = 0;                       // mouse buttons bitmask
    this.touches = new Map();          // identifier -> {role, x, y, sx, sy}
    this.joy = [0, 0];
    this.crouch = false;
    this.wsel = 255;
    this.analogLook = false;
    this.isTouch = false;
    this.padPrev = [];
    this.showScores = false;
  }

  attach(canvas, layer) {
    this.canvas = canvas; this.layer = layer;
    const app = this.app, on = (el, ev, fn, o) => el.addEventListener(ev, fn, o);
    on(window, 'keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
      if (app.editorKey && app.editorKey(e)) { e.preventDefault(); return; }
      if (!app.playing()) return;
      this.keys.add(e.code);
      if (e.code === 'Tab' || e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      if (e.code.startsWith('Digit')) this.wsel = (+e.code[5] + 9) % 10;
      if (e.code === 'KeyQ') this.cycle(1);
      if (e.code === 'KeyI') { app.game.inspectT = 2.4; app.snd.play('inspect'); }
      if (e.code === 'F3') { app.set.diag = !app.set.diag; e.preventDefault(); }
      if (e.code === 'Escape' || e.code === 'KeyP') app.pause();
    });
    on(window, 'keyup', (e) => this.keys.delete(e.code));
    on(window, 'blur', () => { this.keys.clear(); this.mb = 0; });
    on(canvas, 'mousedown', (e) => {
      if (!app.playing() || this.isTouch) return;
      if (!this.locked() && canvas.requestPointerLock) { this.lock(); return; }
      this.mb |= 1 << e.button;
    });
    on(window, 'mouseup', (e) => { this.mb &= ~(1 << e.button); });
    on(canvas, 'contextmenu', (e) => e.preventDefault());
    on(window, 'mousemove', (e) => {
      if (!app.playing() || this.isTouch) return;
      // without pointer lock (unsupported browsers) the mouse looks while a button is held
      if (!this.locked() && !(canvas.requestPointerLock ? 0 : e.buttons)) return;
      const k = 0.0022 * app.set.sens;
      this.analogLook = false;
      app.game.look(clamp(e.movementX, -300, 300) * k, clamp(e.movementY, -300, 300) * k * (app.set.invertY ? -1 : 1));
    });
    on(canvas, 'wheel', (e) => { if (app.playing()) { this.cycle(e.deltaY > 0 ? 1 : -1); e.preventDefault(); } }, { passive: false });
    on(document, 'pointerlockchange', () => { if (!this.locked() && app.playing() && !this.isTouch && !app.noAutoPause) app.pause(); });
    // touch
    const tstart = (e) => {
      this.setTouch(true);
      app.snd.unlock();
      if (!app.playing() && !app.touchEdit) return;
      e.preventDefault();
      for (const tc of e.changedTouches) {
        const el = document.elementFromPoint(tc.clientX, tc.clientY), role = el && el.dataset ? el.dataset.b : null;
        const T = { role: role || '', x: tc.clientX, y: tc.clientY, sx: tc.clientX, sy: tc.clientY, el };
        if (app.touchEdit) { if (role) { T.role = 'drag'; T.name = role; this.touches.set(tc.identifier, T); } continue; }
        if (!role) {
          const left = tc.clientX < innerWidth * 0.45;
          T.role = left !== app.set.touch.lefty ? 'move' : 'look';
          if (T.role === 'move' && [...this.touches.values()].some((o) => o.role === 'move')) T.role = 'look';
          if (T.role === 'move') this.showStick(T);
        } else if (role === 'next') this.cycle(1);
        else if (role === 'crouch') { this.crouch = !this.crouch; el.classList.toggle('on', this.crouch); }
        else if (role === 'pause') app.pause();
        else if (role === 'score') this.showScores = true;
        if (el && role) el.classList.add('dn');
        this.touches.set(tc.identifier, T);
      }
    };
    const tmove = (e) => {
      if (!this.touches.size) return;
      e.preventDefault();
      for (const tc of e.changedTouches) {
        const T = this.touches.get(tc.identifier);
        if (!T) continue;
        const dx = tc.clientX - T.x, dy = tc.clientY - T.y;
        T.x = tc.clientX; T.y = tc.clientY;
        if (T.role === 'drag') {
          const lefty = app.set.touch.lefty, fx = clamp(T.x / innerWidth, 0.04, 0.96);
          app.set.touch.pos[T.name] = [lefty ? 1 - fx : fx, clamp(T.y / innerHeight, 0.06, 0.94)];
          this.layout();
        } else if (T.role === 'move') {
          const r = 56 * app.set.touch.size;
          let jx = (T.x - T.sx) / r, jy = (T.y - T.sy) / r;
          const l = Math.hypot(jx, jy);
          if (l > 1) { jx /= l; jy /= l; T.sx = T.x - jx * r; T.sy = T.y - jy * r; }   // the stick follows the thumb
          this.joy[0] = jx; this.joy[1] = jy;
          this.showStick(T);
        } else if (T.role === 'look' || T.role === 'fire' || T.role === 'alt') {
          // the fire thumb keeps aiming: essential on phones, where there is no third hand
          const k = 0.0052 * app.set.sens;
          this.analogLook = true;
          app.game.look(dx * k, dy * k * (app.set.invertY ? -1 : 1));
        }
      }
    };
    const tend = (e) => {
      for (const tc of e.changedTouches) {
        const T = this.touches.get(tc.identifier);
        if (!T) continue;
        this.touches.delete(tc.identifier);
        if (T.role === 'move') { this.joy[0] = this.joy[1] = 0; this.stick.style.display = 'none'; }
        if (T.role === 'score') this.showScores = false;
        if (T.role === 'drag') app.saveSet();
        if (T.el && T.el.classList) T.el.classList.remove('dn');
      }
    };
    on(layer, 'touchstart', tstart, { passive: false });
    on(layer, 'touchmove', tmove, { passive: false });
    on(layer, 'touchend', tend); on(layer, 'touchcancel', tend);
    on(canvas, 'touchstart', tstart, { passive: false });
    on(canvas, 'touchmove', tmove, { passive: false });
    on(canvas, 'touchend', tend); on(canvas, 'touchcancel', tend);
    on(window, 'gamepadconnected', () => { this.pad = true; });
    // build the touch controls
    this.btn = {};
    for (const name in BTN) {
      const d = document.createElement('div');
      d.className = 'tb'; d.dataset.b = name; d.textContent = t('b_' + name);
      layer.appendChild(d);
      this.btn[name] = d;
    }
    const stick = (this.stick = document.createElement('div'));
    stick.className = 'stick'; stick.innerHTML = '<i></i>';
    layer.appendChild(stick);
    this.layout();
  }

  setTouch(on) {
    if (this.isTouch === on) return;
    this.isTouch = on;
    document.body.classList.toggle('touch', on);
    if (on && document.pointerLockElement) document.exitPointerLock();
  }
  /** Position the touch buttons from settings (fractions of the screen, mirrored for left-handed play). */
  layout() {
    const s = this.app.set.touch;
    for (const name in BTN) {
      const d = this.btn[name], p = s.pos[name] || BTN[name], size = BTN[name][2] * s.size;
      d.style.width = d.style.height = size + 'px';
      d.style.lineHeight = size + 'px';
      d.style.fontSize = Math.round(size * (d.textContent.length > 2 ? 0.2 : 0.4)) + 'px';
      d.style.left = `calc(${(s.lefty ? 1 - p[0] : p[0]) * 100}% - ${size / 2}px)`;
      d.style.top = `calc(${p[1] * 100}% - ${size / 2}px)`;
      d.textContent = t('b_' + name);
      // Easy Fun hides the button a beginner does not need; the special-fire button always stays (charged shots need it)
      d.style.display = this.app.set.preset === 0 && name === 'crouch' && !this.app.touchEdit ? 'none' : '';
    }
  }
  showStick(T) {
    const s = this.stick, r = 56 * this.app.set.touch.size;
    s.style.display = 'block';
    s.style.width = s.style.height = r * 2 + 'px';
    s.style.left = T.sx - r + 'px'; s.style.top = T.sy - r + 'px';
    s.firstChild.style.transform = `translate(${T.x - T.sx}px,${T.y - T.sy}px)`;
  }

  locked() { return document.pointerLockElement === this.canvas; }
  lock() {
    if (this.isTouch || !this.canvas.requestPointerLock) return;
    try { const p = this.canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* needs a user gesture; the next click retries */ }
  }
  unlock() { if (document.pointerLockElement) document.exitPointerLock(); }

  /** Switch to the next/previous weapon the player owns. */
  cycle(dir) {
    const g = this.app.game, me = g.me;
    if (!g.active || !me) return;
    const n = g.defs.length;
    for (let k = 1; k <= n; k++) {
      const i = (me.wi + dir * k + n * 4) % n;
      if ((me.own >>> i) & 1) { this.wsel = i; return; }
    }
  }

  /** Gather this tick's movement and buttons from every device. */
  sample() {
    const K = this.keys, app = this.app, has = (...c) => c.some((k) => K.has(k));
    let f = (has('KeyW', 'ArrowUp') ? 1 : 0) - (has('KeyS', 'ArrowDown') ? 1 : 0);
    let s = (has('KeyD', 'ArrowRight') ? 1 : 0) - (has('KeyA', 'ArrowLeft') ? 1 : 0);
    let b = (this.mb & 1 ? B.FIRE : 0) | (this.mb & 4 ? B.ALT : 0) | (has('Space') ? B.JUMP : 0) | (has('ShiftLeft', 'ShiftRight') ? B.SPRINT : 0)
      | (has('KeyC', 'ControlLeft') ? B.CROUCH : 0) | (has('KeyR') ? B.RELOAD : 0) | (has('KeyF', 'KeyE') ? B.ALT : 0);
    this.showScores = this.showScores && this.isTouch || has('Tab');
    if (this.touches.size || this.isTouch) {
      for (const T of this.touches.values()) if (BIT[T.role]) b |= BIT[T.role];
      f -= this.joy[1]; s += this.joy[0];
      if (Math.hypot(this.joy[0], this.joy[1]) > 0.92) b |= B.SPRINT;
      if (this.crouch) b |= B.CROUCH;
    }
    if (this.pad && navigator.getGamepads) {
      for (const gp of navigator.getGamepads()) {
        if (!gp || !gp.connected || gp.axes.length < 4) continue;
        const dz = (v) => (Math.abs(v) < 0.16 ? 0 : (v - Math.sign(v) * 0.16) / 0.84), bt = (i) => gp.buttons[i] && gp.buttons[i].pressed;
        const edge = (i) => { const d = bt(i), was = this.padPrev[i]; this.padPrev[i] = d; return d && !was; };
        f -= dz(gp.axes[1]); s += dz(gp.axes[0]);
        const lx = dz(gp.axes[2]), ly = dz(gp.axes[3]);
        if (lx || ly) { this.analogLook = true; const k = 0.055 * app.set.sens; app.game.look(lx * Math.abs(lx) * k, ly * Math.abs(ly) * k * 0.7 * (app.set.invertY ? -1 : 1)); }
        if (bt(7)) b |= B.FIRE; if (bt(6)) b |= B.ALT; if (bt(0)) b |= B.JUMP; if (bt(2)) b |= B.RELOAD; if (bt(1)) b |= B.CROUCH; if (bt(10)) b |= B.SPRINT;
        if (edge(5)) this.cycle(1); if (edge(4)) this.cycle(-1); if (edge(9)) app.pause();
        if (bt(8)) this.showScores = true;
        break;
      }
    }
    const w = this.wsel;
    this.wsel = 255;
    return { f: Math.round(clamp(f, -1, 1) * 127), s: Math.round(clamp(s, -1, 1) * 127), b, w };
  }
}
