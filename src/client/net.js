// Connection to a FLOPPY FRAG server: hello/welcome, lobby JSON, ping, automatic reconnection.
// Match traffic (S.START / S.SNAP) is handed straight to the Game.
import { C, S, PROTO } from '../shared/defs.js';
import { Writer, Reader, utf8enc, utf8dec } from '../shared/util.js';

export class Net {
  constructor(app) {
    this.app = app;
    this.ws = null;
    this.lobby = null;       // last lobby state from the server
    this.me = null;          // {id, token, name}
    this.rtt = 0;
    this.want = false;       // true while we intend to stay connected (enables reconnection)
    this.tries = 0;
  }

  /** ws(s):// URL of the server: same origin when served over http(s), otherwise the saved address. */
  url() {
    let s = (this.app.set.server || window.FF_SERVER || '').trim();   // FF_SERVER: default set by an app wrapper
    if (!s && location.protocol.startsWith('http')) s = location.host;
    if (!s) return '';
    if (!/^wss?:\/\//.test(s)) s = (location.protocol === 'https:' || /^https:/.test(s) ? 'wss://' : 'ws://') + s.replace(/^https?:\/\//, '');
    return s;
  }
  get open() { return this.ws && this.ws.readyState === 1 && this.me; }

  connect() {
    const url = this.url();
    this.want = true;
    return new Promise((ok, fail) => {
      if (this.open) return ok();
      if (!url) return fail(new Error('noserver'));
      let done = false, ws;
      try { ws = this.ws = new WebSocket(url); } catch (e) { return fail(e); }
      ws.binaryType = 'arraybuffer';
      ws.onopen = () => {
        let token = '';
        try { token = sessionStorage.getItem('fftoken') || ''; } catch (e) { /* storage blocked */ }
        ws.send(new Writer(64).u8(C.HELLO).u8(PROTO).str(this.app.set.name || 'Player').str(token).out());
      };
      ws.onmessage = (ev) => {
        const u8 = new Uint8Array(ev.data), t = u8[0];
        if (t === S.SNAP) return this.app.game.onMsg(u8);
        if (t === S.START) { this.app.game.startNet((b) => this.send(b)); this.app.game.onMsg(u8); return; }
        if (t === S.PONG) {
          const r = new Reader(u8); r.u8();
          this.rtt = (performance.now() - r.u32()) & 0xffff;
          const st = this.app.game.stats;
          st.ping = Math.round(this.rtt); st.srvMs = r.u16() / 1000; st.rooms = r.u16(); st.online = r.u16();
          return;
        }
        let j = null;
        try { j = JSON.parse(utf8dec(u8.subarray(1))); } catch (e) { return; }
        if (t === S.WELCOME) {
          this.me = j; this.tries = 0;
          try { sessionStorage.setItem('fftoken', j.token); } catch (e) { /* storage blocked */ }
          if (!done) { done = true; ok(); }
        } else if (t === S.LOBBY) { this.lobby = j; this.app.ui.onLobby(j); }
        else if (t === S.ERR) this.app.ui.onNetErr(j);
      };
      ws.onclose = () => {
        this.me = null;
        if (!done) { done = true; fail(new Error('closed')); return; }
        if (this.want && this.tries++ < 15) { this.app.ui.toast('reconnecting'); setTimeout(() => this.connect().catch(() => {}), 1500); }
        else if (this.want) { this.want = false; this.lobby = null; this.app.ui.onNetErr({ e: 'closed' }); }
      };
      ws.onerror = () => {};
    });
  }
  send(u8) { if (this.ws && this.ws.readyState === 1) this.ws.send(u8); }
  /** Send a lobby operation, e.g. op('set', {mode: 1}). */
  op(op, o = {}) { const j = utf8enc(JSON.stringify({ op, ...o })); this.send(new Writer(j.length + 1).u8(C.LOBBY).bytes(j).out()); }
  ping() { if (this.open) this.send(new Writer(8).u8(C.PING).u32(performance.now() >>> 0).u16(Math.min(65535, this.rtt)).out()); }
  close() {
    this.want = false; this.lobby = null;
    try { sessionStorage.removeItem('fftoken'); } catch (e) { /* storage blocked */ }
    if (this.ws) { try { this.ws.close(); } catch (e) { /* already closed */ } }
    this.ws = null; this.me = null;
  }
}
