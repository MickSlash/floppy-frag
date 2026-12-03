// The client side of a match: talks to a Room (remote over WebSocket or local in-process),
// predicts the local player, interpolates everyone else, and renders the world.
import { DT, B, C, S, E, M, MOD, PK, PHASE, PROTO, MEDAL, MAX_WEAPONS } from '../shared/defs.js';
import { Writer, Reader, clamp, angDiff, lerp } from '../shared/util.js';
import { buildWorld, pmove, physFor, PH, rayWorld, rayBox, hit, updateDoors, groundBelow, tug } from '../shared/world.js';
import { WEAPONS, K, F, initWeapons, wepStep, MIN_CHARGE, perfectWindow, glitchCmd } from '../shared/weapons.js';
import { THEMES } from '../shared/maps.js';
import { Room } from '../shared/room.js';
import { decodeCfg, readSnap, writeCmd, quantCmd } from '../shared/proto.js';
import { m4, mul, trs, camera, rgb, hsl } from './gl.js';
import { buildLevel, doorMesh, floppyParts, weaponMesh, weaponColors, muzzleOf, projMesh, pickupMesh, ringMesh, unitBox, glyphMesh, zigMesh, modeCol, SPIKES, BOMB_AT, chrAt, KS } from './models.js';
import { Chatter, mood } from './chatter.js';
import { Fx } from './fx.js';

const M0 = m4(), M1 = m4(), M2 = m4(), M3 = m4(), M4 = m4(), M5 = m4(), M6 = m4();
const seqAfter = (a, b) => ((a - b) & 65535) < 32768 && a !== b;   // a newer than b (wrapping u16)
const TEAM_TINT = [null, [1, 0.35, 0.3], [0.35, 0.6, 1]];

export class Game {
  constructor(app) {
    this.app = app;
    this.R = app.R;
    this.fx = new Fx();
    this.cam = {}; this.vmCam = {};
    this.active = false;
    this.cache = new Map();          // GPU meshes by key
    this.yaw = 0; this.pitch = 0; this.inbox = [];
    this.stats = { in: 0, out: 0, inRate: 0, outRate: 0, t: 0, ping: 0, srvMs: 0 };
  }

  // ---------------------------------------------------------------- lifecycle

  /** Run a match inside the browser (offline, training, tutorial, editor test). */
  startLocal(cfg, o = {}) {
    this.stop();
    const set = this.app.set;
    this.local = true;
    this.inbox = [];
    this.room = new Room(cfg, { snapEvery: 1 });
    const client = { name: set.name || 'You', assist: set.assist, hue: set.hue, send: (b) => this.inbox.push(b) };
    const p = this.room.join(client, o.team);
    this.sendFn = (u8) => { const r = new Reader(u8); if (r.u8() === C.INPUT) this.room.onInput(p.id, r); };
    this.pump();
  }
  /** Play on a server: `send` transmits bytes; the net layer feeds onMsg(). */
  startNet(send) {
    this.stop();
    this.local = false;
    this.inbox = [];
    this.room = null;
    this.sendFn = (u8) => { this.stats.out += u8.length; send(u8); };
  }
  onMsg(u8) { this.stats.in += u8.length; this.inbox.push(u8); }
  stop() {
    if (this.level) { this.R.free(this.level.solid); this.R.free(this.level.glow); this.level = null; }
    for (const [k, m] of this.cache) if (k[0] === 'w' || k[0] === 'j') { this.R.free(m); this.cache.delete(k); }
    this.active = false; this.room = null; this.world = null; this.result = null; this.holdW = null;
  }

  mesh(key, make) {
    let m = this.cache.get(key);
    if (!m) { m = this.R.mesh(make()); this.cache.set(key, m); }
    return m;
  }

  onStart(r) {
    if (r.u8() !== PROTO) throw new Error('protocol mismatch');
    const id = r.u8(), snapEvery = r.u8(), tick = r.u32(), cfg = decodeCfg(r), R = this.R;
    if (this.level) { R.free(this.level.solid); R.free(this.level.glow); }
    for (const [k, m] of this.cache) if (k[0] === 'w' || k[0] === 'j') { R.free(m); this.cache.delete(k); }
    this.cfg = cfg;
    this.myId = id;
    this.snapEvery = snapEvery;
    this.delay = this.local ? 1.5 : snapEvery * 2 + 1.5;
    this.stime = tick;
    this.defs = cfg.weapons.length ? cfg.weapons : WEAPONS;
    this.world = buildWorld(cfg.map);
    this.theme = THEMES[cfg.map.theme];
    const lv = buildLevel(cfg.map, this.world);
    this.level = { solid: R.mesh(lv.solid), glow: R.mesh(lv.glow) };
    this.mods = cfg.mods; this.ph = physFor(this.mods);
    this.teams = cfg.mode === M.TDM || cfg.mode === M.SURV;
    this.inf = cfg.mode === M.INSTA || cfg.mode === M.SAND || !!cfg.training;
    this.ents = new Map();
    this.proj = new Map();
    this.picks = this.world.picks.map((p) => ({ ...p, on: true }));
    this.teth = new Map();           // energy tethers by owner id: {v: victim id, t: age}
    this.fields = [];                // corruption fields: {x, y, z, r, t}
    this.hard = cfg.mode === M.PARTY || !!(cfg.mods & MOD.CHAOS);
    this.ban = null; this.bugT = 0; this.bugK = 0; this.errT = 0; this.selT = 0; this.stabT = 0; this.loadT = 0; this.pullK = 0; this.land = null;
    const me = (this.me = { id, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, ground: false, crouch: 0, coy: 0, tcd: 0, yaw: 0, pitch: 0, fx: 0, land: 0, alive: false, prot: 0, respawn: 0, assist: this.app.set.assist, gl: 0, hk: -1, hkS: 0 });
    initWeapons(me);
    this.cmds = []; this.seq = 0; this.acc = 0;
    this.px = this.py = this.pz = 0;       // previous tick position (render interpolation)
    this.ex = this.ey = this.ez = 0;       // smoothed prediction error
    this.phase = PHASE.WARM; this.time = 0; this.ts = [0, 0, 0]; this.hill = 0; this.hillOwner = 255; this.wave = 0; this.lives = 0; this.mobsLeft = 0;
    this.feed = []; this.says = []; this.nums = []; this.dmgDir = []; this.sndDir = [];
    this.hitT = 0; this.hitHead = false; this.killT = 0; this.medals = []; this.hurtT = 0; this.pickMsg = null;
    this.kick = 0; this.vmKick = 0; this.flash = 0; this.bob = 0; this.eyeH = PH.eye; this.dip = 0; this.swayX = 0; this.swayY = 0; this.stepD = 0;
    this.zoomK = 0; this.deadT = 0; this.killer = -1; this.lastWi = 0; this.swT = 0;
    this.chat = new Chatter(this.app); this.missN = 0; this.idleT = 0; this.relV = 0; this.relSay = 0; this.moodN = 0; this.insOn = 0; this.insV = 0;
    this.result = null; this.target = null; this.onTarget = false; this.wantW = 255;
    this.fx.n = 0; this.fx.beams.length = 0; this.fx.debris.length = 0;
    const th = this.theme, c = rgb(th.sky), f = rgb(th.fog), dark = th.sun < 0.8;
    this.env = { sky: c, fog: f, sunDir: [0.45, 0.8, 0.35], amb: dark ? 0.5 : 0.42, sun: th.sun * 0.55, hemi: 0.28, fogK: 1 / (dark ? 85 : 130), stars: dark ? 1 : 0 };
    const l = Math.hypot(...this.env.sunDir);
    this.env.sunDir = this.env.sunDir.map((v) => v / l);
    this.active = true;
    this.app.snd.music(cfg.map.theme);
    if (this.app.onStart) this.app.onStart(cfg);
  }

  // ---------------------------------------------------------------- network in

  pump() {
    const q = this.inbox;
    for (let i = 0; i < q.length; i++) {
      const r = new Reader(q[i]), t = r.u8();
      try {
        if (t === S.START) this.onStart(r);
        else if (t === S.SNAP && this.active) this.onSnap(readSnap(r));
      } catch (e) { console.error(e); }
    }
    q.length = 0;
  }

  ent(id) {
    let e = this.ents.get(id);
    if (!e) {
      e = { id, name: '?', team: 0, bot: false, mob: false, hue: 0, buf: [], x: 0, y: 0, z: 0, yaw: 0, pitch: 0, flags: 0, wi: 0, hp: 100, armor: 0, score: 0, kills: 0, deaths: 0, streak: 0, ggl: 0, ping: 0, walk: 0, speed: 0, hitT: 0, lx: 0, lz: 0, squash: 0, air: 0, fireT: 0, vis: false };
      this.ents.set(id, e);
    }
    return e;
  }

  onSnap(s) {
    const me = this.me;
    if (Math.abs(s.tick - this.stime) > 12) this.stime = s.tick; else this.stime += (s.tick - this.stime) * 0.06;
    this.phase = s.phase; this.time = s.time; this.ts = s.ts; this.hill = s.hill; this.hillOwner = s.hillOwner; this.wave = s.wave; this.lives = s.lives; this.mobsLeft = s.mobsLeft;
    if (s.mods !== this.mods) { this.mods = s.mods; this.ph = physFor(s.mods); }
    for (const e of s.ev) this.onEvent(e, s);
    for (const p of s.pl) {
      const e = this.ent(p.id);
      if (p.mask & 4) { e.flags = p.flags; e.wi = p.wi; }
      if (p.mask & 8) { e.hp = p.hp; e.armor = p.armor; }
      if (p.mask & 16) { e.score = p.score; e.kills = p.kills; e.deaths = p.deaths; e.streak = p.streak; e.ggl = p.ggl; e.ping = p.ping; }
      if (p.mask & 3) {
        const last = e.buf[e.buf.length - 1];
        // a still player sends nothing: anchor the old pose just before the new one so it does not slide
        if (last && last.t < s.tick - this.snapEvery) e.buf.push({ ...last, t: s.tick - this.snapEvery });
        const n = last ? { ...last } : { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
        n.t = s.tick;
        if (p.mask & 1) { n.x = p.x; n.y = p.y; n.z = p.z; }
        if (p.mask & 2) { n.yaw = p.yaw; n.pitch = p.pitch; }
        if (e.warp) { e.buf.length = 0; e.warp = false; }
        e.buf.push(n);
        if (e.buf.length > 24) e.buf.shift();
      }
    }
    const m = s.me;
    if (m) {
      const ox = me.x, oy = me.y, oz = me.z, wasAlive = me.alive;
      me.x = m.x; me.y = m.y; me.z = m.z; me.vx = m.vx; me.vy = m.vy; me.vz = m.vz; me.ground = m.ground; me.crouch = m.crouch; me.coy = m.coy; me.tcd = m.tcd;
      me.wi = m.wi; me.cd = m.cd; me.rl = m.rl; me.sw = m.sw; me.fh = m.fh; me.prot = m.prot; me.respawn = m.respawn; me.alive = m.alive;
      me.heat = m.heat; me.hcd = m.hcd; me.ch = m.ch; me.oh = m.oh; me.chm = m.chm;
      me.sel = m.sel; me.tb = m.tb; me.hk = m.hk; me.hkS = m.hkS; me.gl = m.gl;
      me.am2[me.wi] = m.a2; me.cd2 = m.cd2; me.en = m.en; me.oc = m.oc;
      if (m.mag) { me.own = m.own; for (let i = 0; i < MAX_WEAPONS; i++) if (m.mag[i] != null) { me.mag[i] = m.mag[i]; me.res[i] = m.res[i]; } }
      const cmds = this.cmds;
      while (cmds.length && !seqAfter(cmds[0].seq, s.ack)) cmds.shift();
      // replay inputs the server has not processed yet (server reconciliation)
      if (me.alive && this.phase !== PHASE.END) for (const c of cmds) this.sim1(c, true);
      if (wasAlive && me.alive) {
        const dx = ox - me.x, dy = oy - me.y, dz = oz - me.z, d = Math.hypot(dx, dy, dz);
        if (d > 0.001 && d < 3) { this.ex += dx; this.ey += dy; this.ez += dz; } else if (d >= 3) { this.ex = this.ey = this.ez = 0; this.px = me.x; this.py = me.y; this.pz = me.z; }
      } else { this.ex = this.ey = this.ez = 0; this.px = me.x; this.py = me.y; this.pz = me.z; }
    }
  }

  /** One tick of the local player. replay=true while re-simulating after a server correction (no effects). */
  sim1(c, replay) {
    const me = this.me, snd = this.app.snd;
    pmove(this.world, me, glitchCmd(me, c, DT, this.hard), DT, this.ph);
    // being reeled in: the same pull the server applies, so the ride is predicted instead of corrected
    if (me.hk >= 0 && this.entPos(me.hk, P3)) tug(me, P3[0], P3[1], P3[2], me.hkS);
    if (!replay) {
      if (me.fx & 8) { this.yaw = me.yaw; this.ex = this.ey = this.ez = 0; this.px = me.x; this.py = me.y; this.pz = me.z; }
      if (me.fx & 1) snd.play('jump');
      if (me.fx & 2) { snd.play('land', null, Math.min(1.5, me.land / 10)); this.dip = Math.min(0.25, me.land * 0.012); }
    }
    const cc = this.phase === PHASE.WARM ? { ...c, b: c.b & ~(B.FIRE | B.ALT) } : c;
    wepStep(me, cc, DT, this.defs, replay ? NOOP : (mi, k) => this.localFire(mi, k), this.inf);
  }

  // ---------------------------------------------------------------- events

  entPos(id, out) {
    if (id === this.myId) { out[0] = this.me.x; out[1] = this.me.y; out[2] = this.me.z; return true; }
    const e = this.ents.get(id);
    if (!e) return false;
    out[0] = e.x; out[1] = e.y; out[2] = e.z;
    return true;
  }
  /** Register a sound for the visual sound-direction indicator (accessibility) and play it. */
  heard(name, pos, k, kind) {
    this.app.snd.play(name, pos, k);
    if (this.app.set.sndVis && pos) this.sndDir.push({ x: pos[0], y: pos[1], z: pos[2], t: 1, kind: kind || 0 });
  }

  onEvent(e, snap) {
    const me = this.me, fx = this.fx, snd = this.app.snd, set = this.app.set, P = [0, 0, 0];
    switch (e[0]) {
      case E.INFO: {
        const n = this.ent(e[1]), was = n.name;
        n.bot = !!(e[2] & 1); n.mob = !!(e[2] & 2); n.pers = e[2] >> 2; n.team = e[3]; n.hue = e[4]; n.name = e[5];
        if (was === '?' && !n.mob && e[1] !== this.myId && snap.tick > 200) this.say('join', n.name);
        if (e[1] === this.myId) this.myTeam = n.team;
        break;
      }
      case E.LEAVE: this.ents.delete(e[1]); break;
      case E.SPAWN: {
        const n = this.ent(e[1]);
        n.warp = true; n.dead = false;
        if (e[1] === this.myId) { this.yaw = e[2] * Math.PI / 2; this.pitch = 0; this.deadT = 0; this.kick = 0; snd.play('spawn'); }
        break;
      }
      case E.SHOT: {
        const [, id, wi, mi, pts] = e, def = this.defs[wi];
        if (!def || id === this.myId || !this.entPos(id, P)) break;
        const m = def.modes[mi], n = this.ents.get(id), col = weaponColors(def).glow;
        const sc = this.ph.scale, mx = P[0] + Math.cos(n.yaw) * 0.6, my = P[1] + 1.25 * sc, mz = P[2] + Math.sin(n.yaw) * 0.6;
        n.fireT = 0.08;
        snd.shot(m, [mx, my, mz]);
        if (set.sndVis) this.sndDir.push({ x: mx, y: my, z: mz, t: 0.7, kind: 1 });
        fx.spark(mx, my, mz, 0, 0, 0, col, 0.45, 0.06);
        for (let i = 0; i < pts.length; i += 3) this.tracer(m, mx, my, mz, pts[i], pts[i + 1], pts[i + 2], col);
        break;
      }
      case E.CHAIN: {
        // lightning jumping between victims: a bolt per jump, each with a higher note than the last
        const pts = e[2], def = this.defs[e[1]], col = def ? weaponColors(def).glow : [0.4, 1, 0.8];
        for (let i = 3; i < pts.length; i += 3) {
          fx.bolt(pts[i - 3], pts[i - 2], pts[i - 1], pts[i], pts[i + 1], pts[i + 2], col, 0.06, 0.28);
          fx.burst(pts[i], pts[i + 1], pts[i + 2], 6, 4, col, 0.07, 0.3);
          const f = 520 * 1.26 ** (i / 3);
          snd.tone({ w: 3, f0: f, f1: f * 1.02, d: 0.16, v: 0.3, t: (i / 3 - 1) * 0.07 }, [pts[i], pts[i + 1], pts[i + 2]]);
          snd.tone({ w: 4, f0: 1500, f1: 400, d: 0.06, v: 0.25, bp: 1, t: (i / 3 - 1) * 0.07 }, [pts[i], pts[i + 1], pts[i + 2]]);
        }
        if (set.sndVis) this.sndDir.push({ x: pts[0], y: pts[1], z: pts[2], t: 0.7, kind: 1 });
        break;
      }
      case E.HOOK: {
        const [, o, v] = e;
        this.teth.set(o, { v, t: 0 });
        if (this.entPos(v, P)) { this.heard('hook', [P[0], P[1] + 1, P[2]], 1, 1); fx.burst(P[0], P[1] + 1, P[2], 10, 4, this.glow(o), 0.07, 0.35); }
        if (o === this.myId) this.banner('hooked', '#b6ff5a');
        else if (v === this.myId) { this.banner('caught', '#ffb347'); fx.shake = Math.min(1, fx.shake + 0.4); }
        break;
      }
      case E.UNHOOK: {
        const [, o, v, how] = e, col = this.glow(o);
        this.teth.delete(o);
        if (!this.entPos(v, P)) break;
        const pos = [P[0], P[1] + 1, P[2]];
        if (!how) { this.heard('snap', pos); fx.burst(pos[0], pos[1], pos[2], 8, 3, [1, 1, 1], 0.05, 0.3); break; }
        // the catch arrives on the spike: a burst of energy, cartoon stars, a ring on the floor
        this.heard('impale', pos, how, 3);
        fx.burst(pos[0], pos[1], pos[2], 26, 7, col, 0.1, 0.5, 0.8);
        fx.burst(pos[0], pos[1] + 0.6, pos[2], 8, 3, [1, 0.9, 0.3], 0.09, 0.7, 0.3, false, 2);
        fx.ring(P[0], P[1] + 0.1, P[2], 0.2, 2.4, col, 0.35);
        if (o === this.myId) { this.stabT = 0.3; fx.shake = Math.min(1, fx.shake + 0.35); if (how === 1) this.banner('combo', '#ffe14a'); }
        break;
      }
      case E.BONK: {
        if (!this.entPos(e[3], P)) break;
        this.heard('bonk', [P[0], P[1] + 1, P[2]], 1, 2);
        fx.burst(P[0], P[1] + 1.9 * this.ph.scale, P[2], 10, 2.5, [1, 0.9, 0.3], 0.1, 0.8, 0.2, false, 1.5);
        if (e[1] === this.myId) this.banner('double', '#ffe14a');
        break;
      }
      case E.FIELD: {
        const [, x, y, z, r, d, wi] = e, def = this.defs[wi];
        this.fields.push({ x, y, z, r, t: d, col: def ? modeCol(def, 1) : [1, 0.3, 0.8] });
        this.heard('corrupt', [x, y, z], 1, 3);
        break;
      }
      case E.ERR: {
        const [, x, y, z] = e;
        this.fields = this.fields.filter((f) => Math.hypot(f.x - x, f.y - y, f.z - z) > 0.5);
        fx.ring(x, y + 0.1, z, 0.5, 8, VIOLET, 0.7); fx.ring(x, y + 1, z, 0.3, 5, [1, 1, 1], 0.5);
        fx.burst(x, y + 0.5, z, 60, 12, VIOLET, 0.16, 0.9, 0.5, false, 2, true);
        this.heard('err404', [x, y, z], 1, 3);
        this.errT = 1.8;
        this.say('e404');
        break;
      }
      case E.BUG: this.bugK = e[1]; this.bugS = e[2]; this.bugT = 8; snd.play('bug'); this.say('bug' + e[1]); break;
      case E.VENT: {
        // somebody's weapon overheated: steam and a hiss (our own is handled by prediction)
        if (e[1] === this.myId || !this.entPos(e[1], P)) break;
        this.heard('overheat', [P[0], P[1] + 1.2, P[2]], 1, 1);
        fx.burst(P[0], P[1] + 1.25 * this.ph.scale, P[2], 10, 1.5, [0.85, 0.85, 0.9], 0.2, 0.9, -0.3, true, 1);
        break;
      }
      case E.CONE: {
        if (e[1] === this.myId || !this.entPos(e[1], P)) break;
        const n = this.ents.get(e[1]);
        this.heard('cone', [P[0], P[1] + 1.2, P[2]], 1, 1);
        this.coneFx(P[0], P[1] + 1.3, P[2], Math.cos(n.yaw), 0, Math.sin(n.yaw), weaponColors(this.defs[e[2]]).glow);
        break;
      }
      case E.HIT: {
        const [, vid, aid, dmg, fl, x, y, z] = e;
        const v = this.ents.get(vid);
        if (v) v.hitT = 0.12;
        fx.burst(x, y, z, 4, 3, fl & 4 ? [0.4, 0.7, 1] : [1, 0.9, 0.5], 0.06, 0.3, 1);
        if (aid === this.myId && vid !== this.myId) {
          this.missN = 0; this.hitT = 0.22; this.hitHead = !!(fl & 1); this.hitKill = !!(fl & 2); this.hitCombo = !!(fl & 8);
          snd.play(fl & 1 ? 'head' : 'hit');
          this.nums.push({ x, y: y + 0.3, z, v: dmg, t: 0.8, head: fl & 1 });
          if (this.nums.length > 12) this.nums.shift();
        }
        if (vid === this.myId) {
          this.hurtT = 0.35;
          snd.play('hurt');
          fx.shake = Math.min(1, fx.shake + dmg / 80);
          if (this.entPos(aid, P) && aid !== this.myId) this.dmgDir.push({ x: P[0], z: P[2], t: 1.2 });
        }
        break;
      }
      case E.KILL: {
        const [, kid, vid, wi, medals] = e;
        const v = this.ents.get(vid), k = this.ents.get(kid);
        this.feed.push({ k: k ? k.name : null, v: v ? v.name : '?', wi, t: 6, mine: kid === this.myId, me: vid === this.myId, kt: k ? k.team : 0, vt: v ? v.team : 0, head: medals & MEDAL.HEAD });
        if (this.feed.length > 5) this.feed.shift();
        if (v) { this.explodeBody(v, vid === this.myId); v.dead = true; }
        if (vid === this.myId) { this.killer = kid; this.deadT = 0.001; snd.play('die'); }
        // a talking weapon has an opinion about it (mine; other people's only now and then, and only in sight)
        if (vid === this.myId) { if ((this.defs[me.wi] || {}).chr & 4) this.chat.say('dead', null, 2); }
        else if (kid === this.myId) { if ((this.defs[me.wi] || {}).chr & 4 && Math.random() < 0.7) this.chat.say('kill'); }
        else if (k && k.vis && (this.defs[k.wi] || {}).chr & 4 && Math.random() < 0.5) this.chat.say('kill', [k.x, k.y + 2.4, k.z]);
        else if (v) this.heard('die', [v.x, v.y + 1, v.z], 1, 2);
        if (kid === this.myId && vid !== this.myId) {
          this.killT = 2.2; this.killName = v ? v.name : '';
          snd.play('kill');
          const list = [];
          for (const [bit, key] of MEDAL_KEYS) if (medals & bit) list.push(key);
          if (list.length) { this.medals = list.map((key, i) => ({ key, t: 2.8 + i * 0.3 })); setTimeout(() => snd.play('medal'), 180); }
        }
        break;
      }
      case E.BOOM: {
        const [, x, y, z, r, wi] = e, def = this.defs[wi], m = def ? def.modes[0] : null;
        fx.explosion(x, y, z, r, def ? weaponColors(def).glow : [1, 0.6, 0.2], m ? m.fx : 5, set.flash);
        this.heard(m && m.ps === 3 ? 'quack' : 'boom', [x, y, z], clamp(r / 4, 0.5, 2), 3);
        if (m && m.fx === 8) snd.play('data', [x, y, z]);
        if (m && m.ps === 3) snd.play('boom', [x, y, z], 1);
        const d = Math.hypot(x - me.x, y - me.y - 1, z - me.z);
        fx.shake = Math.min(1.2, fx.shake + clamp(1.3 - d / (r * 3), 0, 1));
        break;
      }
      case E.PSPAWN: {
        const [, id, o, wi, mi, x, y, z, vx, vy, vz, k] = e, def = this.defs[wi];
        if (!def) break;
        const glb = mi & 2, m = def.modes[mi & 1];
        // an overcharged weapon fires white-turquoise shots
        const hot = !glb && !(mi & 1) && (def.ocB || def.ocR) && (o === this.myId ? me.oc > 0 : (this.ents.get(o) || {}).oc);
        // talking weapons: waves in two colours, Mini-Karens fuchsia or green
        const wc = weaponColors(def), two = def.chr & 4 && id & 1 ? (glb ? GRN : wc.main) : wc.glow;
        // sz: visual size (charged shots grow with their charge; the globes of a cluster are half the shell)
        this.proj.set(id, { id, o, wi, mi: mi & 1, m, glb, trig: 0, x, y, z, vx, vy, vz, stuck: false, spin: 0, age: 0, life: m.life, col: hot ? (def.ocR ? MGCOL : OCCOL) : m.pc && k > 0.995 ? [0.85, 1, 0.9] : two, perfect: m.pc && k > 0.995, sz: m.psz * (m.chg ? 0.5 + 0.5 * k : glb ? 0.55 : hot ? 1.3 : 1), lx: x, ly: y, lz: z });
        if (glb) break;
        if (o !== this.myId) { snd.shot(m, [x, y, z]); if (set.sndVis) this.sndDir.push({ x, y, z, t: 0.7, kind: 1 }); const n = this.ents.get(o); if (n) n.fireT = 0.08; }
        if (m.ps === 3) snd.play('quack', [x, y, z]);
        break;
      }
      case E.PEND: {
        const p = this.proj.get(e[1]);
        if (p && !e[5]) fx.impact(p.m.fx, e[2], e[3], e[4], p.col);
        if (p && e[5] === 2) {                               // a cluster shell opens: a ring of sparks and a bright crack
          fx.burst(e[2], e[3], e[4], 14, 5, p.col, 0.09, 0.35);
          fx.ring(e[2], e[3] + 0.05, e[4], 0.3, p.m.rad, p.col, 0.3);
          this.heard('split', [e[2], e[3], e[4]], 1, 3);
          this.popN = 0;
        } else if (p && p.glb) {
          // each globe: its own ground ring and a note (the first one low, the rest climbing; a chain reaction plays a scale)
          const n = p.trig ? p.trig + 1 : this.popT > 0 ? ++this.popN : (this.popN = 0);
          this.popT = 0.5;
          fx.ring(e[2], e[3] + 0.05, e[4], 0.2, p.m.rad * (p.trig ? 1.3 : 1), p.col, 0.4);
          if (p.trig) for (let i = 0; i < 4; i++) { const a = Math.random() * 6.283; fx.bolt(e[2], e[3], e[4], e[2] + Math.cos(a) * p.m.rad, e[3] + Math.random() * 1.2, e[4] + Math.sin(a) * p.m.rad, OCCOL, 0.05, 0.3, 0.5); }
          snd.play(p.trig ? 'chain' : 'pop', [e[2], e[3], e[4]], n);
          // a Mini-Karen goes off with stars and a last word
          if (this.defs[p.wi].chr & 4) { fx.burst(e[2], e[3] + 0.3, e[4], 7, 4, n & 1 ? MGCOL : GRN, 0.1, 0.45); this.chat.say('pop', [e[2], e[3] + 0.9, e[4]]); }
        }
        // vortex / electric shots burst into lightning; a perfect charge adds a white-green ring of bolts
        if (p && e[5] && (p.m.flags & F.PULL || p.m.chain)) for (let i = 0, n = p.perfect ? 9 : 5; i < n; i++) { const a = (i / n) * 6.283, r = p.m.rad * (p.perfect ? 1 : 0.8); fx.bolt(e[2], e[3], e[4], e[2] + Math.cos(a) * r, e[3] + (Math.random() - 0.3) * 1.5, e[4] + Math.sin(a) * r, p.col, 0.07, 0.35, 0.6); }
        this.proj.delete(e[1]);
        break;
      }
      case E.PBOUNCE: {
        const p = this.proj.get(e[1]);
        if (!p) break;
        const hom = p.m.flags & F.HOMING;
        if (!hom || Math.hypot(e[5] - p.vx, e[6] - p.vy, e[7] - p.vz) > 4) { snd.play(p.m.ps === 3 ? 'quack' : 'bounce', [e[2], e[3], e[4]], p.m.ps === 2 ? 0.5 : 1); fx.impact(2, e[2], e[3], e[4], p.col); }
        p.x = e[2]; p.y = e[3]; p.z = e[4]; p.vx = e[5]; p.vy = e[6]; p.vz = e[7];
        p.stuck = !e[5] && !e[6] && !e[7];
        break;
      }
      case E.PICK: {
        const k = this.picks[e[2]];
        if (!k) break;
        k.on = false;
        if (e[1] === 255) break;
        const pos = [k.x, k.y + 0.6, k.z];
        fx.burst(k.x, k.y + 0.7, k.z, 10, 3, [1, 1, 0.7], 0.08, 0.4);
        if (e[1] === this.myId) { snd.play(e[3] >= PK.WEAPON ? 'weapon' : 'pick'); this.pickMsg = { kind: e[3], t: 2 }; if (e[3] >= PK.WEAPON && set.autoSwitch) this.wantW = e[3] - PK.WEAPON; }
        else snd.play('pick', pos);
        break;
      }
      case E.PRESP: { const k = this.picks[e[1]]; if (k) { k.on = true; fx.burst(k.x, k.y + 0.7, k.z, 6, 2, [0.6, 1, 1], 0.06, 0.4); } break; }
      case E.PAD: if (this.entPos(e[1], P)) { if (e[1] === this.myId) snd.play('pad'); else this.heard('pad', P); fx.burst(P[0], P[1] + 0.2, P[2], 10, 4, [0.6, 1, 0.9], 0.08, 0.4, -0.5); } break;
      case E.TELE: {
        fx.burst(e[2], e[3] + 1, e[4], 16, 4, [0.5, 0.9, 1], 0.1, 0.5);
        if (e[1] === this.myId) snd.play('tele'); else { this.heard('tele', [e[2], e[3], e[4]]); const n = this.ents.get(e[1]); if (n) n.warp = true; }
        break;
      }
      case E.REACT: {
        const p = this.proj.get(e[3]);
        if (p) { p.trig = e[2]; p.col = OCCOL; fx.burst(p.x, p.y, p.z, 8, 3, OCCOL, 0.07, 0.3); snd.play('chain', [p.x, p.y, p.z], e[2]); }
        if (e[1] === this.myId) { this.chainN = e[2]; this.chainT = 1.6; if (e[2] === 1) this.banner('chainre', '#b8fff4'); this.hitT = 0.2; }
        break;
      }
      case E.OC: {
        const n = this.ents.get(e[1]);
        if (n) n.oc = e[2];
        const od = this.defs[e[1] === this.myId ? me.wi : n ? n.wi : -1] || {}, mg = od.ocM;      // a mode started by hand is a Manager Meltdown
        if (e[1] === this.myId) {
          snd.play(e[2] ? (mg ? 'mgr' : 'ocon') : 'ocoff');
          if (e[2]) { this.banner(mg ? 'mgr' : 'overch', mg ? '#ff7ad9' : '#b8fff4'); this.ocMax = me.oc || od.ocT || 5; if (od.chr & 4) this.chat.say('mgr', null, 2); if (mg && navigator.vibrate) navigator.vibrate(90); }
        } else if (this.entPos(e[1], P)) {
          this.heard(e[2] ? (mg ? 'mgr' : 'ocon') : 'ocoff', [P[0], P[1] + 1, P[2]]);
          if (e[2]) { fx.burst(P[0], P[1] + 1.2, P[2], 12, 3, mg ? MGCOL : OCCOL, 0.08, 0.4); if (od.chr & 4) this.chat.say('mgr', [P[0], P[1] + 2.4, P[2]], 2); }
        }
        break;
      }
      case E.SAY: this.say(e[1], e[2], e[3]); break;
      case E.END: {
        this.result = { kind: e[1], who: e[2] };
        const won = e[1] === 1 ? e[2] === this.myTeam : e[1] === 0 ? e[2] === this.myId : this.wave >= 5;
        this.result.won = won;
        snd.play(won ? 'win' : 'lose');
        if (this.app.onEnd) this.app.onEnd(this.result);
        break;
      }
    }
  }
  /** Big one-line announcement in the middle of the screen (HOOKED!, COMBO!, ...). */
  banner(key, col) { this.ban = { key, col, t: 1.5 }; }
  /** Glow colour of the weapon a player is holding. */
  glow(id) { const d = this.defs[id === this.myId ? this.me.wi : (this.ents.get(id) || {}).wi]; return d ? weaponColors(d).glow : [0.6, 1, 0.3]; }
  /** True inside a corruption field. */
  inField(x, y, z) { for (const f of this.fields) if (Math.hypot(f.x - x, f.y - y, f.z - z) < f.r) return true; return false; }
  /** Where a player's weapon ends (cables start here). */
  gunPos(id, out) {
    if (id === this.myId) return this.me.alive ? this.muzzle(out) : null;
    const e = this.ents.get(id);
    if (!e || !e.vis) return null;
    out[0] = e.x + Math.cos(e.yaw) * 0.9; out[1] = e.y + 1.25 * this.ph.scale; out[2] = e.z + Math.sin(e.yaw) * 0.9;
    return out;
  }
  /** Energy cable from a to b: a line in eight segments with a travelling wave; `slack` is how loosely it hangs. */
  cable(a, b, col, slack, t) {
    let px = a[0], py = a[1], pz = a[2];
    for (let i = 1; i <= 8; i++) {
      const k = i / 8, w = Math.sin(k * Math.PI) * slack;
      const x = a[0] + (b[0] - a[0]) * k + Math.sin(k * 9 + t * 22) * w * 0.5, y = a[1] + (b[1] - a[1]) * k - w + Math.cos(k * 7 + t * 17) * w * 0.4, z = a[2] + (b[2] - a[2]) * k + Math.cos(k * 9 + t * 22) * w * 0.5;
      this.fx.line(px, py, pz, x, y, z, col, 0.022);
      px = x; py = y; pz = z;
    }
  }
  say(code, a, b) { this.says.push({ code, a, b, t: 3.2 }); if (this.says.length > 3) this.says.shift(); if (code !== 'join') this.app.snd.play('count', null, 1.5); }

  /** Robot falls apart into its parts (the comedy death). */
  explodeBody(v, mine) {
    const parts = this.partsOf(v), w = this.world, sc = this.ph.scale;
    const x = mine ? this.me.x : v.x, y = mine ? this.me.y : v.y, z = mine ? this.me.z : v.z;
    for (const k of ['head', 'body', 'arm', 'arm', 'leg', 'leg']) {
      this.fx.chunk(parts[k], x, y + (k === 'head' ? 1.2 : 0.7) * sc, z, (Math.random() - 0.5) * 7, 3 + Math.random() * 5, (Math.random() - 0.5) * 7, w, sc * (k === 'head' && this.mods & MOD.BIGHEAD ? 1.9 : 1));
    }
    if (this.defs[v.wi]) this.fx.chunk(this.wmesh(v.wi, 1), x, y + 1.1 * sc, z, (Math.random() - 0.5) * 5, 4 + Math.random() * 3, (Math.random() - 0.5) * 5, w, 1.25);   // the weapon drops too
    this.fx.burst(x, y + 1, z, 16, 5, null, 0.08, 0.8, 1, true, 2);
  }

  tracer(m, ax, ay, az, bx, by, bz, col) {
    const fx = this.fx, d = Math.hypot(bx - ax, by - ay, bz - az);
    if (m.k === K.BEAM) { fx.beam(ax, ay, az, bx, by, bz, col, 0.09, 0.5); fx.beam(ax, ay, az, bx, by, bz, [1, 1, 1], 0.03, 0.3); for (let t = 1; t < d; t += 1.2) fx.spark(ax + (bx - ax) * t / d, ay + (by - ay) * t / d, az + (bz - az) * t / d, (Math.random() - 0.5), Math.random(), (Math.random() - 0.5), col, 0.07, 0.6); }
    else fx.beam(ax, ay, az, bx, by, bz, m.fx === 3 ? [1, 1, 1] : [1, 0.9, 0.55], m.dmg > 40 ? 0.035 : 0.018, m.dmg > 40 ? 0.25 : 0.07);
    if (d < 299) fx.impact(m.fx, bx, by, bz, col);
  }
  coneFx(x, y, z, dx, dy, dz, col) {
    for (let i = 0; i < 26; i++) { const s = 6 + Math.random() * 12; this.fx.spark(x + dx * 0.5, y + dy * 0.5, z + dz * 0.5, dx * s + (Math.random() - 0.5) * 6, dy * s + (Math.random() - 0.5) * 6, dz * s + (Math.random() - 0.5) * 6, col, 0.12, 0.35); }
  }

  // ---------------------------------------------------------------- local player

  eye(out) {
    const me = this.me, a = this.acc / DT;
    out[0] = lerp(this.px, me.x, a) + this.ex; out[1] = lerp(this.py, me.y, a) + this.ey + this.eyeH * this.ph.scale; out[2] = lerp(this.pz, me.z, a) + this.ez;
    return out;
  }
  aim(out) { const cp = Math.cos(this.pitch); out[0] = cp * Math.cos(this.yaw); out[1] = Math.sin(this.pitch); out[2] = cp * Math.sin(this.yaw); return out; }
  isEnemy(e) { return e.id !== this.myId && !(this.teams && e.team === this.myTeam); }

  /** Cosmetic part of firing, shown instantly; the server decides what was actually hit. */
  localFire(mi, k = 1) {
    const snd = this.app.snd, me = this.me, def = this.defs[me.wi];
    if (mi === -2) { snd.play('overheat'); this.ventT = 1.4; this.fx.shake = Math.min(1, this.fx.shake + 0.25); return; }
    if (mi === -3) { snd.play('cooled'); return; }
    if (mi === -4) { snd.play('modesw'); this.selT = 0.3; return; }
    if (mi === -5) return;                                  // special mode started by hand: the server's event does the rest
    if (mi < 0) {
      snd.play(def.heat || def.body === 10 ? 'recharge' : 'reload', null, def.reload);
      // a living magazine does not go quietly; now and then the change has a twist (cosmetic only, same duration)
      if (def.chr & 1) { this.relV = Math.random() < 0.45 ? 1 + ((Math.random() * 5) | 0) : 0; snd.play('grab'); if (def.chr & 4) { this.chat.say(me.mag[me.wi] ? 'rel' : 'empty', null, 2); if (this.relV === 5) this.relSay = def.reload * 0.7; } }
      return;
    }
    const m = def.modes[mi], set = this.app.set, fx = this.fx, col = weaponColors(def).glow;
    const ck = m.chg ? 0.5 + 0.5 * k : 1;                   // charged shots hit harder in every sense
    snd.shot(m, null, 0.6 * (m.chg ? 0.7 + 0.5 * k : 1));
    if (m.chg) snd.tone({ w: 0, f0: 90, f1: 35, d: 0.35, v: 0.5 * k });
    if (m.pc && k >= 1) { this.perfT = 1.6; snd.play('perfect'); }
    if (def.body === 10) { this.loadT = 0.35; if (me.mag[me.wi] > 0) snd.play('load'); }   // the magazine chambers the next spike
    if (m.flags & F.HOOK) snd.tone({ w: 2, f0: 300, f1: 1200, d: 0.3, v: 0.15 });           // cable paying out
    if (def.chr & 4 && !mi) { this.missN++; if (set.quips > 1) snd.voice(1, null, 0.09, me.oc > 0 ? 1.4 : 1); this.chat.say('fire', null, 1); }   // every wave is a syllable
    if (def.body > 11) {
      if (mi) { this.launchT = 0.35; snd.play('launch'); }                                  // the lower module kicks and lights up
      else { this.coreK = 1; this.sustK = Math.min(1, (this.sustK || 0) + 0.09); if (me.oc > 0) snd.tone({ w: 1, f0: 1400, f1: 500, d: 0.07, v: 0.16 }); }
    }
    this.vmKick = Math.min(1.8, this.vmKick + (0.3 + m.rec * 0.12) * ck);
    if (!set.motion) this.kick += m.rec * 0.012 * ck;
    fx.shake = Math.min(1, fx.shake + m.rec * 0.04 * ck);
    this.inspectT = 0;
    this.flash = 0.06;
    const E3 = this.eye([0, 0, 0]), A = this.aim([0, 0, 0]), c = this.cam;
    const mx = E3[0] + A[0] * 0.55 + c.right[0] * 0.17 - c.up[0] * 0.13, my = E3[1] + A[1] * 0.55 + c.right[1] * 0.17 - c.up[1] * 0.13, mz = E3[2] + A[2] * 0.55 + c.right[2] * 0.17 - c.up[2] * 0.13;
    if (m.k === K.CONE) { this.coneFx(mx, my, mz, A[0], A[1], A[2], col); snd.play('cone'); return; }
    if (m.k === K.PROJ) return;
    const sp = Math.tan(m.spread * Math.PI / 180), bx = [];
    for (let i = 0; i < m.n; i++) {
      const a = (Math.random() - Math.random()) * sp, b = (Math.random() - Math.random()) * sp;
      let dx = A[0] + c.right[0] * a + c.up[0] * b, dy = A[1] + c.right[1] * a + c.up[1] * b, dz = A[2] + c.right[2] * a + c.up[2] * b;
      const l = Math.hypot(dx, dy, dz);
      dx /= l; dy /= l; dz /= l;
      let t = rayWorld(this.world, E3[0], E3[1], E3[2], dx, dy, dz, 300);
      if (m.k !== K.BEAM) for (const e of this.ents.values()) {
        if (e.dead || !(e.flags & 1) || !this.isEnemy(e)) continue;
        this.ebox(e, bx);
        const tt = rayBox(E3[0], E3[1], E3[2], dx, dy, dz, bx[0], bx[1], bx[2], bx[3], bx[4], bx[5], t);
        if (tt >= 0 && tt < t) t = tt;
      }
      this.tracer(m, mx, my, mz, E3[0] + dx * t, E3[1] + dy * t, E3[2] + dz * t, col);
    }
  }
  ebox(e, o) {
    const sc = this.ph.scale, hw = PH.hw * sc * 1.15, h = (e.flags & 4 ? PH.hc : PH.h) * sc;
    o[0] = e.x - hw; o[1] = e.y; o[2] = e.z - hw; o[3] = e.x + hw; o[4] = e.y + h; o[5] = e.z + hw;
  }

  /** Find the enemy nearest to the crosshair (for aim friction, auto-fire and the name tag). */
  scanTarget() {
    const E3 = this.eye([0, 0, 0]), A = this.aim([0, 0, 0]), sc = this.ph.scale;
    let best = null, ba = 0.14;
    for (const e of this.ents.values()) {
      if (e.dead || !(e.flags & 1) || !this.isEnemy(e) || !e.vis) continue;
      const tx = e.x - E3[0], ty = e.y + 1.1 * sc - E3[1], tz = e.z - E3[2], d = Math.hypot(tx, ty, tz);
      if (d < 0.5 || d > 80) continue;
      const ang = Math.acos(clamp((tx * A[0] + ty * A[1] + tz * A[2]) / d, -1, 1));
      if (ang < ba && rayWorld(this.world, E3[0], E3[1], E3[2], tx / d, ty / d, tz / d, d) >= d - 0.05) { ba = ang; best = e; this.tDist = d; this.tYaw = Math.atan2(tz, tx); this.tPitch = Math.atan2(ty, Math.hypot(tx, tz)); }
    }
    this.target = best; this.tAng = ba;
    const lvl = Math.min(this.app.set.assist, this.cfg.maxAssist);
    const cone = (lvl === 2 ? 5.2 : lvl === 1 ? 1.8 : 0) * Math.PI / 180;
    // "on target": the server-side assist will bend the shot, or the crosshair is physically on the body
    this.onTarget = !!best && (ba < Math.max(cone, Math.atan(0.45 * sc / this.tDist)));
  }

  /** Apply a look delta in radians (already scaled by sensitivity). Aim assist slows the view near enemies. */
  look(dx, dy) {
    const lvl = Math.min(this.app.set.assist, this.cfg ? this.cfg.maxAssist : 0);
    let k = this.zoomK > 0.5 ? 0.45 : 1;
    if (lvl && this.target && this.tAng < 0.1) k *= lvl === 2 ? 0.5 : 0.75;
    this.yaw += dx * k;
    this.pitch = clamp(this.pitch - dy * k, -1.5, 1.5);
  }

  tickInput() {
    const app = this.app, me = this.me, set = app.set, inp = app.input.sample();
    let b = inp.b;
    if (this.wantW !== 255 && inp.w === 255) inp.w = this.wantW;
    this.wantW = 255;
    // holdW: a weapon to equip as soon as possible (test range); cleared once held or when the player picks another
    if (this.holdW != null) { if (inp.w !== 255 || me.wi === this.holdW) this.holdW = null; else if (me.alive) inp.w = this.holdW; }
    if (set.autofire && this.cfg.maxAssist > 0 && this.onTarget && me.alive && this.tDist < 70 && !(b & B.ALT)) b |= B.FIRE;   // a deliberate special beats the automatic trigger
    if (set.autoSprint && inp.f > 100) b |= B.SPRINT;
    const c = quantCmd({ b, f: inp.f, s: inp.s, yaw: this.yaw, pitch: this.pitch, w: inp.w });
    c.seq = this.seq = (this.seq + 1) & 65535;
    this.px = me.x; this.py = me.y; this.pz = me.z;
    if (me.alive && this.phase !== PHASE.END) {
      this.sim1(c, false);
      if (me.ground) { this.stepD += Math.hypot(me.vx, me.vz) * DT; if (this.stepD > 2.4) { this.stepD = 0; app.snd.play('step'); } }
    }
    this.cmds.push(c);
    if (this.cmds.length > 90) this.cmds.shift();
    return c;
  }

  // ---------------------------------------------------------------- frame

  frame(dt) {
    const app = this.app;
    if (this.local && this.room && !app.paused) this.room.update(dt);
    this.pump();
    if (!this.active) return;
    const me = this.me, st = this.stats;
    st.t += dt;
    if (st.t >= 1) { st.inRate = st.in / st.t; st.outRate = st.out / st.t; st.in = st.out = 0; st.t = 0; }
    if (!(this.local && app.paused)) {
      this.stime += dt * 60;
      this.acc += dt;
      let n = 0;
      const out = [];
      while (this.acc >= DT && n++ < 6) { this.acc -= DT; out.push(this.tickInput()); }
      if (this.acc > DT) this.acc = 0;
      if (out.length) {
        const w = new Writer(16 + out.length * 8);
        w.u8(C.INPUT).u16(this.seq).u32(Math.max(0, Math.floor(this.stime - this.delay))).u8(out.length);
        for (const c of out) writeCmd(w, c);
        this.sendFn(w.out());
      }
    }
    this.update(dt);
    this.render(dt);
  }

  update(dt) {
    const me = this.me, set = this.app.set, fx = this.fx, w = this.world, rt = this.stime - this.delay, snd = this.app.snd, t = performance.now() / 1000, sc = this.ph.scale;
    // other players: interpolate between snapshots, derive animation state
    for (const e of this.ents.values()) {
      const b = e.buf;
      while (b.length > 2 && b[1].t <= rt) b.shift();
      if (b.length) {
        const a = b[0], c = b[1] || a, k = c.t > a.t ? clamp((rt - a.t) / (c.t - a.t), 0, 1) : 1;
        e.x = lerp(a.x, c.x, k); e.y = lerp(a.y, c.y, k); e.z = lerp(a.z, c.z, k);
        e.yaw = a.yaw + angDiff(a.yaw, c.yaw) * k; e.pitch = lerp(a.pitch, c.pitch, k);
      }
      const sp = Math.hypot(e.x - e.lx, e.z - e.lz) / Math.max(dt, 0.001);
      e.speed += (Math.min(sp, 14) - e.speed) * Math.min(1, dt * 10);
      e.lx = e.x; e.lz = e.z;
      if (e.flags & 2) { e.walk += e.speed * dt * 2.1; if (e.air > 0.25) e.squash = 0.25; e.air = 0; } else e.air += dt;
      e.squash = Math.max(0, e.squash - dt * 1.5);
      if (e.hitT > 0) e.hitT -= dt;
      if (e.fireT > 0) e.fireT -= dt;
    }
    // doors follow player positions exactly like on the server
    const list = [];
    for (const e of this.ents.values()) if (e.id !== this.myId && e.flags & 1) list.push({ alive: true, x: e.x, y: e.y, z: e.z });
    if (me.alive) list.push({ alive: true, x: me.x, y: me.y, z: me.z });
    updateDoors(w, list, dt);
    // projectiles: integrate locally between server events
    for (const p of this.proj.values()) {
      p.age += dt; p.spin += dt * 9;
      // thrown devices count down on their display, with a beep every half second (faster at the end)
      if (p.m.ps === 9) { const a = Math.ceil(p.life * (p.life < 0.6 ? 6 : 2)); p.life -= dt; if (Math.ceil(p.life * (p.life < 0.6 ? 6 : 2)) !== a) snd.play('beep', [p.x, p.y, p.z], p.life < 0.6 ? 1.5 : 1); }
      if (p.stuck) continue;
      p.vy -= PH.grav * p.m.grav * dt * (this.mods & MOD.MOON ? 0.32 : 1);
      const sp = Math.hypot(p.vx, p.vy, p.vz), len = sp * dt;
      if (sp > 0.01) {
        const t = rayWorld(w, p.x, p.y, p.z, p.vx / sp, p.vy / sp, p.vz / sp, len);
        const k = hit.s ? Math.max(0, t - 0.02) / sp : dt;       // wait at the wall for the server's verdict
        p.x += p.vx * k; p.y += p.vy * k; p.z += p.vz * k;
      }
      if (p.m.ps === 1 || p.m.fx === 5) fx.spark(p.x, p.y, p.z, (Math.random() - 0.5), 0.5, (Math.random() - 0.5), p.m.ps === 3 ? [1, 0.9, 0.3] : [1, 0.55, 0.15], 0.1, 0.3);
      else if (p.m.flags & F.PULL) fx.spark(p.x + (Math.random() - 0.5) * 3, p.y + (Math.random() - 0.5) * 3, p.z + (Math.random() - 0.5) * 3, 0, 0, 0, p.col, 0.06, 0.25);
      else if (Math.random() < 0.5) fx.spark(p.x, p.y, p.z, 0, 0, 0, p.col, p.sz * 0.5, 0.18);
      // energy shots leave a short glowing streak
      if ((p.m.ps === 4 || (p.glb && p.m.ps === 11)) && Math.hypot(p.x - p.lx, p.y - p.ly, p.z - p.lz) > 0.3) { fx.beam(p.lx, p.ly, p.lz, p.x, p.y, p.z, p.col, p.sz * 0.22, 0.09); p.lx = p.x; p.ly = p.y; p.lz = p.z; }
    }
    this.chargeFx(dt);
    fx.budget = [0.4, 0.75, 1][set.gfx];
    fx.update(dt);
    // ---- tethers: the cable from the gun to the flying spike, then to the catch (elastic at first, then taut)
    const A = [0, 0, 0], Bp = [0, 0, 0];
    this.vict = new Set();
    for (const p of this.proj.values()) if (p.m.flags & F.HOOK && this.gunPos(p.o, A)) this.cable(A, [p.x, p.y, p.z], p.col, 0.3, t);
    for (const [o, T] of this.teth) {
      T.t += dt;
      this.vict.add(T.v);
      if (T.t > 6 || !this.entPos(T.v, Bp)) { this.teth.delete(o); continue; }
      if (T.v === this.myId) this.eye(Bp), Bp[1] -= 0.45; else Bp[1] += sc;
      if (this.gunPos(o, A)) this.cable(A, Bp, this.glow(o), 0.06 + 0.5 * Math.exp(-T.t * 5), t);
      if (Math.random() < 0.5) fx.spark(Bp[0], Bp[1], Bp[2], (Math.random() - 0.5) * 2, 1, (Math.random() - 0.5) * 2, this.glow(o), 0.06, 0.3);
      if ((o === this.myId || T.v === this.myId) && (T.s = (T.s || 0) - dt) <= 0) { T.s = 0.09; snd.play('reel', null, 1 + T.t); }
    }
    this.pullK += ((me.tb ? 1 : 0) - this.pullK) * Math.min(1, dt * 12);
    // ---- corruption fields: drifting pixels, digital trails behind whoever is inside, nonsense blips for the victim
    for (let i = this.fields.length - 1; i >= 0; i--) {
      const f = this.fields[i];
      if ((f.t -= dt) <= 0) { this.fields.splice(i, 1); continue; }
      if (Math.random() < 0.7 * fx.budget) { const a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * f.r; fx.spark(f.x + Math.cos(a) * r, f.y + Math.random() * 2.5, f.z + Math.sin(a) * r, 0, 0.8, 0, f.col, 0.07, 0.6, 0, false, true); }
    }
    if (this.fields.length) for (const e of this.ents.values()) if (e.vis && e.speed > 1 && Math.random() < 0.4 && this.inField(e.x, e.y + 0.9, e.z)) fx.spark(e.x, e.y + 0.4 + Math.random() * sc, e.z, 0, 0, 0, [1, 0.4, 0.9], 0.09, 0.45, 0, false, true);
    if (me.gl > 0 && me.alive && (this.glT = (this.glT || 0) - dt) <= 0) { this.glT = 0.35 + Math.random() * 0.5; snd.tone({ w: (Math.random() * 4) | 0, f0: 200 + Math.random() * 1800, f1: 200 + Math.random() * 1800, d: 0.07, v: 0.1 }); }
    // ---- Critical Bug: pixel rain around the camera for its eight seconds
    if (this.bugT > 0) { this.bugT -= dt; if (Math.random() < 0.6 * fx.budget) fx.spark(me.x + (Math.random() - 0.5) * 24, me.y + 9, me.z + (Math.random() - 0.5) * 24, 0, -3, 0, HUES[(Math.random() * 3) | 0], 0.1, 1.6, 0.6, false, true); }
    // ---- aim preview for thrown devices: a dotted arc to the first thing it will touch, and the blast size there
    const dw = this.defs[me.wi], dm = dw && dw.modes[dw.tog ? me.sel : 0];
    this.land = null;
    // touch: the ALT button of a two-protocol device shows which protocol is selected
    const ab = this.app.input.btn && this.app.input.btn.alt;
    if (ab) { ab.l0 = ab.l0 || ab.textContent; const al = dw && dw.tog ? '2' + me.sel : dw && dw.am2 ? dw.ocM && me.en >= 100 && me.oc <= 0 ? '☎' : ((this.inf || me.am2[me.wi]) && me.cd2 > 0 ? Math.ceil(me.cd2) + 's' : '◉' + (this.inf ? '' : me.am2[me.wi])) : ab.l0; if (ab.textContent !== al) ab.textContent = al; }
    if (dm && dm.grav && dm.rad && set.traj !== false && me.alive && me.rl <= 0 && this.cam.right) {
      const E3 = this.eye(A), D = this.aim(Bp), st = this.app.input.isTouch ? 0.09 : 0.05;
      let x = E3[0] + D[0] * 0.5, y = E3[1] - 0.12 + D[1] * 0.5, z = E3[2] + D[2] * 0.5, vx = D[0] * dm.spd, vy = D[1] * dm.spd, vz = D[2] * dm.spd;
      for (let i = 0; i < dm.life / st; i++) {
        vy -= PH.grav * dm.grav * st * (this.mods & MOD.MOON ? 0.32 : 1);
        const sp = Math.hypot(vx, vy, vz), d = rayWorld(w, x, y, z, vx / sp, vy / sp, vz / sp, sp * st), k = d / sp;
        if (i & 1) fx.line(x, y, z, x + vx * k, y + vy * k, z + vz * k, modeCol(dw, dw.tog ? me.sel : 0), 0.02);
        x += vx * k; y += vy * k; z += vz * k;
        if (hit.s) break;
      }
      this.land = [x, y, z, dm.rad];
    }
    // timers
    const dec = (k) => { if (this[k] > 0) this[k] = Math.max(0, this[k] - dt); };
    dec('hitT'); dec('killT'); dec('hurtT'); dec('flash'); dec('errT'); dec('selT'); dec('stabT'); dec('loadT'); dec('chainT'); dec('popT');
    if (this.ban && (this.ban.t -= dt) <= 0) this.ban = null;
    if (this.deadT > 0) this.deadT += dt;
    this.kick *= Math.max(0, 1 - dt * 9); this.vmKick *= Math.max(0, 1 - dt * 11); this.dip *= Math.max(0, 1 - dt * 8);
    this.ex *= Math.max(0, 1 - dt * 12); this.ey *= Math.max(0, 1 - dt * 12); this.ez *= Math.max(0, 1 - dt * 12);
    for (const k of ['feed', 'says', 'nums', 'dmgDir', 'sndDir', 'medals']) { const a = this[k]; for (let i = a.length - 1; i >= 0; i--) if ((a[i].t -= dt) <= 0) a.splice(i, 1); }
    if (this.pickMsg && (this.pickMsg.t -= dt) <= 0) this.pickMsg = null;
    this.eyeH += ((me.crouch ? PH.eyeC : PH.eye) - this.eyeH) * Math.min(1, dt * 14);
    this.zoomK += ((me.zoom && me.alive ? 1 : 0) - this.zoomK) * Math.min(1, dt * 14);
    if (me.wi !== this.lastWi) { this.lastWi = me.wi; this.swT = 0.22; snd.play('switch'); if (dw && dw.body > 9) snd.play(dw.body > 10 ? 'modesw' : 'load'); }
    if (this.swT > 0) this.swT -= dt;
    const moving = me.ground && me.alive ? Math.hypot(me.vx, me.vz) : 0;
    this.bob += moving * dt * 1.9;
    this.scanTarget();
    // generous assist gently pulls the view toward the target on touch and gamepad
    if (this.target && Math.min(set.assist, this.cfg.maxAssist) === 2 && this.app.input.analogLook && me.alive) {
      const k = Math.min(1, dt * 2.2);
      this.yaw += angDiff(this.yaw, this.tYaw) * k * 0.6; this.pitch += (this.tPitch - this.pitch) * k * 0.4;
    }
  }

  /** Position of the first-person muzzle in the world (for effects). */
  muzzle(out) {
    const E3 = this.eye(out), A = this.aim([0, 0, 0]), c = this.cam;
    if (!c.right) return out;
    for (let i = 0; i < 3; i++) out[i] = E3[i] + A[i] * 0.6 + c.right[i] * 0.2 - c.up[i] * 0.16;
    return out;
  }
  /** Feedback while a shot is being charged or the weapon is venting: rising tone, swirling sparks, steam. */
  chargeFx(dt) {
    const me = this.me, def = this.defs[me.wi], fx = this.fx, snd = this.app.snd;
    if (!def || !me.alive) { this.chT = 0; return; }
    const m = def.modes[me.chm], P = [0, 0, 0];
    if (me.ch > 0 && m && m.chg) {
      const k = Math.min(1, me.ch / m.chg), col = weaponColors(def).glow;
      this.chK = k;
      this.chT = (this.chT || 0) - dt;
      if (this.chT <= 0) {                                  // a tone that climbs with the charge, then pulses when full
        this.chT = k < 1 ? 0.085 : 0.16;
        snd.tone({ w: 2, f0: 160 + 900 * k, f1: 190 + 1000 * k, d: 0.1, v: 0.1 + 0.12 * k, n: 0.05 });
        if (k >= MIN_CHARGE && !this.chReady) { this.chReady = true; snd.play('ui'); }
        // perfect-charge window: tell the player the moment it opens
        const inWin = m.pc && me.ch >= m.chg && me.ch <= m.chg + perfectWindow(me);
        if (inWin && !this.chWin) snd.tone({ w: 3, f0: 1320, f1: 1320, d: 0.09, v: 0.3 });
        this.chWin = inWin;
      }
      this.muzzle(P);
      for (let i = 0; i < 2; i++) {                         // sparks spiralling into the barrel
        const a = Math.random() * 6.283, r = 0.16 * (1.2 - k * 0.5), c = this.cam;
        const ox = (c.right[0] * Math.cos(a) + c.up[0] * Math.sin(a)) * r, oy = (c.right[1] * Math.cos(a) + c.up[1] * Math.sin(a)) * r, oz = (c.right[2] * Math.cos(a) + c.up[2] * Math.sin(a)) * r;
        fx.spark(P[0] + ox, P[1] + oy, P[2] + oz, -ox * 5, -oy * 5, -oz * 5, k > 0.95 ? [1, 1, 1] : col, 0.005 + 0.006 * k, 0.2);
      }
    } else { this.chK = 0; this.chReady = false; this.chWin = false; }
    if (this.perfT > 0) this.perfT -= dt;
    // electric weapons hum quietly while held
    if (def.body === 9 && (this.humT = (this.humT || 0) - dt) <= 0) { this.humT = 0.9 + Math.random() * 0.5; snd.tone({ w: 2, f0: 58, f1: 62, d: 0.5, v: 0.035, a: 0.15 }); if (Math.random() < 0.4) snd.tone({ w: 4, f0: 1800, f1: 900, d: 0.03, v: 0.04, bp: 1 }); }
    // VOLT-CLUSTER: the core hums (faster when overcharged), the launcher clicks when it is ready again
    // weapons with a character: complaints when idle or when the shots keep missing, a mutter as the mood worsens,
    // a reaction to being looked at (one time in a hundred: the review)
    this.chat.step(dt);
    if (def.chr & 4 && me.alive) {
      this.idleT = Math.hypot(me.vx, me.vz) > 0.5 || me.fh || this.yaw !== this.idleY ? 0 : this.idleT + dt;
      this.idleY = this.yaw;
      if (this.idleT > 12) { this.idleT = 0; this.chat.say('idle'); }
      if (this.missN >= 16) { this.missN = 0; this.chat.say('miss'); }
      const md = mood(me.en);
      if (md !== this.moodN) { if (md > this.moodN && md < 4 && me.oc <= 0) this.chat.say('mut'); this.moodN = md; }
      if (this.inspectT > 2.3 && !this.insOn) { this.insOn = 1; this.insV = Math.random() < 0.01 ? 1 : 0; this.chat.say(this.insV ? 'star' : 'look', null, 2); if (def.chr & 2) snd.play('squeak'); }
      if (this.inspectT <= 0) this.insOn = 0;
      if (this.relSay > 0 && (this.relSay -= dt) <= 0) this.chat.say('rel', null, 2);
    }
    // a gauge that waits for the button: from three quarters up the weapon whines higher and higher and throws sparks
    if (def.ocM && me.alive && (me.en >= 75 || me.oc > 0)) {
      if (me.oc <= 0 && (this.humT = (this.humT || 0) - dt) <= 0) { this.humT = 0.75 - me.en * 0.005; snd.tone({ w: 0, f0: 150 + me.en * 5, f1: 190 + me.en * 6, d: 0.22, v: 0.05, a: 0.05 }); }
      if (!this.app.set.motion && Math.random() < (me.oc > 0 ? 0.6 : 0.25) && this.muzzle(P)) fx.spark(P[0] - this.cam.fwd[0] * (0.2 + Math.random() * 0.5), P[1] - this.cam.fwd[1] * 0.4 - 0.05, P[2] - this.cam.fwd[2] * (0.2 + Math.random() * 0.5), (Math.random() - 0.5) * 0.6, 0.3 + Math.random() * 0.6, (Math.random() - 0.5) * 0.6, Math.random() < 0.5 ? MGCOL : [1, 0.25, 0.2], 0.014, 0.25);
    }
    if (def.body > 11) {
      if (def.body === 12 && (this.humT = (this.humT || 0) - dt) <= 0) { this.humT = me.oc > 0 ? 0.28 : 1.1; snd.tone({ w: 0, f0: me.oc > 0 ? 220 : 110, f1: me.oc > 0 ? 330 : 116, d: me.oc > 0 ? 0.25 : 0.6, v: me.oc > 0 ? 0.06 : 0.03, a: 0.1 }); }
      const rdy = me.cd2 <= 0 && me.am2[me.wi] > 0;
      if (rdy && this.altRdy === false && me.alive) { snd.play('load'); this.launchT = -0.3; }
      this.altRdy = rdy;
      if (def.body === 12 && me.oc > 0 && me.alive && !this.app.set.motion && Math.random() < 0.5 && this.muzzle(P)) fx.spark(P[0] - this.cam.fwd[0] * Math.random() * 0.5, P[1] - this.cam.fwd[1] * Math.random() * 0.5 + 0.03, P[2] - this.cam.fwd[2] * Math.random() * 0.5, (Math.random() - 0.5) * 0.6, Math.random() * 0.6, (Math.random() - 0.5) * 0.6, OCCOL, 0.012, 0.18);
    } else this.altRdy = null;
    this.coreK = Math.max(0, (this.coreK || 0) - dt * 7); this.sustK = Math.max(0, (this.sustK || 0) - dt * 0.6);
    if (this.launchT > 0) this.launchT = Math.max(0, this.launchT - dt); else if (this.launchT < 0) this.launchT = Math.min(0, this.launchT + dt);
    if (this.ventT > 0) {
      this.ventT -= dt;
      this.muzzle(P);
      if (Math.random() < 0.6) fx.spark(P[0], P[1] - 0.02, P[2], (Math.random() - 0.5) * 0.4, 0.5 + Math.random() * 0.4, (Math.random() - 0.5) * 0.4, [0.9, 0.9, 0.95], 0.04, 0.6, -0.2, true);
    }
    if (this.inspectT > 0) this.inspectT -= dt;
    // other players charging: a growing glow at their weapon
    for (const e of this.ents.values()) if (e.id !== this.myId && e.flags & 64 && e.flags & 1 && e.vis && Math.random() < 0.5) {
      const d = this.defs[e.wi];
      fx.spark(e.x + Math.cos(e.yaw) * 0.8, e.y + 1.25 * this.ph.scale, e.z + Math.sin(e.yaw) * 0.8, 0, 0.3, 0, d ? weaponColors(d).glow : [1, 1, 1], 0.2, 0.15);
    }
  }
  /**
   * The decorative characters of a weapon in first person: the magazine that is a person and the mascot; on the
   * BLAST-BLAH also the canister and the tuft of hair. Everything here is cosmetic and driven by local state.
   */
  chr(def, t, tint, ins) {
    const R = this.R, me = this.me, S = def.size, A = chrAt(def), wi = me.wi, set = this.app.set, calm = set.motion ? 0.3 : 1, shot = this.coreK || 0;
    const md = me.oc > 0 && def.ocM ? 1 : 0, rage = md ? 1 : def.en ? me.en / 100 : 0, talk = this.chat.talk > 0 || shot > 0.3;
    // one piece: its hinge inside the parent, three angles, a stretch; the result stays in `out` for its own children
    const put = (n, par, out, x, y, yaw, pit, rol, sx = 1, sy = 1, sz = 1, tn = tint) => { const g = this.wmesh(wi, 0, n); trs(M4, x * S, y * S, 0, yaw, pit, rol, sx, sy, sz); mul(out, par, M4); if (g) R.draw(g, out, tn); };
    if (def.body === 13) {
      const k = 1 + shot * 0.07 + md * 0.05 * Math.sin(t * 30) * calm, lt = this.launchT > 0 ? Math.sin(this.launchT / 0.35 * Math.PI) : 0;
      put(3, M0, M3, A.can[0] - lt * 0.07, A.can[1], 0, 0, 0, 1, k, k, lt ? [1.5, 1.5, 1.5, lt * 0.5] : tint);                            // the canister beats with every shot and kicks when it launches
      put(4, M0, M3, A.tas[0], A.tas[1], 0, (Math.sin(t * 2.2) * 0.1 + Math.sin(this.bob) * 0.12 + shot * 0.3) * calm, 0);              // the tuft sways
    }
    if (def.chr & 2) put(14, M0, M3, A.masc[0], A.masc[1], md ? t * 14 * calm : Math.sin(t * 1.7) * 0.25, (Math.sin(t * 3) * 0.07 + shot * 0.25 * Math.sin(t * 50)) * calm + ins * Math.sin(t * 16) * 0.3, 0);
    if (!(def.chr & 1)) return;
    // reload: the old magazine is dragged out protesting, a new one comes up and folds its arms
    const rk = me.rl > 0 ? 1 - me.rl / def.reload : 1, v = me.rl > 0 ? this.relV : 0, after = rk > 0.8 && rk < 1;
    if (rk >= 0.3 && rk < 0.5) return;
    let out = rk < 0.3 ? rk / 0.3 : Math.max(0, 1 - (rk - 0.5) / 0.3);
    if (v === 1 && rk < 0.3) out = out * out * out + Math.sin(t * 60) * 0.03;                                                           // variant: she clings to the weapon
    const flail = me.rl > 0 && rk < 0.5 ? 1 : md ? 1 : rage >= 0.75 ? 0.7 : rage >= 0.5 ? 0.4 : 0, fa = (2 + Math.sin(t * 26) * 0.6) * flail;
    const kt = tint && !md ? tint : md ? (set.flash && (t * 9) & 1 ? [1.8, 0.9, 1.5, 0.15] : MELT) : rage >= 0.25 ? [1 + 0.12 * (1 + Math.sin(t * 6)) * rage, 0.94, 0.97, 0] : null;
    put(6, M0, M5, A.mag[0] + 0.12 * out, A.mag[1] - 0.3 * out, -0.5 * out, 0.6 * out, 0, 1, 1, 1, kt);
    const hy = (rage >= 0.25 ? Math.sin(t * (md ? 24 : 5)) * 0.2 * rage * calm : 0) + ins * 0.7 + (v === 4 && after ? Math.sin(t * 22) * 0.4 : 0);   // head: shaking with rage, turning to the camera, variant: "no, no, no"
    put(7, M5, M6, A.neck[0] * KS, A.neck[1] * KS, hy, 0, talk ? Math.sin(t * 20) * 0.06 : 0, 1, 1, 1, kt);
    const open = talk ? 0.5 + 0.5 * Math.sin(t * 34) : rage * 0.3 * Math.abs(Math.sin(t * 3));
    put(8, M6, M3, 0, 0.03 * KS, 0, 0, 0, 1 + open * 0.4, 1 + open * 3.5);                                                                     // mouth
    put(9, M6, M3, 0, (A.face[1] + 0.045 - rage * 0.008) * KS, 0, 0, 0, 1, 1 + rage * 1.3);                                                      // eyebrows drop and steepen
    put(12, M6, M3, (rage >= 0.5 || shot > 0.3 ? Math.sin(t * 70) * 0.004 * calm : 0), (A.face[1] + 0.012 - ins * 0.022 + (v === 3 && after ? Math.sin((rk - 0.8) * 5 * Math.PI) * 0.02 : 0)) * KS, 0, 0, 0, 1, 1, 1, md && set.flash && (t * 10) & 1 ? [2, 2, 2, 0.3] : kt);   // glasses: rattling, lowered for the look of disapproval, variant: pushed back up
    put(13, M6, M3, 0, 0.045 * KS, 0, (Math.sin(t * 4.5) * 0.15 + hy * 0.3) * calm, 0);                                                        // earrings
    put(10, M5, M3, A.armL[0] * KS, A.armL[1] * KS, 0, flail ? -fa : -0.12, 0, 1, 1, 1, kt);                                                        // arms: folded, or in the air
    put(11, M5, M3, A.armR[0] * KS, A.armR[1] * KS, v === 2 && after ? 1.2 : 0, flail ? fa : 0.12, 0, 1, 1, 1, kt);                                 // variant: a finger pointed at the player
  }
  /** Tint for a weapon's energy cells: cyan at rest, white while charging, red as it heats, dark while recharging. */
  cellTint(heat, charge, oh, reloadK, t, out) {
    const h = Math.min(1, heat / 100);
    let r = 1 + h * 4, g = 1 - h * 0.4, b = 1 - h * 0.9, add = charge * 0.75 + h * 0.12;     // heat: cyan -> yellow -> orange
    if (oh) { const p = 0.55 + 0.45 * Math.sin(t * 16); r *= p; g *= p; b *= p; }
    if (reloadK > 0) { const kk = reloadK < 0.75 ? 0.12 : 0.12 + (reloadK - 0.75) * 6; r *= kk; g *= kk; b *= kk; if (reloadK > 0.9) add += (reloadK - 0.9) * 6; }   // cells go dark, then flash back on
    out[0] = r; out[1] = g; out[2] = b; out[3] = add;
    return out;
  }

  /** Light colour of a Data Bomb style device right now: violet during an Error 404, yellow during a Critical Bug. */
  /** VOLT-CLUSTER core: slow pulse at rest, a flash per shot, a faster pulse in sustained fire, white-turquoise when overcharged. */
  voltTint(oc, shot, sust, t, out) {
    const p = 0.5 + 0.5 * Math.sin(t * (oc ? 16 : 2.5 + sust * 14)), k = this.app.set.motion ? 0.5 : p;
    out[0] = oc ? 1.7 : 0.8 + 0.2 * k; out[1] = oc ? 1.25 : 0.8 + 0.2 * k; out[2] = oc ? 1.3 : 0.8 + 0.2 * k;
    out[3] = (oc ? 0.35 + 0.3 * k : 0.05 * k + sust * 0.12) + shot * 0.4;
    return out;
  }
  devCol(def, mi, out) {
    const c = this.errT > 0 ? VIOLET : this.bugT > 6.5 ? [1, 0.85, 0.2] : modeCol(def, mi);
    out[0] = c[0]; out[1] = c[1]; out[2] = c[2]; out[3] = 0.15;
    return out;
  }
  /** What every device display says on top of its own number: ERR / BUG while those events run. */
  devText(own) { return this.errT > 0 ? 'ERR' : this.bugT > 6.5 ? 'BUG' : own; }
  /**
   * Draw the seven-segment display of a device whose matrix is M (device units, facing +Z), on both faces,
   * with the two zigzag "data" lines; `fast` makes the zigzags run quicker (armed, or switching mode).
   */
  display(M, txt, col, t, fast) {
    const R = this.R, n = txt.length, w = n > 2 ? 0.085 : 0.11, pitch = w * 0.78, zig = this.mesh('z' + (((t * (fast ? 14 : 5)) | 0) & 1), () => zigMesh(((t * (fast ? 14 : 5)) | 0) & 1));
    for (const sd of [1, -1]) {
      const yaw = sd > 0 ? 0 : Math.PI;
      for (let i = 0; i < n; i++) { trs(M4, sd * ((i - n / 2) * pitch + 0.012), -0.055, sd * 0.073, yaw, 0, 0, w, 0.11, 1); R.draw(this.mesh('g' + txt[i], () => glyphMesh(txt[i])), mul(M2, M, M4), col); }
      for (const y of [0.065, -0.1]) { trs(M4, sd * -0.135, y, sd * 0.073, yaw, 0, 0, 0.27, 0.2, 1); R.draw(zig, mul(M2, M, M4), col); }
    }
  }
  /**
   * The SPIKE-X's spikes in first person (M0 = weapon matrix): the spares in front of the magazine follow the
   * real ammo count, the next one travels up into the chamber after a shot, and a reload grows them back.
   */
  spikes(def, ins) {
    const me = this.me, R = this.R, sz = def.size, mesh = this.mesh('j' + me.wi + '|0', () => projMesh(8, def, 0));
    const mag = me.mag[me.wi], rk = me.rl > 0 ? 1 - me.rl / def.reload : 0, ld = this.loadT / 0.35, n = clamp(mag - 1, 0, 3);
    const put = (x, y, l) => { trs(M2, x * sz, y * sz, 0, 0, 0, 0, l * sz); R.draw(mesh, mul(M3, M0, M2)); };
    for (let i = 1; i <= 3; i++) {
      const k = i <= n ? 1 : clamp((rk - 0.3 - i * 0.15) * 8, 0, 1);       // spares pop back one by one during the reload
      if (k > 0) put(SPIKES[i][0] + 0.09 * Math.max(0, Math.sin((ins * 3 - i * 0.4) * Math.PI)) * (ins > 0 ? 1 : 0), SPIKES[i][1], SPIKES[i][2] * k);
    }
    const a = SPIKES[0], b = SPIKES[Math.min(3, n + 1)];
    if (mag > 0) put(lerp(a[0], b[0], ld * ld) - 0.12 * Math.sin(ins * Math.PI) ** 2, lerp(a[1], b[1], Math.min(1, ld * 1.6)), lerp(a[2], b[2], ld));
    else if (rk > 0.9) put(a[0], a[1], a[2] * (rk - 0.9) * 10);
  }

  partsOf(e) {
    const team = this.teams ? e.team : 0, key = 'p' + e.hue + '|' + (e.mob ? 1 : 0) + '|' + team;
    let p = this.cache.get(key);
    if (!p) { const d = floppyParts(e.hue, e.mob, team); p = {}; for (const k in d) p[k] = this.R.mesh(d[k]); this.cache.set(key, p); }
    return p;
  }
  /** Weapon GPU mesh. lod 1 = simplified (other players); part 2 = energy cells only (null for most weapons). */
  wmesh(i, lod = 0, part = 0) {
    const key = 'w' + i + '|' + lod + part;
    if (!this.cache.has(key)) { const d = weaponMesh(this.defs[i], lod, part); this.cache.set(key, d ? this.R.mesh(d) : null); }
    return this.cache.get(key);
  }

  render(dt) {
    const R = this.R, me = this.me, set = this.app.set, fx = this.fx, cam = this.cam, w = this.world, sc = this.ph.scale;
    const cv = R.canvas, aspect = cv.width / cv.height, t = performance.now() / 1000;
    const E3 = this.eye([0, 0, 0]);
    let yaw = this.yaw, pitch = this.pitch + this.kick, roll = 0;
    const motion = !set.motion;
    if (me.alive) {
      if (motion) { E3[1] += Math.sin(this.bob * 2) * 0.035 * Math.min(1, Math.hypot(me.vx, me.vz) / 7) - this.dip; }
      const sh = fx.shake * set.shake;
      if (sh > 0) { yaw += (Math.random() - 0.5) * 0.03 * sh; pitch += (Math.random() - 0.5) * 0.03 * sh; roll += (Math.random() - 0.5) * 0.02 * sh; }
    } else if (this.deadT > 0) {
      // death cam: sink to the floor, tip over, turn toward whoever did it
      const k = Math.min(1, this.deadT * 2.5), P = [0, 0, 0];
      E3[1] -= (this.eyeH * sc - 0.35) * k; roll = 0.5 * k;
      if (this.killer !== this.myId && this.entPos(this.killer, P)) this.yaw += angDiff(this.yaw, Math.atan2(P[2] - E3[2], P[0] - E3[0])) * Math.min(1, dt * 3);
      yaw = this.yaw; pitch = this.pitch * (1 - k) + 0.25 * k;
    }
    const def = this.defs[me.wi], zoomMul = def && def.modes[0].spread < 0.2 && def.modes[0].rate < 1.5 ? 0.3 : 0.55;
    const fov = set.fov * Math.PI / 180 * lerp(1, zoomMul, this.zoomK);
    // convert the horizontal-ish setting into a vertical fov that behaves on portrait and ultrawide screens
    const vfov = 2 * Math.atan(Math.tan(fov / 2) / Math.max(1, Math.min(aspect, 1.78)) * (aspect < 1 ? 1 / aspect : 1));
    camera(cam, E3[0], E3[1], E3[2], yaw, pitch, roll, clamp(vfov, 0.2, 2.4), aspect, 0.08, 500);
    this.app.snd.listener(E3[0], E3[1], E3[2], yaw);

    R.begin(this.env);
    R.sky(cam, this.env);
    R.solid(cam.vp);
    trs(M0, 0, 0, 0);
    R.draw(this.level.solid, M0, null, 1);
    // doors slide into the floor
    if (w.doors.length) {
      for (const d of w.doors) {
        const s = d.s, col = this.theme.pal[w.map.items[s.i][8]];
        const m = this.mesh('d' + col, () => doorMesh(col));
        trs(M0, s.x0, s.y0 - d.open * (s.y1 - s.y0) * 0.96, s.z0, 0, 0, 0, s.x1 - s.x0, s.y1 - s.y0, s.z1 - s.z0);
        R.draw(m, M0);
      }
    }
    // pickups
    for (let i = 0; i < this.picks.length; i++) {
      const k = this.picks[i];
      if (!k.on || Math.hypot(k.x - E3[0], k.z - E3[2]) > 70) continue;
      const y = k.y + 0.75 + Math.sin(t * 2 + i) * 0.1;
      if (k.kind >= PK.WEAPON && this.defs[k.kind - PK.WEAPON]) { trs(M0, k.x - 0.25, y, k.z, t * 1.5 + i, 0.3, 0, 1.7); R.draw(this.wmesh(k.kind - PK.WEAPON), M0); }
      else if (k.kind < PK.WEAPON) { trs(M0, k.x, y, k.z, t * 1.5 + i, 0, 0, 1); R.draw(this.mesh('k' + k.kind, () => pickupMesh(k.kind)), M0); }
    }
    // players
    const big = this.mods & MOD.BIGHEAD ? 1.9 : 1, S2 = [0, 0, 0];
    let shadows = 0;
    const alp = fx.alp;
    for (const e of this.ents.values()) {
      e.vis = false;
      if (e.id === this.myId || e.dead || !(e.flags & 1) || !e.buf.length) continue;
      const dist = Math.hypot(e.x - E3[0], e.y - E3[1], e.z - E3[2]);
      if (dist > 140) continue;
      e.vis = true;
      const P = this.partsOf(e), prot = e.flags & 8;
      const tint = e.hitT > 0 ? HITTINT : prot ? [1, 1, 1, 0.25 + 0.2 * Math.sin(t * 14)] : null;
      const sw = Math.sin(e.walk) * Math.min(1, e.speed / 5) * 0.8, airb = e.flags & 2 ? 0 : 0.5;
      const sq = 1 - e.squash * 0.8, crouch = e.flags & 4 ? 0.62 : 1;
      const hip = 0.5 * crouch * sq, bobY = Math.abs(Math.cos(e.walk)) * 0.05 * Math.min(1, e.speed / 5);
      // Critical Bug "pixel people": everybody is three blocks on a coarse grid for a few seconds
      if (this.bugT > 0 && this.bugK === 3) {
        const ub = this.mesh('u' + e.hue, () => unitBox(hsl(e.hue, 0.7, 0.55))), q = (v) => Math.round(v * 3) / 3;
        for (const [y, sx, sy] of [[0, 0.5, 0.5], [0.5, 0.7, 0.6], [1.1, 0.6, 0.6]]) { trs(M0, q(e.x) - sx * sc / 2, q(e.y) + y * sc, q(e.z) - sx * sc / 2, 0, 0, 0, sx * sc, sy * sc, sx * sc); R.draw(ub, M0, tint); }
        continue;
      }
      // reeled in on a tether: off balance, flailing
      const drag = this.vict.has(e.id);
      const base = drag ? trs(M1, e.x, e.y + 0.2, e.z, e.yaw + Math.sin(t * 23) * 0.35, 0.45, Math.sin(t * 17) * 0.3, sc) : trs(M1, e.x, e.y, e.z, e.yaw, 0, 0, sc);
      const part = (mesh, x, y, z, p, r, s, sy) => { trs(M2, x, y, z, 0, p, r || 0, s || 1, sy || s || 1, s || 1); R.draw(mesh, mul(M0, base, M2), tint); };
      part(P.body, 0, hip + bobY, 0, -0.08 * Math.min(1, e.speed / 6), 0, 1, sq * crouch + (1 - crouch) * 0.3);
      part(P.leg, 0, hip, 0.12, sw + airb, 0, 1, crouch);
      part(P.leg, 0, hip, -0.12, -sw - airb * 0.6, 0, 1, crouch);
      const sh = hip + bobY + 0.47 * sq * crouch;
      const ap = Math.PI / 2 + e.pitch + (e.fireT > 0 ? 0.2 : 0);
      part(P.arm, 0.02, sh, 0.3, ap);
      part(P.arm, 0.02, sh, -0.3, drag ? 2.4 + Math.sin(t * 30) : e.flags & 32 ? 1.2 + Math.sin(t * 20) * 0.2 : -sw * 0.9 + 0.2);
      const hy = sh + 0.06;
      part(P.head, 0, hy, 0, clamp(e.pitch * 0.6, -0.7, 0.7), Math.sin(e.walk * 0.5) * 0.06, big);
      part(P.hat, 0, hy, 0, clamp(e.pitch * 0.6, -0.7, 0.7), Math.sin(e.walk * 0.5) * 0.06, big);
      if (this.defs[e.wi]) {
        const hx = 0.02 + Math.sin(ap) * 0.36, hyy = sh - Math.cos(ap) * 0.36;
        trs(M2, hx, hyy, 0.3, 0, e.pitch + (e.fireT > 0 ? 0.25 : 0), 0, 1.25);
        const cells = this.wmesh(e.wi, 1, 2);
        const wd = this.defs[e.wi];
        R.draw(this.wmesh(e.wi, 1, cells ? 1 : 0), mul(M0, base, M2), e.oc && wd.ocM ? MELT : tint);
        if (cells) R.draw(cells, M0, wd.body > 11 ? this.voltTint(e.oc, e.fireT > 0 ? 1 : 0, 0, t, CELL) : wd.body > 10 ? this.devCol(wd, 0, CELL) : this.cellTint(e.flags & 128 ? 100 : 0, e.flags & 64 ? 0.8 : 0, e.flags & 128, e.flags & 32 ? 0.4 : 0, t, CELL));
        // the spike at the muzzle is missing while it is out on the cable
        if (wd.body === 10 && !this.teth.has(e.id)) { trs(M4, SPIKES[0][0] * wd.size, SPIKES[0][1] * wd.size, 0, 0, 0, 0, SPIKES[0][2] * wd.size); R.draw(this.mesh('j' + e.wi + '|0', () => projMesh(8, wd, 0)), mul(M3, M0, M4), tint); }
        if (cells && dist < 30) { const zap = this.wmesh(e.wi, 0, 3 + (((t * 12) | 0) + e.id) % 3); if (zap) R.draw(zap, M0, e.flags & 64 ? ZAPHOT : null); }
      }
      if (set.gfx > 0 && dist < 45 && shadows < 24) {
        const g = groundBelow(w, e.x, e.y + 0.3, e.z, 0.2, 8);
        if (g > -1e9) Fx.blob(alp, 600 - 1 - shadows++, e.x, g + 0.03, e.z, 0.55 * sc * (1 - Math.min(0.6, (e.y - g) * 0.1)), 0.35);
      }
    }
    // projectiles
    for (const p of this.proj.values()) {
      const m = this.mesh('j' + p.wi + '|' + p.mi, () => projMesh(p.m.ps, this.defs[p.wi], p.mi));
      if (p.m.ps === 9) {
        // thrown device: turns its display to the viewer and shows the tenths of a second left
        trs(M1, p.x, p.y, p.z, Math.atan2(p.x - E3[0], E3[2] - p.z), 0, Math.sin(p.age * 9) * 0.25, p.sz * 2);
        R.draw(m, M1);
        this.display(M1, this.devText(String(Math.max(0, Math.ceil(p.life * 10))).padStart(2, '0')), this.devCol(this.defs[p.wi], p.mi, CELL), t, 1);
        continue;
      }
      // Mini-Karens (and the shell they come from) keep their angry face turned to whoever is looking
      if (p.m.ps === 11) { const q = p.sz * (p.glb ? 1.5 : 1); trs(M0, p.x, p.y, p.z, Math.atan2(p.x - E3[0], E3[2] - p.z) + Math.PI, 0, Math.sin(p.age * 22) * 0.25, q, q * (1 + 0.2 * Math.sin(p.age * 17)), q); R.draw(m, M0, [p.col[0] * 1.3, p.col[1] * 1.3, p.col[2] * 1.3, 0.12]); continue; }
      if (p.glb) { trs(M0, p.x, p.y, p.z, p.spin, p.spin * 0.7, 0, p.sz * (p.trig ? 1.5 + 0.3 * Math.sin(t * 40) : 1 + 0.15 * Math.sin(p.age * 14))); R.draw(m, M0, p.trig ? [1.6, 1.6, 1.6, 0.6] : null); continue; }
      const sp = Math.hypot(p.vx, p.vz), s = p.m.psz;
      const duck = p.m.ps === 3, tumble = p.m.ps === 2 || p.m.ps === 5 || p.m.ps === 7 || p.m.ps === 0;
      trs(M0, p.x, p.y + (duck ? Math.abs(Math.sin(p.age * 12)) * 0.08 : 0), p.z, p.stuck ? p.id : Math.atan2(p.vz, p.vx), tumble ? p.spin : duck ? Math.sin(p.age * 14) * 0.25 : Math.atan2(p.vy, sp), p.m.ps === 1 ? p.spin : 0, p.sz * (p.m.chg ? 1 + 0.12 * Math.sin(p.age * 30) : 1));
      R.draw(m, M0);
    }
    for (const d of fx.debris) { trs(M0, d.x, d.y, d.z, d.yaw, d.pitch, d.roll, d.scale); R.draw(d.mesh, M0, d.life < 1 ? [d.life, d.life, d.life, 0] : null); }

    // translucent glow pass: hazards, portals, pickup rings, the hill
    R.blend(1); R.cull(false);
    trs(M0, 0, 0, 0);
    R.draw(this.level.glow, M0, [1, 1, 1, 0.15 * Math.sin(t * 3)], 0.6);
    const ring = this.mesh('ring', () => ringMesh([1, 1, 1]));
    for (let i = 0; i < this.picks.length; i++) {
      const k = this.picks[i];
      if (Math.hypot(k.x - E3[0], k.z - E3[2]) > 50) continue;
      trs(M0, k.x, k.y + 0.04, k.z, t, 0, 0, 0.55);
      R.draw(ring, M0, k.on ? PICKCOL[Math.min(4, k.kind)] : [0.3, 0.3, 0.3, 0], k.on ? 0.9 : 0.35);
    }
    if (this.cfg.mode === M.KOTH && w.hills.length) {
      const h = w.hills[this.hill % w.hills.length], r = Math.min(h.x1 - h.x0, h.z1 - h.z0) / 2;
      const own = this.hillOwner, c = own === 255 ? [1, 1, 1, 0] : own === 254 ? [1, 0.8, 0.2, 0] : own === this.myId ? [0.3, 1, 0.5, 0] : [1, 0.35, 0.3, 0];
      for (let i = 0; i < 3; i++) { trs(M0, h.cx, h.cy + 0.06 + i * 0.5 + (t * 0.5 + i * 0.33) % 0.5, h.cz, t * 0.3, 0, 0, r * 1.35); R.draw(ring, M0, c, 0.7 - i * 0.2); }
    }
    for (const g of fx.rings) { const k = 1 - g.life / g.max; trs(M0, g.x, g.y, g.z, 0, 0, 0, lerp(g.r0, g.r1, k)); R.draw(ring, M0, [g.col[0], g.col[1], g.col[2], 0], 1 - k); }
    // cluster globes: a ring on the ground under each one, as wide as its blast (warning colours when it is not mine)
    for (const p of this.proj.values()) if (p.glb) {
      const d = rayWorld(w, p.x, p.y + 0.1, p.z, 0, -1, 0, 8), foe = p.o !== this.myId && !(this.teams && (this.ents.get(p.o) || {}).team === this.myTeam);
      trs(M0, p.x, p.y + 0.14 - Math.min(8, d), p.z, t * 2, 0, 0, p.m.rad * (p.trig ? 1.3 : 1));
      R.draw(ring, M0, p.trig ? [1, 1, 1, 0] : foe ? [1, 0.3 + 0.3 * Math.sin(t * 18), 0.15, 0] : [p.col[0], p.col[1], p.col[2], 0], foe ? 0.85 : 0.4);
    }
    if (this.land) { trs(M0, this.land[0], this.land[1] + 0.05, this.land[2], t, 0, 0, this.land[3]); R.draw(ring, M0, [1, 1, 1, 0], 0.3); }
    // corruption fields: the edge of the zone, fake pickups that flicker, small holograms of whoever is around
    this.fields.forEach((f, i) => {
      const c = [f.col[0], f.col[1], f.col[2], 0], fade = Math.min(1, f.t);
      for (let j = 0; j < 2; j++) { trs(M0, f.x, f.y + 0.06 + j * 1.2, f.z, t * (j ? -0.7 : 0.7), 0, 0, f.r * (1 + 0.03 * Math.sin(t * 5 + j))); R.draw(ring, M0, c, 0.6 * fade); }
      for (let j = 0; j < 4; j++) {
        const a = i * 2.4 + j * 1.9 + f.x, x = f.x + Math.cos(a) * f.r * 0.55, z = f.z + Math.sin(a) * f.r * 0.55;
        if (((t * 6 + j * 3) | 0) % 5 === 0 && !set.motion) continue;
        if (j < 2) { trs(M0, x, f.y + 0.7 + Math.sin(t * 2 + j) * 0.1, z, t * 2, 0, 0, 1); R.draw(this.mesh('k' + j * 2, () => pickupMesh(j * 2)), M0, c, 0.5 * fade); }
        else for (const e of this.ents.values()) { if (!e.vis) continue; const P = this.partsOf(e); trs(M0, x, f.y + 0.3, z, -t * 1.5, 0, 0, 0.55); R.draw(P.body, M0, c, 0.5 * fade); R.draw(P.head, M0, c, 0.5 * fade); break; }
      }
    });
    // Critical Bug "holo ducks": a flock of translucent ducks bobbing over the arena (same places for everyone)
    if (this.bugT > 0 && this.bugK === 2) for (let j = 0; j < 9; j++) {
      const a = this.bugS + j * 2.3, s = w.spawns[0] || { x: 0, y: 0, z: 0 };
      trs(M0, s.x + Math.cos(a) * (4 + j * 1.6), s.y + 1.6 + Math.sin(t * 2 + j) * 0.5 + j * 0.2, s.z + Math.sin(a) * (4 + j * 1.6), t + j, 0, 0, 1.4);
      R.draw(this.mesh('duck', () => projMesh(3, this.defs[0])), M0, [0.5, 1, 1, 0], 0.55 * Math.min(1, this.bugT));
    }
    R.cull(true); R.blend(0);
    R.solid(cam.vp);

    // particles: shadows live at the end of the alpha buffer, so draw them as a separate tiny batch
    const [na, nb] = fx.build(cam);
    if (shadows) R.quads(alp.subarray((600 - shadows) * 54), shadows, cam.vp, false);
    R.quads(fx.alp, nb, cam.vp, false);
    R.quads(fx.add, na, cam.vp, true);

    // first-person weapon (own depth range so it never pokes through walls)
    if (me.alive && def && this.zoomK < 0.6 && !this.app.hideWeapon) {
      const vc = camera(this.vmCam, E3[0], E3[1], E3[2], yaw, pitch, roll, 1.05, aspect, 0.03, 20);
      R.clearDepth();
      R.solid(vc.vp);
      const mv = Math.min(1, Math.hypot(me.vx, me.vz) / 7) * (me.ground ? 1 : 0.3) * (motion ? 1 : 0.2);
      const bx = Math.cos(this.bob) * 0.012 * mv, by = Math.abs(Math.sin(this.bob)) * 0.014 * mv;
      const rl = me.rl > 0 ? Math.sin(Math.min(1, (def.reload - me.rl) / def.reload) * Math.PI) : 0;   // reload dip
      const sw = this.swT > 0 ? this.swT / 0.22 : 0;
      const f = 0.5 - this.vmKick * 0.06 - this.zoomK * 0.1, rgt = 0.23 + bx - this.zoomK * 0.2, up = -0.2 - by - rl * (def.chr & 1 ? 0.06 : 0.22) - sw * 0.3 - this.dip * 0.5 + (def.body === 13 ? 0.035 : 0);
      const A = cam.fwd, Rv = cam.right, U = cam.up;
      const x = E3[0] + A[0] * f + Rv[0] * rgt + U[0] * up, y = E3[1] + A[1] * f + Rv[1] * rgt + U[1] * up, z = E3[2] + A[2] * f + Rv[2] * rgt + U[2] * up;
      const s = Math.min(0.62, 0.3 / muzzleOf(def) + 0.2) * (def.body === 9 ? 0.82 : def.body === 13 ? 0.8 : 1);   // the crossbow's big arc and the complaint cannon must not hide the view
      // procedural extras: idle breathing, charge vibration, overheat tilt (venting), inspect turn
      const ck = this.chK || 0, vib = ck * 0.004, idle = motion ? Math.sin(t * 1.3) * 0.004 : 0;
      const hot = me.oh ? 1 : 0, vt = this.ventK = (this.ventK || 0) + (hot - (this.ventK || 0)) * Math.min(1, dt * 8);
      const ins = this.inspectT > 0 ? Math.sin(Math.min(1, (2.4 - this.inspectT) / 2.4) * Math.PI) : 0;
      // SPIKE-X: braced and shaking while the cable reels in, then a stab forward as the catch arrives
      const pk = this.pullK, stab = Math.sin(this.stabT / 0.3 * Math.PI) * 0.16 - pk * 0.05;
      const jx = (Math.random() - 0.5) * (vib + pk * 0.006), jy = (Math.random() - 0.5) * (vib + pk * 0.006);
      const gw = me.gl > 0 ? 1 + 0.07 * Math.sin(t * 9) : 1;   // corrupted: the weapon wobbles and changes colour
      const cells = this.wmesh(me.wi, 0, 2);
      const cant = def.body === 9 ? 1 : 0;                  // the crossbow is held canted, so its arc faces the player
      trs(M0, x + Rv[0] * jx + U[0] * (jy + idle) - A[0] * (ck * 0.03 - stab), y + Rv[1] * jx + U[1] * (jy + idle + ins * 0.05) - A[1] * (ck * 0.03 - stab), z + Rv[2] * jx + U[2] * (jy + idle) - A[2] * (ck * 0.03 - stab),
        yaw - 0.06 + ins * 1.1 - cant * 0.2, pitch + this.vmKick * 0.12 - rl * (def.chr & 1 ? 0.25 : 0.9) - sw * 0.8 + vt * 0.22 + ins * 0.25, rl * 0.6 + vt * 0.28 - ins * 0.9 - cant * 0.55 + pk * 0.05, s * gw, s / gw, s);
      const wt = me.prot > 0 ? [1, 1, 1, 0.15] : me.gl > 0 ? [1 + Math.sin(t * 7), 1 + Math.sin(t * 7 + 2), 1 + Math.sin(t * 7 + 4), 0.05] : me.oh ? [1.25, 0.9, 0.9, 0.04] : me.oc > 0 && def.ocM ? MELT : null;
      R.draw(this.wmesh(me.wi, 0, cells || def.chr ? 1 : 0), M0, wt);
      if (def.chr || def.body === 13) this.chr(def, t, wt, ins);
      if (cells) R.draw(cells, M0, def.body > 11 ? this.voltTint(me.oc > 0, this.coreK, this.sustK, t, CELL) : def.body > 10 ? this.devCol(def, me.sel, CELL) : this.cellTint(me.heat, ck, me.oh, me.rl > 0 ? 1 - me.rl / def.reload : 0, t, CELL));
      if (def.body === 10) this.spikes(def, this.inspectT > 0 ? 1 - this.inspectT / 2.4 : 0);
      if (def.body === 12) {
        // the curved magazine drops out and a new one comes up; the launcher kicks back when it fires and racks when it is ready again
        const rk = me.rl > 0 ? 1 - me.rl / def.reload : 1, out = rk < 0.3 ? rk / 0.3 : rk < 0.55 ? 1 : Math.max(0, 1 - (rk - 0.55) / 0.3), lt = this.launchT || 0;
        trs(M4, 0.1 * out * def.size, -0.42 * out * def.size, 0, 0, 0, 0.5 * out, 1);
        if (rk < 0.3 || rk > 0.55) R.draw(this.wmesh(me.wi, 0, 3), mul(M3, M0, M4));
        trs(M4, -(lt > 0 ? Math.sin(lt / 0.35 * Math.PI) * 0.09 : Math.sin(-lt / 0.3 * Math.PI) * -0.04) * def.size, 0, 0, 0, 0, 0, 1);
        R.draw(this.wmesh(me.wi, 0, 4), mul(M3, M0, M4), lt > 0 ? [1.5, 1.5, 1.5, lt * 1.6] : me.cd2 > 0 || !me.am2[me.wi] ? [0.55, 0.55, 0.55, 0] : null);
      } else if (def.body === 11) {
        // the display: the selected protocol, scrambled for a moment when it changes
        trs(M4, BOMB_AT[0] * def.size, BOMB_AT[1] * def.size, 0, Math.PI / 2, 0, 0, def.size);
        mul(M3, M0, M4);
        this.display(M3, this.devText(this.selT > 0 ? '' + ((t * 40) % 10 | 0) + ((t * 57) % 10 | 0) : '2' + me.sel), this.devCol(def, me.sel, CELL), t, this.selT > 0);
      }
      // animated electricity (weapons that have lightning shapes): one arc at rest, more and brighter while charging
      if (cells && me.rl <= 0 && def.body < 12) {
        const f = (t * 14) | 0, zap = this.wmesh(me.wi, 0, 3 + f % 3);
        if (zap && (ck > 0 || f % 4 !== 3)) {
          R.draw(zap, M0, ck > 0 ? ZAPHOT : null);
          if (ck > 0.35) R.draw(this.wmesh(me.wi, 0, 3 + (f + 1) % 3), M0, ZAPHOT);
          if (ck > 0.8) R.draw(this.wmesh(me.wi, 0, 3 + (f + 2) % 3), M0, ZAPHOT);
        }
      }
      if (this.flash > 0 && set.flash) {
        const L = muzzleOf(def) * s + 0.05, q = fx.add, c = weaponColors(def).glow, r = 0.09 + Math.random() * 0.05;
        const fxm = x + M0[0] / s * L, fym = y + M0[1] / s * L + 0.03, fzm = z + M0[2] / s * L;
        let o = 0;
        for (const [a, b2] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) { q[o++] = fxm + (Rv[0] * a + U[0] * b2) * r; q[o++] = fym + (Rv[1] * a + U[1] * b2) * r; q[o++] = fzm + (Rv[2] * a + U[2] * b2) * r; q[o++] = a; q[o++] = b2; q[o++] = c[0] + 0.4; q[o++] = c[1] + 0.4; q[o++] = c[2] + 0.3; q[o++] = 1; }
        R.quads(q, 1, vc.vp, true);
      }
    }
  }
}
const NOOP = () => {};
const P3 = [0, 0, 0], WHITE = [1, 1, 1], VIOLET = [0.7, 0.35, 1], HUES = [[0.3, 0.95, 1], [1, 0.3, 0.8], [1, 0.85, 0.2]];
const CELL = [1, 1, 1, 0];
const MGCOL = [1, 0.5, 0.88], GRN = [0.55, 1, 0.35], MELT = [1.4, 0.72, 1.25, 0.1];   // Manager Meltdown pink, Mini-Karen green, the weapon's tint while it lasts
const OCCOL = [0.82, 1, 0.97];                           // overcharge / chain reaction: white-turquoise
const ZAPHOT = [1, 1, 1, 0.5];
const HITTINT = [1, 1, 1, 0.55];
const PICKCOL = [[1, 0.3, 0.3, 0], [1, 0.8, 0.2, 0], [0.3, 0.6, 1, 0], [0.4, 1, 0.4, 0], [1, 1, 1, 0]];
const MEDAL_KEYS = [[MEDAL.HEAD, 'm_head'], [MEDAL.DOUBLE, 'm_double'], [MEDAL.MULTI, 'm_multi'], [MEDAL.STREAK3, 'm_s3'], [MEDAL.STREAK5, 'm_s5'], [MEDAL.STREAK8, 'm_s8'],
  [MEDAL.FIRST, 'm_first'], [MEDAL.REVENGE, 'm_revenge'], [MEDAL.AIR, 'm_air'], [MEDAL.LONG, 'm_long'], [MEDAL.DUCK, 'm_duck'], [MEDAL.COMEBACK, 'm_comeback'], [MEDAL.ENDER, 'm_ender']];
