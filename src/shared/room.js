// A Room is one running match: the simulation plus everything needed to talk to its clients
// (input queues, per-client snapshot baselines, lag compensation, takeover by bots on disconnect).
// The dedicated server runs many Rooms; offline play runs one Room inside the browser over a loopback link.
import { DT, C, S, E, PHASE, PROTO } from './defs.js';
import { Writer, Reader, clamp } from './util.js';
import { Sim } from './sim.js';
import { newBrain } from './bots.js';
import { encodeCfg, writeSnap, writeEvent, readCmd } from './proto.js';

export class Room {
  /** o.snapEvery: ticks between snapshots (3 = 20 Hz online, 1 = 60 Hz for the local loopback). */
  constructor(cfg, o = {}) {
    this.cfg = cfg;
    this.sim = new Sim(cfg);
    this.snapEvery = o.snapEvery || 3;
    this.clients = new Map();      // player id -> client
    this.acc = 0;
    this.cfgBytes = encodeCfg(cfg).out();
    this.stats = { tickMs: 0, bytes: 0 };
    this.onEnd = null;
    this.ended = false;
    this.sim.balanceBots();
    this.sim.ev.length = 0;        // initial INFO events are resent to each client on join
  }

  /** Add a human. c: {name, assist, hue, send(Uint8Array)}. Returns the player. */
  join(c, team) {
    const p = this.sim.addPlayer(c.name, { assist: c.assist, hue: c.hue, team });
    this.sim.balanceBots();
    this.attach(p, c);
    return p;
  }
  attach(p, c) {
    const sim = this.sim;
    c.pid = p.id; c.last = new Map(); c.ack = 0; c.queue = []; c.pre = []; c.credit = 2;
    this.clients.set(p.id, c);
    p.ammoDirty = true;
    const w = new Writer(this.cfgBytes.length + 16);
    w.u8(S.START).u8(PROTO).u8(p.id).u8(this.snapEvery).u32(sim.tick).bytes(this.cfgBytes);
    c.send(w.out());
    // bring the newcomer up to date: roster, taken pickups, live projectiles
    for (const q of sim.players) c.pre.push([E.INFO, q.id, (q.bot ? 1 : 0) | (q.mob ? 2 : 0) | (q.bot ? q.bot.pers << 2 : 0), q.team, q.hue, q.name]);
    sim.picks.forEach((k, i) => { if (k.t > 0) c.pre.push([E.PICK, 255, i, k.kind]); });
    for (const pr of sim.proj) c.pre.push([E.PSPAWN, pr.id, pr.o, pr.wi, pr.mi | (pr.sub ? 2 : 0), pr.x, pr.y, pr.z, pr.vx, pr.vy, pr.vz, pr.k]);
    for (const t of sim.teth) c.pre.push([E.HOOK, t.o, t.v]);
    for (const f of sim.fields) c.pre.push([E.FIELD, f.x, f.y, f.z, f.r, f.t, f.wi]);
  }
  /** A client went away. keep=true: a bot drives the player until they reconnect. */
  leave(pid, keep) {
    const c = this.clients.get(pid);
    if (!c) return;
    this.clients.delete(pid);
    const p = this.sim.byId(pid);
    if (!p) return;
    if (keep) { p.bot = newBrain(0, this.sim.skill, this.sim.rnd); p.away = 1; this.sim.info(p); }
    else { this.sim.removePlayer(pid); this.sim.balanceBots(); }
  }
  /** Reconnect into a kept slot. */
  rejoin(pid, c) {
    const p = this.sim.byId(pid);
    if (!p || !p.away) return null;
    p.bot = null; p.away = 0;
    this.sim.info(p);
    this.attach(p, c);
    return p;
  }

  /** Handle a C.INPUT message body. Commands are queued and consumed one per simulation tick. */
  onInput(pid, r) {
    const c = this.clients.get(pid);
    if (!c) return;
    const seq = r.u16(), rtick = r.u32(), n = r.u8();
    if (n > 8) throw new Error('too many commands');
    for (let i = 0; i < n; i++) {
      const cmd = readCmd(r);
      cmd.seq = (seq - (n - 1 - i)) & 65535;
      cmd.rt = rtick;
      if (c.queue.length < 12) c.queue.push(cmd); else c.dropped = (c.dropped || 0) + 1;
    }
  }

  /** Advance by real time; runs fixed 60 Hz ticks and emits snapshots. */
  update(dt) {
    this.acc = Math.min(this.acc + dt, 0.25);
    while (this.acc >= DT) { this.acc -= DT; this.tick(); }
  }

  tick() {
    const sim = this.sim, t0 = performance.now();
    for (const [pid, c] of this.clients) {
      const p = sim.byId(pid);
      if (!p) continue;
      // Each real tick grants one command of credit (banked up to 6 to absorb jitter). A backlog is
      // caught up two commands at a time, but never beyond the credit: over any stretch of time a
      // client gets exactly as many simulation ticks as have really elapsed, however much it sends.
      c.credit = Math.min(6, c.credit + 1);
      let n = c.queue.length > 4 ? 2 : 1, ran = false;
      while (n-- > 0 && c.queue.length && c.credit >= 1) {
        const cmd = c.queue.shift();
        c.credit--;
        p.lag = clamp(sim.tick - cmd.rt, 0, 18);          // lag compensation window: max 300 ms
        sim.playerCmd(p, cmd);
        c.ack = cmd.seq;
        ran = true;
      }
      if (!ran && !p.alive) sim.playerCmd(p, p.cmd);      // respawn timers run even without input (once per tick)
    }
    sim.step();
    if (sim.tick % this.snapEvery === 0) this.broadcast();
    this.stats.tickMs += (performance.now() - t0 - this.stats.tickMs) * 0.05;
    if (sim.phase === PHASE.END && !this.ended) { this.ended = true; if (this.onEnd) this.onEnd(sim.winner); }
  }

  broadcast() {
    const sim = this.sim, ev = sim.ev;
    for (const [pid, c] of this.clients) {
      const me = sim.byId(pid);
      // hit events only matter to the two players involved (kills go to everyone for the feed)
      let list = c.pre.length ? c.pre.slice() : [];
      for (const e of ev) if (e[0] !== E.HIT || e[1] === pid || e[2] === pid || e[4] & 2) list.push(e);
      c.pre.length = 0;
      const w = writeSnap(new Writer(512), sim, me, c.ack, c.last, list);
      // forget baselines of players that left
      for (const e of ev) if (e[0] === E.LEAVE) c.last.delete(e[1]);
      const b = w.out();
      this.stats.bytes += b.length;
      c.send(b);
    }
    ev.length = 0;
  }
}
export { writeEvent, Reader, C };
