// Procedural audio: every sound is synthesised with the Web Audio API, nothing is sampled.
// One small voice (`tone`) covers weapons, feedback and UI; the Weapon Editor drives it with the
// same five numbers stored in each weapon. Music is a seeded step sequencer.
import { rng, clamp } from '../shared/util.js';

const WAVES = ['sine', 'square', 'sawtooth', 'triangle'];

const VOWELS = [[850, 1300], [450, 2100], [320, 2500], [520, 950], [650, 1700]];   // first and second formant of five rough vowels
export class Sound {
  constructor() {
    this.ctx = null;
    this.vol = { master: 0.8, sfx: 0.9, music: 0.5 };
    this.musicOn = false;
    this.theme = 0;
    this.lx = 0; this.ly = 0; this.lz = 0;
  }

  /** Create / resume the context. Must be called from a user gesture (required by iOS Safari and Chrome). */
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const c = (this.ctx = new AC());
      this.master = c.createGain(); this.sfx = c.createGain(); this.mus = c.createGain();
      // gentle limiter so stacked explosions never clip
      const comp = c.createDynamicsCompressor();
      comp.threshold.value = -14; comp.ratio.value = 8;
      this.sfx.connect(this.master); this.mus.connect(this.master); this.master.connect(comp); comp.connect(c.destination);
      const n = (this.noise = c.createBuffer(1, c.sampleRate, c.sampleRate)), d = n.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.applyVol();
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
  }
  applyVol() {
    if (!this.ctx) return;
    this.master.gain.value = this.vol.master; this.sfx.gain.value = this.vol.sfx; this.mus.gain.value = this.vol.music * 0.5;
  }
  /** Listener position and facing (yaw) for 3D panning. */
  listener(x, y, z, yaw) {
    this.lx = x; this.ly = y; this.lz = z;
    if (!this.ctx) return;
    const l = this.ctx.listener, fx = Math.cos(yaw), fz = Math.sin(yaw);
    if (l.positionX) { l.positionX.value = x; l.positionY.value = y; l.positionZ.value = z; l.forwardX.value = fx; l.forwardY.value = 0; l.forwardZ.value = fz; l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0; }
    else { l.setPosition(x, y, z); l.setOrientation(fx, 0, fz, 0, 1, 0); }
  }
  /** Output node for a sound at a world position (or the plain sfx bus when pos is null). */
  out(pos) {
    if (!pos) return this.sfx;
    const p = this.ctx.createPanner();
    p.panningModel = 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = 5; p.maxDistance = 90; p.rolloffFactor = 1.3;
    if (p.positionX) { p.positionX.value = pos[0]; p.positionY.value = pos[1]; p.positionZ.value = pos[2]; } else p.setPosition(pos[0], pos[1], pos[2]);
    p.connect(this.sfx);
    return p;
  }

  /**
   * The universal voice. o: {w: waveform 0-3 (4 = noise only), f0, f1: start/end Hz, d: seconds,
   * n: noise mix 0-1, v: volume, a: attack s, q: filter resonance, t: start delay}
   */
  tone(o, pos) {
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    if (pos && Math.hypot(pos[0] - this.lx, pos[1] - this.ly, pos[2] - this.lz) > 90) return;
    const t = c.currentTime + (o.t || 0), d = Math.max(0.02, o.d), v = o.v == null ? 0.5 : o.v, n = o.n || 0, dst = this.out(pos);
    const env = (g, peak) => {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + (o.a || 0.004));
      g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    };
    if (o.w !== 4 && n < 1) {
      const osc = c.createOscillator(), g = c.createGain();
      osc.type = WAVES[o.w] || 'sine';
      osc.frequency.setValueAtTime(Math.max(20, o.f0), t);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1), t + d);
      env(g, v * (1 - n * 0.7) * (o.w === 1 || o.w === 2 ? 0.5 : 1));
      // fm: a resonant band (a vowel formant) between the oscillator and the output
      if (o.fm) { const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = o.fm; f.Q.value = 7; osc.connect(f); f.connect(g); } else osc.connect(g);
      g.connect(dst);
      osc.start(t); osc.stop(t + d + 0.02);
    }
    if (n > 0 || o.w === 4) {
      const src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
      src.buffer = this.noise; src.loop = true;
      f.type = o.bp ? 'bandpass' : 'lowpass'; f.Q.value = o.q || 0.8;
      f.frequency.setValueAtTime(clamp(o.f0 * 6, 80, 12000), t);
      f.frequency.exponentialRampToValueAtTime(clamp(o.f1 * 6, 60, 12000), t + d);
      env(g, v * (o.w === 4 ? 1 : n));
      src.connect(f); f.connect(g); g.connect(dst);
      src.start(t, Math.random()); src.stop(t + d + 0.02);
    }
  }
  /**
   * A caricature voice with no words: n syllables, each a buzzing tone through two vowel formants, the pitch
   * jumping about and rising at the end like a complaint. k: pitch factor (above 1 = shriller).
   */
  voice(n, pos, v = 0.4, k = 1) {
    for (let i = 0; i < n; i++) {
      const [a, b] = VOWELS[(Math.random() * VOWELS.length) | 0], f = (330 + Math.random() * 170 + (i === n - 1 ? 140 : 0)) * k, t = i * 0.115;
      this.tone({ w: 2, f0: f, f1: f * (i === n - 1 ? 1.25 : 0.9), d: 0.1, v: v * 2.2, fm: a, t }, pos);
      this.tone({ w: 2, f0: f, f1: f * (i === n - 1 ? 1.25 : 0.9), d: 0.1, v: v * 1.5, fm: b, t }, pos);
    }
  }
  /** Weapon fire sound from the weapon's own sound parameters. */
  shot(m, pos, v = 0.55) { this.tone({ w: m.sw, f0: m.sf0 * 10, f1: m.sf1 * 10, d: m.sd, n: m.sn, v }, pos); }

  /** Named effects. */
  play(name, pos, k = 1) {
    const T = (o) => this.tone(o, pos);
    switch (name) {
      case 'boom': T({ w: 4, f0: 400 * k, f1: 12, d: 0.7, v: 0.9 }); T({ w: 0, f0: 110, f1: 28, d: 0.5, v: 0.9 }); break;
      case 'hit': T({ w: 1, f0: 900, f1: 500, d: 0.05, v: 0.3 }); break;                       // hit marker tick
      case 'head': T({ w: 1, f0: 1500, f1: 900, d: 0.09, v: 0.35 }); T({ w: 0, f0: 2200, f1: 1800, d: 0.12, v: 0.25, t: 0.04 }); break;
      case 'kill': T({ w: 3, f0: 520, f1: 780, d: 0.12, v: 0.4 }); T({ w: 3, f0: 780, f1: 1170, d: 0.2, v: 0.4, t: 0.1 }); break;
      case 'hurt': T({ w: 2, f0: 180, f1: 70, d: 0.16, n: 0.4, v: 0.5 }); break;
      case 'die': T({ w: 2, f0: 300, f1: 40, d: 0.6, n: 0.3, v: 0.5 }); T({ w: 1, f0: 90, f1: 500, d: 0.25, v: 0.2, t: 0.1 }); break;
      case 'jump': T({ w: 3, f0: 220, f1: 420, d: 0.1, v: 0.2 }); break;
      case 'land': T({ w: 4, f0: 90, f1: 20, d: 0.12, v: 0.4 * k }); break;
      case 'step': T({ w: 4, f0: 60 + Math.random() * 40, f1: 25, d: 0.06, v: 0.14 * k }); break;
      case 'pad': T({ w: 2, f0: 150, f1: 900, d: 0.3, v: 0.35 }); T({ w: 0, f0: 300, f1: 1400, d: 0.25, v: 0.3 }); break;
      case 'tele': for (let i = 0; i < 5; i++) T({ w: 0, f0: 400 + i * 260, f1: 900 + i * 300, d: 0.09, v: 0.25, t: i * 0.035 }); break;
      case 'pick': T({ w: 3, f0: 660, f1: 660, d: 0.07, v: 0.3 }); T({ w: 3, f0: 990, f1: 990, d: 0.12, v: 0.3, t: 0.07 }); break;
      case 'weapon': T({ w: 1, f0: 330, f1: 330, d: 0.06, v: 0.25 }); T({ w: 1, f0: 440, f1: 440, d: 0.06, v: 0.25, t: 0.06 }); T({ w: 1, f0: 660, f1: 660, d: 0.14, v: 0.25, t: 0.12 }); break;
      case 'reload': T({ w: 4, f0: 500, f1: 300, d: 0.04, v: 0.3, bp: 1 }); T({ w: 4, f0: 250, f1: 600, d: 0.05, v: 0.35, bp: 1, t: 0.25 * k }); break;
      case 'recharge': T({ w: 0, f0: 900, f1: 200, d: 0.25, v: 0.25 }); T({ w: 4, f0: 300, f1: 900, d: 0.18, v: 0.2, bp: 1, t: 0.2 }); T({ w: 0, f0: 220, f1: 1300, d: 0.3 * k, v: 0.3, t: Math.max(0.3, 0.75 * k) }); break;   // cell out, cell in, power up
      case 'overheat': T({ w: 4, f0: 2000, f1: 500, d: 0.9, v: 0.5, bp: 1, q: 0.6 }); T({ w: 1, f0: 700, f1: 180, d: 0.3, v: 0.25 }); T({ w: 1, f0: 700, f1: 180, d: 0.3, v: 0.25, t: 0.32 }); break;
      case 'cooled': T({ w: 0, f0: 600, f1: 1200, d: 0.12, v: 0.25 }); T({ w: 3, f0: 1500, f1: 1500, d: 0.1, v: 0.2, t: 0.1 }); break;
      case 'inspect': T({ w: 4, f0: 400, f1: 1200, d: 0.12, v: 0.15, bp: 1 }); break;
      case 'perfect': [784, 1047, 1568].forEach((f, i) => T({ w: 3, f0: f, f1: f, d: 0.16, v: 0.3, t: i * 0.05 })); T({ w: 0, f0: 2093, f1: 2093, d: 0.35, v: 0.2, t: 0.15 }); break;
      case 'empty': T({ w: 1, f0: 1200, f1: 1100, d: 0.025, v: 0.15 }); break;
      case 'switch': T({ w: 4, f0: 300, f1: 700, d: 0.05, v: 0.2, bp: 1 }); break;
      case 'bounce': T({ w: 3, f0: 700 * k, f1: 350 * k, d: 0.07, v: 0.22 }); break;
      case 'quack': T({ w: 2, f0: 640, f1: 380, d: 0.11, n: 0.15, v: 0.35, q: 4 }); T({ w: 2, f0: 560, f1: 330, d: 0.13, n: 0.15, v: 0.3, t: 0.13 }); break;
      case 'ui': T({ w: 3, f0: 880, f1: 1100, d: 0.04, v: 0.15 }); break;
      case 'back': T({ w: 3, f0: 700, f1: 500, d: 0.05, v: 0.15 }); break;
      case 'spawn': T({ w: 0, f0: 200, f1: 800, d: 0.25, v: 0.25 }); break;
      case 'medal': [523, 659, 784, 1047].forEach((f, i) => T({ w: 1, f0: f, f1: f, d: 0.11, v: 0.22, t: i * 0.07 })); break;
      case 'win': [523, 659, 784, 1047, 1319].forEach((f, i) => T({ w: 3, f0: f, f1: f, d: 0.3, v: 0.3, t: i * 0.12 })); break;
      case 'lose': [392, 349, 311, 262].forEach((f, i) => T({ w: 3, f0: f, f1: f * 0.97, d: 0.35, v: 0.3, t: i * 0.18 })); break;
      case 'count': T({ w: 1, f0: 440 * k, f1: 440 * k, d: 0.1, v: 0.25 }); break;
      case 'cone': T({ w: 4, f0: 900, f1: 60, d: 0.3, v: 0.6 }); break;
      case 'door': T({ w: 4, f0: 120, f1: 260, d: 0.25, v: 0.15, bp: 1 }); break;
      case 'hill': T({ w: 0, f0: 880, f1: 880, d: 0.05, v: 0.12 }); break;
      // SPIKE-X: hook bites, cable reels (k rises), cable snaps, final impact (k = 2: no spike left), bystander bonk, spike chambered
      case 'hook': T({ w: 1, f0: 1400, f1: 500, d: 0.08, v: 0.35 }); T({ w: 4, f0: 900, f1: 300, d: 0.1, v: 0.3, bp: 1 }); break;
      case 'reel': T({ w: 2, f0: 200 * k, f1: 260 * k, d: 0.09, v: 0.13, n: 0.1 }); break;
      case 'snap': T({ w: 3, f0: 900, f1: 120, d: 0.18, v: 0.3 * k }); T({ w: 4, f0: 3000, f1: 800, d: 0.05, v: 0.25 * k, bp: 1 }); break;
      case 'impale': T({ w: 4, f0: 300, f1: 40, d: 0.25, v: 0.8 }); T({ w: 0, f0: 160, f1: 50, d: 0.3, v: 0.7 }); if (k < 2) [660, 880, 1320].forEach((f, i) => T({ w: 3, f0: f, f1: f, d: 0.12, v: 0.25, t: 0.05 + i * 0.05 })); break;
      case 'bonk': T({ w: 0, f0: 520, f1: 180, d: 0.16, v: 0.5 }); T({ w: 3, f0: 1300, f1: 1700, d: 0.12, v: 0.2, t: 0.08 }); break;
      case 'load': T({ w: 4, f0: 700, f1: 1500, d: 0.05, v: 0.25, bp: 1, t: 0.12 }); T({ w: 1, f0: 500, f1: 900, d: 0.06, v: 0.2, t: 0.24 }); break;
      // Data Bomb: mode switch / power on (three modem tones), countdown beep, corruption, Error 404, Critical Bug
      case 'modesw': [1200, 2100, 1650].forEach((f, i) => T({ w: 1, f0: f, f1: f, d: 0.045, v: 0.18, t: i * 0.045 })); break;
      // VOLT-CLUSTER: launcher thump, shell opening, globes (first low, then climbing), chain reaction scale, overcharge on / off
      case 'launch': T({ w: 0, f0: 260, f1: 70, d: 0.22, v: 0.5 }); T({ w: 4, f0: 500, f1: 120, d: 0.12, v: 0.3 }); break;
      case 'split': T({ w: 4, f0: 1800, f1: 600, d: 0.12, v: 0.4, bp: 1 }); for (let i = 0; i < 3; i++) T({ w: 3, f0: 1200 + i * 300, f1: 900 + i * 300, d: 0.05, v: 0.18, t: i * 0.03 }); break;
      case 'pop': { const f = k ? 196 * Math.pow(1.122, Math.min(9, k)) : 98; T({ w: k ? 3 : 0, f0: f * 2, f1: f, d: k ? 0.14 : 0.3, v: k ? 0.3 : 0.55 }); T({ w: 4, f0: k ? 900 : 300, f1: 40, d: k ? 0.12 : 0.3, v: k ? 0.3 : 0.6 }); break; }
      case 'chain': { const f = 523 * Math.pow(1.122, Math.min(12, k * 2 - 2)); T({ w: 3, f0: f, f1: f, d: 0.16, v: 0.32 }); T({ w: 0, f0: f * 2, f1: f * 2, d: 0.22, v: 0.2, t: 0.03 }); break; }
      case 'mgr': for (let i = 0; i < 4; i++) T({ w: 1, f0: 500 + i * 180, f1: 900 + i * 220, d: 0.16, v: 0.22, t: i * 0.09 }); T({ w: 2, f0: 90, f1: 520, d: 0.6, v: 0.25 }); break;   // Manager Meltdown: a siren climbing
      case 'squeak': T({ w: 3, f0: 1500 * k, f1: 2300 * k, d: 0.06, v: 0.14 }); T({ w: 3, f0: 2300 * k, f1: 1700 * k, d: 0.05, v: 0.12, t: 0.06 }); break;   // the mascot
      case 'grab': T({ w: 4, f0: 300, f1: 700, d: 0.08, v: 0.3, bp: 1 }); T({ w: 0, f0: 200, f1: 90, d: 0.12, v: 0.3, t: 0.05 }); break;                    // a magazine that does not want to come out
      case 'ocon': [392, 523, 659, 784, 1047].forEach((f, i) => T({ w: 1, f0: f, f1: f * 1.02, d: 0.12, v: 0.22, t: i * 0.05 })); T({ w: 2, f0: 110, f1: 440, d: 0.45, v: 0.25 }); break;
      case 'ocoff': T({ w: 2, f0: 440, f1: 90, d: 0.4, v: 0.22 }); T({ w: 3, f0: 660, f1: 330, d: 0.15, v: 0.15, t: 0.1 }); break;
      case 'beep': T({ w: 1, f0: 880 * k, f1: 880 * k, d: 0.05, v: 0.22 }); break;
      case 'data': T({ w: 1, f0: 1600, f1: 60, d: 0.35, v: 0.35 }); for (let i = 0; i < 5; i++) T({ w: 3, f0: 2400 - i * 380, f1: 2400 - i * 380, d: 0.04, v: 0.18, t: i * 0.035 }); break;
      case 'corrupt': for (let i = 0; i < 6; i++) T({ w: 2, f0: 1800 - i * 250, f1: 300 + i * 90, d: 0.09, v: 0.2, t: i * 0.05 }); T({ w: 4, f0: 4000, f1: 200, d: 0.5, v: 0.25, bp: 1 }); break;
      case 'err404': T({ w: 1, f0: 110, f1: 110, d: 0.5, v: 0.5 }); [440, 415, 392, 220].forEach((f, i) => T({ w: 1, f0: f, f1: f, d: 0.12, v: 0.35, t: i * 0.12 })); T({ w: 4, f0: 200, f1: 3000, d: 0.6, v: 0.3, bp: 1 }); break;
      case 'bug': [523, 784, 494, 988, 370].forEach((f, i) => T({ w: 3, f0: f, f1: f * 1.5, d: 0.08, v: 0.3, t: i * 0.07 })); break;
    }
  }

  // ---------------------------------------------------------------- music + ambience

  /** Start the generative soundtrack for a theme (0-5) or the menu (-1). */
  music(theme) {
    this.theme = theme;
    if (this.seqTimer) return;
    this.step = 0; this.next = 0;
    this.seqTimer = setInterval(() => this.sequence(), 90);
  }
  stopMusic() { clearInterval(this.seqTimer); this.seqTimer = 0; if (this.amb) { try { this.amb.stop(); } catch (e) { /* already stopped */ } this.amb = null; } }

  sequence() {
    const c = this.ctx;
    if (!c || c.state !== 'running' || this.vol.music <= 0) return;
    if (this.pat !== this.theme) this.compose();
    if (this.next < c.currentTime) this.next = c.currentTime + 0.05;
    const P = this.song, spb = 60 / P.bpm / 4;
    while (this.next < c.currentTime + 0.25) {
      const s = this.step++ & 63, bar = s >> 4, t = this.next - c.currentTime;
      const root = P.prog[bar & 3], hz = (n) => 55 * 2 ** ((P.key + n) / 12);
      const V = (o) => { const g = this.sfx; this.sfx = this.mus; this.tone({ ...o, t }, null); this.sfx = g; };
      if (P.kick[s & 15]) V({ w: 0, f0: 150, f1: 40, d: 0.16, v: 0.8 });
      if (P.hat[s & 15]) V({ w: 4, f0: 1500, f1: 1200, d: 0.03, v: 0.18, bp: 1, q: 2 });
      if ((s & 15) === 4 || (s & 15) === 12) V({ w: 4, f0: 500, f1: 150, d: 0.11, v: 0.35 });
      const b = P.bass[s & 15];
      if (b != null) V({ w: 2, f0: hz(root + b), f1: hz(root + b), d: spb * 1.7, v: 0.3, n: 0 });
      const a = P.arp[s & 31];
      if (a != null) V({ w: 1, f0: hz(root + a + 24), f1: hz(root + a + 24), d: spb * 1.2, v: 0.11 });
      if ((s & 15) === 0 && bar & 1) V({ w: 3, f0: hz(root + 12 + P.scale[2]), f1: hz(root + 12 + P.scale[2]), d: spb * 14, v: 0.12, a: 0.3 });
      this.next += spb;
    }
  }
  /** Derive a whole loop (tempo, key, drum and note patterns) from the theme number. */
  compose() {
    const th = (this.pat = this.theme), r = rng(th * 977 + 31);
    const scale = th === 2 || th === 3 ? [0, 2, 4, 7, 9] : [0, 3, 5, 7, 10];       // major pentatonic for the sunny maps
    const pick = () => scale[(r() * scale.length) | 0] + (r() < 0.3 ? 12 : 0);
    const S = (this.song = { bpm: th < 0 ? 96 : 108 + ((r() * 5) | 0) * 6, key: (r() * 7) | 0, scale, prog: [0, scale[2], scale[1], scale[3] - 12 + 12 * (r() < 0.5)], kick: [], hat: [], bass: [], arp: [] });
    for (let i = 0; i < 16; i++) {
      S.kick[i] = i % 4 === 0 || (i === 10 && r() < 0.6) ? 1 : 0;
      S.hat[i] = i % 2 === 0 || r() < 0.3 ? 1 : 0;
      S.bass[i] = i % 4 === 0 ? 0 : r() < 0.4 ? (r() < 0.5 ? 0 : 12) : null;
    }
    for (let i = 0; i < 32; i++) S.arp[i] = r() < (th < 0 ? 0.35 : 0.55) ? pick() : null;
    // ambience: a quiet filtered-noise bed (wind outdoors, machine hum indoors)
    const c = this.ctx;
    if (this.amb) { try { this.amb.stop(); } catch (e) { /* already stopped */ } }
    const src = (this.amb = c.createBufferSource()), f = c.createBiquadFilter(), g = c.createGain();
    src.buffer = this.noise; src.loop = true;
    f.type = 'bandpass'; f.frequency.value = th === 2 || th === 3 ? 500 : 140; f.Q.value = th === 2 ? 0.6 : 2.5;
    g.gain.value = th < 0 ? 0.02 : 0.07;
    src.connect(f); f.connect(g); g.connect(this.mus);
    src.start();
  }
}
