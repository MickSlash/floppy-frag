// Integration tests: a real server on an ephemeral port, real WebSocket clients.
// Run: node --test test/server.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { startServer } from '../src/server/server.js';
import { Client, connect, rawConnect, sleep } from './wsclient.js';
import { C, S, T, E, M, B, PROTO } from '../src/shared/defs.js';
import { Writer, utf8enc } from '../src/shared/util.js';
import { generateArena, mapCode, mapFromCode, sanitizeMap, MAP_NAMES } from '../src/shared/maps.js';
import { checkMap } from '../src/shared/nav.js';
import { WEAPONS, randomWeapon, weaponCode, weaponFromCode } from '../src/shared/weapons.js';

let srv, port, dir;
const open = [];                       // every client is closed after its test
const HTML = '<!doctype html><title>FLOPPY FRAG test page</title>';

before(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'floppy-'));
  writeFileSync(path.join(dir, 'index.html'), HTML);
  srv = await startServer({ port: 0, host: '127.0.0.1', quiet: true, clientPath: path.join(dir, 'index.html'), graceMs: 1500, endMs: 1500, maxPerIp: 200 });
  port = srv.port;
});
after(async () => {
  await Promise.all(open.map((c) => c.close()));
  await srv.close();
  rmSync(dir, { recursive: true, force: true });
});

const join = async (name, token, o) => { const c = await connect(port, name, token, o); open.push(c); return c; };
const done = async (...cs) => { await Promise.all(cs.map((c) => c.close())); };
const health = async () => (await fetch('http://127.0.0.1:' + port + '/health')).json();
/** Host creates a private lobby, the others join by code. Resolves once everybody sees everybody. */
async function party(n, names = [], o) {
  const host = await join(names[0] || 'Host', '', o);
  host.op({ op: 'create', pub: false });
  const code = (await host.until(() => host.lobby, 6000, 'lobby')).code;
  const rest = [];
  for (let i = 1; i < n; i++) {
    const c = await join(names[i] || 'P' + i, '', o);
    c.op({ op: 'join', code });
    rest.push(c);
  }
  const all = [host, ...rest];
  await Promise.all(all.map((c) => c.until(() => c.lobby && c.lobby.players.length === n, 6000, 'full lobby')));
  return all;
}
const playing = (c, snaps = 3) => c.until(() => c.start && c.snaps >= snaps, 8000, 'START + snapshots');

test('HTTP: client page, /health, 404', async () => {
  const r = await fetch('http://127.0.0.1:' + port + '/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/html/);
  assert.equal(r.headers.get('cache-control'), 'no-cache');
  assert.equal(await r.text(), HTML);
  const h = await health();
  for (const k of ['rooms', 'lobbies', 'players', 'tickMs', 'uptime']) assert.equal(typeof h[k], 'number', k);
  assert.equal((await fetch('http://127.0.0.1:' + port + '/nope')).status, 404);
  assert.equal((await fetch('http://127.0.0.1:' + port + '/', { method: 'POST' })).status, 404);
});

test('handshake + welcome, name cleaning, version check', async () => {
  const a = await join('  <b>Zed</b>  ');
  assert.equal(typeof a.welcome.id, 'number');
  assert.match(a.welcome.token, /^[0-9a-f]{32}$/);
  assert.equal(a.welcome.name, 'bZed/b');
  const b = await join('');
  assert.equal(b.welcome.name, 'Player');
  assert.notEqual(b.welcome.id, a.welcome.id);
  assert.notEqual(b.welcome.token, a.welcome.token);
  const old = new Client(port); open.push(old);
  await old.hello('Old', '', PROTO + 1);
  await old.until(() => old.closed, 4000, 'close after wrong version');
  assert.deepEqual(old.errs.map((e) => e.e), ['version']);
  await done(a, b);
});

test('ws layer: fragments, ping/pong, 16-bit lengths, unmasked frames, bad upgrade', async () => {
  const r = await rawConnect(port);
  assert.match(r.head, /^HTTP\/1\.1 101 /);
  assert.match(r.head, /sec-websocket-accept: /i);
  const hello = new Writer().u8(C.HELLO).u8(PROTO).str('Raw').str('').out();
  r.frame(2, hello.subarray(0, 3), { fin: false });     // HELLO split in three fragments with a ping in between
  r.frame(9, utf8enc('hi'));
  r.frame(0, hello.subarray(3, 5), { fin: false });
  r.frame(0, hello.subarray(5));
  const pong = await r.next();
  assert.equal(pong.op, 10);
  assert.equal(pong.data.toString(), 'hi');
  const wel = await r.next();
  assert.equal(wel.op, 2);
  assert.equal(wel.data[0], S.WELCOME);
  assert.equal(JSON.parse(wel.data.subarray(1).toString()).name, 'Raw');
  // a LOBBY message long enough to need the 16-bit length form
  r.frame(2, utf8enc('\x04' + JSON.stringify({ op: 'join', code: 'nope!', pad: 'x'.repeat(300) })));
  const e = await r.next();
  assert.deepEqual(JSON.parse(e.data.subarray(1).toString()), { e: 'nolobby' });
  r.frame(2, new Uint8Array([C.PING, 0, 0, 0, 0, 0, 0]), { mask: false });   // unmasked: protocol error
  const cl = await r.next();
  assert.equal(cl.op, 8);
  assert.equal(cl.data.readUInt16BE(0), 1002);
  await r.until(() => r.closed);
  // 64-bit length announcing more than 64 KiB is refused before the body arrives
  const big = await rawConnect(port);
  big.sock.write(Buffer.from([0x82, 0xff, 0, 0, 0, 0, 0, 2, 0, 0, 1, 2, 3, 4]));
  const c2 = await big.next();
  assert.equal(c2.op, 8);
  assert.equal(c2.data.readUInt16BE(0), 1009);
  await big.until(() => big.closed);
  // not a WebSocket upgrade at all
  const reply = await new Promise((ok) => {
    const sk = net.connect(port, '127.0.0.1');
    let d = '';
    sk.on('data', (x) => { d += x; });
    sk.on('close', () => ok(d));
    sk.on('error', () => {});
    sk.write('GET / HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
  });
  assert.match(reply, /^HTTP\/1\.1 400 /);
  assert.ok((await health()).uptime >= 0);
});

test('two players in a private lobby: join by code, host starts, both play and see each other', async () => {
  const [a, b] = await party(2, ['Alice', 'Bob']);
  assert.match(a.lobby.code, /^[A-HJ-NP-Z2-9]{5}$/);
  assert.equal(a.lobby.state, 'lobby');
  assert.equal(a.lobby.pub, false);
  assert.equal(a.lobby.host, a.welcome.id);
  assert.equal(a.lobby.you, a.welcome.id);
  assert.equal(b.lobby.you, b.welcome.id);
  assert.deepEqual(a.lobby.players.map((p) => p.name), ['Alice', 'Bob']);
  assert.equal(a.lobby.cfg.mapName, MAP_NAMES[a.lobby.cfg.map]);
  // host cannot start until the other member is ready
  a.op({ op: 'start' });
  await a.until(() => a.errs.some((e) => e.e === 'notready'), 4000, 'notready');
  b.op({ op: 'ready', r: true });
  await a.until(() => a.lobby.players[1].ready);
  a.op({ op: 'start' });
  await Promise.all([playing(a), playing(b)]);
  for (const c of [a, b]) {
    assert.equal(c.start.proto, PROTO);
    assert.equal(c.start.snapEvery, 3);
    assert.equal(c.start.cfg.weapons.length, 17);
    assert.equal(c.lobby.state, 'game');
    assert.ok(c.me, 'own block present');
  }
  assert.notEqual(a.start.pid, b.start.pid);
  assert.equal(a.start.cfg.seed, b.start.cfg.seed);
  await a.until(() => a.roster.has(b.start.pid) && b.roster.has(a.start.pid), 4000, 'rosters');
  assert.equal(a.roster.get(b.start.pid).name, 'Bob');
  assert.equal(b.roster.get(a.start.pid).name, 'Alice');
  assert.equal(a.roster.get(b.start.pid).bot, 0);
  // both players appear in the delta section (first snapshot carries everyone in full)
  assert.ok(a.snap.tick > 0);
  // a late joiner joins the running match immediately
  const c = await join('Carol');
  c.op({ op: 'join', code: a.lobby.code.toLowerCase() });
  await playing(c);
  assert.equal(c.lobby.state, 'game');
  await a.until(() => a.roster.has(c.start.pid) && a.roster.get(c.start.pid).name === 'Carol', 4000, 'late joiner visible');
  // the lobby is full only at 16 humans; an unknown code is 'nolobby'
  c.op({ op: 'join', code: 'ZZZZZ' });
  await c.until(() => c.errs.some((e) => e.e === 'nolobby'));
  await done(a, b, c);
});

test('8 clients in one match send inputs for a few seconds', async () => {
  const cs = await party(8);
  cs[0].op({ op: 'set', bots: 8, mode: 1 });
  cs[0].op({ op: 'start', force: true });
  await Promise.all(cs.map((c) => playing(c)));
  for (const c of cs) c.startInputs({ b: 1 });
  await sleep(3000);
  cs[0].ping(777, 55);
  await cs[0].until(() => cs[0].pongs > 0, 3000, 'pong');
  const h = await health();
  for (const c of cs) {
    assert.equal(c.bad, null);
    assert.ok(c.snaps >= 40, 'snapshots at ~20 Hz: ' + c.snaps);
    assert.ok(c.acks.size >= 20, 'acks advance: ' + c.acks.size);
    assert.equal(c.roster.size, 8, 'all eight humans, no bots');
    assert.equal(c.bots(), 0);
    assert.ok(c.roster.get(c.start.pid).team >= 1, 'team mode assigns teams');
  }
  assert.equal(new Set(cs.map((c) => c.start.pid)).size, 8);
  assert.ok(h.tickMs > 0, 'tickMs reported: ' + h.tickMs);
  assert.ok(h.rooms >= 1 && h.players >= 8 && h.lobbies >= 1);
  assert.equal(cs[0].pong.t, 777);
  assert.ok(cs[0].pong.tickUs > 0 && cs[0].pong.rooms >= 1 && cs[0].pong.players >= 8);
  // the reported rtt shows up in the lobby state
  cs[1].op({ op: 'team', t: 2 });
  await cs[1].until(() => cs[1].lobby.players[1].team === 2 && cs[1].lobby.players[0].ping === 55, 3000, 'ping in lobby state');
  await done(...cs);
});

test('humans + bots: 2 humans with bots=6 make 6 players; a third human replaces a bot', async () => {
  const [a, b] = await party(2);
  a.op({ op: 'set', bots: 6, skill: 0 });
  a.op({ op: 'start', force: true });
  await Promise.all([playing(a), playing(b)]);
  await a.until(() => a.roster.size === 6 && b.roster.size === 6, 4000, '6 players');
  assert.equal(a.bots(), 4);
  const c = await join('Third');
  c.op({ op: 'join', code: a.lobby.code });
  await playing(c);
  await a.until(() => a.roster.has(c.start.pid) && a.roster.size === 6 && a.bots() === 3, 4000, 'bot replaced by human');
  await c.until(() => c.roster.size === 6 && c.bots() === 3, 4000, 'joiner sees 3 bots + 3 humans');
  await done(a, b, c);
});

test('custom map and custom weapon are synced to every client', async () => {
  const [a, b] = await party(2);
  const map = generateArena(5), code = mapCode(map), wcode = weaponCode(randomWeapon(3));
  assert.ok(checkMap(map).ok, 'test precondition: arena 5 is valid');
  a.op({ op: 'set', mapCode: code, weapons: [wcode], mode: 3, score: 30, time: 120 });
  await b.until(() => b.lobby.cfg.custom, 4000, 'custom map in lobby state');
  assert.equal(b.lobby.cfg.mapName, map.name);
  assert.deepEqual(b.lobby.cfg.weapons, [randomWeapon(3).name]);
  assert.equal(b.lobby.cfg.mode, 3);
  a.op({ op: 'start', force: true });
  await Promise.all([playing(a), playing(b)]);
  const want = mapFromCode(code);
  for (const c of [a, b]) {
    assert.equal(c.start.cfg.map.name, want.name);
    assert.deepEqual(c.start.cfg.map.items, want.items);
    assert.equal(c.start.cfg.weapons.length, 18);
    assert.deepEqual(c.start.cfg.weapons[17], weaponFromCode(wcode));
    assert.deepEqual(c.start.cfg.weapons[0], WEAPONS[0]);
    assert.equal(c.start.cfg.mode, 3);
    assert.equal(c.start.cfg.score, 30);
    assert.equal(c.start.cfg.time, 120);
  }
  // settings are frozen while a match runs
  a.op({ op: 'set', bots: 2 });
  await a.until(() => a.errs.some((e) => e.e === 'state'));
  await done(a, b);
});

test('invalid custom maps and weapons are rejected with S.ERR', async () => {
  const [a] = await party(1);
  a.op({ op: 'set', mapCode: mapCode({ name: 'NoSpawn', items: [[T.BOX, -5, -1, -5, 10, 1, 10, 0, 0, 0]] }) });
  const e = await a.until(() => a.errs.find((x) => x.e === 'badmap'), 4000, 'badmap');
  assert.ok(e.errs.includes('nospawn'), JSON.stringify(e));
  a.errs.length = 0;
  a.op({ op: 'set', mapCode: 'M!!!not-a-map' });
  await a.until(() => a.errs.find((x) => x.e === 'badmap'), 4000, 'badmap (garbage)');
  a.op({ op: 'set', mapCode: 12345 });
  a.op({ op: 'set', weapons: ['Wgarbage'], bots: 3 });
  await a.until(() => a.errs.find((x) => x.e === 'badweapon'), 4000, 'badweapon');
  a.op({ op: 'set', weapons: new Array(13).fill(weaponCode(randomWeapon(1))) });
  await a.until(() => a.errs.filter((x) => x.e === 'badweapon').length === 2, 4000, 'too many weapons');
  // nothing of the rejected requests was applied; a valid one still works and values are clamped
  a.op({ op: 'set', bots: 99, skill: -3, time: 5, score: 1000, mods: 0xffff, map: 77 });
  await a.until(() => a.lobby.cfg.bots === 15, 4000, 'valid set applied');
  assert.equal(a.lobby.cfg.custom, false);
  assert.deepEqual(a.lobby.cfg.weapons, []);
  assert.equal(a.lobby.cfg.skill, 0);
  assert.equal(a.lobby.cfg.time, 60);
  assert.equal(a.lobby.cfg.score, 200);
  assert.equal(a.lobby.cfg.map, 5);
  assert.equal(a.lobby.cfg.mods, 512);
  await done(a);
});

test('disconnect + reconnect with token keeps the slot; grace expiry frees it', async () => {
  const [a, b, c] = await party(3, ['Ann', 'Ben', 'Cat']);
  a.op({ op: 'start', force: true });
  await Promise.all([a, b, c].map((x) => playing(x)));
  const pid = b.start.pid, id = b.welcome.id, token = b.welcome.token;
  await a.until(() => a.roster.has(pid) && a.roster.has(c.start.pid));
  await b.close();
  await a.until(() => a.lobby.players.find((p) => p.id === id).on === false, 4000, 'member marked offline');
  await a.until(() => a.roster.get(pid).bot === 1, 4000, 'bot takes over the player');
  assert.equal(a.roster.get(pid).name, 'Ben');
  const b2 = await join('Ben', token);
  assert.equal(b2.welcome.id, id);
  assert.equal(b2.welcome.token, token);
  await playing(b2);
  assert.equal(b2.start.pid, pid);
  assert.equal(b2.lobby.code, a.lobby.code);
  await a.until(() => a.roster.get(pid).bot === 0 && a.lobby.players.find((p) => p.id === id).on, 4000, 'human is back');
  b2.startInputs();
  await b2.until(() => b2.acks.size > 5, 4000, 'inputs acked after rejoin');
  // Cat leaves for good: after graceMs (1.5 s in this test server) the slot is gone and the host is unchanged
  const cpid = c.start.pid, cid = c.welcome.id, ctoken = c.welcome.token;
  await c.close();
  await a.until(() => a.roster.get(cpid).bot === 1, 4000, 'Cat is bot-driven');
  await a.until(() => !a.lobby.players.some((p) => p.id === cid), 5000, 'Cat removed after grace');
  await a.until(() => !a.roster.has(cpid) || a.roster.get(cpid).name !== 'Cat', 4000, 'Cat removed from the match');
  const c2 = await join('Cat', ctoken);
  assert.notEqual(c2.welcome.id, cid, 'expired token gives a fresh identity');
  assert.equal(c2.lobby, undefined);
  // the host leaving for good hands the lobby to the next member
  await a.close();
  await b2.until(() => b2.lobby.host === id, 5000, 'host migrated');
  await done(b2, c2);
});

test('kick by host; non-host cannot set/start/kick', async () => {
  const [a, b, c] = await party(3);
  for (const o of [{ op: 'set', bots: 1 }, { op: 'start', force: true }, { op: 'kick', id: a.welcome.id }, { op: 'rematch' }]) {
    b.errs.length = 0;
    b.op(o);
    await b.until(() => b.errs.length, 4000, 'nothost for ' + o.op);
    assert.deepEqual(b.errs, [{ e: 'nothost' }]);
  }
  assert.equal(a.lobby.state, 'lobby');
  assert.equal(a.lobby.cfg.bots, 6);
  assert.equal(a.lobby.players.length, 3);
  a.op({ op: 'kick', id: b.welcome.id });
  await b.until(() => b.lobby === null, 4000, 'kicked member gets a null lobby');
  assert.deepEqual(b.errs.at(-1), { e: 'kicked' });
  await a.until(() => a.lobby.players.length === 2);
  await c.until(() => !c.lobby.players.some((p) => p.id === b.welcome.id));
  // the connection stays usable
  assert.equal(b.closed, false);
  b.ping(5, 1);
  await b.until(() => b.pongs === 1);
  b.op({ op: 'create', pub: false });
  await b.until(() => b.lobby && b.lobby.host === b.welcome.id, 4000, 'kicked client can create its own lobby');
  // leaving on purpose also yields a null lobby
  c.op({ op: 'leave' });
  await c.until(() => c.lobby === null);
  c.op({ op: 'ready', r: true });
  await c.until(() => c.errs.some((e) => e.e === 'nolobby'));
  await done(a, b, c);
});

test('malformed input never crashes the server; bad clients are closed, the good one keeps playing', async () => {
  const [good, bad, bad2] = await party(3);
  good.op({ op: 'start', force: true });
  await Promise.all([good, bad, bad2].map((x) => playing(x)));
  good.startInputs();
  // 1) truncated INPUT, invalid JSON, unknown op, unknown message id, empty message: five strikes
  bad.send(new Uint8Array([C.INPUT, 1, 0, 9]));
  bad.send(new Uint8Array([C.INPUT, 1, 0, 0, 0, 0, 0, 200]));        // 200 commands announced
  bad.send(utf8enc('\x04{not json'));
  bad.op({ op: 'self-destruct' });
  bad.send(new Uint8Array([99, 1, 2, 3]));
  bad.send(new Uint8Array(0));
  await bad.until(() => bad.closed, 4000, 'bad client closed after strikes');
  assert.deepEqual(bad.errs.at(-1), { e: 'malformed' });
  assert.equal(bad.closeCode, 1008);
  // 2) a frame above 64 KiB closes the connection at the WebSocket layer
  bad2.send(new Uint8Array(70000).fill(C.INPUT));
  await bad2.until(() => bad2.closed, 4000, 'oversized frame closes');
  assert.equal(bad2.closeCode, 1009);
  // 3) random bytes, before and after HELLO
  const pre = new Client(port); open.push(pre);
  await pre.opened;
  for (let i = 0; i < 5; i++) pre.send(new Uint8Array([C.PING, 1, 2, 3, 4, 5, 6]));   // anything but HELLO before the welcome
  await pre.until(() => pre.closed, 4000, 'no-hello client closed');
  let seed = 12345;
  const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
  for (let k = 0; k < 6; k++) {
    const fz = await join('Fuzz' + k);
    fz.op({ op: 'join', code: good.lobby.code });
    for (let i = 0; i < 200 && !fz.closed; i++) {
      const u = new Uint8Array((rnd() * 40) | 0);
      for (let j = 0; j < u.length; j++) u[j] = (rnd() * 256) | 0;
      if (u.length && i % 3 === 0) u[0] = 1 + ((rnd() * 4) | 0);       // steer some of it into the real handlers
      fz.send(u);
    }
    await fz.until(() => fz.closed, 4000, 'fuzzer closed');
  }
  // 4) hostile JSON shapes
  const j = await join('Json');
  j.op({ op: 'join', code: good.lobby.code });
  await playing(j);
  for (const o of [null, 7, 'x', [], { op: {} }]) j.op(o);
  await j.until(() => j.closed, 4000, 'json abuser closed');
  // the good client never noticed
  const n = good.snaps, acks = good.acks.size;
  await good.until(() => good.snaps > n + 15 && good.acks.size > acks + 5, 4000, 'good client keeps playing');
  assert.equal(good.closed, false);
  assert.equal(good.bad, null);
  assert.ok((await health()).rooms >= 1);
  await done(good);
});

test('rate limiting: a flood of 2000 messages closes the socket', async () => {
  const [a, f] = await party(2);
  const ping = new Writer().u8(C.PING).u32(1).u16(1).out();
  for (let i = 0; i < 2000; i++) f.send(ping);
  await f.until(() => f.closed, 5000, 'flooder closed');
  assert.equal(f.closeCode, 1008);
  assert.ok(f.pongs < 600, 'only the burst (plus refill) was served: ' + f.pongs);
  // lobby ops have their own, lower limit (excess = strikes)
  const g = await join('Spam');
  for (let i = 0; i < 60; i++) g.op({ op: 'ready', r: true });
  await g.until(() => g.closed, 5000, 'lobby spammer closed');
  assert.deepEqual(g.errs.at(-1), { e: 'malformed' });
  a.ping(9, 9);
  await a.until(() => a.pongs === 1, 3000, 'server still answers');
  await done(a);
});

test('simulated latency (80-150 ms each way): the match works and acks advance', async () => {
  const lag = { lag: [80, 150] };
  const [a, b] = await party(2, ['LagA', 'LagB'], lag);
  a.op({ op: 'start', force: true });
  await Promise.all([playing(a), playing(b)]);
  a.startInputs({ b: 1 }); b.startInputs();
  await sleep(2500);
  for (const c of [a, b]) {
    assert.equal(c.bad, null);
    assert.ok(c.snaps >= 25, 'snapshots: ' + c.snaps);
    assert.ok(c.acks.size >= 15, 'acks advance: ' + c.acks.size);
    assert.ok(c.me && Number.isFinite(c.me.x));
  }
  assert.ok(a.roster.has(b.start.pid) && b.roster.has(a.start.pid));
  a.ping(4242, 230);
  await a.until(() => a.pong && a.pong.t === 4242, 3000, 'pong through the lag');
  await done(a, b);
});

test('match end: end screen with countdown, votes, auto-continue on the voted map; host rematch', async () => {
  const [a, b] = await party(2);
  a.op({ op: 'set', map: 0, bots: 15, skill: 4, score: 1 });
  a.op({ op: 'vote', map: 2 });
  await a.until(() => a.errs.some((e) => e.e === 'state'), 4000, 'no voting outside the end screen');
  a.op({ op: 'start', force: true });
  await Promise.all([playing(a), playing(b)]);
  await a.until(() => a.lobby.state === 'end', 20000, 'match end');
  assert.ok(a.lobby.next >= 1 && a.lobby.next <= 2, 'countdown: ' + a.lobby.next);
  a.op({ op: 'vote', map: 2 }); b.op({ op: 'vote', map: 2 });
  await b.until(() => b.lobby.votes['2'] === 2, 3000, 'votes are broadcast');
  await Promise.all([a, b].map((c) => c.until(() => c.starts === 2 && c.lobby.state === 'game' && c.snaps >= 2, 6000, 'next match')));
  assert.equal(a.lobby.cfg.map, 2);
  assert.equal(a.start.cfg.map.name, MAP_NAMES[2]);
  assert.notEqual(a.start.cfg.seed, 0);
  // second round: the host skips the countdown; a tie keeps the map in a private lobby
  await a.until(() => a.lobby.state === 'end', 20000, 'second match end');
  a.op({ op: 'vote', map: 1 }); b.op({ op: 'vote', map: 4 });
  await a.until(() => a.lobby.votes['1'] === 1 && a.lobby.votes['4'] === 1);
  b.op({ op: 'rematch' });
  await b.until(() => b.errs.some((e) => e.e === 'nothost'));
  a.op({ op: 'rematch' });
  await Promise.all([a, b].map((c) => c.until(() => c.starts === 3 && c.snaps >= 2, 6000, 'rematch')));
  assert.equal(a.start.cfg.map.name, MAP_NAMES[2]);
  await done(a, b);
});

test('quick play: two clients end up in the same public match', async () => {
  const a = await join('Quick1'), b = await join('Quick2');
  a.op({ op: 'quick', assist: 1 });
  await playing(a);
  assert.equal(a.lobby.pub, true);
  assert.equal(a.lobby.state, 'game');
  assert.equal(a.lobby.cfg.bots, 6);
  assert.equal(a.lobby.cfg.mode, 0);
  assert.equal(a.lobby.cfg.skill, 1);
  assert.equal(a.lobby.cfg.adaptive, true);
  b.op({ op: 'quick' });
  await playing(b);
  assert.equal(b.lobby.code, a.lobby.code);
  assert.equal(b.lobby.players.length, 2);
  await a.until(() => a.roster.has(b.start.pid) && b.roster.has(a.start.pid) && a.roster.size === 6, 4000, 'both in one room with 4 bots');
  assert.equal(a.start.cfg.seed, b.start.cfg.seed);
  await done(a, b);
});

test('connection limit per IP is enforced (separate server, maxPerIp 2)', async () => {
  const s2 = await startServer({ port: 0, host: '127.0.0.1', quiet: true, maxPerIp: 2, clientPath: path.join(dir, 'missing.html') });
  try {
    const a = await connect(s2.port, 'A'), b = await connect(s2.port, 'B');
    const c = new Client(s2.port);
    await assert.rejects(c.opened);
    await a.close();
    await sleep(50);
    const d = await connect(s2.port, 'D');
    assert.ok(d.welcome);
    assert.equal((await fetch('http://127.0.0.1:' + s2.port + '/')).status, 404);   // no client build there
    await Promise.all([b.close(), d.close(), c.close()]);
  } finally { await s2.close(); }
});

// ------------------------------------------------------------------ SPIKE-X and Data Bomb over a bad connection

/**
 * Two real clients on a small open arena in Sandbox (everybody owns every weapon), both behind a jittery link.
 * WebSocket is TCP, so a lost packet shows up as a late burst: the wide lag range below reproduces exactly that.
 */
async function weaponDuel(lagRange) {
  const [a, b] = await party(2, ['Hooker', 'Catch'], { lag: lagRange });
  const { BOX, SPAWN } = T, h = 12;
  const map = sanitizeMap({ name: 'duel', theme: 0, items: [
    [BOX, -h, -1, -h, 2 * h, 1, 2 * h, 0, 0, 0], [BOX, -h - 1, -1, -h - 1, 1, 9, 2 * h + 2, 0, 1, 0], [BOX, h, -1, -h - 1, 1, 9, 2 * h + 2, 0, 1, 0],
    [BOX, -h, -1, -h - 1, 2 * h, 9, 1, 0, 1, 0], [BOX, -h, -1, h, 2 * h, 9, 1, 0, 1, 0],
    [SPAWN, -6, 0, -0.5, 1, 1, 1, 0, 0, 0], [SPAWN, 5, 0, -0.5, 1, 1, 1, 0, 0, 0], [SPAWN, -0.5, 0, 5, 1, 1, 1, 0, 0, 0], [SPAWN, -0.5, 0, -6, 1, 1, 1, 0, 0, 0]] });
  a.op({ op: 'set', mapCode: mapCode(map), mode: M.SAND, bots: 0, time: 0 });
  await b.until(() => b.lobby.cfg.custom && b.lobby.cfg.mode === M.SAND, 6000, 'settings');
  a.op({ op: 'start', force: true });
  await Promise.all([playing(a), playing(b)]);
  // each client keeps what it was told: positions of the others, and every weapon event in arrival order
  for (const c of [a, b]) {
    c.pos = new Map(); c.evlog = []; c.plog = []; c.seen = { tb: 0, hk: -1, sel: 0, gl: 0, cd2: 0, en: 0, oc: 0 }; c.lastTick = -1;
    c.waiters.push(() => {
      const s = c.snap;
      if (!s || s.tick === c.lastTick) return;
      c.lastTick = s.tick;
      for (const p of s.pl) if (p.mask & 1) c.pos.set(p.id, p);
      for (const e of s.ev) { if (e[0] >= E.HOOK) c.evlog.push(e); else if (e[0] === E.PSPAWN || e[0] === E.PEND) c.plog.push(e); }
      if (s.me) { if (s.me.tb) c.seen.tb = 1; if (s.me.hk >= 0) c.seen.hk = s.me.hk; if (s.me.sel) c.seen.sel = 1; if (s.me.gl > 0) c.seen.gl = 1; c.seen.cd2 = Math.max(c.seen.cd2, s.me.cd2); c.seen.en = Math.max(c.seen.en, s.me.en); c.seen.oc = Math.max(c.seen.oc, s.me.oc); }
    });
  }
  /** Send inputs that aim at the other player; `btn(frame)` chooses the buttons. */
  const drive = (c, other, w, btn) => {
    c.stopInputs(); let n = 0;
    c.timer = setInterval(() => {
      const t = c.pos.get(other.start.pid), me = c.me;
      const yaw = t && me ? Math.atan2(t.z - me.z, t.x - me.x) : 0;
      c.input({ f: 0, w, yaw, pitch: 0, b: btn(n++) });
    }, 16);
  };
  return { a, b, drive };
}
const has = (c, type, f) => c.evlog.some((e) => e[0] === type && (!f || f(e)));

test('SPIKE-X over a jittery link (60-260 ms each way): hook, reel, contact hit and release reach both clients identically', async () => {
  const { a, b, drive } = await weaponDuel([60, 260]);
  const A = a.start.pid, Bid = b.start.pid;
  drive(b, a, 255, () => 0);
  drive(a, b, 14, (n) => (n % 40 < 3 ? B.FIRE : 0));          // tap fire about every 0.65 s
  await a.until(() => has(a, E.HOOK, (e) => e[1] === A && e[2] === Bid), 15000, 'the hook');
  await Promise.all([a, b].map((c) => c.until(() => has(c, E.UNHOOK, (e) => e[1] === A && e[2] === Bid), 8000, 'the release')));
  assert.equal(a.seen.tb, 1, 'the owner was told its weapon is busy');
  assert.equal(b.seen.hk, A, 'the catch was told who is reeling it in (victim-side prediction input)');
  const un = a.evlog.find((e) => e[0] === E.UNHOOK);
  assert.ok(un[3] === 1 || un[3] === 0, 'released by contact or by a snapped cable: ' + un[3]);
  // both clients got the same weapon events in the same order
  await sleep(700);
  const key = (c) => c.evlog.filter((e) => e[0] === E.HOOK || e[0] === E.UNHOOK).map((e) => e.join(',')).join('|');
  const ka = key(a), kb = key(b), n = Math.min(ka.length, kb.length);
  assert.ok(n > 0); assert.equal(ka.slice(0, n), kb.slice(0, n));
  assert.equal(a.bad, null); assert.equal(b.bad, null);
  await done(a, b);
});

test('Data Bomb over a jittery link: the protocol switch is server-side, and the field reaches both clients with the same numbers', async () => {
  const { a, b, drive } = await weaponDuel([60, 260]);
  drive(b, a, 255, () => 0);
  // switch to Protocol 21 (retried until the server confirms it: weapons are locked during the warm-up), then throw
  drive(a, b, 15, (n) => (a.me && !a.me.sel ? (n % 60 < 3 ? B.ALT : 0) : n % 90 < 3 ? B.FIRE : 0));
  await a.until(() => a.seen.sel === 1, 8000, 'selected protocol in the own snapshot');
  await Promise.all([a, b].map((c) => c.until(() => has(c, E.FIELD), 12000, 'the corruption field')));
  const fa = a.evlog.find((e) => e[0] === E.FIELD), fb = b.evlog.find((e) => e[0] === E.FIELD);
  assert.deepEqual(fa, fb);
  assert.equal(fa[6], 15); assert.ok(Math.abs(fa[4] - 5) < 0.06 && Math.abs(fa[5] - 4.5) < 0.06);
  assert.equal(a.bad, null); assert.equal(b.bad, null);
  await done(a, b);
});

test('VOLT-CLUSTER over a jittery link: globes, their endings and Overcharge reach both clients once each, with the same ids', async () => {
  const { a, b, drive } = await weaponDuel([60, 260]);
  const A = a.start.pid;
  drive(b, a, 255, () => 0);
  // hold the trigger on the other player; tap the launcher about every seven seconds (retried through the warm-up)
  drive(a, b, 16, (n) => (n % 420 < 4 ? B.ALT | B.FIRE : B.FIRE));
  const globes = (c) => c.plog.filter((e) => e[0] === E.PSPAWN && e[3] === 16 && e[4] === 3);
  await Promise.all([a, b].map((c) => c.until(() => globes(c).length >= 6, 20000, 'six globes')));
  await Promise.all([a, b].map((c) => c.until(() => has(c, E.OC, (e) => e[1] === A && e[2] === 1), 40000, 'Overcharge')));
  await Promise.all([a, b].map((c) => c.until(() => has(c, E.OC, (e) => e[1] === A && e[2] === 0), 9000, 'the end of the Overcharge')));
  assert.ok(a.seen.cd2 > 5 && a.seen.cd2 <= 6, `the launcher cooldown is in the owner's snapshots (${a.seen.cd2})`);
  assert.ok(a.seen.en > 0 && a.seen.oc > 4 && a.seen.oc <= 5, `core energy ${a.seen.en}%, Overcharge time ${a.seen.oc} s`);
  assert.equal(b.seen.oc, 0, 'the other player has none of it');
  await sleep(900);
  // compare what both were told, up to the last globe both have heard the end of
  const view = (c) => {
    const ids = globes(c).map((e) => e[1]), ends = c.plog.filter((e) => e[0] === E.PEND && ids.includes(e[1]));
    assert.equal(new Set(ids).size, ids.length, 'no globe is announced twice');
    assert.equal(new Set(ends.map((e) => e[1])).size, ends.length, 'no globe ends twice');
    assert.equal(ids.length % 6, 0, 'always six at a time');
    return { ids, ends: ends.map((e) => e.join(',')), oc: c.evlog.filter((e) => e[0] === E.OC || e[0] === E.REACT).map((e) => e.join(',')) };
  };
  const va = view(a), vb = view(b), n = Math.min(va.ids.length, vb.ids.length), m = Math.min(va.ends.length, vb.ends.length), k = Math.min(va.oc.length, vb.oc.length);
  assert.ok(n >= 6 && m >= 6 && k >= 2);
  assert.deepEqual(va.ids.slice(0, n), vb.ids.slice(0, n), 'same globe ids in the same order');
  assert.deepEqual(va.ends.slice(0, m), vb.ends.slice(0, m), 'same endings at the same places');
  assert.deepEqual(va.oc.slice(0, k), vb.oc.slice(0, k), 'same Overcharge / Chain Reaction events');
  assert.equal(a.bad, null); assert.equal(b.bad, null);
  await done(a, b);
});
