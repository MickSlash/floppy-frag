// Authoritative game simulation: players, weapons, projectiles, pickups, game modes, modifiers.
// Runs on the dedicated server and, unchanged, inside the browser for offline play.
import { DT, TICK, B, M, MOD, E, MEDAL, SAY, PK, PHASE, MAX_PLAYERS, MAX_WEAPONS, sanitizeMods } from './defs.js';
import { clamp, rng, angDiff } from './util.js';
import { buildWorld, pmove, physFor, PH, rayWorld, rayBox, los, hit, updateDoors, boxFree, tug } from './world.js';
import { WEAPONS, K, F, initWeapons, giveWeapon, wepStep, sanitizeWeapon, PERFECT_BONUS, glitchCmd, GLOBE_GAP } from './weapons.js';

/** Chain lightning: reach of one jump (m) and how much of the damage survives each jump. */
export const CHAIN_RANGE = 8, CHAIN_KEEP = 0.6;

/** Damage / knockback and blast-radius multipliers of a shot released at charge k (0..1). */
const chargeDmg = (k) => 0.4 + 0.6 * k, chargeRad = (k) => 0.6 + 0.4 * k;
/** Error 404: the blast set off when an explosion reacts with a corruption field. */
const ERR404 = { rad: 7, dmg: 30, knock: 16 };
/** Seconds a Critical Bug lasts, and how long a hooked player cannot be hooked again after the tether ends. */
export const BUG_TIME = 8, HOOK_REST = 3;
import { buildNav } from './nav.js';
import { botThink, newBrain } from './bots.js';

const BOT_NAMES = ['Byte', 'Nybble', 'Sector', 'Floppo', 'Bootsy', 'Clicky', 'Parity', 'Kilo', 'Format', 'Readme', 'Autoexec', 'Himem', 'Turbo', 'Chkdsk', 'Defrag', 'Abort'];
const HIST = 64;
/** Per-mode defaults: [time limit s, score limit]. */
const RULES = [[300, 25], [360, 40], [480, 0], [240, 25], [300, 60], [0, 0], [300, 25], [0, 0]];
const RESPAWN = [15, 30, 25, 12];            // pickup respawn seconds by kind (hp, mega, armor, ammo)

export class Sim {
  /** cfg: {map, weapons?, mode, mods, bots, skill, adaptive, maxAssist, time, score, seed, training} */
  constructor(cfg) {
    this.cfg = cfg;
    this.mode = clamp(cfg.mode | 0, 0, 7);
    this.mods = this.mode === M.PARTY ? 0 : sanitizeMods(cfg.mods | 0);
    this.baseMods = this.mods;
    this.defs = (cfg.weapons && cfg.weapons.length ? cfg.weapons : WEAPONS).slice(0, MAX_WEAPONS).map(sanitizeWeapon);
    this.w = buildWorld(cfg.map);
    this.nav = null;
    this.ph = physFor(this.mods);
    this.rnd = rng((cfg.seed | 0) || 12345);
    this.players = [];
    this.proj = [];
    this.teth = [];                            // energy tethers: {o, v, wi, m, t, lost, stall, best, hit}
    this.fields = [];                          // corruption fields: {x, y, z, r, t, o, wi}
    this.bugT = 0; this.bugBit = 0;
    this.nsub = 0; this.caps = new Map();      // live globes; damage already dealt per shot: group -> (player -> points)
    this.pid = 1;
    this.picks = this.w.picks.map((p) => ({ ...p, t: 0 }));
    this.ev = [];
    this.tick = 0;
    this.phase = PHASE.WARM;
    this.warm = cfg.training ? 0.5 : 3;
    this.timeLimit = cfg.time != null ? cfg.time : RULES[this.mode][0];
    this.scoreLimit = cfg.score || RULES[this.mode][1];
    this.time = this.timeLimit;
    this.maxAssist = cfg.maxAssist == null ? 2 : cfg.maxAssist;
    this.teams = this.mode === M.TDM || this.mode === M.SURV;
    this.inf = this.mode === M.INSTA || this.mode === M.SAND || !!cfg.training;
    this.skill = cfg.skill == null ? 2 : cfg.skill;
    this.adapt = 0;
    this.botTarget = cfg.bots | 0;
    this.ts = [0, 0, 0];                       // team scores (index = team)
    this.hill = 0; this.hillT = 45;
    this.wave = 0; this.lives = 0; this.mobsLeft = 0; this.waveT = 4;
    this.modT = 6;
    this.firstBlood = false;
    this.winner = null;
    if (!this.w.hills.length) {                // KOTH works on any map: fall back to a zone at the centre spawn
      const s = this.w.spawns[0] || { x: 0, y: 0, z: 0 };
      this.w.hills.push({ x0: s.x - 4, y0: s.y, z0: s.z - 4, x1: s.x + 4, y1: s.y + 3, z1: s.z + 4, cx: s.x, cy: s.y, cz: s.z });
    }
  }

  // ---------------------------------------------------------------- players

  byId(id) { for (const p of this.players) if (p.id === id) return p; return null; }
  freeId() { for (let i = 0; i < 250; i++) if (!this.byId(i)) return i; return -1; }

  addPlayer(name, o = {}) {
    const id = o.id != null ? o.id : this.freeId();
    const p = {
      id, name, team: 0, bot: null, mob: 0, hue: o.hue != null ? o.hue : (id * 67 + 20) % 360,
      x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, ground: false, crouch: 0, coy: 0, tcd: 0, yaw: 0, pitch: 0, fx: 0, land: 0,
      alive: false, hp: 0, armor: 0, prot: 0, respawn: 0.1, score: 0, kills: 0, deaths: 0, streak: 0, multi: 0, multiT: 0,
      lastBy: -1, lastByT: 0, as: -1, nemesis: -1, assist: o.assist | 0, ggl: 0, hurtT: 0, hazT: 0, ping: 0, lag: 0, credit: 8,
      gl: 0, hkT: 0, dtT: 0, hist: new Float32Array(HIST * 3), cmd: { b: 0, f: 0, s: 0, yaw: 0, pitch: 0, w: 255 }, ammoDirty: true, away: 0,
    };
    initWeapons(p);
    if (o.bot) { p.bot = newBrain(o.pers, o.skill != null ? o.skill : this.skill, this.rnd); p.mob = o.mob | 0; }
    p.team = o.team || this.pickTeam(p);
    this.players.push(p);
    this.info(p);
    return p;
  }
  info(p) { this.ev.push([E.INFO, p.id, (p.bot ? 1 : 0) | (p.mob ? 2 : 0) | (p.bot ? p.bot.pers << 2 : 0), p.team, p.hue, p.name]); }
  removePlayer(id) {
    const i = this.players.findIndex((p) => p.id === id);
    if (i < 0) return;
    this.players.splice(i, 1);
    this.ev.push([E.LEAVE, id]);
  }
  pickTeam(p) {
    if (this.mode === M.SURV) return p.mob ? 2 : 1;
    if (!this.teams) return 0;
    let a = 0, b = 0;
    for (const q of this.players) { if (q.team === 1) a++; else if (q.team === 2) b++; }
    return a <= b ? 1 : 2;
  }
  humans() { let n = 0; for (const p of this.players) if (!p.bot || p.away) n++; return n; }

  /** Keep the lobby at botTarget players: add bots when short, drop the weakest bot when a human joins. */
  balanceBots() {
    if (this.mode === M.SURV) return;
    const bots = this.players.filter((p) => p.bot && !p.mob && !p.away);
    let want = Math.max(0, Math.min(this.botTarget, MAX_PLAYERS) - this.humans());
    while (bots.length > want) {
      bots.sort((a, b) => a.score - b.score);
      this.removePlayer(bots.shift().id);
    }
    for (let n = bots.length; n < want; n++) this.addBot();
  }
  addBot(o = {}) {
    const used = new Set(this.players.map((p) => p.name));
    const free = BOT_NAMES.filter((n) => !used.has(n));
    const name = o.name || (free.length ? free[(this.rnd() * free.length) | 0] : 'Bot' + this.players.length);
    return this.addPlayer(name, { bot: true, pers: o.pers != null ? o.pers : (this.rnd() * 6) | 0, skill: o.skill, team: o.team, mob: o.mob, hue: o.hue });
  }

  spawn(p) {
    const w = this.w, sc = this.ph.scale;
    let best = null, bs = -1e9;
    for (const s of w.spawns) {
      if (this.teams && s.team && s.team !== p.team && this.mode !== M.SURV) continue;
      if (this.mode === M.SURV && w.spawns.length > 1 && ((s.team === 2) !== !!p.mob) && w.spawns.some((q) => q.team === 2) && w.spawns.some((q) => q.team !== 2)) continue;
      let d = 40;
      for (const q of this.players) if (q.alive && q !== p) {
        const dd = Math.hypot(q.x - s.x, q.z - s.z, q.y - s.y);
        if (!this.ally(p, q) || dd < 1.5) d = Math.min(d, dd);
      }
      const sco = d + this.rnd() * 12;
      if (sco > bs) { bs = sco; best = s; }
    }
    best = best || w.spawns[0] || { x: 0, y: 1, z: 0, rot: 0 };
    p.x = best.x; p.y = best.y + 0.02; p.z = best.z; p.vx = p.vy = p.vz = 0;
    p.yaw = p.cmd.yaw = best.rot * Math.PI / 2; p.pitch = p.cmd.pitch = 0;
    p.spawnYaw = p.yaw;
    p.alive = true; p.hp = p.mob ? Math.min(150, 50 + this.wave * 10) : 100; p.armor = 0; p.crouch = 0; p.tcd = 0;
    p.prot = p.mob || this.cfg.training ? 0 : p.assist >= 2 ? 3 : 2;
    p.gl = 0; p.hkT = 0;
    p.hurtT = 0; p.hazT = 0; p.lastByT = 0; p.as = -1;     // a new life: old attackers get no credit for later falls
    this.loadout(p);
    for (let i = 0; i < HIST; i++) { p.hist[i * 3] = p.x; p.hist[i * 3 + 1] = p.y; p.hist[i * 3 + 2] = p.z; }
    this.ev.push([E.SPAWN, p.id, best.rot]);
    void sc;
  }

  loadout(p) {
    const defs = this.defs, n = defs.length;
    initWeapons(p);
    const only = (i) => { giveWeapon(p, defs, i, true); p.wi = i; };
    if (this.mode === M.INSTA) only(Math.min(7, n - 1));
    else if (this.mode === M.GG) only(this.ggWeapon(p.ggl));
    else if (this.mods & MOD.ROCKETS) only(Math.min(5, n - 1));
    else if (this.mods & MOD.RANDWEP) only((this.rnd() * n) | 0);
    else if (this.mode === M.SAND || this.cfg.training) { for (let i = 0; i < n; i++) giveWeapon(p, defs, i, true); p.wi = n > 1 ? 1 : 0; }
    else if (p.mob) only([0, 0, 2, 1, 3, 10, 8, 5][Math.min(7, (this.rnd() * (2 + this.wave)) | 0)] % n);
    else { giveWeapon(p, defs, 0, true); if (n > 1) { giveWeapon(p, defs, 1, false); p.wi = 1; } }
    p.ammoDirty = true;
  }
  /** Gun Game ladder: start with the big toys, finish with the humble pistol. */
  ggWeapon(level) { const n = this.ggLevels(); return clamp(n - 1 - level, 0, n - 1); }
  /** Gun Game uses the built-in weapons only (custom ones would make the ladder unfair). */
  ggLevels() { return Math.min(this.defs.length, WEAPONS.length); }

  ally(a, b) { return a !== b && this.teams && a.team === b.team; }
  eyeY(p) { return p.y + (p.crouch ? PH.eyeC : PH.eye) * this.ph.scale; }

  // ---------------------------------------------------------------- per-player tick

  /** Advance one player by one tick using an input command (movement is client-predictable). */
  playerCmd(p, cmd) {
    p.cmd = cmd;
    if (!p.alive) {
      if (p.respawn > 0) p.respawn -= DT;
      else if (this.canRespawn(p)) this.spawn(p);
      return;
    }
    if (this.phase === PHASE.END) return;
    pmove(this.w, p, glitchCmd(p, cmd, DT, this.hard), DT, this.ph);
    if (p.fx & 4) this.ev.push([E.PAD, p.id]);
    if (p.fx & 8) this.ev.push([E.TELE, p.id, p.x, p.y, p.z]);
    if (p.y < this.w.killY) return this.kill(p, null, -1, 0);
    if (p.prot > 0) { p.prot -= DT; if (cmd.b & (B.FIRE | B.ALT)) p.prot = 0; }
    const c = this.phase === PHASE.WARM ? { ...cmd, b: cmd.b & ~(B.FIRE | B.ALT) } : cmd;
    const before = p.mag[p.wi], wi = p.wi;
    wepStep(p, c, DT, this.defs, (mi, k) => { if (mi >= 0) this.shoot(p, mi, k); else if (mi === -2) this.ev.push([E.VENT, p.id]); else if (mi === -5) this.ev.push([E.OC, p.id, 1]); }, this.inf);
    if (p.wi !== wi || p.mag[p.wi] !== before) p.ammoDirty = true;
  }
  canRespawn(p) {
    if (this.phase === PHASE.END) return false;
    if (this.mode !== M.SURV) return true;
    if (p.mob) return false;
    return this.lives > 0;
  }

  // ---------------------------------------------------------------- shooting

  /** Player box at `lag` ticks in the past (lag compensation for hitscan). */
  boxAt(q, lag, out) {
    let x = q.x, y = q.y, z = q.z;
    if (lag > 0) { const i = ((this.tick - lag) & (HIST - 1)) * 3; x = q.hist[i]; y = q.hist[i + 1]; z = q.hist[i + 2]; }
    const sc = this.ph.scale, hw = PH.hw * sc * 1.15, h = (q.crouch ? PH.hc : PH.h) * sc;
    out[0] = x - hw; out[1] = y; out[2] = z - hw; out[3] = x + hw; out[4] = y + h + (this.mods & MOD.BIGHEAD ? 0.5 : 0.1); out[5] = z + hw;
    out[6] = y + h * 0.76;                     // head line
    if (this.mods & MOD.BIGHEAD) { out[0] -= 0.25; out[2] -= 0.25; out[3] += 0.25; out[5] += 0.25; out[6] = y + h * 0.6; }
    return out;
  }

  /** Server-side aim assist ("bullet magnetism"): bend the shot toward a visible enemy inside a small cone. */
  assistDir(p, ox, oy, oz, d, m) {
    const lvl = Math.min(p.assist, this.maxAssist);
    if (!lvl || p.bot) return;
    const cone = Math.cos((lvl === 1 ? 2.2 : 6) * Math.PI / 180);
    let best = cone, bx = 0, by = 0, bz = 0;
    for (const q of this.players) {
      if (!q.alive || q === p || this.ally(p, q)) continue;
      let tx = q.x - ox, ty = q.y + PH.h * this.ph.scale * 0.62 - oy, tz = q.z - oz;
      const dist = Math.hypot(tx, ty, tz);
      if (dist < 0.5 || dist > 70) continue;
      if (m.k === K.PROJ && lvl > 1) {           // generous assist also leads slow projectiles a little
        const t = Math.min(1, dist / m.spd);
        tx += q.vx * t; tz += q.vz * t; ty += m.grav * 11 * t * t;
      }
      const l = Math.hypot(tx, ty, tz), dot = (tx * d[0] + ty * d[1] + tz * d[2]) / l;
      if (dot > best && los(this.w, ox, oy, oz, q.x, q.y + 1.1 * this.ph.scale, q.z)) { best = dot; bx = tx / l; by = ty / l; bz = tz / l; }
    }
    if (best > cone) { d[0] = bx; d[1] = by; d[2] = bz; }
  }

  shoot(p, mi, k = 1) {
    const def = this.defs[p.wi], m = def.modes[mi], w = this.w;
    const cd = m.chg ? chargeDmg(k) * (m.pc && k >= 1 ? PERFECT_BONUS : 1) : 1, cr = m.chg ? chargeRad(k) : 1;      // charged shots scale with the charge
    const ox = p.x, oy = this.eyeY(p), oz = p.z;
    const cp = Math.cos(p.pitch), aim = [cp * Math.cos(p.yaw), Math.sin(p.pitch), cp * Math.sin(p.yaw)];
    this.assistDir(p, ox, oy, oz, aim, m);
    const rx = -Math.sin(p.yaw), rz = Math.cos(p.yaw);                     // right vector
    const ux = -aim[1] * rz, uy = aim[0] * rz - aim[2] * rx, uz = aim[1] * rx; // up = right x aim
    const botErr = p.bot ? p.bot.spreadAdd : 0;
    const spread = Math.tan((m.spread + botErr) * Math.PI / 180);
    const bigboom = this.mods & MOD.BIGBOOM ? 1.8 : 1;
    if (m.self) { p.vx -= aim[0] * m.self; p.vy -= aim[1] * m.self * 0.8; p.vz -= aim[2] * m.self; if (aim[1] < -0.2) p.ground = false; }

    if (m.k === K.CONE) {
      const cos = Math.cos(m.spread * Math.PI / 180);
      for (const q of this.players) {
        if (!q.alive || q === p || this.ally(p, q)) continue;
        const tx = q.x - ox, ty = q.y + 0.9 - oy, tz = q.z - oz, d = Math.hypot(tx, ty, tz);
        if (d > m.spd || (tx * aim[0] + ty * aim[1] + tz * aim[2]) / d < cos || !los(w, ox, oy, oz, q.x, q.y + 0.9, q.z)) continue;
        const f = m.knock * (1 - 0.5 * d / m.spd);
        this.push(q, (tx / d) * f, Math.abs(f) * 0.45, (tz / d) * f);
        this.damage(q, m.dmg, p, p.wi, 0, q.x, q.y + 1, q.z);
      }
      this.ev.push([E.CONE, p.id, p.wi, mi]);
      return;
    }
    const ends = [];
    for (let i = 0; i < m.n; i++) {
      const a = (this.rnd() - this.rnd()) * spread, b = (this.rnd() - this.rnd()) * spread;
      let dx = aim[0] + rx * a + ux * b, dy = aim[1] + uy * b, dz = aim[2] + rz * a + uz * b;
      const l = Math.hypot(dx, dy, dz);
      dx /= l; dy /= l; dz /= l;
      if (m.k === K.PROJ) {
        // start slightly in front of the eye, but never inside a wall
        const t = Math.min(0.6, rayWorld(w, ox, oy, oz, dx, dy, dz, 0.7) - 0.1);
        this.spawnProj(p, mi, ox + dx * t, oy - 0.12 + dy * t, oz + dz * t, dx * m.spd, dy * m.spd, dz * m.spd, m.chg ? k : 1);
        continue;
      }
      const pierce = m.k === K.BEAM;
      const tw = rayWorld(w, ox, oy, oz, dx, dy, dz, 300);
      let end = tw;
      const bx = [];
      const hits = [];
      for (const q of this.players) {
        if (!q.alive || q === p || this.ally(p, q)) continue;
        this.boxAt(q, p.lag, bx);
        const t = rayBox(ox, oy, oz, dx, dy, dz, bx[0], bx[1], bx[2], bx[3], bx[4], bx[5], tw);
        if (t >= 0) hits.push([t, q, oy + dy * (t + 0.25) > bx[6]]);
      }
      hits.sort((a, b) => a[0] - b[0]);
      for (const [t, q, head] of hits) {
        let dmg = m.dmg * cd * (head ? m.head : 1);
        if (!pierce && m.spread > 2 && t > 12) dmg *= clamp(1.4 - t / 30, 0.4, 1);   // scatter guns fall off
        if (m.knock) this.push(q, dx * m.knock * 0.5, 1 + Math.abs(m.knock) * 0.1, dz * m.knock * 0.5);
        this.damage(q, dmg, p, p.wi, head ? 1 : 0, ox + dx * t, oy + dy * t, oz + dz * t, t);
        if (m.chain) this.chain(q, m, p, p.wi, dmg);
        if (!pierce) { end = t; break; }
      }
      const ex = ox + dx * end, ey = oy + dy * end, ez = oz + dz * end;
      ends.push(ex, ey, ez);
      if (m.rad > 0 && end < 299) this.explode(ex - dx * 0.1, ey - dy * 0.1, ez - dz * 0.1, m, p, p.wi, bigboom * cr, null, cd);
    }
    if (ends.length) this.ev.push([E.SHOT, p.id, p.wi, mi, ends]);
  }

  push(q, x, y, z) {
    q.vx += x; q.vy += y; q.vz += z;
    if (q.vy > 1) { q.ground = false; q.coy = 0; }
  }

  spawnProj(p, mi, x, y, z, vx, vy, vz, k = 1, grp = 0) {
    if (this.proj.length > 220) this.endProj(this.proj[0], false);
    const m = this.defs[p.wi].modes[mi];
    const pr = { id: this.pid = (this.pid % 65000) + 1, o: p.id, wi: p.wi, mi, m, x, y, z, vx, vy, vz, life: m.life, bnc: m.bnc + (this.mods & MOD.BOUNCY ? 3 : 0), stuck: false, age: 0, sync: 0, sub: grp ? 1 : 0, grp, trig: 0, by: 255, k, c: m.chg ? chargeDmg(k) * (m.pc && k >= 1 ? PERFECT_BONUS : 1) : 1, cr: m.chg ? chargeRad(k) : 1 };
    this.proj.push(pr);
    if (grp) this.nsub++;
    this.ev.push([E.PSPAWN, pr.id, p.id, p.wi, mi | (grp ? 2 : 0), x, y, z, vx, vy, vz, k]);
    return pr;
  }
  endProj(pr, boom) {
    const i = this.proj.indexOf(pr);
    if (i < 0) return;
    this.proj.splice(i, 1);
    const m = pr.m, o = this.byId(pr.o);
    // the damage tally of a shot is dropped with its last globe (after that globe has done its damage)
    const last = pr.sub && --this.nsub >= 0 && !this.proj.some((g) => g.grp === pr.grp);
    if (boom && m.sub && !pr.sub) {
      // the shell does not blow up: it scatters its globes, which bounce and go off one after the other
      this.ev.push([E.PEND, pr.id, pr.x, pr.y, pr.z, 2]);
      const a0 = this.rnd() * 6.283;
      for (let j = 0; j < m.sub; j++) {
        const a = a0 + (j / m.sub) * 6.283, sp = 3 + this.rnd() * 2.5;
        const g = this.spawnProj({ id: pr.o, wi: pr.wi }, pr.mi, pr.x, pr.y + 0.3, pr.z, Math.cos(a) * sp, 4.5 + this.rnd() * 2, Math.sin(a) * sp, 1, pr.id);
        g.life = m.dur + j * GLOBE_GAP; g.bnc = 9;
      }
      return;
    }
    const big = boom && m.rad > 0;
    this.ev.push([E.PEND, pr.id, pr.x, pr.y, pr.z, big ? 1 : 0]);
    if (!big) { if (last) this.caps.delete(pr.grp); return; }
    // Chain Reaction: a globe that was set off sets off its siblings in reach, one link at a time
    if (pr.trig) for (const g of this.proj) {
      if (g.grp !== pr.grp || g.trig || Math.hypot(g.x - pr.x, g.y - pr.y, g.z - pr.z) > m.cr) continue;
      g.trig = pr.trig + 1; g.by = pr.by; g.life = GLOBE_GAP;
      this.ev.push([E.REACT, pr.by, g.trig, g.id]);
    }
    this.explode(pr.x, pr.y, pr.z, m, o, pr.wi, (this.mods & MOD.BIGBOOM ? 1.8 : 1) * pr.cr * (pr.trig ? 1.3 : 1), pr, pr.c);
    if (last) this.caps.delete(pr.grp);
    if (m.flags & F.REACT) {
      // Error 404: the nearest corruption field in reach is used up in a second, wider blast
      const f = this.fields.find((f) => Math.hypot(f.x - pr.x, f.y - pr.y, f.z - pr.z) < f.r + m.rad * 0.5);
      if (f) {
        this.fields.splice(this.fields.indexOf(f), 1);
        this.ev.push([E.ERR, f.x, f.y, f.z]);
        this.explode(f.x, f.y + 0.3, f.z, ERR404, o, pr.wi, 1);
      }
    }
    if (m.flags & F.GLITCH) {
      if (this.fields.length > 7) this.fields.shift();
      this.fields.push({ x: pr.x, y: pr.y, z: pr.z, r: m.rad, t: m.dur, o: pr.o, wi: pr.wi });
      this.ev.push([E.FIELD, pr.x, pr.y, pr.z, m.rad, m.dur, pr.wi]);
    }
    // Critical Bug: a rare, harmless event in the chaotic lobbies (kind 0 moon gravity, 1 giant heads, 2 ducks, 3 pixels)
    if (m.bug && this.hard && this.bugT <= 0 && this.phase === PHASE.PLAY && this.rnd() * 100 < m.bug) {
      const k = (this.rnd() * 4) | 0;
      this.bugT = BUG_TIME;
      this.bugBit = [MOD.MOON, MOD.BIGHEAD, 0, 0][k] & ~this.mods;
      if (this.bugBit) this.setMods(this.mods | this.bugBit);
      this.ev.push([E.BUG, k, (this.rnd() * 256) | 0]);
    }
  }
  /** Party lobbies (and the Chaos modifier) get the rowdier effects: swapped controls, Critical Bugs. */
  get hard() { return this.mode === M.PARTY || !!(this.baseMods & MOD.CHAOS); }

  // ---------------------------------------------------------------- hook and tether

  /** A hook projectile hit `v`: join it to its owner unless either is busy, protected or was hooked a moment ago. */
  hook(o, v, pr) {
    const m = pr.m;
    if (!o || !o.alive || !v.alive || v.prot > 0 || v.hkT > 0 || o.wi !== pr.wi || this.teth.some((t) => t.o === o.id || t.v === v.id || t.o === v.id)) return;
    this.teth.push({ o: o.id, v: v.id, wi: pr.wi, m, t: 0, lost: 0, stall: 0, best: 1e9, hit: [] });
    o.tb = 1;
    v.hkT = m.dur + HOOK_REST;                  // no chaining the same victim again and again
    this.push(v, 0, 4, 0);                      // yanked off their feet
    this.ev.push([E.HOOK, o.id, v.id]);
  }
  unhook(t, how) {
    const i = this.teth.indexOf(t), o = this.byId(t.o), v = this.byId(t.v);
    if (i < 0) return;
    this.teth.splice(i, 1);
    if (o) { o.tb = 0; o.cd = Math.max(o.cd, 0.25); }
    if (v) { v.hkT = Math.min(v.hkT, HOOK_REST); if (!how) { v.vx *= 0.35; v.vz *= 0.35; } }   // a snapped tether does not fling people
    this.ev.push([E.UNHOOK, t.o, t.v, how]);
  }
  /** Current reel-in speed (it winds up over the first moments, which gives the cable its elastic snap). */
  pullSpeed(t) { return t.m.pull * Math.min(1, 0.25 + t.t * 5); }
  stepTeth(t) {
    const o = this.byId(t.o), v = this.byId(t.v), m = t.m, sc = this.ph.scale;
    t.t += DT;
    // broken by: death or departure of either end, a weapon change, a teleport, or simply taking too long
    if (!o || !v || !o.alive || !v.alive || o.wi !== t.wi || t.t > m.dur || (o.fx | v.fx) & 8) return this.unhook(t, 0);
    const dx = o.x - v.x, dy = o.y - v.y, dz = o.z - v.z, d = Math.hypot(dx, dy, dz) || 1;
    if (Math.hypot(dx, dz) < 1.5 * sc && Math.abs(dy) < 1.7 * sc) {
      // arrived: impaled on the spike the magazine chambered meanwhile (half strength if none was left)
      const full = !m.al || o.mag[o.wi] > 0;
      v.vx = v.vz = 0;
      this.push(v, -dx / d * 3, 3, -dz / d * 3);
      this.unhook(t, full ? 1 : 2);
      if (m.combo) this.damage(v, full ? m.combo : Math.ceil(m.combo / 2), o, t.wi, 8, v.x, v.y + sc, v.z);
      return;
    }
    // the map is in the way (no line between the two, or no progress): the cable snaps
    if (los(this.w, o.x, this.eyeY(o), o.z, v.x, v.y + 0.9 * sc, v.z)) t.lost = 0; else if ((t.lost += DT) > 0.3) return this.unhook(t, 0);
    if (d < t.best - 0.03) { t.best = d; t.stall = 0; } else if ((t.stall += DT) > 0.5) return this.unhook(t, 0);
    tug(v, o.x, o.y, o.z, this.pullSpeed(t));
    // Double Trouble: the catch is dragged through another enemy
    if (m.ck) for (const q of this.players) {
      if (!q.alive || q === o || q === v || q.prot > 0 || t.hit.includes(q.id) || this.ally(o, q)) continue;
      if (Math.abs(q.x - v.x) > 1.1 * sc || Math.abs(q.z - v.z) > 1.1 * sc || Math.abs(q.y - v.y) > 1.6 * sc) continue;
      t.hit.push(q.id);
      const ax = q.x - v.x, az = q.z - v.z, l = Math.hypot(ax, az) || 1;
      this.push(q, ax / l * m.ck, m.ck * 0.5, az / l * m.ck);
      this.push(v, 0, m.ck * 0.3, 0);
      this.ev.push([E.BONK, o.id, v.id, q.id]);
      // a small style bonus, at most every 10 s and never the winning point
      if (this.phase === PHASE.PLAY && o.dtT <= 0 && (!this.scoreLimit || o.score < this.scoreLimit - 1)) { o.score++; o.dtT = 10; }
    }
  }

  stepProj(pr) {
    const m = pr.m, w = this.w, owner = this.byId(pr.o);
    pr.age += DT; pr.life -= DT;
    if (pr.life <= 0) return this.endProj(pr, true);
    // a shot that touches somebody's globe sets it off (a little more generously for Easy Fun players)
    if (this.nsub > 0 && !pr.sub && !m.sub) {
      const sp = Math.hypot(pr.vx, pr.vy, pr.vz) || 1, len = sp * DT;
      for (const g of this.proj) {
        if (!g.sub || g.trig || !g.m.cr) continue;
        const t = clamp(((g.x - pr.x) * pr.vx + (g.y - pr.y) * pr.vy + (g.z - pr.z) * pr.vz) / sp, 0, len) / sp;
        if (Math.hypot(pr.x + pr.vx * t - g.x, pr.y + pr.vy * t - g.y, pr.z + pr.vz * t - g.z) > 0.3 + (g.m.psz + m.psz) * 0.5 + (owner && owner.assist >= 2 ? 0.4 : 0)) continue;
        g.trig = 1; g.by = pr.o; g.life = 0.05;
        this.ev.push([E.REACT, pr.o, 1, g.id]);
        return this.endProj(pr, false);
      }
    }
    const foe = (q) => q.alive && (q.id !== pr.o ? !(owner && this.ally(owner, q)) : false);
    if (!pr.stuck) {
      if (m.flags & F.HOMING && pr.age > 0.15) {
        let best = null, bd = 16;
        for (const q of this.players) {
          if (!foe(q)) continue;
          const d = Math.hypot(q.x - pr.x, q.y + 1 - pr.y, q.z - pr.z);
          if (d < bd && los(w, pr.x, pr.y, pr.z, q.x, q.y + 1, q.z)) { bd = d; best = q; }
        }
        if (best) {
          const sp = Math.hypot(pr.vx, pr.vy, pr.vz) || 1, k = 3.2 * DT;
          let tx = best.x - pr.x, ty = best.y + 1 - pr.y, tz = best.z - pr.z;
          const l = Math.hypot(tx, ty, tz) || 1;
          pr.vx += ((tx / l) * sp - pr.vx) * k; pr.vz += ((tz / l) * sp - pr.vz) * k;
          if (!m.grav) pr.vy += ((ty / l) * sp - pr.vy) * k;
        }
      }
      pr.vy -= PH.grav * m.grav * DT * (this.mods & MOD.MOON ? 0.32 : 1);
      const sp = Math.hypot(pr.vx, pr.vy, pr.vz), len = sp * DT;
      if (sp > 1e-4) {
        const dx = pr.vx / sp, dy = pr.vy / sp, dz = pr.vz / sp;
        const tw = rayWorld(w, pr.x, pr.y, pr.z, dx, dy, dz, len);
        const nx = hit.nx, ny = hit.ny, nz = hit.nz, hs = hit.s;
        let tp = tw, victim = null;
        const bx = [], r = m.psz * 0.5 * (m.chg ? 0.5 + 0.5 * pr.k : 1);
        for (const q of this.players) {
          if (!q.alive || (q.id === pr.o && (pr.age < 0.25 || !m.rad)) || (owner && this.ally(owner, q))) continue;
          this.boxAt(q, 0, bx);
          const t = rayBox(pr.x, pr.y, pr.z, dx, dy, dz, bx[0] - r, bx[1] - r, bx[2] - r, bx[3] + r, bx[4] + r, bx[5] + r, tp);
          if (t >= 0 && t <= tp) { tp = t; victim = q; }
        }
        if (victim) {
          pr.x += dx * tp; pr.y += dy * tp; pr.z += dz * tp;
          if (!m.rad) {
            if (m.knock) this.push(victim, dx * m.knock * 0.5, 1 + Math.abs(m.knock) * 0.1, dz * m.knock * 0.5);
            this.damage(victim, m.dmg * pr.c, owner, pr.wi, 0, pr.x, pr.y, pr.z, 0, pr);
            if (m.chain) this.chain(victim, m, owner, pr.wi, m.dmg * pr.c);
            if (m.flags & F.HOOK) this.hook(owner, victim, pr);
          }
          pr.direct = victim;
          return this.endProj(pr, true);
        }
        if (hs) {
          pr.x += dx * tw + nx * 0.03; pr.y += dy * tw + ny * 0.03; pr.z += dz * tw + nz * 0.03;
          if (m.flags & F.STICKY) { pr.stuck = true; pr.vx = pr.vy = pr.vz = 0; this.ev.push([E.PBOUNCE, pr.id, pr.x, pr.y, pr.z, 0, 0, 0]); }
          else if (pr.bnc > 0 || m.flags & F.NOIMPACT || pr.sub) {
            const dot = pr.vx * nx + pr.vy * ny + pr.vz * nz, e = m.grav ? 0.55 : 1;
            pr.vx = (pr.vx - 2 * dot * nx) * (m.grav ? 0.8 : 1); pr.vy = (pr.vy - 2 * dot * ny) * e; pr.vz = (pr.vz - 2 * dot * nz) * (m.grav ? 0.8 : 1);
            if (pr.bnc > 0) pr.bnc--;
            else { pr.vx *= 0.5; pr.vz *= 0.5; if (Math.hypot(pr.vx, pr.vy, pr.vz) < 1.5) { pr.stuck = true; pr.vx = pr.vy = pr.vz = 0; } }
            if (m.flags & F.HOMING && m.grav && ny > 0.5) pr.vy = Math.max(pr.vy, 4.5);     // ducks hop along the floor
            this.ev.push([E.PBOUNCE, pr.id, pr.x, pr.y, pr.z, pr.vx, pr.vy, pr.vz]);
          } else return this.endProj(pr, true);
        } else { pr.x += pr.vx * DT; pr.y += pr.vy * DT; pr.z += pr.vz * DT; }
      }
      if (pr.y < w.killY) return this.endProj(pr, false);
      if (m.flags & F.HOMING && ++pr.sync % 6 === 0) this.ev.push([E.PBOUNCE, pr.id, pr.x, pr.y, pr.z, pr.vx, pr.vy, pr.vz]);
    }
    if (m.flags & (F.PROX | F.PULL) && pr.age > 0.5) {
      const R = m.flags & F.PULL ? 7 : Math.max(1.6, m.rad * 0.45);
      let pulling = false;
      for (const q of this.players) {
        if (!foe(q)) continue;
        const dx = pr.x - q.x, dy = pr.y - (q.y + 0.9), dz = pr.z - q.z, d = Math.hypot(dx, dy, dz);
        if (d > R) continue;
        if (m.flags & F.PULL) {
          // a vortex that has reeled somebody right in goes off there instead of drifting past the group
          if (d < 1.7 && m.rad > 0) return this.endProj(pr, true);
          if (d > 0.6 && los(w, pr.x, pr.y, pr.z, q.x, q.y + 0.9, q.z)) { const a = (30 + 70 * (1 - d / R)) * DT / d; this.push(q, dx * a, dy * a + 0.25 * DT * 22, dz * a); pulling = true; }
        } else if (los(w, pr.x, pr.y, pr.z, q.x, q.y + 0.9, q.z)) return this.endProj(pr, true);
      }
      // a vortex with somebody in its grip slows to a crawl, so the catch can be reeled in
      if (pulling && !pr.stuck) { const sp = Math.hypot(pr.vx, pr.vy, pr.vz); if (sp > 2.5) { const k = Math.max(2.5 / sp, 1 - 3 * DT); pr.vx *= k; pr.vy *= k; pr.vz *= k; if (++pr.sync % 6 === 0) this.ev.push([E.PBOUNCE, pr.id, pr.x, pr.y, pr.z, pr.vx, pr.vy, pr.vz]); } }
    }
  }

  /**
   * Chain lightning: from the victim the bolt jumps to the nearest enemy within CHAIN_RANGE that it can
   * "see" (walls stop it), up to m.chain times, each jump doing CHAIN_KEEP of the previous damage.
   * Team-mates, spawn-protected players and anyone already struck are skipped.
   */
  chain(first, m, owner, wi, dmg) {
    const h = PH.h * this.ph.scale * 0.6, pts = [first.x, first.y + h, first.z], struck = new Set([first.id]);
    let from = first;
    for (let n = 0; n < m.chain; n++) {
      let best = null, bd = CHAIN_RANGE;
      for (const q of this.players) {
        if (!q.alive || q === owner || struck.has(q.id) || q.prot > 0 || (owner && this.ally(owner, q))) continue;
        const d = Math.hypot(q.x - from.x, q.y - from.y, q.z - from.z);
        if (d < bd && los(this.w, from.x, from.y + h, from.z, q.x, q.y + h, q.z)) { bd = d; best = q; }
      }
      if (!best) break;
      dmg *= CHAIN_KEEP;
      struck.add(best.id);
      pts.push(best.x, best.y + h, best.z);
      this.damage(best, dmg, owner, wi, 0, best.x, best.y + h, best.z);
      from = best;
    }
    if (pts.length > 3) this.ev.push([E.CHAIN, wi, pts]);
  }

  explode(x, y, z, m, owner, wi, scale, pr, c = 1) {
    const R = m.rad * scale;
    this.ev.push([E.BOOM, x, y, z, R, wi]);
    for (const q of this.players) {
      if (!q.alive || (owner && this.ally(owner, q))) continue;
      const h = PH.h * this.ph.scale;
      const cx = q.x, cy = clamp(y, q.y + 0.2, q.y + h - 0.2), cz = q.z;
      const dx = cx - x, dy = cy - y, dz = cz - z;
      const d = Math.max(0, Math.hypot(dx, dy, dz) - 0.4);
      const direct = pr && pr.direct === q;
      if (d >= R || (!direct && !los(this.w, x, y, z, q.x, q.y + h * 0.6, q.z) && !los(this.w, x, y, z, q.x, q.y + 0.15, q.z))) continue;
      const f = direct ? 1 : 1 - d / R, self = q === owner;
      let amt = m.dmg * c * (0.2 + 0.8 * f) * (self ? 0.35 : 1), kf = 1;
      if (pr && pr.sub && m.cap) {
        // the globes of one shot share a damage allowance per victim; the shove shrinks with it, so that six blasts
        // cannot juggle somebody into the sky once the damage has stopped
        const cm = this.caps.get(pr.grp) || this.caps.set(pr.grp, new Map()).get(pr.grp), had = cm.get(q.id) || 0, full = amt;
        amt = Math.min(amt, m.cap * (self ? 0.35 : 1) - had);
        if (amt <= 0) continue;
        kf = amt / full;
        if (q.prot <= 0) cm.set(q.id, had + amt);
      }
      const l = Math.hypot(dx, dy + 0.6, dz) || 1, kn = m.knock * c * (0.35 + 0.65 * f) * (self ? 1.15 : 1) * kf;
      this.push(q, (dx / l) * kn, ((dy + 0.6) / l) * kn * (m.knock < 0 ? 0.3 : 1) + (m.knock > 0 ? 1.5 * f * kf : 0), (dz / l) * kn);
      this.damage(q, amt, owner, wi, 0, cx, cy, cz, 0, pr);
    }
  }

  // ---------------------------------------------------------------- damage, kills, score

  damage(q, amt, by, wi, flags, x, y, z, dist = 0, pr = null) {
    if (!q.alive || q.prot > 0 || this.phase !== PHASE.PLAY) return;
    if (by && by.bot && by !== q) amt *= by.bot.dmgScale;        // bots hit softer than people, by skill
    if (this.mode === M.INSTA && by && by !== q) amt = 1000;
    if (this.cfg.training && !q.bot) amt = 0;
    const wd = by && by !== q && !this.ally(by, q) ? this.defs[wi] : null;
    // Overcharge: a bonus on the main fire while it lasts
    if (wd && wd.ocB && by.oc > 0 && amt < 900 && (!pr || (pr.mi === 0 && !pr.sub))) amt *= 1 + wd.ocB / 100;
    let absorbed = 0;
    if (q.armor > 0 && amt < 900) { absorbed = Math.min(q.armor, amt * 0.5); q.armor -= absorbed; }
    const dealt = Math.max(0, amt - absorbed);
    q.hp -= dealt;
    q.hurtT = 5;
    if (by && by !== q) { if (q.lastBy !== by.id && q.lastByT > 0) q.as = q.lastBy; q.lastBy = by.id; q.lastByT = 8; }   // as: who hurt them before (assist)
    // ...and damage dealt to enemies fills the core (never while it is running, never from walls or friends)
    if (wd) this.gain(by, wd, Math.min(150, dealt + absorbed) * wd.en);
    const dead = q.hp <= 0;
    this.ev.push([E.HIT, q.id, by ? by.id : 255, Math.min(255, Math.round(dealt + absorbed)), flags | (dead ? 2 : 0) | (absorbed ? 4 : 0), x, y, z]);
    if (dead) this.kill(q, by, wi, flags, dist, pr);
  }

  /** Fill a player's special-mode gauge. Full: the mode starts by itself, or waits for the button (ocM). Easy Fun fills a manual gauge a little faster. */
  gain(by, wd, v) {
    if (!wd.en || !by.alive || by.oc > 0 || v <= 0) return;
    by.en += v * (wd.ocM && by.assist >= 2 ? 1.25 : 1);
    if (by.en < 100) return;
    if (wd.ocM) by.en = 100;
    else { by.en = 0; by.oc = wd.ocT; this.ev.push([E.OC, by.id, 1]); }
  }

  kill(q, by, wi, flags, dist = 0, pr = null) {
    if (!q.alive) return;
    q.alive = false; q.hp = 0; q.deaths++;
    q.respawn = this.mode === M.SURV ? 3 : 1.6;
    if (!by || by === q) {                       // fell off / own explosion: credit a recent attacker
      const a = q.lastByT > 0 ? this.byId(q.lastBy) : null;
      if (a && a !== q) by = a; else by = null;
    }
    let medals = 0;
    const endStreak = q.streak;
    q.streak = 0;
    if (by) {
      by.kills++; by.streak++;
      // kills and assists feed the gauge of weapons that ask for it
      const kd = this.defs[wi], a = this.byId(q.as), ad = a && a !== by && a !== q && !this.ally(a, q) && this.defs[a.wi];
      if (kd && by !== q && !this.ally(by, q)) this.gain(by, kd, kd.enK);
      if (ad) this.gain(a, ad, ad.enK / 2);
      if (flags & 1) medals |= MEDAL.HEAD;
      if (by.multiT > 0) { by.multi++; medals |= by.multi >= 2 ? MEDAL.MULTI : MEDAL.DOUBLE; } else by.multi = 0;
      by.multiT = 3.2;
      if (by.streak === 3) medals |= MEDAL.STREAK3; else if (by.streak === 5) medals |= MEDAL.STREAK5; else if (by.streak === 8) medals |= MEDAL.STREAK8;
      if (!this.firstBlood) { this.firstBlood = true; medals |= MEDAL.FIRST; }
      if (by.nemesis === q.id) { medals |= MEDAL.REVENGE; by.nemesis = -1; }
      if (!q.ground && pr && pr.m.rad > 0 && q.vy !== 0) medals |= MEDAL.AIR;
      if (dist > 40) medals |= MEDAL.LONG;
      if (pr && pr.m.ps === 3) medals |= MEDAL.DUCK;
      if (endStreak >= 3) medals |= MEDAL.ENDER;
      if (by.deathsRow >= 3) medals |= MEDAL.COMEBACK;
      by.deathsRow = 0;
      q.nemesis = by.id;
      this.scoreKill(by, q, wi);
      if (!by.bot && q.bot && this.cfg.adaptive) this.adapt = clamp(this.adapt + 0.2, -2.5, 1.5);
      if (by.bot && !q.bot && this.cfg.adaptive) this.adapt = clamp(this.adapt - 0.35, -2.5, 1.5);
    } else {
      if (this.mode === M.GG) { q.ggl = Math.max(0, q.ggl - 1); }
      else if (this.mode !== M.KOTH && this.mode !== M.SURV) q.score = Math.max(0, q.score - 1);
    }
    q.deathsRow = (q.deathsRow || 0) + 1;
    if (this.mode === M.SURV && !q.mob) this.lives = Math.max(0, this.lives - 1);
    this.ev.push([E.KILL, by ? by.id : 255, q.id, wi < 0 ? 255 : wi, medals]);
    if (q.mob) this.removeLater = (this.removeLater || []).concat(q.id);
  }

  scoreKill(by, q, wi) {
    switch (this.mode) {
      case M.TDM: by.score++; this.ts[by.team]++; break;
      case M.GG:
        by.score++; by.ggl++;
        if (by.ggl >= this.ggLevels()) { this.finish(by.id, 0); break; }
        this.ev.push([E.SAY, SAY.GG_LEVEL, by.id, by.ggl]);
        if (by.alive) { const hp = by.hp, ar = by.armor; this.loadout(by); by.hp = hp; by.armor = ar; }
        break;
      case M.KOTH: break;
      case M.SURV: by.score += 1 + (q.mob ? this.wave : 0); break;
      default: by.score++;
    }
  }

  finish(who, kind) {
    if (this.phase === PHASE.END) return;
    this.phase = PHASE.END;
    this.winner = [kind, who];
    this.ev.push([E.END, kind, who]);
  }

  // ---------------------------------------------------------------- world tick

  step() {
    const w = this.w;
    this.tick++;
    if (this.removeLater) { for (const id of this.removeLater) this.removePlayer(id); this.removeLater = null; }
    if (this.phase === PHASE.WARM) {
      this.warm -= DT;
      if (this.warm <= 0) { this.phase = PHASE.PLAY; this.ev.push([E.SAY, SAY.WARMUP, 0, 0]); if (this.mode === M.SURV) this.lives = 2 + this.humans(); }
    }
    // bots think and move exactly like players do
    let needNav = false;
    for (const p of this.players) if (p.bot) needNav = true;
    if (needNav && !this.nav) this.nav = buildNav(w);
    for (let i = this.players.length - 1; i >= 0; i--) {
      const p = this.players[i];
      if (p.bot) this.playerCmd(p, botThink(this, p));
    }
    for (let i = this.proj.length - 1; i >= 0; i--) if (this.proj[i]) this.stepProj(this.proj[i]);
    for (let i = this.teth.length - 1; i >= 0; i--) if (this.teth[i]) this.stepTeth(this.teth[i]);
    // corruption fields mark the enemies standing in them (the mark outlives the field by a moment)
    for (let i = this.fields.length - 1; i >= 0; i--) {
      const f = this.fields[i], o = this.byId(f.o);
      if ((f.t -= DT) <= 0) { this.fields.splice(i, 1); continue; }
      for (const q of this.players) if (q.alive && q !== o && q.prot <= 0 && !(o && this.ally(o, q)) && Math.hypot(q.x - f.x, q.y + 0.9 - f.y, q.z - f.z) < f.r) q.gl = Math.max(q.gl, 2.5);
    }
    if (this.bugT > 0 && (this.bugT -= DT) <= 0 && this.bugBit) { this.setMods(this.mods & ~this.bugBit); this.bugBit = 0; }
    updateDoors(w, this.players, DT);

    const playing = this.phase === PHASE.PLAY;
    for (const p of this.players) {
      const hi = (this.tick & (HIST - 1)) * 3;
      p.hist[hi] = p.x; p.hist[hi + 1] = p.y; p.hist[hi + 2] = p.z;
      if (p.multiT > 0) p.multiT -= DT;
      if (p.oc > 0 && (!p.alive || (p.oc -= DT) <= 0)) { p.oc = 0; this.ev.push([E.OC, p.id, 0]); }
      if (p.hkT > 0) p.hkT -= DT;
      if (p.dtT > 0) p.dtT -= DT;
      if (p.lastByT > 0) p.lastByT -= DT;
      if (!p.alive) continue;
      // hazards
      if (playing) {
        let inHaz = false;
        for (const h of w.hazards) if (p.x > h.x0 && p.x < h.x1 && p.z > h.z0 && p.z < h.z1 && p.y < h.y1 + 0.1 && p.y + 1 > h.y0) inHaz = true;
        if (inHaz) { p.hazT -= DT; if (p.hazT <= 0) { p.hazT = 0.3; this.damage(p, 12, null, -1, 0, p.x, p.y + 0.2, p.z); } } else p.hazT = 0;
      }
      // gentle regeneration keeps beginners in the fight
      if (p.hurtT > 0) p.hurtT -= DT;
      else if (p.hp < 100 && playing && this.mode !== M.INSTA) p.hp = Math.min(100, p.hp + 6 * DT);
      // pickups
      for (let i = 0; i < this.picks.length; i++) {
        const k = this.picks[i];
        if (k.t > 0 || Math.abs(k.x - p.x) > 1.1 || Math.abs(k.z - p.z) > 1.1 || k.y - p.y > 1.6 || p.y - k.y > 1.2) continue;
        if (this.take(p, k.kind)) {
          k.t = k.kind >= PK.WEAPON ? 10 : RESPAWN[k.kind] || 15;
          this.ev.push([E.PICK, p.id, i, k.kind]);
        }
      }
    }
    for (let i = 0; i < this.picks.length; i++) {
      const k = this.picks[i];
      if (k.t > 0) { k.t -= DT; if (k.t <= 0) { k.t = 0; this.ev.push([E.PRESP, i]); } }
    }
    if (playing) this.modeStep();
  }

  take(p, kind) {
    if (p.mob) return false;
    const locked = this.mode === M.INSTA || this.mode === M.GG || this.mods & (MOD.ROCKETS | MOD.RANDWEP);
    if (kind === PK.HP) { if (p.hp >= 100) return false; p.hp = Math.min(100, p.hp + 35); return true; }
    if (kind === PK.MEGA) { if (p.hp >= 200) return false; p.hp = Math.min(200, p.hp + 100); return true; }
    if (kind === PK.ARMOR) { if (p.armor >= 100) return false; p.armor = Math.min(100, p.armor + 50); return true; }
    if (kind === PK.AMMO) {
      let any = false;
      for (let i = 0; i < this.defs.length; i++) if ((p.own >>> i) & 1) any = giveWeapon(p, this.defs, i, false) || any;
      p.ammoDirty = p.ammoDirty || any;
      return any;
    }
    if (locked) return false;
    const i = kind - PK.WEAPON;
    if (!giveWeapon(p, this.defs, i, false)) return false;
    p.ammoDirty = true;
    return true;
  }

  setMods(m) {
    this.mods = sanitizeMods(m) & ~MOD.CHAOS;
    this.ph = physFor(this.mods);
    this.ev.push([E.SAY, SAY.MODS, this.mods & 255, this.mods >> 8]);
    if (this.mods & (MOD.ROCKETS | MOD.RANDWEP)) for (const p of this.players) if (p.alive) { const hp = p.hp, a = p.armor; this.loadout(p); p.hp = hp; p.armor = a; }
  }

  modeStep() {
    const mode = this.mode;
    if (this.timeLimit) {
      const before = this.time;
      this.time -= DT;
      if (before > 60 && this.time <= 60) this.ev.push([E.SAY, SAY.LAST_MIN, 0, 0]);
      if (this.time <= 0) { this.time = 0; return this.finishByScore(); }
    }
    // rotating random modifiers (Party mode, or the Chaos modifier in any mode)
    if (mode === M.PARTY || this.baseMods & MOD.CHAOS) {
      this.modT -= DT;
      if (this.modT <= 0) {
        this.modT = mode === M.PARTY ? 40 : 20;
        let m = 0;
        const n = this.baseMods & MOD.CHAOS ? 3 : 1 + ((this.rnd() * 2) | 0);
        for (let i = 0; i < n; i++) m |= 1 << ((this.rnd() * 9) | 0);
        this.setMods(m);
      }
    }
    if (mode === M.KOTH) {
      const hills = this.w.hills;
      this.hillT -= DT;
      if (this.hillT <= 0 && hills.length > 1) { this.hillT = 45; this.hill = (this.hill + 1) % hills.length; this.ev.push([E.SAY, SAY.HILL_MOVE, this.hill, 0]); }
      const h = hills[this.hill % hills.length];
      let owner = null, contested = false;
      for (const p of this.players) {
        if (!p.alive || p.x < h.x0 || p.x > h.x1 || p.z < h.z0 || p.z > h.z1 || p.y < h.y0 - 0.5 || p.y > h.y1) continue;
        if (owner && owner !== p) contested = true;
        owner = owner || p;
      }
      this.hillOwner = owner && !contested ? owner.id : contested ? 254 : 255;
      if (owner && !contested) {
        owner.hillAcc = (owner.hillAcc || 0) + DT;
        if (owner.hillAcc >= 1) { owner.hillAcc -= 1; owner.score++; }
        if (owner.score >= this.scoreLimit) return this.finish(owner.id, 0);
      }
    } else if (mode === M.SURV) this.survStep();
    else if (mode === M.TDM) { if (this.ts[1] >= this.scoreLimit) this.finish(1, 1); else if (this.ts[2] >= this.scoreLimit) this.finish(2, 1); }
    else if (this.scoreLimit && mode !== M.GG && mode !== M.SAND) {
      for (const p of this.players) if (p.score >= this.scoreLimit) return this.finish(p.id, 0);
    }
  }

  finishByScore() {
    if (this.mode === M.TDM) return this.finish(this.ts[1] === this.ts[2] ? 0 : this.ts[1] > this.ts[2] ? 1 : 2, 1);
    if (this.mode === M.SURV) return this.finish(this.wave, 2);
    let best = null;
    for (const p of this.players) if (!best || p.score > best.score || (p.score === best.score && p.deaths < best.deaths)) best = p;
    this.finish(best ? best.id : 255, 0);
  }

  survStep() {
    const mobs = this.players.filter((p) => p.mob), humans = this.players.filter((p) => !p.mob);
    if (!humans.length) return;
    if (this.lives <= 0 && !humans.some((p) => p.alive)) return this.finish(this.wave, 2);
    if (this.mobsLeft <= 0 && !mobs.length) {
      // between waves
      if (this.waveOn) {                         // the last enemy of the wave is gone: reward, then a 5 s breather
        this.waveOn = false;
        this.waveT = 5;
        this.lives = Math.min(9, this.lives + 1);
        for (const p of humans) if (p.alive) p.hp = Math.min(200, Math.max(p.hp, 100));
        this.ev.push([E.SAY, SAY.WAVE_CLEAR, this.wave, this.lives]);
      }
      this.waveT -= DT;
      if (this.waveT <= 0) {
        this.wave++;
        this.waveOn = true;
        this.mobsLeft = Math.min(40, 2 + this.wave * 2 + humans.length);
        this.spawnT = 0;
        this.ev.push([E.SAY, SAY.WAVE, this.wave, this.mobsLeft]);
      }
      return;
    }
    this.spawnT -= DT;
    if (this.mobsLeft > 0 && this.spawnT <= 0 && mobs.length < Math.min(10, 3 + humans.length * 2 + (this.wave >> 1))) {
      this.spawnT = 0.9;
      this.mobsLeft--;
      const m = this.addBot({ mob: 1, team: 2, hue: 0, pers: this.rnd() < 0.7 ? 0 : 3, skill: clamp(this.skill - 1.5 + this.wave * 0.25, 0, 4), name: 'Glitch ' + ((this.rnd() * 900 + 100) | 0) });
      this.spawn(m);
    }
  }
}

/** Effective movement speed etc. are in world.js; this helper exposes the view direction for callers. */
export function aimVec(yaw, pitch, out) {
  const cp = Math.cos(pitch);
  out[0] = cp * Math.cos(yaw); out[1] = Math.sin(pitch); out[2] = cp * Math.sin(yaw);
  return out;
}
export { angDiff, boxFree, TICK };
