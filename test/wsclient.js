// Tiny protocol client for the integration tests, built on Node's global WebSocket.
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { C, S, E, PROTO } from '../src/shared/defs.js';
import { Writer, Reader, utf8enc, utf8dec } from '../src/shared/util.js';
import { decodeCfg, readSnap, writeCmd } from '../src/shared/proto.js';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Client {
  /** o.lag: [min, max] ms of simulated one-way latency (ordered, like TCP). */
  constructor(port, o = {}) {
    this.lag = o.lag || null;
    this.txAt = 0; this.rxAt = 0;
    this.welcome = null; this.lobby = undefined; this.lobbies = 0; this.errs = []; this.start = null; this.starts = 0;
    this.snaps = 0; this.snap = null; this.me = null; this.ack = 0; this.acks = new Set(); this.pong = null; this.pongs = 0;
    this.roster = new Map();          // player id -> {bot, team, name}
    this.closed = false; this.closeCode = 0; this.bad = null;
    this.waiters = [];
    this.seq = 0; this.timer = null;
    this.ws = new WebSocket('ws://127.0.0.1:' + port + '/');
    this.ws.binaryType = 'arraybuffer';
    this.opened = new Promise((ok, no) => { this.ws.onopen = ok; this.ws.onerror = () => no(new Error('ws connect failed')); });
    this.opened.catch(() => {});
    this.ws.onmessage = (ev) => {
      const u8 = new Uint8Array(ev.data);
      if (this.lag) this.rxAt = this.delay(this.rxAt, () => this.recv(u8)); else this.recv(u8);
    };
    this.ws.onclose = (ev) => {
      const fin = () => { this.closed = true; this.closeCode = ev.code; this.stopInputs(); this.poke(); };
      if (this.lag) this.rxAt = this.delay(this.rxAt, fin); else fin();
    };
  }
  /** Schedule fn after a random lag, never earlier than the previous one (keeps ordering). */
  delay(prev, fn) {
    const at = Math.max(prev, Date.now() + this.lag[0] + Math.random() * (this.lag[1] - this.lag[0]));
    setTimeout(fn, at - Date.now());
    return at;
  }
  recv(u8) {
    try {
      const id = u8[0], json = () => JSON.parse(utf8dec(u8.subarray(1)));
      if (id === S.WELCOME) this.welcome = json();
      else if (id === S.LOBBY) { this.lobby = json(); this.lobbies++; }
      else if (id === S.ERR) this.errs.push(json());
      else if (id === S.PONG) { const r = new Reader(u8.subarray(1)); this.pong = { t: r.u32(), tickUs: r.u16(), rooms: r.u16(), players: r.u16() }; this.pongs++; }
      else if (id === S.START) {
        const r = new Reader(u8.subarray(1));
        this.start = { proto: r.u8(), pid: r.u8(), snapEvery: r.u8(), tick: r.u32(), cfg: decodeCfg(r) };
        this.starts++; this.roster = new Map(); this.snaps = 0; this.acks = new Set();
      } else if (id === S.SNAP) {
        const r = new Reader(u8.subarray(1)), s = readSnap(r);
        if (r.left) throw new Error('trailing bytes in snapshot');
        this.snap = s; this.snaps++; this.ack = s.ack; this.acks.add(s.ack);
        if (s.me) this.me = s.me;
        for (const e of s.ev) {
          if (e[0] === E.INFO) this.roster.set(e[1], { bot: e[2] & 1, team: e[3], name: e[5] });
          else if (e[0] === E.LEAVE) this.roster.delete(e[1]);
        }
      } else throw new Error('unknown server message ' + id);
    } catch (e) { this.bad = e; }
    this.poke();
  }
  poke() { for (const w of this.waiters.slice()) w(); }
  /** Resolve with fn()'s first truthy value; reject after ms (or as soon as a message failed to decode). */
  until(fn, ms = 6000, what = '') {
    return new Promise((ok, no) => {
      const done = () => { clearTimeout(t); this.waiters.splice(this.waiters.indexOf(check), 1); };
      const check = () => {
        if (this.bad) { done(); return no(this.bad); }
        let v;
        try { v = fn(); } catch (e) { done(); return no(e); }
        if (v) { done(); ok(v); }
      };
      const t = setTimeout(() => { done(); no(new Error('timeout waiting for ' + (what || fn))); }, ms);
      this.waiters.push(check);
      check();
    });
  }
  send(u8) {
    const go = () => { if (this.ws.readyState === 1) this.ws.send(u8); };
    if (this.lag) this.txAt = this.delay(this.txAt, go); else go();
  }
  async hello(name = 'Tester', token = '', proto = PROTO) {
    await this.opened;
    this.send(new Writer().u8(C.HELLO).u8(proto).str(name).str(token).out());
    if (proto === PROTO) await this.until(() => this.welcome, 6000, 'welcome');
    return this;
  }
  op(o) { const b = utf8enc(' ' + JSON.stringify(o)); b[0] = C.LOBBY; this.send(b); }
  ping(t = 1234, rtt = 42) { this.send(new Writer().u8(C.PING).u32(t).u16(rtt).out()); }
  input(cmd = {}) {
    this.seq = (this.seq + 1) & 65535;
    const w = new Writer().u8(C.INPUT).u16(this.seq).u32(this.snap ? this.snap.tick : 0).u8(1);
    writeCmd(w, { b: 0, w: 255, f: 127, s: 0, yaw: this.seq * 0.01, pitch: 0, ...cmd });
    this.send(w.out());
  }
  /** Send one input per 60 Hz frame, like a real client. */
  startInputs(cmd) { this.stopInputs(); this.timer = setInterval(() => this.input(cmd), 16); }
  stopInputs() { clearInterval(this.timer); this.timer = null; }
  close() {
    this.stopInputs();
    if (this.closed) return Promise.resolve();
    this.lag = null;
    const p = new Promise((ok) => {
      const w = () => { if (this.closed) { this.waiters.splice(this.waiters.indexOf(w), 1); ok(); } };
      this.waiters.push(w);
    });
    try { this.ws.close(); } catch { /* already closed */ }
    return p;
  }
  bots() { let n = 0; for (const p of this.roster.values()) if (p.bot) n++; return n; }
}

/** Connect + HELLO. */
export const connect = (port, name, token, o) => new Client(port, o).hello(name, token);

/** Raw TCP WebSocket peer, for frames a well-behaved client would never send. */
export async function rawConnect(port) {
  const sock = net.connect(port, '127.0.0.1');
  let buf = Buffer.alloc(0), closed = false;
  const waiters = [];
  const poke = () => { for (const w of waiters.slice()) w(); };
  sock.on('data', (d) => { buf = Buffer.concat([buf, d]); poke(); });
  sock.on('close', () => { closed = true; poke(); });
  sock.on('error', () => {});
  const until = (fn, ms = 4000) => new Promise((ok, no) => {
    const done = () => { clearTimeout(t); waiters.splice(waiters.indexOf(check), 1); };
    const check = () => { const v = fn(); if (v) { done(); ok(v); } };
    const t = setTimeout(() => { done(); no(new Error('raw timeout: ' + fn)); }, ms);
    waiters.push(check); check();
  });
  sock.write('GET / HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ' + randomBytes(16).toString('base64') + '\r\nSec-WebSocket-Version: 13\r\n\r\n');
  const head = await until(() => {
    const i = buf.indexOf('\r\n\r\n');
    if (i < 0) return null;
    const h = buf.subarray(0, i).toString();
    buf = buf.subarray(i + 4);
    return h;
  });
  return {
    head, sock, until,
    get closed() { return closed; },
    /** Write one frame. o: {fin = true, mask = true}. */
    frame(op, data = new Uint8Array(0), o = {}) {
      const n = data.length, mask = o.mask !== false, key = randomBytes(4), mb = mask ? 0x80 : 0;
      const h = [(o.fin === false ? 0 : 0x80) | op];
      if (n < 126) h.push(mb | n);
      else if (n < 65536) h.push(mb | 126, n >> 8, n & 255);
      else h.push(mb | 127, 0, 0, 0, 0, (n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
      const body = Buffer.from(data);
      if (mask) for (let i = 0; i < n; i++) body[i] ^= key[i & 3];
      sock.write(Buffer.concat([Buffer.from(h), mask ? key : Buffer.alloc(0), body]));
    },
    /** Next server frame {op, data} (server frames are unmasked); op -1 = TCP closed. */
    next() {
      return until(() => {
        if (buf.length >= 2) {
          let n = buf[1] & 127, h = 2;
          if (n === 126 && buf.length >= 4) { n = buf.readUInt16BE(2); h = 4; }
          else if (n === 127 && buf.length >= 10) { n = buf.readUInt32BE(6); h = 10; }
          else if (n > 125) n = Infinity;
          if (buf.length >= h + n) {
            const f = { op: buf[0] & 15, data: buf.subarray(h, h + n) };
            buf = buf.subarray(h + n);
            return f;
          }
        }
        return closed ? { op: -1, data: Buffer.alloc(0) } : null;
      });
    },
    destroy() { sock.destroy(); },
  };
}
