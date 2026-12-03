// Menus (plain DOM, no framework): main menu, first-run choice, match setup, online lobby,
// settings, about, pause and end-of-match screens.
import { M, MOD, sanitizeMods } from '../shared/defs.js';
import { cleanName } from '../shared/util.js';
import { MAP_NAMES, builtinMap, generateArena, mapCode } from '../shared/maps.js';
import { checkMap } from '../shared/nav.js';
import { WEAPONS, weaponCode } from '../shared/weapons.js';
import { t, setLang, lang, applyPreset } from './i18n.js';

/** Tiny hyperscript: h('div.cls', {onclick}, child, 'text') */
export function h(sel, a, ...kids) {
  const [tag, ...cls] = sel.split('.'), e = document.createElement(tag || 'div');
  if (cls.length) e.className = cls.join(' ');
  if (a && (typeof a !== 'object' || a.nodeType || Array.isArray(a))) { kids.unshift(a); a = null; }
  for (const k in a) { if (k.startsWith('on')) e[k] = a[k]; else if (k in e && k !== 'list') e[k] = a[k]; else e.setAttribute(k, a[k]); }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : String(c));
  return e;
}

export class UI {
  constructor(app, root) {
    this.app = app; this.root = root; this.screen = '';
    this.toastEl = h('div.toast'); document.body.append(this.toastEl);
  }
  get set() { return this.app.set; }
  click() { this.app.snd.unlock(); this.app.snd.play('ui'); }

  /** Replace the menu contents. name '' hides the menus (gameplay). */
  show(name, ...kids) {
    this.screen = name;
    this.root.replaceChildren(...kids.flat().filter(Boolean));
    this.root.className = name ? 'on ' + name : '';
    document.body.classList.toggle('menu', !!name);
    if (name) this.app.input.unlock();
  }
  btn(label, fn, cls = '') { return h('button' + (cls ? '.' + cls : ''), { onclick: () => { this.click(); fn(); } }, t(label)); }
  panel(title, ...kids) { return h('div.panel', h('h2', t(title)), ...kids, this.btn('back', () => this.back(), 'ghost')); }
  back() { this.app.snd.play('back'); if (this.app.game.active && this.app.paused) this.pause(); else this.main(); }
  toast(key, ms = 2200) { const e = this.toastEl; e.textContent = t(key); e.classList.add('on'); clearTimeout(this.tt); this.tt = setTimeout(() => e.classList.remove('on'), ms); }

  // ---- form controls bound to an object property
  row(label, ctl) { return h('label.row', h('span', t(label)), ctl); }
  range(o, k, min, max, step, label, fn) {
    const out = h('b', String(o[k]));
    const i = h('input', { type: 'range', min, max, step, value: o[k], oninput: () => { o[k] = +i.value; out.textContent = i.value; this.app.saveSet(); if (fn) fn(); } });
    return this.row(label, h('span.rng', i, out));
  }
  check(o, k, label, fn) {
    const i = h('input', { type: 'checkbox', checked: !!o[k], onchange: () => { o[k] = i.checked; this.app.saveSet(); this.click(); if (fn) fn(); } });
    return h('label.row.chk', i, h('span', t(label)));
  }
  select(o, k, opts, label, fn) {
    const s = h('select', { onchange: () => { o[k] = isNaN(+s.value) ? s.value : +s.value; this.app.saveSet(); this.click(); if (fn) fn(); } },
      opts.map(([v, l]) => h('option', { value: v, selected: String(o[k]) === String(v) }, t(l))));
    return this.row(label, s);
  }

  // ---------------------------------------------------------------- main + first run

  main() {
    const app = this.app;
    if (app.game.active) app.quitGame();
    app.snd.music(-1);
    if (this.set.preset < 0) return this.first();
    const item = (k, fn, cls) => this.btn(k, fn, cls);
    this.show('main',
      h('div.logo', h('div.disk', h('i'), h('b')), h('h1', 'FLOPPY', h('span', 'FRAG')), h('p', t('tagline'))),
      h('div.menu',
        item('quick', () => this.quick(), 'big'), item('friends', () => this.friends()), item('bots', () => this.botsSetup()), item('training', () => this.training()),
        item('mapedit', () => app.openMapEditor()), item('wepedit', () => app.openWeaponEditor()), item('settings', () => this.settings()), item('about', () => this.about())),
      h('div.foot', h('button.ghost', { onclick: () => { this.set.lang = lang() === 'it' ? 'en' : 'it'; setLang(this.set.lang); app.saveSet(); app.input.layout(); this.main(); } }, lang() === 'it' ? 'English' : 'Italiano'),
        h('span', `${app.buildSize.toLocaleString()} ${t('bytes')} · ${(app.buildSize / 14745.6).toFixed(1)}% ${t('about_of')}`)));
  }

  first() {
    const set = this.set;
    const name = h('input', { type: 'text', maxLength: 16, value: set.name, placeholder: 'Player' });
    const card = (i, k) => h('button.card', { onclick: () => {
      this.click();
      applyPreset(set, i); set.name = cleanName(name.value) || 'Player' + ((Math.random() * 90 + 10) | 0);
      this.app.saveSet(); this.app.input.layout();
      this.show('first', h('div.panel', h('h2', t('tut_q')), h('div.cols', this.btn('yes', () => this.app.startTutorial(), 'big'), this.btn('no', () => { set.tut = true; this.app.saveSet(); this.main(); }))));
    } }, h('b', ['🙂', '🎯', '🔥'][i] + ' ' + t(k)), h('small', t(k + '_d')));
    this.show('first', h('div.panel', h('h2', t('welcome')), this.row('yourname', name), h('div.cards', card(0, 'p_easy'), card(1, 'p_classic'), card(2, 'p_hard'))));
  }

  // ---------------------------------------------------------------- match setup (offline and lobby host)

  /** Controls for a match configuration object c; onChange(key) is called after each edit. */
  setup(c, onChange, online) {
    const maps = MAP_NAMES.map((n, i) => [i, n]);
    maps.push([-1, 'random'], [-2, 'generated']);
    this.set.maps.forEach((m, i) => maps.push([100 + i, '★ ' + m.name]));
    const ch = (k) => () => onChange && onChange(k);
    const modeHelp = h('small.help', t('mode' + c.mode + 'd'));
    const mods = h('div.chips', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => {
      const b = h('button.chip' + (c.mods & (1 << i) ? '.on' : ''), { onclick: () => {
        this.click();
        c.mods = sanitizeMods(c.mods ^ (1 << i));
        [...mods.children].forEach((e, j) => e.classList.toggle('on', !!(c.mods & (1 << j))));
        this.app.saveSet(); ch('mods')();
      } }, t('mod' + i));
      return b;
    }));
    return h('div.setup',
      this.select(c, 'map', maps, 'map', ch('map')),
      this.select(c, 'mode', [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i, 'mode' + i]), 'mode', () => { modeHelp.textContent = t('mode' + c.mode + 'd'); ch('mode')(); }), modeHelp,
      this.range(c, 'bots', 0, online ? 15 : 11, 1, online ? 'players' : 'botsN', ch('bots')),
      this.select(c, 'skill', [0, 1, 2, 3, 4].map((i) => [i, 'sk' + i]), 'skill', ch('skill')),
      this.check(c, 'adaptive', 'adaptive', ch('adaptive')),
      this.range(c, 'time', 2, 15, 1, 'time', ch('time')),
      h('div.row', h('span', t('mods'))), mods);
  }
  /** Resolve the map choice of a setup object into an actual map. */
  pickMap(c) {
    if (c.map >= 100 && this.set.maps[c.map - 100]) return this.set.maps[c.map - 100];
    if (c.map === -2) { for (let s = (Math.random() * 1e9) | 0, i = 0; i < 20; i++) { const m = generateArena(s + i); if (checkMap(m).ok) return m; } }
    return builtinMap(c.map < 0 || c.map > 5 ? (Math.random() * 6) | 0 : c.map);
  }
  localCfg(c) {
    const sand = c.mode === M.SAND;
    return {
      map: this.pickMap(c), mode: c.mode, mods: c.mods, bots: c.mode === M.SURV ? 0 : c.bots + 1, skill: c.skill, adaptive: c.adaptive, maxAssist: 2,
      time: c.mode === M.SURV || sand ? 0 : c.time * 60, seed: (Math.random() * 1e9) | 0, weapons: sand ? [...WEAPONS, ...this.set.weapons.slice(0, 12)] : [],
    };
  }
  botsSetup() {
    const c = this.set.last;
    this.show('setup', this.panel('bots', this.setup(c), this.btn('play', () => this.app.startLocal(this.localCfg(c)), 'big')));
  }
  quick() {
    // one click and you are playing: online if a server is reachable, otherwise against bots right here
    const app = this.app, c = this.set.last;
    const offline = () => app.startLocal(this.localCfg({ ...c, map: -1, mode: 0, mods: 0, bots: 5, time: 5 }));
    if (!app.net.url()) return offline();
    this.show('wait', h('div.panel', h('h2', t('connecting'))));
    let done = false;
    const to = setTimeout(() => { if (!done) { done = true; app.net.close(); offline(); } }, 2500);
    app.net.connect().then(() => { if (done) return; done = true; clearTimeout(to); app.net.op('assist', { a: this.set.assist }); app.net.op('quick', { assist: this.set.assist }); })
      .catch(() => { if (done) return; done = true; clearTimeout(to); app.net.want = false; offline(); });
  }
  training() {
    const app = this.app;
    this.show('setup', this.panel('training',
      this.btn('tut_q', () => app.startTutorial(), 'big'),
      this.btn('w_range', () => app.startRange()),
      h('small.help', t('keys')), h('small.help', t('mode7d'))));
  }

  // ---------------------------------------------------------------- online

  friends(err) {
    const app = this.app, set = this.set, net = app.net;
    const hash = location.hash.slice(1).toUpperCase();
    const code = h('input', { type: 'text', maxLength: 5, placeholder: 'ABCDE', value: /^[A-Z2-9]{5}$/.test(hash) ? hash : '', style: 'text-transform:uppercase' });
    const srv = h('input', { type: 'text', value: set.server, placeholder: location.protocol.startsWith('http') ? location.host : 'example.com:8080' });
    const go = (fn) => {
      set.server = srv.value.trim(); app.saveSet();
      this.show('wait', h('div.panel', h('h2', t('connecting'))));
      net.connect().then(() => { net.op('assist', { a: set.assist }); fn(); }).catch(() => { net.want = false; this.friends('noserver'); });
    };
    this.show('friends', this.panel('friends',
      err && h('p.err', t(err)),
      this.row('code', h('span.rng', code, this.btn('join', () => go(() => net.op('join', { code: code.value.trim().toUpperCase() }))))),
      h('div.cols', this.btn('create_priv', () => go(() => net.op('create', { pub: false })), 'big'), this.btn('create_pub', () => go(() => net.op('create', { pub: true })))),
      this.row('server', srv),
      !location.protocol.startsWith('http') && h('small.help', t('offline_hint'))));
  }
  onNetErr(j) {
    const k = 'e_' + j.e;
    if (j.e === 'closed' || j.e === 'kicked' || j.e === 'version') { if (this.app.game.active && !this.app.game.local) this.app.quitGame(); this.friends(k); }
    else if (t(k) !== k) this.toast(k, 3500);
  }

  /** Called for every lobby state from the server. */
  onLobby(L) {
    const app = this.app;
    if (!L) { if (this.screen === 'lobby' || (app.game.active && !app.game.local)) { app.quitGame(); this.friends(); } return; }
    if (L.state === 'game') { if (this.screen === 'lobby' || this.screen === 'wait' || this.screen === 'end') { this.show(''); app.resume(); } return; }
    if (L.state === 'end' && app.game.active) return this.end(L);
    if (app.game.active && !app.game.local && L.state === 'lobby') app.quitGame();
    this.lobby(L);
  }
  lobby(L) {
    const net = this.app.net, host = L.host === L.you, c = L.cfg, me = L.players.find((p) => p.id === L.you) || {};
    const link = location.origin + location.pathname + '#' + L.code;
    const s = this.ls && this.lsCode === L.code ? this.ls : (this.ls = { map: c.custom ? 100 : c.map, mode: c.mode, bots: c.bots, skill: c.skill, adaptive: c.adaptive, time: Math.round((c.time || 300) / 60), mods: c.mods, maxAssist: c.maxAssist, pub: L.pub });
    this.lsCode = L.code;
    const push = (k) => {
      if (k === 'map') {
        if (s.map >= 100 && this.set.maps[s.map - 100]) net.op('set', { mapCode: mapCode(this.set.maps[s.map - 100]) });
        else if (s.map === -2) net.op('set', { mapCode: mapCode(this.pickMap(s)) });
        else net.op('set', { map: s.map < 0 ? (Math.random() * 6) | 0 : s.map });
      } else if (k === 'time') net.op('set', { time: s.time * 60 });
      else net.op('set', { [k]: s[k] });
    };
    const list = h('div.plist', L.players.map((p) => h('div.pl' + (p.on ? '' : '.off'),
      h('span', (p.team === 1 ? '▲ ' : p.team === 2 ? '● ' : '') + p.name + (p.id === L.host ? ' ♛' : '')),
      h('span', p.ready || p.id === L.host ? '✔' : '…'),
      host && p.id !== L.you ? h('button.ghost', { onclick: () => net.op('kick', { id: p.id }) }, t('kick')) : null)));
    const myWeps = this.set.weapons.slice(0, 12);
    this.show('lobby', h('div.panel.wide',
      h('h2', `${t('room')} ${L.code}`, h('small', ' · ' + t(L.pub ? 'public' : 'private'))),
      h('div.cols',
        h('div',
          h('button', { onclick: () => { (navigator.clipboard ? navigator.clipboard.writeText(link) : Promise.reject()).then(() => this.toast('copied'), () => prompt('', link)); } }, t('invite')),
          h('h3', `${t('players')} (${L.players.length})`), list,
          this.select(me, 'team', [[0, 't0'], [1, 't1'], [2, 't2']], 'team', () => net.op('team', { t: me.team })),
          h('small.help', `${c.mapName} · ${t('mode' + c.mode)}${c.weapons.length ? ' · +' + c.weapons.join(', ') : ''}`)),
        host ? h('div',
          this.setup(s, push, true),
          this.select(s, 'maxAssist', [[0, 'a0'], [1, 'a1'], [2, 'a2']], 'assistmax', () => push('maxAssist')),
          this.check(s, 'pub', 'public', () => push('pub')),
          myWeps.length ? h('button.ghost', { onclick: () => { net.op('set', { weapons: c.weapons.length ? [] : myWeps.map(weaponCode) }); } }, t('addw') + (c.weapons.length ? ' ✔' : '')) : null)
          : h('div', h('p', t('wait_host')), h('small.help', t('mode' + c.mode + 'd')), h('small.help', `${t('assistmax')}: ${t('a' + c.maxAssist)}`))),
      h('div.cols',
        host ? this.btn('start', () => net.op('start', { force: true }), 'big') : this.btn(me.ready ? 'notready' : 'ready', () => net.op('ready', { r: !me.ready }), 'big'),
        this.btn('leave', () => { net.op('leave'); net.close(); this.main(); }, 'ghost'))));
  }

  // ---------------------------------------------------------------- pause / end

  pause() {
    const app = this.app, g = app.game;
    this.show('pause', h('div.panel', h('h2', t('paused')),
      this.btn('resume', () => app.resume(), 'big'), this.btn('settings', () => this.settings()),
      app.editorReturn ? this.btn('back', () => app.editorReturn()) : null,
      this.btn(g.local ? 'quit' : 'leave', () => { if (!g.local) { app.net.op('leave'); app.net.close(); } app.quitGame(); this.main(); }, 'ghost')));
  }
  /** End of match overlay; the scoreboard itself is drawn by the HUD underneath. */
  end(L) {
    const app = this.app, g = app.game;
    if (!L) {                                         // offline
      this.show('end', h('div.endbar', this.btn('rematch', () => app.startLocal({ ...g.cfg, seed: (Math.random() * 1e9) | 0, weapons: g.cfg.weapons }), 'big'),
        app.editorReturn ? this.btn('back', () => app.editorReturn()) : null, this.btn('quit', () => { app.quitGame(); this.main(); }, 'ghost')));
      return;
    }
    const host = L.host === L.you, net = app.net;
    this.show('end', h('div.endbar',
      h('span', `${t('next_in')} ${L.next}s`),
      h('div.chips', MAP_NAMES.map((n, i) => h('button.chip', { onclick: () => { this.click(); net.op('vote', { map: i }); } }, `${n}${L.votes[i] ? ' ×' + L.votes[i] : ''}`))),
      host ? this.btn('rematch', () => net.op('rematch'), 'big') : null,
      this.btn('leave', () => { net.op('leave'); net.close(); app.quitGame(); this.main(); }, 'ghost')));
  }

  // ---------------------------------------------------------------- settings / about

  settings() {
    const app = this.app, set = this.set, snd = app.snd, vol = () => { snd.vol = set.vol; snd.applyVol(); };
    const lay = () => app.input.layout();
    const fs = document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen;
    const sec = (title, ...kids) => h('details', { open: title === 's_play' }, h('summary', t(title)), ...kids);
    this.show('settings', this.panel('settings',
      sec('s_play',
        this.select(set, 'preset', [[0, 'p_easy'], [1, 'p_classic'], [2, 'p_hard']], 's_play', () => { applyPreset(set, set.preset); app.saveSet(); lay(); this.settings(); }),
        this.select(set, 'assist', [[0, 'a0'], [1, 'a1'], [2, 'a2']], 'assist'),
        this.check(set, 'autofire', 'autofire'), this.check(set, 'autoSprint', 'autosprint'), this.check(set, 'autoSwitch', 'autoswitch'),
        this.row('yourname', h('input', { type: 'text', maxLength: 16, value: set.name, onchange: (e) => { set.name = cleanName(e.target.value) || set.name; app.saveSet(); } }))),
      sec('s_ctrl',
        this.range(set, 'sens', 0.2, 3, 0.1, 'sens'), this.check(set, 'invertY', 'inverty'),
        this.check(set.touch, 'lefty', 'lefty', lay), this.range(set.touch, 'size', 0.7, 1.6, 0.1, 'tsize', lay),
        h('div.cols', this.btn('tedit', () => app.editTouch()), this.btn('treset', () => { set.touch.pos = {}; app.saveSet(); lay(); })),
        h('small.help', t('keys'))),
      sec('s_see',
        this.range(set, 'fov', 60, 120, 5, 'fov'), this.range(set, 'shake', 0, 1, 0.25, 'shake'), this.check(set, 'flash', 'flash'), this.check(set, 'motion', 'motion'), this.check(set, 'traj', 'traj'),
        this.select(set, 'colorblind', [[0, 'cb0'], [1, 'cb1'], [2, 'cb2']], 'colorblind'), this.range(set, 'uiScale', 0.8, 1.6, 0.1, 'uiscale'),
        this.select(set.cross, 'shape', [[0, '✛'], [1, '•'], [2, '◯'], [3, '⊥']], 'cross'), this.range(set.cross, 'size', 0.6, 2, 0.1, 'cr_size'),
        this.row('cr_col', h('input', { type: 'color', value: set.cross.col, oninput: (e) => { set.cross.col = e.target.value; app.saveSet(); } }))),
      sec('s_hear',
        this.range(set.vol, 'master', 0, 1, 0.05, 'v_master', vol), this.range(set.vol, 'sfx', 0, 1, 0.05, 'v_sfx', vol), this.range(set.vol, 'music', 0, 1, 0.05, 'v_music', vol),
        this.check(set, 'sndVis', 'sndvis'), this.select(set, 'quips', [[0, 'q0'], [1, 'q1'], [2, 'q2']], 'quips')),
      sec('s_gfx',
        this.select(set, 'gfx', [[0, 'g0'], [1, 'g1'], [2, 'g2']], 'gfx'), this.check(set, 'dynRes', 'dynres'), this.check(set, 'power', 'power'), this.check(set, 'diag', 'diag'),
        fs ? this.btn('fullscreen', () => { const d = document; if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d); else { const p = fs.call(d.documentElement); if (p && p.catch) p.catch(() => {}); } })
          : h('small.help', t('ios_hint'))),
      sec('s_lang', this.select(set, 'lang', [['en', 'English'], ['it', 'Italiano']], 's_lang', () => { setLang(set.lang); lay(); this.settings(); }))));
  }

  about() {
    const n = this.app.buildSize, pct = n / 1474560 * 100;
    this.show('about', this.panel('about',
      h('p', t('about_t')),
      h('div.meter', h('i', { style: `width:${pct.toFixed(1)}%` })),
      h('p', h('b', `${t('about_size')}: ${n.toLocaleString()} ${t('bytes')}`), ` — ${pct.toFixed(1)}% ${t('about_of')} (1,474,560 ${t('bytes')}), ${(1474560 - n).toLocaleString()} ${t('about_free')}.`),
      h('small.help', 'v1.0 · WebGL + Web Audio + WebSocket · 12 weapons · 6 maps · 8 modes')));
  }
}
void MOD;
