// End-to-end gameplay tests: real browser instances (Edge, headless, software WebGL = emulator-grade,
// NOT a physical device) against the real server process.
//   node test/e2e/play.e2e.mjs
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { startServer, launch, open, pump, sleep, checker, root, out } from './lib.mjs';

const results = [];
const browser = await launch();
const srv = await startServer(8141);
const state = (p) => p.evaluate(() => {
  const g = window.FF.game, me = g.me;
  return {
    active: g.active, local: g.local, screen: window.FF.ui.screen, id: g.myId, phase: g.phase,
    ents: g.active ? [...g.ents.values()].map((e) => ({ id: e.id, name: e.name, bot: e.bot, x: e.x, z: e.z, score: e.score })) : [],
    me: me ? { x: me.x, y: me.y, z: me.z, alive: me.alive, wi: me.wi, mag: me.mag[me.wi] } : null,
    map: g.cfg && g.cfg.map.name, defs: g.defs ? g.defs.length : 0, lastDef: g.defs ? g.defs[g.defs.length - 1] : null,
    ping: g.stats.ping, lobby: window.FF.net.lobby,
  };
});
const shot = (p, name) => p.screenshot({ path: join(out, name), timeout: 20000, animations: 'disabled' }).catch(() => console.log('  (screenshot ' + name + ' skipped: browser busy)'));
/** Keep the given pages' game loops running until they are all in an online match. */
const inMatch = async (pages, ms = 15000) => { const end = Date.now() + ms; for (;;) { await pump(pages, 150); const ok = await Promise.all(pages.map((p) => p.evaluate(() => window.FF.game.active && !window.FF.game.local))); if (ok.every(Boolean)) return; if (Date.now() > end) throw new Error('match did not start'); } };
const click = (p, text) => p.getByRole('button', { name: text, exact: true }).click();

try {
  // ------------------------------------------------------------------ offline from a file:// URL
  {
    const c = checker('offline vs bots from file:// (no server, no network)');
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const reqs = [];
    ctx.on('request', (r) => reqs.push(r.url()));
    const p = await open(ctx, pathToFileURL(join(root, 'dist', 'index.html')).href);
    await click(p, 'Play vs Bots');
    await click(p, 'Play!');
    await p.evaluate(() => { window.FF.input.keys.add('KeyW'); window.FF.input.mb = 1; window.FF.step(2400); });
    const s = await state(p);
    c.ok(s.active && s.local, 'a local match is running');
    c.ok(s.ents.filter((e) => e.bot).length >= 5, `bots are present (${s.ents.filter((e) => e.bot).length})`);
    c.ok(s.ents.some((e) => e.score > 0), 'somebody scored within 40 simulated seconds');
    c.ok(Math.hypot(s.me.x, s.me.z) > 0, 'the player moved');
    c.ok(reqs.every((u) => u.startsWith('file:') || u.startsWith('data:') || u.startsWith('blob:')), `no network requests at all (${reqs.filter((u) => !u.startsWith('file:')).length} non-file)`);
    await shot(p, 'shot-offline.png');
    // every mode and every map starts and runs
    const modes = await p.evaluate(() => {
      const FF = window.FF, bad = [];
      for (let mode = 0; mode < 8; mode++) for (let map = 0; map < 6; map += mode === 0 ? 1 : 5) {
        FF.startLocal(FF.ui.localCfg({ map, mode, mods: 0, bots: 5, skill: 2, adaptive: true, time: 5 }));
        FF.step(240);
        if (!FF.game.active || FF.game.cfg.mode !== mode || FF.game.ents.size < 2 && mode !== 5) bad.push(mode + ':' + map);
      }
      return bad;
    });
    c.eq(modes, [], 'all 8 modes start (and all 6 maps in deathmatch)');
    // pause freezes an offline match
    const frozen = await p.evaluate(() => { const FF = window.FF; FF.pause(); const t = FF.game.room.sim.tick; FF.step(60); const same = FF.game.room.sim.tick === t; FF.resume(); return same; });
    c.ok(frozen, 'pausing freezes the offline simulation');
    // WebGL 1 fallback
    const p1 = await ctx.newPage();
    await p1.addInitScript(() => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, o) { return t === 'webgl2' ? null : g.call(this, t, o); }; localStorage.setItem('floppyfrag1', JSON.stringify({ preset: 1, name: 'GL1', tut: true, lang: 'en' })); });
    const errs1 = [];
    p1.on('pageerror', (e) => errs1.push(e.message));
    await p1.goto(pathToFileURL(join(root, 'dist', 'index.html')).href);
    await p1.waitForFunction(() => window.FF && window.FF.ui);
    const gl1 = await p1.evaluate(() => { const FF = window.FF; FF.noAutoPause = true; FF.startLocal(FF.ui.localCfg({ map: 0, mode: 0, mods: 0, bots: 4, skill: 1, adaptive: true, time: 5 })); FF.step(120); return { v: FF.R.version, active: FF.game.active, draws: FF.R.draws }; });
    c.ok(gl1.v === 1 && gl1.active && gl1.draws > 10 && !errs1.length, `WebGL 1 fallback renders (version ${gl1.v}, ${gl1.draws} draw calls, ${errs1.length} errors)`);
    c.eq(p.errors, [], 'no page errors');
    results.push(c.done());
    await ctx.close();
  }

  // ------------------------------------------------------------------ two players, one lobby, custom content
  {
    const c = checker('two browsers in one lobby: custom map + custom weapon sync, reconnection');
    const ctxA = await browser.newContext({ viewport: { width: 1024, height: 640 } }), ctxB = await browser.newContext({ viewport: { width: 1024, height: 640 } });
    const A = await open(ctxA, srv.url, { name: 'Alice' }), B = await open(ctxB, srv.url, { name: 'Bob' });
    // Alice owns a generated map and a random weapon (as if made in the editors)
    const made = await A.evaluate(async () => {
      const FF = window.FF;
      FF.set.maps = [FF.ui.pickMap({ map: -2 })]; FF.set.maps[0].name = 'Alice Arena';
      FF.wepEd.constructor; // editor module is loaded
      return { map: FF.set.maps[0].name, items: FF.set.maps[0].items.length };
    });
    await click(A, 'Play with Friends');
    await click(A, 'Create private room');
    await A.waitForFunction(() => window.FF.ui.screen === 'lobby');
    const code = (await state(A)).lobby.code;
    c.ok(/^[A-Z2-9]{5}$/.test(code), `lobby created with code ${code}`);
    // Bob joins through the invite link
    await B.goto(srv.url + '#' + code);
    await B.waitForFunction(() => window.FF && window.FF.ui && window.FF.ui.screen === 'friends');
    await B.evaluate(() => { window.FF.noAutoPause = true; window.FF.manual = true; });
    await click(B, 'Join');
    await B.waitForFunction(() => window.FF.ui.screen === 'lobby');
    await A.waitForFunction(() => window.FF.net.lobby.players.length === 2);
    c.eq((await state(A)).lobby.players.map((x) => x.name).sort(), ['Alice', 'Bob'], 'both players are listed in the lobby');
    // host picks the custom map, adds a custom weapon, 4 players total (2 humans + 2 bots)
    const wdef = await A.evaluate(() => {
      const FF = window.FF, sel = [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.textContent.includes('Alice Arena')));
      sel.value = '100'; sel.dispatchEvent(new Event('change'));
      return null;
    });
    void wdef;
    await A.waitForFunction(() => window.FF.net.lobby.cfg.custom === true);
    await B.waitForFunction(() => window.FF.net.lobby.cfg.custom === true, null, { timeout: 5000 }).catch(() => {});
    c.eq((await state(B)).lobby.cfg.mapName, 'Alice Arena', 'the joiner sees the custom map name in the lobby');
    const weapon = await A.evaluate(async () => {
      const FF = window.FF;
      // a deliberately silly weapon: bouncing duck machine gun, pushed through the same path the editor uses
      const d = JSON.parse(JSON.stringify(FF.game.defs || null)) || null; void d;
      return null;
    });
    void weapon;
    const custom = await A.evaluate(() => new Promise((res) => {
      const FF = window.FF;
      const def = { name: 'Duck Hose', hue: 50, body: 2, size: 1.2, parts: 2052, mag: 30, res: 120, reload: 1.5, modes: [{ k: 1, dmg: 14, rate: 9, spread: 3, n: 1, spd: 30, grav: 0.6, bnc: 3, rad: 1.5, knock: 4, life: 3, cost: 1, auto: 1, flags: 16, ps: 3, psz: 0.3, head: 1, rec: 0.5, fx: 5, sw: 1, sf0: 60, sf1: 30, sd: 0.1, sn: 0.2 }, null] };
      FF.set.weapons = [def];
      FF.ui.lobby(FF.net.lobby);                       // re-render so the "Add my weapons" button appears
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent.startsWith('Add my weapons'));
      b.click();
      const t = setInterval(() => { if (FF.net.lobby.cfg.weapons.length) { clearInterval(t); res(FF.net.lobby.cfg.weapons); } }, 50);
    }));
    c.eq(custom, ['Duck Hose'], 'the server accepted and validated the custom weapon');
    await A.evaluate(() => window.FF.net.op('set', { bots: 4 }));
    await click(B, 'Ready');
    await A.waitForFunction(() => window.FF.net.lobby.players.every((p) => p.ready || p.id === window.FF.net.lobby.host));
    await click(A, 'Start match');
    await inMatch([A, B]);
    await A.evaluate(() => window.FF.input.keys.add('KeyW'));
    await pump([A, B], 2500);
    let a = await state(A), b = await state(B);
    c.ok(a.map === 'Alice Arena' && b.map === 'Alice Arena', 'both clients play on the custom map');
    c.ok(a.defs === 19 && b.defs === 19 && b.lastDef.name === 'Duck Hose' && b.lastDef.modes[0].ps === 3 && b.lastDef.modes[0].bnc === 3, 'the custom weapon reached the other client intact');
    c.eq(a.ents.length, 4, 'two humans + two bots = four players');
    c.ok(b.ents.find((e) => e.name === 'Alice' && !e.bot) && a.ents.find((e) => e.name === 'Bob' && !e.bot), 'each client sees the other human');
    // Bob's interpolated view of Alice must track where Alice really is (100-150 ms behind)
    await pump([A, B], 1200);
    a = await state(A); b = await state(B);
    const seenA = b.ents.find((e) => e.name === 'Alice'), gap = Math.hypot(seenA.x - a.me.x, seenA.z - a.me.z);
    c.ok(gap < 2.5, `Bob's view of Alice follows her real position (${gap.toFixed(2)} m apart incl. interpolation delay)`);
    // fire the custom weapon in the match
    await A.evaluate(() => { window.FF.game.wantW = 14; });
    await pump([A, B], 600);
    await A.evaluate(() => { window.FF.input.mb = 1; });
    await pump([A, B], 1500);
    a = await state(A);
    c.ok(a.me.wi !== 14 || a.me.mag < 30, 'server-authoritative ammo: firing consumed ammunition (or the weapon is not owned in this mode)');
    await A.evaluate(() => { window.FF.input.mb = 0; });

    // --- disconnection and reconnection: Bob's socket dies, a bot keeps his slot, he comes back with the same id
    const idB = b.id;
    await B.evaluate(() => window.FF.net.ws.close());
    await pump([A], 700);
    a = await state(A);
    const slot = a.ents.find((e) => e.id === idB);
    c.ok(slot && slot.bot, 'while Bob is away his player is driven by a bot');
    await B.waitForFunction(() => window.FF.net.open, null, { timeout: 8000 });
    await pump([A, B], 1500);
    b = await state(B); a = await state(A);
    c.ok(b.active && b.id === idB, `Bob reconnected into the same slot (id ${b.id})`);
    c.ok(a.ents.find((e) => e.id === idB && !e.bot), 'Alice sees Bob as a human again');
    await shot(A, 'shot-online.png');
    c.eq([...A.errors, ...B.errors], [], 'no page errors on either client');
    results.push(c.done());
    await ctxA.close(); await ctxB.close();
  }

  // ------------------------------------------------------------------ simulated latency
  {
    const c = checker('online play with 120 ms simulated latency each way (240 ms round trip)');
    const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });
    await ctx.addInitScript(() => {
      // delay every WebSocket message in both directions, with jitter, preserving order
      const WS = window.WebSocket, D = () => 110 + Math.random() * 20;
      window.WebSocket = function (url) {
        const ws = new WS(url), q = { in: Promise.resolve(), out: Promise.resolve() };
        const self = { get readyState() { return ws.readyState; }, set binaryType(v) { ws.binaryType = v; }, close: () => ws.close() };
        self.send = (d) => { const copy = d.slice ? d.slice() : d; q.out = q.out.then(() => new Promise((r) => setTimeout(() => { if (ws.readyState === 1) ws.send(copy); r(); }, 4))); setTimeout(() => {}, D()); const t = D(); const prev = q.out; q.out = new Promise((r) => setTimeout(() => prev.then(r), t)); };
        ws.onopen = () => self.onopen && self.onopen();
        ws.onclose = () => self.onclose && self.onclose();
        ws.onmessage = (ev) => setTimeout(() => self.onmessage && self.onmessage(ev), D());
        return self;
      };
    });
    const p = await open(ctx, srv.url, { name: 'Laggy' });
    await click(p, 'Quick Play');
    await inMatch([p]);
    await pump([p], 2500);
    const s0 = await state(p);
    await p.evaluate(() => window.FF.input.keys.add('KeyW'));
    await p.evaluate(() => window.FF.step(6));                      // 100 ms of input, before any server answer can arrive
    const s1 = await state(p);
    c.ok(Math.hypot(s1.me.x - s0.me.x, s1.me.z - s0.me.z) > 0.05 || !s0.me.alive, 'movement is predicted immediately, without waiting for the server');
    await pump([p], 3000);
    const s2 = await state(p);
    const net = await p.evaluate(() => ({ cmds: window.FF.game.cmds.length, err: Math.hypot(window.FF.game.ex, window.FF.game.ey, window.FF.game.ez), ping: window.FF.game.stats.ping }));
    c.ok(net.ping >= 180 && net.ping < 600, `measured ping reflects the delay (${net.ping} ms)`);
    c.ok(net.cmds >= 5 && net.cmds < 60, `unacknowledged inputs stay bounded (${net.cmds} pending ≈ round trip)`);
    c.ok(net.err < 1.5, `prediction error stays small (${net.err.toFixed(3)} m)`);
    c.ok(s2.active && s2.ents.length >= 2, 'the match keeps running normally');
    c.eq(p.errors, [], 'no page errors');
    results.push(c.done());
    await ctx.close();
  }

  // ------------------------------------------------------------------ eight browser clients
  {
    const c = checker('eight browser clients in the same match');
    const ctx = await browser.newContext({ viewport: { width: 480, height: 270 } });
    const srv2 = await startServer(8142);
    const pages = [];
    for (let i = 0; i < 8; i++) pages.push(await open(ctx, srv2.url, { name: 'P' + (i + 1), gfx: 0 }));
    await click(pages[0], 'Play with Friends');
    await click(pages[0], 'Create public room');
    await pages[0].waitForFunction(() => window.FF.ui.screen === 'lobby');
    const code = (await state(pages[0])).lobby.code;
    for (const p of pages.slice(1)) await p.evaluate((cd) => window.FF.net.connect().then(() => window.FF.net.op('join', { code: cd })), code);
    await pages[0].waitForFunction(() => window.FF.net.lobby.players.length === 8);
    await pages[0].evaluate(() => { window.FF.net.op('set', { bots: 8, mode: 1 }); window.FF.net.op('start', { force: true }); });
    await inMatch(pages, 30000);
    await Promise.all(pages.map((p, i) => p.evaluate((k) => { window.FF.input.keys.add(k % 2 ? 'KeyW' : 'KeyD'); window.FF.input.mb = 1; }, i)));
    await pump(pages, 5000);
    const st = await Promise.all(pages.map(state));
    c.ok(st.every((s) => s.active && s.ents.length === 8), 'all eight clients are in the match and see eight players');
    c.ok(st.every((s) => s.ents.every((e) => !e.bot)), 'no bots were added to a full lobby of humans');
    c.eq(new Set(st.map((s) => s.id)).size, 8, 'every client has its own player id');
    const health = await (await fetch(srv2.url + 'health')).json();
    c.ok(health.players === 8 && health.rooms === 1, `server reports 8 players in 1 room (tick ${health.tickMs.toFixed(3)} ms)`);
    c.ok(health.tickMs < 8, 'the server tick stays far below the 16.7 ms budget');
    c.eq(pages.flatMap((p) => p.errors), [], 'no page errors on any client');
    results.push(c.done());
    srv2.stop();
    await ctx.close();
  }

  // ------------------------------------------------------------------ touch controls (emulated phone)
  {
    const c = checker('mobile touch controls (emulated phone: touch + mobile viewport, not a physical device)');
    const ctx = await browser.newContext({ viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });
    const p = await open(ctx, srv.url, { name: 'Thumbs', preset: 0, assist: 2, autofire: true });
    await p.getByRole('button', { name: 'Play vs Bots', exact: true }).tap();
    await p.getByRole('button', { name: 'Play!', exact: true }).tap();
    await p.evaluate(() => window.FF.step(200));
    const ui = await p.evaluate(() => ({ touch: document.body.classList.contains('touch'), fire: !!document.querySelector('[data-b=fire]') && getComputedStyle(document.querySelector('#t')).display, pause: !!document.querySelector('[data-b=pause]') }));
    c.ok(ui.touch && ui.fire === 'block' && ui.pause, 'touch layout is active with on-screen buttons');
    const cdp = await ctx.newCDPSession(p);
    const s0 = await state(p), yaw0 = await p.evaluate(() => window.FF.game.yaw);
    // multitouch: left thumb pushes the stick forward while the right thumb drags to look
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 120, y: 250, id: 1 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 120, y: 180, id: 1 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 120, y: 180, id: 1 }, { x: 480, y: 150, id: 2 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 120, y: 180, id: 1 }, { x: 560, y: 150, id: 2 }] });
    await p.evaluate(() => window.FF.step(60));
    const s1 = await state(p), yaw1 = await p.evaluate(() => window.FF.game.yaw);
    const joy = await p.evaluate(() => window.FF.input.joy.slice());
    c.ok(joy[1] < -0.8 && (Math.hypot(s1.me.x - s0.me.x, s1.me.z - s0.me.z) > 0.5 || !s1.me.alive), `virtual joystick moves the player (stick ${joy.map((v) => v.toFixed(2))}, moved ${Math.hypot(s1.me.x - s0.me.x, s1.me.z - s0.me.z).toFixed(1)} m)`);
    c.ok(Math.abs(yaw1 - yaw0) > 0.2, 'swiping on the right side turns the view (while the stick is held: multitouch)');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    // fire button
    const fb = await p.evaluate(() => { const r = document.querySelector('[data-b=fire]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    const mag0 = (await state(p)).me.mag;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: fb.x, y: fb.y, id: 3 }] });
    await p.evaluate(() => window.FF.step(40));
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const s2 = await state(p);
    c.ok(s2.me.mag < mag0 || !s2.me.alive, `the FIRE button shoots (clip ${mag0} → ${s2.me.mag})`);
    // jump button
    const jb = await p.evaluate(() => { const r = document.querySelector('[data-b=jump]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: jb.x, y: jb.y, id: 4 }] });
    const ys = await p.evaluate(() => { let m = -9; const y0 = window.FF.game.me.y; for (let i = 0; i < 25; i++) { window.FF.step(1); m = Math.max(m, window.FF.game.me.y - y0); } return m; });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    c.ok(ys > 0.5 || !s2.me.alive, `the JUMP button jumps (rose ${ys.toFixed(2)} m)`);
    // Easy Fun: auto-fire when an enemy is under the crosshair
    const auto = await p.evaluate(() => {
      const FF = window.FF, g = FF.game;
      FF.input.touches.clear();                               // make sure no finger is on FIRE
      let fired = 0; const dg = { tgt: 0, on: 0, dead: 0, empty: 0, rl: 0 }; window.__dg = dg;
      for (let i = 0; i < 1500 && !fired; i++) {
        dg.tgt += !!g.target; dg.on += !!g.onTarget; dg.dead += !g.me.alive; dg.empty += !g.me.mag[g.me.wi]; dg.rl += g.me.rl > 0; dg.wi = g.me.wi; dg.set = FF.set.autofire + '/' + g.cfg.maxAssist; dg.td = g.tDist;
        const e = g.target;                                   // only enemies actually in view count
        if (!e) g.yaw += 0.06;
        if (e && g.me.alive) { g.yaw = Math.atan2(e.z - g.me.z, e.x - g.me.x); g.pitch = Math.atan2(e.y + 1.1 - (g.me.y + 1.6), Math.hypot(e.x - g.me.x, e.z - g.me.z)); }
        const m = g.me.mag[g.me.wi];
        FF.step(1);
        if (g.me.mag[g.me.wi] < m && !FF.input.touches.size) fired = 1;
      }
      return fired;
    });
    c.ok(auto, 'Easy Fun auto-fire shoots by itself when the crosshair is on an enemy ' + JSON.stringify(await p.evaluate(() => window.__dg)));
    // pause button and safe-area aware layout
    const pb = await p.evaluate(() => { const r = document.querySelector('[data-b=pause]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pb.x, y: pb.y, id: 5 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    c.eq((await state(p)).screen, 'pause', 'the pause button opens the pause menu');
    await shot(p, 'shot-mobile-pause.png');
    await p.getByRole('button', { name: 'Resume', exact: true }).tap();
    await p.evaluate(() => window.FF.step(30));
    await shot(p, 'shot-mobile.png');
    const fit = await p.evaluate(() => [...document.querySelectorAll('.tb')].filter((e) => e.style.display !== 'none').every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }));
    c.ok(fit, 'all touch buttons are inside the screen');
    c.eq(p.errors, [], 'no page errors');
    results.push(c.done());
    await ctx.close();
  }

  // ------------------------------------------------------------------ tutorial + settings + languages
  {
    const c = checker('first run, tutorial, settings and language');
    const ctx = await browser.newContext({ viewport: { width: 1100, height: 650 }, locale: 'it-IT' });
    const p = await ctx.newPage();
    p.errors = [];
    p.on('pageerror', (e) => p.errors.push(e.message));
    await p.goto(srv.url);
    await p.waitForFunction(() => window.FF && window.FF.ui && window.FF.ui.screen === 'first');
    c.ok(await p.getByText('Benvenuto! Come vuoi giocare?').isVisible(), 'first run shows the three play styles, in Italian for an Italian browser');
    const t0 = Date.now();
    await p.locator('input[type=text]').fill('Nonna');
    await p.locator('button.card').first().click();
    await p.getByRole('button', { name: 'Sì', exact: true }).click();
    await p.waitForFunction(() => window.FF.game.active);
    c.ok(Date.now() - t0 < 5000, `a newcomer is in the game ${Date.now() - t0} ms after the first screen (3 clicks)`);
    const set = await p.evaluate(() => ({ ...window.FF.set }));
    c.ok(set.assist === 2 && set.autofire && set.name === 'Nonna', 'Easy Fun enabled generous aim help and auto-fire');
    // play the tutorial with scripted input; it must finish and return to the menu
    const tut = await p.evaluate(() => {
      const FF = window.FF, g = FF.game; FF.noAutoPause = true;
      let frames = 0;
      const stepTo = (pred, max) => { for (let i = 0; i < max && !pred(); i++) { FF.step(1); frames++; } return pred(); };
      const hints = [];
      const face = (x, z) => { g.yaw = Math.atan2(z - g.me.z, x - g.me.x); };
      // 0 look
      stepTo(() => { g.look(0.05, 0); return FF.tutorial.step > 0; }, 300); hints.push(g.hint);
      // 1 walk to the ring
      FF.input.keys.add('KeyW');
      stepTo(() => { face(-0.5, -8); return FF.tutorial.step > 1; }, 900); hints.push(g.hint);
      // 2 jump pad
      stepTo(() => { face(10, -14); return FF.tutorial.step > 2; }, 1500); hints.push(g.hint);
      FF.input.keys.clear();
      // 3 shoot a robot (auto-fire does the clicking once the crosshair is on it)
      stepTo(() => { const e = [...g.ents.values()].find((x) => x.id !== g.myId && (x.flags & 1)); if (e) { g.yaw = Math.atan2(e.z - g.me.z, e.x - g.me.x); g.pitch = Math.atan2(e.y + 1.1 - (g.me.y + 1.6), Math.hypot(e.x - g.me.x, e.z - g.me.z)); } return FF.tutorial.step > 3; }, 1500); hints.push(g.hint);
      // 4 switch weapon
      FF.input.wsel = 3;
      stepTo(() => FF.tutorial.step > 4, 300);
      const done = stepTo(() => !FF.tutorial && FF.ui.screen === 'main', 400);
      return { done, frames, hints, tut: FF.set.tut };
    });
    c.ok(tut.done && tut.tut, `the tutorial can be completed and returns to the menu (${(tut.frames / 60).toFixed(0)} s of game time with scripted input)`);
    c.ok(tut.frames / 60 <= 90, 'tutorial length is within 90 seconds');
    c.ok(tut.hints.every((h) => typeof h === 'string' && h.length > 5), 'each step showed a hint');
    // settings: switch language, colour-blind mode, FOV; values persist across reload
    await p.getByRole('button', { name: 'Impostazioni', exact: true }).click();
    await p.evaluate(() => { const FF = window.FF; FF.set.colorblind = 1; FF.set.fov = 110; FF.set.shake = 0; FF.set.motion = true; FF.set.uiScale = 1.4; FF.set.lang = 'en'; FF.saveSet(); });
    await p.reload();
    await p.waitForFunction(() => window.FF && window.FF.ui && window.FF.ui.screen === 'main');
    const back = await p.evaluate(() => { const s = window.FF.set; return [s.colorblind, s.fov, s.shake, s.motion, s.uiScale, s.lang, s.name]; });
    c.eq(back, [1, 110, 0, true, 1.4, 'en', 'Nonna'], 'settings persist across a reload');
    c.ok(await p.getByRole('button', { name: 'Quick Play', exact: true }).isVisible(), 'the menu is now in English');
    await p.getByRole('button', { name: 'About', exact: true }).click();
    await p.waitForFunction(() => window.FF.ui.screen === 'about');
    const about = await p.evaluate(() => document.querySelector('#ui').textContent);
    const size = await p.evaluate(() => window.FF.buildSize);
    const real = (await (await fetch(srv.url)).arrayBuffer()).byteLength;
    c.ok(size === real && about.replace(/\D/g, '').includes(String(size)), `About shows the real build size (${size} bytes, served ${real}, text has it: ${about.replace(/\D/g, '').includes(String(size))})`);
    await shot(p, 'shot-about.png');
    c.eq(p.errors, [], 'no page errors');
    results.push(c.done());
    await ctx.close();
  }
} catch (e) {
  console.error('E2E run aborted:', e);
  results.push({ name: 'run', pass: 0, fail: [String(e.stack || e)] });
} finally {
  srv.stop();
  await browser.close();
}
const failed = results.reduce((n, r) => n + r.fail.length, 0), passed = results.reduce((n, r) => n + r.pass, 0);
console.log(`\nE2E gameplay: ${passed} checks passed, ${failed} failed, ${results.length} scenarios`);
for (const r of results) for (const f of r.fail) console.log(`  FAILED [${r.name}] ${f}`);
process.exit(failed ? 1 : 0);
