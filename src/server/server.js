// FLOPPY FRAG dedicated server: serves the client HTML, runs lobbies and ticks every match Room.
// Node built-ins only. Wire protocol: docs/PROTOCOL.md. Deployment: docs/DEPLOYMENT.md.
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync, existsSync, realpathSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { C, S, M, PROTO, DT, MAX_PLAYERS, sanitizeMods } from '../shared/defs.js';
import { Reader, Writer, clamp, cleanName, hashStr, utf8enc, utf8dec } from '../shared/util.js';
import { Room } from '../shared/room.js';
import { builtinMap, mapFromCode, MAP_NAMES } from '../shared/maps.js';
import { checkMap } from '../shared/nav.js';
import { WEAPONS, weaponFromCode } from '../shared/weapons.js';
import { acceptUpgrade } from './ws.js';

const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // lobby codes: no 0/O/1/I
const NMAPS = MAP_NAMES.length;
const int = (v, lo, hi) => clamp(v | 0, lo, hi);

/**
 * Start a server. Options: port (8080), host ('0.0.0.0'), clientPath, quiet, dev (re-read the HTML on every
 * request), trustProxy, graceMs (reconnect window, 60000), endMs (end-of-match screen, 20000), maxPerIp (8),
 * maxConns (500), maxLobbies (100), rate/burst (messages per second, 150/300).
 * Resolves to { port, close(), stats() } once listening.
 */
export async function startServer(o = {}) {
  const graceMs = o.graceMs ?? 60000, endMs = o.endMs ?? 20000, maxPerIp = o.maxPerIp ?? 8;
  const maxConns = o.maxConns ?? 500, maxLobbies = o.maxLobbies ?? 100, rate = o.rate ?? 150, burst = o.burst ?? 300;
  const log = (...a) => { if (!o.quiet) console.log(new Date().toISOString(), ...a); };
  const t0 = Date.now();
  const conns = new Set(), perIp = new Map(), tokens = new Map(), lobbies = new Map();
  let nextId = 1, tickMs = 0;

  // ------------------------------------------------------------------ helpers

  /** Send [id byte][utf8 JSON]. */
  const sendJ = (conn, id, obj) => {
    if (!conn) return;
    const b = utf8enc(' ' + JSON.stringify(obj));
    b[0] = id;
    conn.send(b);
  };
  const err = (m, e, x) => sendJ(m.conn, S.ERR, { e, ...x });
  /** Token bucket: refill `r` per second up to `b`; false = over the limit. */
  function take(k, r, b) {
    const now = performance.now();
    k.n = Math.min(b, k.n + (now - k.t) * r / 1000); k.t = now;
    return --k.n >= 0;
  }
  function strike(conn) {
    if (++conn.strikes < 5) return;
    sendJ(conn, S.ERR, { e: 'malformed' });
    conn.close(1008);
  }
  const online = (l) => { let n = 0; for (const m of l.members.values()) if (m.conn) n++; return n; };
  const players = () => { let n = 0; for (const c of conns) if (c.m) n++; return n; };
  const rooms = () => { let n = 0; for (const l of lobbies.values()) if (l.state === 'game') n++; return n; };

  // ------------------------------------------------------------------ lobby state

  function lobbyJson(l, you) {
    const c = l.cfg, votes = {};
    for (const v of l.votes.values()) votes[v] = (votes[v] || 0) + 1;
    return {
      code: l.code, pub: l.pub, host: l.host, you, state: l.state,
      cfg: {
        map: c.map, mapName: l.custom ? l.custom.name : MAP_NAMES[c.map], custom: !!l.custom, mode: c.mode, mods: c.mods, bots: c.bots,
        skill: c.skill, adaptive: c.adaptive, maxAssist: c.maxAssist, time: c.time, score: c.score, weapons: c.weapons.map((w) => w.name),
      },
      players: [...l.members.values()].map((m) => ({ id: m.id, name: m.name, team: m.team, ready: m.ready, on: !!m.conn, ping: m.ping })),
      votes, next: l.state === 'end' ? Math.max(0, Math.ceil((l.endAt - Date.now()) / 1000)) : 0,
    };
  }
  function push(l) { for (const m of l.members.values()) sendJ(m.conn, S.LOBBY, lobbyJson(l, m.id)); }

  function newLobby(m, pub, auto) {
    let code;
    do { code = ''; for (const b of randomBytes(5)) code += ALPHA[b & 31]; } while (lobbies.has(code));
    const l = {
      code, pub, auto, host: m.id, state: 'lobby', members: new Map(), votes: new Map(), room: null, custom: null, endAt: 0, pushAt: 0,
      cfg: { map: auto ? (Math.random() * NMAPS) | 0 : 0, mode: 0, mods: 0, bots: 6, skill: 1, adaptive: true, maxAssist: 2, time: null, score: 0, weapons: [] },
    };
    lobbies.set(code, l);
    log('lobby', code, auto ? 'quick' : pub ? 'public' : 'private');
    return l;
  }
  function addMember(l, m) {
    l.members.set(m.id, m);
    m.lobby = l; m.team = 0; m.ready = false; m.room = null; m.pid = -1;
    if (l.auto && l.state === 'lobby') startMatch(l);
    else { if (l.state !== 'lobby') enter(l, m); push(l); }
  }
  /** Remove a member for good (leave, kick, grace expired). */
  function leaveLobby(m) {
    const l = m.lobby;
    if (!l) return;
    exitRoom(m, false);
    clearTimeout(m.gt);
    l.members.delete(m.id); l.votes.delete(m.id);
    m.lobby = null;
    if (m.conn) sendJ(m.conn, S.LOBBY, null); else tokens.delete(m.token);
    if (!l.members.size) { lobbies.delete(l.code); l.room = null; log('lobby', l.code, 'closed'); return; }
    if (l.host === m.id) {
      let h = null;
      for (const q of l.members.values()) if (!h || (!h.conn && q.conn)) h = q;   // first connected member, else first
      l.host = h.id;
    }
    push(l);
  }

  // ------------------------------------------------------------------ matches

  function startMatch(l) {
    const c = l.cfg;
    const cfg = {
      map: l.custom || builtinMap(c.map), weapons: [...WEAPONS, ...c.weapons], mode: c.mode, mods: c.mods, bots: c.bots, skill: c.skill,
      adaptive: c.adaptive, maxAssist: c.maxAssist, time: c.time, score: c.score, seed: randomBytes(4).readUInt32LE(0),
    };
    const room = (l.room = new Room(cfg, { snapEvery: 3 }));
    room.onEnd = () => {
      if (l.room !== room) return;
      l.state = 'end'; l.endAt = Date.now() + endMs; l.pushAt = 0; l.votes.clear();
      for (const m of l.members.values()) m.ready = false;
    };
    l.state = 'game'; l.votes.clear();
    for (const m of l.members.values()) { m.room = null; m.pid = -1; enter(l, m); }
    push(l);
  }
  /** After the end screen (or host rematch): pick the voted map and go again. */
  function nextMatch(l) {
    const n = new Array(NMAPS).fill(0);
    for (const v of l.votes.values()) n[v]++;
    const top = Math.max(...n), win = n.indexOf(top);
    if (top > 0 && n.lastIndexOf(top) === win) { l.cfg.map = win; l.custom = null; }   // clear winner
    else if (l.auto) { l.cfg.map = (l.cfg.map + 1) % NMAPS; l.custom = null; }           // quick play rotates
    if (!l.auto && !online(l)) { l.state = 'lobby'; l.room = null; push(l); return; }    // nobody home: wait in the lobby
    startMatch(l);
  }
  /** Put a connected member into the lobby's running room (rejoining their kept slot if there is one). */
  function enter(l, m) {
    const room = l.room;
    if (!room || !m.conn) return;
    const cl = { name: m.name, assist: m.assist, hue: hashStr(m.name + m.id) % 360, send: (b) => { if (m.conn) m.conn.send(b); } };
    let p = m.room === room && m.pid >= 0 ? room.rejoin(m.pid, cl) : null;
    if (!p) p = room.join(cl, room.sim.mode === M.TDM ? m.team : 0);
    m.room = room; m.pid = p.id; p.ping = m.ping;
  }
  /** Detach from the room. keep: a bot drives the player until the member reconnects. */
  function exitRoom(m, keep) {
    const r = m.room;
    if (!r) return;
    if (r.clients.has(m.pid)) r.leave(m.pid, keep);
    else if (!keep) { const p = r.sim.byId(m.pid); if (p && p.away) { r.sim.removePlayer(m.pid); r.sim.balanceBots(); } }
    if (!keep) { m.room = null; m.pid = -1; }
  }

  // ------------------------------------------------------------------ lobby ops

  /** Validate a `set` request completely, then apply it. Returns an error object or null. */
  function setCfg(l, o) {
    const c = { ...l.cfg };
    let custom = l.custom, pub = l.pub;
    if ('map' in o) { c.map = int(o.map, 0, NMAPS - 1); custom = null; }
    if ('mapCode' in o) {
      let res;
      try { custom = mapFromCode(o.mapCode); res = checkMap(custom); } catch { return { e: 'badmap', errs: ['decode'] }; }
      if (!res.ok) return { e: 'badmap', errs: res.errs };
    }
    if ('mode' in o) c.mode = int(o.mode, 0, 7);
    if ('mods' in o) c.mods = sanitizeMods(o.mods | 0);
    if ('bots' in o) c.bots = int(o.bots, 0, 15);
    if ('skill' in o) c.skill = int(o.skill, 0, 4);
    if ('adaptive' in o) c.adaptive = !!o.adaptive;
    if ('maxAssist' in o) c.maxAssist = int(o.maxAssist, 0, 2);
    if ('time' in o) c.time = o.time == null ? null : o.time | 0 ? int(o.time, 60, 1800) : 0;
    if ('score' in o) c.score = int(o.score, 0, 200);
    if ('pub' in o) pub = !!o.pub;
    if ('weapons' in o) {
      if (!Array.isArray(o.weapons) || o.weapons.length > 12) return { e: 'badweapon' };
      c.weapons = [];
      for (let i = 0; i < o.weapons.length; i++) {
        try { c.weapons.push(weaponFromCode(o.weapons[i])); } catch { return { e: 'badweapon', i }; }
      }
    }
    l.cfg = c; l.custom = custom; l.pub = pub;
    return null;
  }

  function lobbyOp(m, o) {
    if (!o || typeof o !== 'object') throw new RangeError('op');
    const op = o.op;
    const l = m.lobby;
    if (op === 'quick') {
      if ('assist' in o) m.assist = int(o.assist, 0, 2);
      if (l && l.auto) return push(l);
      let best = null;                                   // a public lobby with room, preferably mid-match
      for (const q of lobbies.values()) if (q.pub && q !== l && q.members.size < MAX_PLAYERS && (!best || (q.state === 'game' && best.state !== 'game'))) best = q;
      if (!best && lobbies.size >= maxLobbies) return err(m, 'busy');
      leaveLobby(m);
      return addMember(best || newLobby(m, true, true), m);
    }
    if (op === 'create') {
      if (lobbies.size >= maxLobbies) return err(m, 'busy');
      leaveLobby(m);
      return addMember(newLobby(m, !!o.pub, false), m);
    }
    if (op === 'join') {
      const t = lobbies.get(String(o.code).trim().toUpperCase());
      if (!t) return err(m, 'nolobby');
      if (t === l) return push(l);
      if (t.members.size >= MAX_PLAYERS) return err(m, 'full');
      leaveLobby(m);
      return addMember(t, m);
    }
    if (!l) return err(m, 'nolobby');
    const host = l.host === m.id;
    switch (op) {
      case 'leave': return leaveLobby(m);
      case 'team': m.team = int(o.t, 0, 2); break;
      case 'ready': m.ready = !!o.r; break;
      case 'assist': {
        m.assist = int(o.a, 0, 2);
        const p = m.room && m.room.sim.byId(m.pid);
        if (p && !p.away) p.assist = m.assist;
        return;
      }
      case 'vote': if (l.state !== 'end') return err(m, 'state'); l.votes.set(m.id, int(o.map, 0, NMAPS - 1)); break;
      case 'set': {
        if (!host) return err(m, 'nothost');
        if (l.state === 'game') return err(m, 'state');
        const e = setCfg(l, o);
        if (e) return sendJ(m.conn, S.ERR, e);
        break;
      }
      case 'start': case 'rematch': {
        if (!host) return err(m, 'nothost');
        if (l.state === 'end') return nextMatch(l);
        if (l.state !== 'lobby' || op === 'rematch') return err(m, 'state');
        if (!o.force) for (const q of l.members.values()) if (q !== m && q.conn && !q.ready) return err(m, 'notready');
        return startMatch(l);
      }
      case 'kick': {
        if (!host) return err(m, 'nothost');
        const q = l.members.get(o.id);
        if (!q || q === m) return err(m, 'noplayer');
        sendJ(q.conn, S.ERR, { e: 'kicked' });
        return leaveLobby(q);
      }
      default: throw new RangeError('op');               // unknown op -> strike
    }
    push(l);
  }

  // ------------------------------------------------------------------ connections

  function hello(conn, r) {
    if (r.u8() !== PROTO) { sendJ(conn, S.ERR, { e: 'version', proto: PROTO }); return conn.close(1002); }
    const name = cleanName(r.str()) || 'Player', tok = r.str();
    let m = tok ? tokens.get(tok) : null;
    if (m) {                                             // reconnection: take the member over
      if (m.conn) { const old = m.conn; old.m = null; old.close(4001); offline(m, true); }
      clearTimeout(m.gt);
    } else {
      m = { id: nextId++, token: randomBytes(16).toString('hex'), name, conn: null, lobby: null, team: 0, ready: false, assist: 0, ping: 0, room: null, pid: -1, gt: null };
      tokens.set(m.token, m);
    }
    m.conn = conn; conn.m = m;
    sendJ(conn, S.WELCOME, { id: m.id, token: m.token, name: m.name });
    const l = m.lobby;
    if (l) { if (l.state !== 'lobby') enter(l, m); push(l); }
  }
  /** The member's socket is gone: keep the slot for graceMs (a bot plays meanwhile), then drop it. */
  function offline(m, takeover) {
    m.conn = null; m.ready = false;
    const l = m.lobby;
    if (!l) { if (!takeover) tokens.delete(m.token); return; }
    exitRoom(m, true);
    if (takeover) return;
    m.gt = setTimeout(() => { try { leaveLobby(m); } catch (e) { log('error', e); } }, graceMs);
    push(l);
  }

  function onMessage(conn, u8) {
    if (!take(conn.bk, rate, burst)) return conn.close(1008);
    try {
      const r = new Reader(u8), id = r.u8(), m = conn.m;
      if (!m) return id === C.HELLO ? hello(conn, r) : strike(conn);
      if (id === C.INPUT) { if (m.room && m.lobby && m.lobby.state !== 'lobby') m.room.onInput(m.pid, r); }
      else if (id === C.PING) {
        const t = r.u32();
        m.ping = r.u16();
        const p = m.room && m.room.sim.byId(m.pid);
        if (p && !p.away) p.ping = m.ping;
        conn.send(new Writer(11).u8(S.PONG).u32(t).u16(Math.min(65535, Math.round(tickMs * 1000))).u16(rooms()).u16(players()).out());
      } else if (id === C.LOBBY) {
        if (!take(conn.lb, 10, 20)) return strike(conn);
        lobbyOp(m, JSON.parse(utf8dec(u8.subarray(1))));
      } else strike(conn);
    } catch (e) {
      // short reads (RangeError), bad JSON (SyntaxError) and oversized inputs are the client's fault; anything else is ours
      if (!(e instanceof RangeError) && !(e instanceof SyntaxError) && !(e && e.message === 'too many commands')) log('error', e);
      strike(conn);
    }
  }

  // ------------------------------------------------------------------ HTTP

  const self = process.argv[1] ? path.dirname(path.resolve(process.argv[1])) : '.';
  const clientPath = o.clientPath || [path.join(self, 'index.html'), path.join(self, 'INDEX.HTM'), path.join(self, 'index.htm'), path.resolve('dist/index.html')].find((p) => existsSync(p)) || path.join(self, 'index.html');
  // '/' is the game; '/legacy.html' is the same game compiled for old browsers (the page redirects there by itself)
  const pages = {}, files = { '/': clientPath, '/legacy.html': path.join(path.dirname(clientPath), 'legacy.html') };
  function loadPage(u = '/') {
    if (pages[u] && !o.dev) return pages[u];
    try { const raw = readFileSync(files[u]); pages[u] = { raw, gz: gzipSync(raw, { level: 9 }) }; } catch { pages[u] = null; }
    return pages[u];
  }
  const stats = () => ({ rooms: rooms(), lobbies: lobbies.size, players: players(), tickMs: +tickMs.toFixed(4), uptime: Math.round((Date.now() - t0) / 1000) });
  const server = http.createServer((req, res) => {
    try {
      const url = (req.url || '').split('?')[0], get = req.method === 'GET' || req.method === 'HEAD';
      const out = (code, type, body, extra) => {
        res.writeHead(code, { 'Content-Type': type, 'Content-Length': body.length, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', ...extra });
        res.end(req.method === 'HEAD' ? undefined : body);
      };
      if (get && (url === '/' || url === '/index.html' || url === '/legacy.html')) {
        const p = loadPage(url === '/legacy.html' ? url : '/');
        if (!p) return out(404, 'text/plain; charset=utf-8', Buffer.from('client not built (' + clientPath + ')\n'));
        const gz = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
        return out(200, 'text/html; charset=utf-8', gz ? p.gz : p.raw, gz ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : { Vary: 'Accept-Encoding' });
      }
      if (get && url === '/health') return out(200, 'application/json', Buffer.from(JSON.stringify(stats())));
      out(404, 'text/plain; charset=utf-8', Buffer.from('not found\n'));
    } catch { res.destroy(); }
  });

  server.on('upgrade', (req, socket, head) => {
    try {
      socket.on('error', () => {});
      const fwd = o.trustProxy && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim();   // rightmost = added by our proxy
      const ip = fwd || socket.remoteAddress || '?';
      if (conns.size >= maxConns || (perIp.get(ip) || 0) >= maxPerIp) { socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n'); return; }
      const conn = acceptUpgrade(req, socket, head);
      if (!conn) return;
      Object.assign(conn, { m: null, ip, strikes: 0, rx: Date.now(), bk: { n: burst, t: performance.now() }, lb: { n: 20, t: performance.now() } });
      conns.add(conn); perIp.set(ip, (perIp.get(ip) || 0) + 1);
      conn.onmessage = (u8) => { conn.rx = Date.now(); onMessage(conn, u8); };
      conn.onclose = () => {
        conns.delete(conn);
        const n = perIp.get(ip) - 1;
        if (n > 0) perIp.set(ip, n); else perIp.delete(ip);
        const m = conn.m;
        conn.m = null;
        if (m && m.conn === conn) offline(m, false);
      };
    } catch (e) { log('error', e); socket.destroy(); }
  });

  // ------------------------------------------------------------------ main loop

  let last = performance.now(), spent = 0, span = 0;
  const loop = setInterval(() => {
    const now = performance.now(), dt = (now - last) / 1000, wall = Date.now();
    last = now;
    for (const l of lobbies.values()) {
      try {
        // private lobbies nobody is connected to are paused
        if (l.room && l.state !== 'lobby' && (l.pub || online(l))) l.room.update(dt);
        if (l.state === 'end') {
          if (wall >= l.endAt) nextMatch(l);
          else if (wall >= l.pushAt) { l.pushAt = wall + 1000; push(l); }
        }
      } catch (e) {                                      // a broken room must not take the server down
        log('error', l.code, e);
        l.room = null; l.state = 'lobby';
        for (const m of l.members.values()) { m.room = null; m.pid = -1; }
        try { push(l); } catch { /* ignore */ }
      }
    }
    // load figure: milliseconds of CPU spent on all rooms per 60 Hz simulation tick (exponential average)
    spent += performance.now() - now; span += dt;
    if (span >= DT) { tickMs += (spent * DT / span - tickMs) * 0.05; spent = span = 0; }
  }, 4);
  // keepalive: WebSocket ping every 15 s; connections silent for 45 s are dropped
  const keep = setInterval(() => {
    const now = Date.now();
    for (const c of conns) { if (now - c.rx > 45000) c.close(1001); else c.ping(); }
  }, 15000);

  await new Promise((ok, no) => { server.once('error', no); server.listen(o.port ?? 8080, o.host || '0.0.0.0', ok); });
  const port = server.address().port;
  log('FLOPPY FRAG server on http://' + (o.host || '0.0.0.0') + ':' + port + ' client=' + clientPath);
  return {
    port, stats,
    close() {
      clearInterval(loop); clearInterval(keep);
      for (const m of tokens.values()) clearTimeout(m.gt);
      for (const c of [...conns]) c.close(1001);
      lobbies.clear(); tokens.clear();
      return new Promise((ok) => { server.close(() => ok()); server.closeAllConnections(); });
    },
  };
}

// ---------------------------------------------------------------------- CLI
// Auto-start only when this file (or the bundle built from it) is the script being run.
function isMain() {
  try {
    const a = realpathSync(process.argv[1]);
    let u = null;
    try { u = realpathSync(fileURLToPath(import.meta.url)); } catch { /* bundled without import.meta */ }
    return u ? a === u : /^server(\.min)?\.[cm]?js$/i.test(path.basename(a));   // also SERVER.JS, as stored on a FAT floppy
  } catch { return false; }
}
if (isMain()) {
  const a = process.argv.slice(2), flag = (n) => a.includes('--' + n), val = (n) => { const i = a.indexOf('--' + n); return i >= 0 ? a[i + 1] : undefined; };
  const num = (v, d) => (v != null && v !== '' && Number.isFinite(+v) ? +v : d);
  startServer({
    port: num(val('port') ?? process.env.PORT, 8080), host: val('host') || '0.0.0.0', clientPath: val('client'), dev: flag('dev'),
    trustProxy: flag('trust-proxy'), maxPerIp: num(val('max-per-ip') ?? process.env.MAX_PER_IP, 8),
  }).then((s) => {
    const stop = () => { s.close().then(() => process.exit(0)); setTimeout(() => process.exit(0), 1000).unref(); };
    process.on('SIGINT', stop); process.on('SIGTERM', stop);
  }, (e) => { console.error(String(e)); process.exit(1); });
}
