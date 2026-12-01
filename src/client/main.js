// Entry point: creates the renderer, audio, input, HUD and menus and runs the frame loop
// (with dynamic resolution and an optional 30 fps battery saver).
import { M } from '../shared/defs.js';
import { rangeMap, sanitizeMap } from '../shared/maps.js';
import { WEAPONS } from '../shared/weapons.js';
import { createGL } from './gl.js';
import { Sound } from './audio.js';
import { Input } from './input.js';
import { Hud } from './hud.js';
import { Game } from './game.js';
import { Net } from './net.js';
import { UI, h } from './ui.js';
import { t, setLang, loadSettings, saveSettings } from './i18n.js';
import { Tutorial } from './tutorial.js';
import { MapEditor } from './mapedit.js';
import { WeaponEditor } from './wepedit.js';

const $ = (id) => document.getElementById(id);
const app = {
  set: loadSettings(),
  paused: false, resScale: 1, touchEdit: false, editorReturn: null, editorKey: null, editor: null,
  buildSize: +(document.querySelector('meta[name=ff-size]') || {}).content || 0,   // stamped by tools/build.mjs
  saveSet() { saveSettings(app.set); },
  playing() { return app.game.active && !app.ui.screen && !app.paused; },
  pause() {
    if (!app.game.active || app.ui.screen) return;
    app.paused = true;
    app.ui.pause();
  },
  resume() {
    app.paused = false;
    app.ui.show('');
    app.input.lock();
  },
  quitGame() { app.game.stop(); app.paused = false; app.tutorial = null; app.game.hint = null; app.game.marker = null; app.editorReturn = null; },
  startLocal(cfg, o) {
    app.tutorial = null; app.game.hint = null; app.game.marker = null;
    app.snd.unlock();
    app.game.startLocal(cfg, o);
    app.resume();
  },
  /** Training / weapon test range: all weapons, endless ammo, harmless wandering robots. */
  startRange(weapons, back) {
    app.startLocal({ map: sanitizeMap(rangeMap()), mode: M.SAND, mods: 0, bots: 5, skill: 1, training: 1, time: 0, seed: 5, weapons: weapons || [...WEAPONS, ...app.set.weapons.slice(0, 12)] }, { team: 1 });
    app.editorReturn = back || null;
  },
  startTutorial() {
    app.startLocal({ map: sanitizeMap(rangeMap()), mode: M.SAND, mods: 0, bots: 4, skill: 0, training: 2, time: 0, seed: 9, weapons: [] }, { team: 1 });
    app.tutorial = new Tutorial(app);
  },
  openMapEditor() { app.mapEd.open(); },
  openWeaponEditor() { app.wepEd.open(); },
  /** Let the player drag the touch buttons around. */
  editTouch() {
    app.touchEdit = true;
    app.input.setTouch(true); app.input.layout();
    app.ui.show('tedit', h('div.endbar', h('span', t('tedit_hint')), h('button.big', { onclick: () => { app.touchEdit = false; app.saveSet(); app.input.layout(); app.ui.settings(); } }, t('done'))));
  },
};
window.FF = app;      // handy for debugging and used by the end-to-end tests

function boot() {
  const cv = $('c'), set = app.set;
  setLang(set.lang);
  app.R = createGL(cv);
  if (!app.R) { $('ui').className = 'on'; $('ui').append(h('div.panel', h('h2', 'WebGL is not available on this device.'))); return; }
  app.snd = new Sound(); app.snd.vol = set.vol;
  app.game = new Game(app);
  app.input = new Input(app);
  app.hud = new Hud($('h'), app);
  app.net = new Net(app);
  app.ui = new UI(app, $('ui'));
  app.mapEd = new MapEditor(app);
  app.wepEd = new WeaponEditor(app);
  app.input.attach(cv, $('t'));
  app.onEnd = () => { if (app.tutorial) return; if (app.game.local) setTimeout(() => { if (app.game.result) { app.input.unlock(); app.ui.end(null); } }, 1200); };
  // any first gesture unlocks audio (required on iOS Safari and Chrome)
  for (const ev of ['pointerdown', 'keydown', 'touchend']) window.addEventListener(ev, () => app.snd.unlock(), { passive: true });
  if ('ontouchstart' in window && matchMedia('(pointer:coarse)').matches) app.input.setTouch(true);
  document.addEventListener('visibilitychange', () => { if (document.hidden && app.game.active && app.game.local) app.pause(); });
  window.addEventListener('gesturestart', (e) => e.preventDefault());       // no pinch-zoom of the page on iOS
  setInterval(() => app.net.ping(), 1000);
  app.ui.main();
  // invite links: #CODE opens the join screen (also when the link is followed on an already open page)
  const invite = () => { if (/^#[A-Za-z2-9]{5}$/.test(location.hash) && set.preset >= 0 && !app.game.active) app.ui.friends(); };
  window.addEventListener('hashchange', invite);
  invite();

  let last = performance.now(), slow = 0, fast = 0, skip = false;
  const frame = (now) => {
    requestAnimationFrame(frame);
    if (app.manual || (set.power && (skip = !skip))) return;               // battery saver: every other frame
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    tick(dt);
  };
  const tick = (dt) => {
    // dynamic resolution: drop quickly when frames run long, creep back up when there is headroom
    const target = set.power ? 36 : 19;
    if (set.dynRes && app.game.active) {
      if (dt * 1000 > target) { fast = 0; if (++slow > 20) { slow = 0; app.resScale = Math.max(0.5, app.resScale - 0.1); } }
      else { slow = Math.max(0, slow - 1); if (++fast > 240) { fast = 0; app.resScale = Math.min(1, app.resScale + 0.05); } }
    } else app.resScale = 1;
    const dpr = Math.min([1, 1.5, 2][set.gfx], window.devicePixelRatio || 1) * app.resScale;
    const w = Math.max(64, Math.round(cv.clientWidth * dpr)), hh = Math.max(64, Math.round(cv.clientHeight * dpr));
    if (cv.width !== w || cv.height !== hh) { cv.width = w; cv.height = hh; }
    if (app.editor) { app.editor.frame(dt); app.hud.g.clearRect(0, 0, app.hud.cv.width, app.hud.cv.height); return; }
    app.game.frame(dt);
    if (app.tutorial) app.tutorial.update(dt);
    app.hud.draw(app.game, dt);
  };
  /** Test hook: advance n frames of 1/60 s synchronously (used by the end-to-end tests). */
  app.step = (n = 1) => { app.manual = true; for (let i = 0; i < n; i++) tick(1 / 60); };
  requestAnimationFrame(frame);
}
boot();
