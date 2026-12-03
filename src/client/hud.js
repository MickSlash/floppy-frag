// In-game HUD drawn on a 2D canvas above the 3D view: crosshair, health, ammo, kill feed, medals,
// name tags, damage and sound direction indicators, scoreboard and the optional diagnostics panel.
// Information is never carried by colour alone: enemies get a triangle, allies a circle.
import { M, PK, PHASE, MOD_NAMES } from '../shared/defs.js';
import { WEAPONS, MIN_CHARGE, perfectWindow } from '../shared/weapons.js';
import { project } from './gl.js';
import { weaponColors } from './models.js';
import { t } from './i18n.js';
import { MOODS, mood } from './chatter.js';

const css = (c, a = 1) => `rgba(${(c[0] * 255) | 0},${(c[1] * 255) | 0},${(c[2] * 255) | 0},${a})`;
const PAL = [['#ff5a4d', '#4da6ff'], ['#ffb000', '#3f8cff'], ['#ff4dd2', '#00d1a0']];   // [enemy, ally] per colour-blind mode
const FONT = '"Trebuchet MS",Verdana,sans-serif';

export class Hud {
  constructor(canvas, app) { this.cv = canvas; this.app = app; this.g = canvas.getContext('2d'); this.fps = 60; this.ms = 16; this.P = [0, 0, 0]; }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1), cv = this.cv;
    const w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    this.u = Math.max(0.55, Math.min(w / 1280, h / 720)) * this.app.set.uiScale * (cv.clientWidth < 900 ? 1.25 : 1);
  }
  text(s, x, y, size, col = '#fff', align = 'left', bold = true) {
    const g = this.g;
    g.font = `${bold ? 'bold ' : ''}${Math.round(size * this.u)}px ${FONT}`;
    g.textAlign = align;
    g.lineWidth = Math.max(2, size * this.u * 0.16); g.strokeStyle = 'rgba(10,10,20,.75)'; g.lineJoin = 'round';
    g.strokeText(s, x, y); g.fillStyle = col; g.fillText(s, x, y);
  }
  bar(x, y, w, h, k, col) {
    const g = this.g;
    g.fillStyle = 'rgba(10,10,20,.55)'; g.fillRect(x, y, w, h);
    g.fillStyle = col; g.fillRect(x + 2, y + 2, Math.max(0, (w - 4) * Math.min(1, k)), h - 4);
  }
  /** Team marker shape: triangle = enemy, circle = ally. */
  mark(x, y, r, enemy, col) {
    const g = this.g;
    g.beginPath();
    if (enemy) { g.moveTo(x, y + r); g.lineTo(x - r, y - r * 0.8); g.lineTo(x + r, y - r * 0.8); g.closePath(); } else g.arc(x, y, r * 0.8, 0, 7);
    g.fillStyle = col; g.fill(); g.lineWidth = 2; g.strokeStyle = '#111'; g.stroke();
  }

  draw(game, dt) {
    this.resize();
    const g = this.g, cv = this.cv, W = cv.width, H = cv.height, u = this.u, app = this.app, set = app.set;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, H);
    this.fps += (1 / Math.max(dt, 0.001) - this.fps) * 0.05; this.ms += (dt * 1000 - this.ms) * 0.1;
    if (!game.active) return;
    const me = game.me, cx = W / 2, cy = H / 2, cam = game.cam, P = this.P, now = performance.now() / 1000;
    const [ECOL, ACOL] = PAL[set.colorblind];
    const my = game.ents.get(game.myId) || { hp: 0, armor: 0, score: 0 };
    const def = game.defs[me.wi];
    // reality corruption: the whole HUD slips sideways a few times a second (not with "reduce motion")
    const gl = me.gl > 0 && me.alive;
    if (gl && !set.motion) { const k = Math.floor(now * 7); g.setTransform(1, Math.sin(k * 5.1) * 0.012, 0, 1, Math.sin(k * 12.9) * 7 * u, Math.sin(k * 7.3) * 4 * u); }

    // ---- world-anchored: name tags and damage numbers
    for (const e of game.ents.values()) {
      if (!e.vis || !project(cam, e.x, e.y + 2.05 * game.ph.scale + (game.mods & 2 ? 0.5 : 0), e.z, P)) continue;
      const enemy = game.isEnemy(e), d = P[2];
      if (enemy && e !== game.target && d > 22) continue;
      const x = P[0] * W, y = P[1] * H, col = enemy ? ECOL : ACOL, a = Math.max(0.35, 1 - d / 60);
      g.globalAlpha = a;
      this.mark(x, y - 16 * u, 6 * u, enemy, col);
      this.text(e.name, x, y - 26 * u, 13, '#fff', 'center');
      if (game.inField(e.x, e.y + 0.9, e.z)) this.text('?', x + Math.sin(now * 5 + e.id) * 6 * u, y - (46 + 5 * Math.sin(now * 8 + e.id)) * u, 30, '#ff7ad9', 'center');
      if (enemy && (e === game.target || d < 12)) this.bar(x - 22 * u, y - 10 * u, 44 * u, 6 * u, e.hp / 100, col);
      g.globalAlpha = 1;
    }
    for (const n of game.nums) {
      if (!project(cam, n.x, n.y + (0.8 - n.t) * 1.2, n.z, P)) continue;
      g.globalAlpha = Math.min(1, n.t * 2.5);
      this.text(String(n.v), P[0] * W, P[1] * H, n.head ? 26 : 20, n.head ? '#ffd84a' : '#fff', 'center');
      g.globalAlpha = 1;
    }

    if (game.marker && project(cam, game.marker.x, game.marker.y + 1.6 + Math.sin(now * 4) * 0.2, game.marker.z, P)) {
      const x = P[0] * W, y = P[1] * H, r = 16 * u;
      g.fillStyle = '#ffd84a'; g.strokeStyle = '#111'; g.lineWidth = 3;
      g.beginPath(); g.moveTo(x, y + r); g.lineTo(x - r, y - r * 0.4); g.lineTo(x + r, y - r * 0.4); g.closePath(); g.fill(); g.stroke();
    }

    // ---- screen effects: damage, low health, spawn shield, zoom scope
    const edge = (col, a) => {
      if (a <= 0) return;
      const gr = g.createRadialGradient(cx, cy, Math.min(W, H) * 0.32, cx, cy, Math.max(W, H) * 0.72);
      gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, col);
      g.globalAlpha = a; g.fillStyle = gr; g.fillRect(0, 0, W, H); g.globalAlpha = 1;
    };
    if (me.alive) {
      edge('rgb(220,30,40)', (game.hurtT / 0.35) * (set.flash ? 0.7 : 0.35));
      if (my.hp > 0 && my.hp < 35) edge('rgb(220,30,40)', (set.flash ? 0.25 + 0.15 * Math.sin(now * 6) : 0.25));
      if (me.prot > 0) { edge('rgb(80,170,255)', 0.5); this.text('◈ ' + t('prot'), cx, cy + 120 * u, 16, '#bfe3ff', 'center'); }
    }
    if (game.zoomK > 0.5 && me.alive) {
      const r = Math.min(W, H) * 0.42;
      g.fillStyle = 'rgba(0,0,0,.92)';
      g.beginPath(); g.rect(0, 0, W, H); g.arc(cx, cy, r, 7, 0, true); g.fill();
      g.strokeStyle = 'rgba(0,0,0,.8)'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(cx - r, cy); g.lineTo(cx + r, cy); g.moveTo(cx, cy - r); g.lineTo(cx, cy + r); g.stroke();
    }

    // ---- direction indicators: who hurt me (wedge) and nearby sounds (icons), for players who cannot rely on audio
    const dir = (x, z) => Math.atan2(z - cam.z, x - cam.x) - game.yaw;
    for (const d of game.dmgDir) {
      const a = dir(d.x, d.z);
      g.save(); g.translate(cx, cy); g.rotate(a); g.globalAlpha = Math.min(1, d.t);
      g.fillStyle = ECOL; g.beginPath(); g.moveTo(0, -150 * u); g.lineTo(-26 * u, -112 * u); g.lineTo(26 * u, -112 * u); g.closePath(); g.fill();
      g.strokeStyle = '#111'; g.lineWidth = 2; g.stroke(); g.restore();
    }
    if (set.sndVis) for (const s of game.sndDir) {
      if (Math.hypot(s.x - cam.x, s.z - cam.z) > 45) continue;
      const a = dir(s.x, s.z), r = 200 * u;
      g.globalAlpha = Math.min(1, s.t * 1.5) * 0.9;
      this.text(['♪', '•', '✖', '✹'][s.kind] || '♪', cx + Math.sin(a) * r, cy - Math.cos(a) * r + 8 * u, s.kind === 3 ? 30 : 22, s.kind === 3 ? '#ffb347' : '#fff', 'center');
      g.globalAlpha = 1;
    }

    // ---- crosshair + hit marker
    if (me.alive && game.zoomK < 0.5 || (me.alive && def && def.modes[0].k === 2)) {
      const c = set.cross, s = 10 * u * c.size, on = game.onTarget, col = on ? ECOL : c.col;
      const gap = (4 + (def ? Math.min(14, def.modes[0].spread * 2.2) : 0) + game.vmKick * 6) * u * c.size;
      g.strokeStyle = 'rgba(0,0,0,.7)'; g.fillStyle = col; g.lineWidth = 1;
      const rect = (x, y, w, h) => { g.fillRect(x, y, w, h); g.strokeRect(x - 0.5, y - 0.5, w + 1, h + 1); };
      const th = Math.max(2, 2.4 * u * c.size);
      if (c.shape === 0 || c.shape === 3) {
        rect(cx - gap - s, cy - th / 2, s, th); rect(cx + gap, cy - th / 2, s, th); rect(cx - th / 2, cy + gap, th, s);
        if (c.shape === 0) rect(cx - th / 2, cy - gap - s, th, s);
      }
      if (c.shape === 2) { g.beginPath(); g.arc(cx, cy, gap + s * 0.6, 0, 7); g.lineWidth = th + 2; g.strokeStyle = 'rgba(0,0,0,.7)'; g.stroke(); g.lineWidth = th; g.strokeStyle = col; g.stroke(); }
      if (c.shape !== 0) rect(cx - th * 0.75, cy - th * 0.75, th * 1.5, th * 1.5);
    }
    // heat gauge and charge ring (weapons that have them): shape, colour and words together
    if (me.alive && def && (def.heat || game.chK > 0)) {
      if (def.heat && (me.heat > 1 || me.oh)) {
        const w = 120 * u, x = cx - w / 2, y = cy + 34 * u, k = Math.min(1, me.heat / 100);
        const col = me.oh ? (Math.sin(now * 14) > 0 ? '#ff3b30' : '#ffb347') : k > 0.75 ? '#ff7a1a' : k > 0.45 ? '#ffd84a' : '#55e0ff';
        this.bar(x, y, w, 9 * u, k, col);
        g.fillStyle = 'rgba(255,255,255,.85)'; g.fillRect(x + w * 0.45, y - 2, 2, 9 * u + 4);            // "usable again" mark
        this.text(me.oh ? '♨ ' + t('overheat') : '♨', me.oh ? cx : x - 14 * u, y + (me.oh ? 26 : 9) * u, me.oh ? 15 : 13, col, me.oh ? 'center' : 'left');
      }
      if (game.chK > 0) {
        const k = game.chK, r = 26 * u;
        g.lineWidth = 5 * u; g.strokeStyle = 'rgba(10,10,20,.55)'; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.stroke();
        const cm = def.modes[me.chm], win = cm && cm.pc && me.ch >= cm.chg && me.ch <= cm.chg + perfectWindow(me);
        g.strokeStyle = win ? '#b8ffd9' : k >= 1 ? '#fff' : k >= MIN_CHARGE ? '#55e0ff' : '#8a93b8';
        g.beginPath(); g.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + k * Math.PI * 2); g.stroke();
        if (cm && cm.pc) {
          // perfect charge: a marker at the top of the ring, and a second ring that pulses while the window is open
          this.text(win ? '◆' : '◇', cx, cy - r - 6 * u, 16, win ? '#b8ffd9' : '#cfd3e0', 'center');
          if (win) { g.lineWidth = 3 * u; g.strokeStyle = '#b8ffd9'; g.beginPath(); g.arc(cx, cy, r + (8 + 3 * Math.sin(now * 30)) * u, 0, 7); g.stroke(); }
        }
      }
    }
    // tether state, in words and shape: reeling somebody in / being reeled in
    if (me.alive && (me.tb || me.hk >= 0)) this.text(me.tb ? '⛓ ' + t('reeling') : '⚠ ' + t('caught'), cx, cy + 40 * u, 16, me.tb ? '#b6ff5a' : '#ffb347', 'center');
    // two-protocol device: which one is selected (number, shape and colour all differ)
    if (me.alive && def && def.tog) this.text((me.sel ? '◆ 21 ' : '■ 20 ') + t('proto' + me.sel), W - 28 * u, H - 96 * u, 15, me.sel ? '#ff7ad9' : '#5fe8ff', 'right');
    // special fire with its own rounds: one pip per round (shape and colour change when spent), the wait in seconds and as a bar
    if (me.alive && def && def.am2) {
      const n = game.inf ? def.am2 : me.am2[me.wi], x = W - 28 * u, y = H - 96 * u, cd = n ? me.cd2 : 0;
      this.text('◉'.repeat(n) + '○'.repeat(def.am2 - n) + (cd > 0 ? '  ' + t('wait') + ' ' + cd.toFixed(1) + ' s' : ''), x, y, 16, !n ? '#ff5a4d' : cd > 0 ? '#ffb347' : '#b8fff4', 'right');
      if (cd > 0) this.bar(x - 120 * u, y + 6 * u, 120 * u, 5 * u, 1 - cd / def.cd2, '#ffb347');
    }
    // core energy: fills with hits; when full it becomes the Overcharge countdown
    if (me.alive && def && def.en) {
      // a gauge that waits for the button (Rage Meter) names its mood and, when full, says what to press
      const oc = me.oc > 0, mg = def.ocM, x = W - 148 * u, y = H - 128 * u, c1 = mg ? '#ff9be0' : '#b8fff4', bl = (performance.now() / 160 | 0) & 1, full = mg && me.en >= 100 && !oc;
      this.bar(x, y, 120 * u, 8 * u, oc ? me.oc / (def.ocT || 1) : me.en / 100, oc || full ? (bl ? '#ffffff' : c1) : mg ? '#ff4fb8' : '#3fe0c0');
      this.text(oc ? '⚡ ' + t(mg ? 'mgr' : 'ocbar') + ' ' + me.oc.toFixed(1) + ' s' : mg ? '☹ ' + t('rage') + ' ' + Math.round(me.en) + '% · ' + MOODS[mood(me.en)] : '⚡ ' + t('energy') + ' ' + Math.round(me.en) + '%', W - 28 * u, y - 6 * u, 13, oc ? '#ffffff' : c1, 'right');
      if (oc) this.text('⚡ ' + (mg ? t('mgr') : t('ocbar') + ' +' + def.ocB + '%') + '  ' + me.oc.toFixed(1) + ' s', cx, cy + 60 * u, 15, c1, 'center');
      if (full) this.text('☎ ' + t('mgrgo'), cx, cy + 60 * u, 15, bl ? '#ffffff' : c1, 'center');
    }
    if (game.chainT > 0) { g.globalAlpha = Math.min(1, game.chainT * 2); this.text('⛓ ' + t('chainx') + ' ×' + game.chainN, cx, cy - 58 * u, 20, '#b8fff4', 'center'); g.globalAlpha = 1; }
    // speech bubbles of talking weapons: mine next to the weapon, other people's (and explosions') where they are
    for (const b of game.chat.b) {
      const k = 1 - b.t / b.max, s = (b.big ? 19 : b.small ? 11 : 14) * (k < 0.12 ? 0.6 + k * 3.3 : 1);
      let x = W * 0.64 + b.x * 110 * u, y = H * (b.small ? 0.5 : 0.62) - k * 46 * u;
      if (b.pos) { if (!project(cam, b.pos[0], b.pos[1] + k * 0.5, b.pos[2], P) || P[2] > 40) continue; x = P[0] * W; y = P[1] * H; }
      g.font = `bold ${Math.round(s * u)}px ${FONT}`;
      const w = g.measureText(b.txt).width + 14 * u, h = s * u * 1.7;
      x = Math.max(w / 2 + 4, Math.min(W - w / 2 - 4, x));
      g.globalAlpha = Math.min(1, b.t * 3) * (b.small ? 0.8 : 1);
      g.fillStyle = '#fff'; g.strokeStyle = '#1a1024'; g.lineWidth = 2 * u;
      g.beginPath(); g.rect(x - w / 2, y - h, w, h); g.moveTo(x - 5 * u, y); g.lineTo(x, y + 7 * u); g.lineTo(x + 5 * u, y); g.fill(); g.stroke();
      g.fillStyle = b.hot ? '#d0148a' : '#1a1024'; g.textAlign = 'center'; g.fillText(b.txt, x, y - h * 0.3);
      g.globalAlpha = 1;
    }
    if (gl) this.text('▚ ' + t(game.hard && me.assist < 2 ? 'swapped' : 'glitched'), cx, cy + 78 * u, 15, '#ff7ad9', 'center');
    if (game.ban) { const b = game.ban; g.globalAlpha = Math.min(1, b.t * 2); this.text(t(b.key), cx, cy - 92 * u, 34 * (b.t > 1.3 ? 1 + (b.t - 1.3) * 2 : 1), b.col, 'center'); g.globalAlpha = 1; }
    if (game.perfT > 0) { g.globalAlpha = Math.min(1, game.perfT * 2); this.text('◆ ' + t('perfect'), cx, cy - 58 * u, 24 * (game.perfT > 1.3 ? 1 + (game.perfT - 1.3) * 1.5 : 1), '#b8ffd9', 'center'); g.globalAlpha = 1; }
    if (game.hitT > 0) {
      const k = game.hitT / 0.22, r = (game.hitKill ? 22 : 14) * u * (1.3 - k * 0.3);
      g.strokeStyle = game.hitKill ? ECOL : game.hitHead ? '#ffd84a' : '#fff'; g.lineWidth = (game.hitKill ? 5 : 3) * u; g.globalAlpha = k;
      g.beginPath();
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { g.moveTo(cx + a * r * 0.45, cy + b * r * 0.45); g.lineTo(cx + a * r, cy + b * r); }
      // the second hit of a hook combo gets its own marker: a diamond around the cross
      if (game.hitCombo) { g.strokeStyle = '#b6ff5a'; g.moveTo(cx, cy - r * 1.5); g.lineTo(cx + r * 1.5, cy); g.lineTo(cx, cy + r * 1.5); g.lineTo(cx - r * 1.5, cy); g.closePath(); }
      g.stroke(); g.globalAlpha = 1;
    }

    // ---- vitals (bottom left) and weapon (bottom right)
    const touch = app.input.isTouch, by = H - (touch ? 22 : 30) * u, sa = (touch ? 18 : 28) * u;
    if (me.alive) {
      const hx = touch ? W * 0.3 : sa, hy = touch ? 34 * u : by;
      this.text('✚', hx, hy, 26, my.hp < 35 ? '#ff5a4d' : '#fff');
      this.text(String(my.hp), hx + 34 * u, hy, 34, my.hp < 35 ? '#ff5a4d' : '#fff');
      this.bar(hx, hy + 8 * u, 150 * u, 9 * u, my.hp / 100, my.hp > 100 ? '#ffd84a' : my.hp < 35 ? '#ff5a4d' : '#6fe36f');
      if (my.armor > 0) { this.text('⛨ ' + my.armor, hx + 170 * u, hy, 24, '#7fb8ff'); }
      if (def) {
        const ax = touch ? W * 0.7 : W - sa, ay = touch ? 34 * u : by, wc = css(weaponColors(def).glow);
        const inf = game.inf || !def.res;
        this.text(me.rl > 0 ? '…' : String(me.mag[me.wi]), ax - (inf ? 34 : 70) * u, ay, 36, me.mag[me.wi] === 0 ? '#ff5a4d' : '#fff', 'right');
        this.text(inf ? '∞' : '/ ' + me.res[me.wi], ax, ay, 20, '#cfd3e0', 'right');
        this.text(def.name, ax, ay - 40 * u, 16, wc, 'right');
        if (me.rl > 0) { this.bar(cx - 70 * u, cy + 60 * u, 140 * u, 8 * u, 1 - me.rl / def.reload, '#fff'); this.text(t('reloading'), cx, cy + 54 * u, 13, '#fff', 'center'); }
        // weapon strip
        if (!touch || W > H) {
          let n = 0;
          for (let i = 0; i < game.defs.length; i++) if ((me.own >>> i) & 1) n++;
          if (n > 1) {
            const sw = 34 * u;
            let x = cx - (n * sw) / 2;
            for (let i = 0; i < game.defs.length; i++) {
              if (!((me.own >>> i) & 1)) continue;
              const cur = i === me.wi;
              g.fillStyle = cur ? 'rgba(255,255,255,.28)' : 'rgba(10,10,20,.5)'; g.fillRect(x + 2, by - 22 * u, sw - 4, 28 * u);
              g.fillStyle = css(weaponColors(game.defs[i]).main); g.fillRect(x + 6 * u, by - 2 * u, sw - 12 * u, 5 * u);
              this.text(String((i + 1) % 10 || 0), x + sw / 2, by - 6 * u, 13, cur ? '#fff' : '#aab', 'center');
              x += sw;
            }
          }
        }
      }
    }

    // ---- top: clock and objective
    const mode = game.cfg.mode, top = (touch ? 78 : 40) * u;
    if (game.time > 0 && !game.cfg.training) { const s = game.time; this.text(`${(s / 60) | 0}:${String(s % 60).padStart(2, '0')}`, cx, top, 26, s <= 10 && game.phase === PHASE.PLAY ? '#ff5a4d' : '#fff', 'center'); }
    let obj = '';
    if (mode === M.TDM) {
      this.text('▲ ' + game.ts[1], cx - 70 * u, top, 24, PAL[set.colorblind][game.myTeam === 1 ? 1 : 0], 'right');
      this.text(game.ts[2] + ' ●', cx + 70 * u, top, 24, PAL[set.colorblind][game.myTeam === 2 ? 1 : 0], 'left');
    } else if (mode === M.SURV) obj = `${t('wave')} ${game.wave}  ·  ♥ ${game.lives}  ·  ▲ ${game.mobsLeft + [...game.ents.values()].filter((e) => e.mob && e.flags & 1).length}`;
    else if (mode === M.GG) obj = `${t('level')} ${my.ggl + 1} / ${Math.min(WEAPONS.length, game.defs.length)}`;
    else if (mode === M.KOTH) { const o = game.hillOwner; obj = my.score + ' · ' + t(o === game.myId ? 'hill_you' : o === 254 ? 'hill_contest' : o === 255 ? 'hill_free' : 'hill_enemy'); }
    else if (!game.cfg.training) {
      let lead = null;
      for (const e of game.ents.values()) if (!lead || e.score > lead.score) lead = e;
      obj = `${t('you')} ${my.score}` + (lead && lead.id !== game.myId ? `  ·  ${lead.name} ${lead.score}` : ' ★');
    }
    if (obj) this.text(obj, cx, top + 26 * u, 16, '#fff', 'center');
    if (game.mods) { let y = top + 48 * u; for (let i = 0; i < 9; i++) if (game.mods & (1 << i)) { this.text('✦ ' + t('mod' + i), cx, y, 13, '#ffd84a', 'center'); y += 16 * u; } }
    void MOD_NAMES;

    // ---- kill feed (top right)
    let fy = (touch ? 70 : 34) * u;
    for (const f of game.feed) {
      g.globalAlpha = Math.min(1, f.t);
      const wn = game.defs[f.wi] ? game.defs[f.wi].name : '';
      const s = f.k ? `${f.k}  ▸  ${f.v}` : `${f.v}  ↯`;
      if (f.mine || f.me) { g.font = `bold ${Math.round(15 * u)}px ${FONT}`; const tw = g.measureText(s).width; g.fillStyle = 'rgba(255,255,255,.18)'; g.fillRect(W - sa - tw - 8 * u, fy - 16 * u, tw + 16 * u, 22 * u); }
      this.text(s, W - sa, fy, 15, f.mine ? '#8dff8d' : f.me ? ECOL : '#fff', 'right');
      if (wn) this.text((f.head ? '◎ ' : '') + wn, W - sa, fy + 14 * u, 10, '#c8cbd8', 'right', false);
      g.globalAlpha = 1;
      fy += 34 * u;
    }

    // ---- centre messages
    let my2 = cy - 150 * u;
    if (game.phase === PHASE.WARM) this.text(t('getready'), cx, my2, 36, '#fff', 'center');
    for (const s of game.says) {
      g.globalAlpha = Math.min(1, s.t);
      const n = s.code === 5 ? (game.ents.get(s.a) || {}).name || '' : null;
      this.text(t('say' + s.code, s.a, s.b, n), cx, my2, s.code === 6 ? 44 : s.code === 'join' || s.code === 5 ? 16 : 28, '#ffd84a', 'center');
      g.globalAlpha = 1; my2 += 36 * u;
    }
    if (game.killT > 0) { g.globalAlpha = Math.min(1, game.killT); this.text(`${t('youkilled')} ${game.killName}`, cx, cy + 95 * u, 22, '#8dff8d', 'center'); g.globalAlpha = 1; }
    game.medals.forEach((m, i) => {
      const k = Math.min(1, m.t), pop = m.t > 2.5 ? 1 + (m.t - 2.5) * 1.2 : 1;
      g.globalAlpha = k; this.text('★ ' + t(m.key), cx, cy - 70 * u - i * 34 * u, 26 * pop, '#ffd84a', 'center'); g.globalAlpha = 1;
    });
    if (game.pickMsg) { const k = game.pickMsg.kind; this.text(k >= PK.WEAPON ? '+ ' + (game.defs[k - PK.WEAPON] || {}).name : t('pk' + k), cx, H - 120 * u, 20, '#fff', 'center'); }
    if (game.hint) {
      g.font = `bold ${Math.round(24 * u)}px ${FONT}`;
      const tw = g.measureText(game.hint).width + 40 * u;
      g.fillStyle = 'rgba(15,18,40,.72)'; g.fillRect(cx - tw / 2, H * 0.2 - 30 * u, tw, 44 * u);
      this.text(game.hint, cx, H * 0.2, 24, '#fff', 'center');
    }
    if (!me.alive && game.deadT > 0 && !game.result) {
      const k = game.ents.get(game.killer);
      this.text(k && game.killer !== game.myId ? `${t('killedby')} ${k.name}` : t('fell'), cx, cy - 20 * u, 30, '#fff', 'center');
      const noLives = mode === M.SURV && game.lives <= 0;
      if (!noLives) this.text(me.respawn > 0.05 ? `${t('respawn')} ${Math.ceil(me.respawn)}` : t('tap_respawn'), cx, cy + 22 * u, 20, '#ffd84a', 'center');
    }

    if (app.input.showScores || game.result) this.scores(game, W, H);
    if (set.diag) this.diag(game, W, H);
  }

  scores(game, W, H) {
    const g = this.g, u = this.u, set = this.app.set, list = [...game.ents.values()].filter((e) => !e.mob);
    list.sort((a, b) => (game.teams ? a.team - b.team : 0) || b.score - a.score || a.deaths - b.deaths);
    const w = Math.min(W * 0.9, 620 * u), rh = 26 * u, x = (W - w) / 2, h = (list.length + 2) * rh + 30 * u;
    let y = Math.max(50 * u, (H - h) / 2 - (game.result ? 60 * u : 0));
    g.fillStyle = 'rgba(15,18,40,.82)'; g.fillRect(x, y, w, h);
    g.strokeStyle = '#ffd84a'; g.lineWidth = 2; g.strokeRect(x, y, w, h);
    y += 30 * u;
    if (game.result) {
      const r = game.result;
      let head = r.won ? t('win') : t('lose');
      if (r.kind === 2) head = `${t('surv_end')} ${r.who}`;
      else if (r.kind === 1) head += '  —  ' + (r.who ? t(r.who === 1 ? 'red' : 'blue') : t('draw'));
      else { const e = game.ents.get(r.who); if (e && !r.won) head += `  —  ${t('winner')}: ${e.name}`; }
      this.text(head, W / 2, y - 44 * u, 30, r.won ? '#8dff8d' : '#fff', 'center');
    }
    const col = [x + 16 * u, x + w * 0.56, x + w * 0.7, x + w * 0.84, x + w - 14 * u];
    this.text(t('players'), col[0], y, 13, '#aab'); this.text(t('score'), col[1], y, 13, '#aab', 'right'); this.text(t('kills'), col[2], y, 13, '#aab', 'right');
    this.text(t('deaths'), col[3], y, 13, '#aab', 'right'); this.text(t('ping'), col[4], y, 13, '#aab', 'right');
    for (const e of list) {
      y += rh;
      const mine = e.id === game.myId, enemy = game.isEnemy(e);
      if (mine) { g.fillStyle = 'rgba(255,255,255,.14)'; g.fillRect(x + 4, y - rh * 0.72, w - 8, rh); }
      this.mark(col[0] + 6 * u, y - 6 * u, 6 * u, enemy, PAL[set.colorblind][enemy ? 0 : 1]);
      this.text(e.name + (e.bot ? '  ⚙' : ''), col[0] + 20 * u, y, 16, mine ? '#ffd84a' : '#fff');
      this.text(String(e.score), col[1], y, 16, '#fff', 'right'); this.text(String(e.kills), col[2], y, 16, '#fff', 'right');
      this.text(String(e.deaths), col[3], y, 16, '#fff', 'right'); this.text(e.bot ? '-' : String(e.ping), col[4], y, 14, '#cfd3e0', 'right', false);
    }
  }

  diag(game, W, H) {
    const g = this.g, u = this.u, R = game.R, st = game.stats, app = this.app;
    const lines = [
      `FPS ${this.fps.toFixed(0)}   frame ${this.ms.toFixed(1)} ms`,
      `draws ${R.draws}   tris ${R.tris | 0}`,
      `res ${R.canvas.width}x${R.canvas.height} (x${app.resScale.toFixed(2)})  GL${R.version}`,
      `entities ${game.ents.size} players, ${game.proj.size} shots, ${game.fx.n} particles`,
      game.local ? 'offline (local room)' : `ping ${st.ping} ms   net ↓${(st.inRate / 1024).toFixed(1)} ↑${(st.outRate / 1024).toFixed(1)} KB/s`,
      game.local ? `sim tick ${game.room ? game.room.stats.tickMs.toFixed(3) : 0} ms` : `server tick ${(st.srvMs).toFixed(3)} ms`,
      `build ${app.buildSize} bytes (${(app.buildSize / 14745.6).toFixed(1)}% of floppy)`,
    ];
    g.font = `${Math.round(12 * u)}px monospace`; g.textAlign = 'left';
    const x = 10 * u, y0 = H * 0.3;
    g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(x - 4, y0 - 14 * u, 330 * u, lines.length * 15 * u + 8);
    g.fillStyle = '#8dff8d';
    lines.forEach((s, i) => g.fillText(s, x, y0 + i * 15 * u));
    void W;
  }
}
