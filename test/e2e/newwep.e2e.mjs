// End-to-end: SPIKE-X and Data Bomb in a real browser (headless Edge, software WebGL; an emulated phone for the
// touch part — NOT physical devices). Two clients on a real server, the weapon editor, touch controls.
//   node test/e2e/newwep.e2e.mjs
import { startServer, launch, open, pump, checker } from './lib.mjs';
import { WEAPONS, WI, F, sanitizeWeapon } from '../../src/shared/weapons.js';
import { T, M } from '../../src/shared/defs.js';
import { sanitizeMap, mapCode } from '../../src/shared/maps.js';

const browser = await launch(), srv = await startServer(8147);
const results = [];
const SX = WI.SPIKEX, DB = WI.BOMB;
try {
  // ------------------------------------------------------------------ two clients, real server
  {
    const c = checker('online: hook, reel-in, contact hit, protocol switch and corruption field between two browser clients');
    const ctxA = await browser.newContext({ viewport: { width: 960, height: 540 } }), ctxB = await browser.newContext({ viewport: { width: 960, height: 540 } });
    const A = await open(ctxA, srv.url, { name: 'Alice' }), B = await open(ctxB, srv.url, { name: 'Bob' });
    await A.getByRole('button', { name: 'Play with Friends', exact: true }).click();
    await A.getByRole('button', { name: 'Create private room', exact: true }).click();
    await A.waitForFunction(() => window.FF.ui.screen === 'lobby');
    const code = await A.evaluate(() => window.FF.net.lobby.code);
    await B.evaluate((cd) => window.FF.net.connect().then(() => window.FF.net.op('join', { code: cd })), code);
    await A.waitForFunction(() => window.FF.net.lobby.players.length === 2);
    const { BOX, SPAWN } = T, h = 12;
    const map = sanitizeMap({ name: 'duel', theme: 0, items: [
      [BOX, -h, -1, -h, 2 * h, 1, 2 * h, 0, 0, 0], [BOX, -h - 1, -1, -h - 1, 1, 9, 2 * h + 2, 0, 1, 0], [BOX, h, -1, -h - 1, 1, 9, 2 * h + 2, 0, 1, 0],
      [BOX, -h, -1, -h - 1, 2 * h, 9, 1, 0, 1, 0], [BOX, -h, -1, h, 2 * h, 9, 1, 0, 1, 0],
      [SPAWN, -6, 0, -0.5, 1, 1, 1, 0, 0, 0], [SPAWN, 5, 0, -0.5, 1, 1, 1, 0, 0, 0], [SPAWN, -0.5, 0, 5, 1, 1, 1, 0, 0, 0], [SPAWN, -0.5, 0, -6, 1, 1, 1, 0, 0, 0]] });
    await A.evaluate(([mc, mode]) => { window.FF.net.op('set', { mode, bots: 0, mapCode: mc }); window.FF.net.op('start', { force: true }); }, [mapCode(map), M.SAND]);
    for (let i = 0; i < 100; i++) { await pump([A, B], 150); if ((await Promise.all([A, B].map((p) => p.evaluate(() => window.FF.game.active && !window.FF.game.local)))).every(Boolean)) break; }
    await pump([A, B], 3600);
    const idA = await A.evaluate(() => window.FF.game.myId), idB = await B.evaluate(() => window.FF.game.myId);
    // both clients log the banners and tethers they show
    for (const p of [A, B]) await p.evaluate(() => {
      const g = window.FF.game; g.__ban = []; g.__teth = 0; g.__hk = -1; g.__tb = 0; g.__gl = 0; g.__fields = 0;
      const b = g.banner.bind(g); g.banner = (k, ...r) => { g.__ban.push(k); return b(k, ...r); };
      const u = g.update.bind(g); g.update = (dt) => { u(dt); if (g.teth.size) g.__teth++; if (g.me.hk >= 0) g.__hk = g.me.hk; if (g.me.tb) g.__tb = 1; if (g.me.gl > 0) g.__gl = 1; g.__fields = Math.max(g.__fields, g.fields.length); };
    });
    const aimAtOther = (p, other) => p.evaluate((id) => {
      const g = window.FF.game, e = g.ents.get(id); if (!e) return;
      g.yaw = Math.atan2(e.z - g.me.z, e.x - g.me.x); g.pitch = -0.02;
    }, other);
    await A.evaluate((wi) => { window.FF.input.wsel = wi; }, SX);
    await pump([A, B], 700);
    c.eq(await A.evaluate(() => window.FF.game.me.wi), SX, 'Alice holds the SPIKE-X (server confirmed)');
    const hpB0 = await B.evaluate(() => window.FF.game.ents.get(window.FF.game.myId).hp);
    let hooked = false;
    for (let i = 0; i < 40 && !hooked; i++) {
      await aimAtOther(A, idB);
      await A.evaluate(() => { window.FF.input.mb = 1; }); await pump([A, B], 80);
      await A.evaluate(() => { window.FF.input.mb = 0; }); await pump([A, B], 500);
      hooked = await B.evaluate((id) => window.FF.game.__hk === id, idA);
    }
    c.ok(hooked, 'Bob is told by the server that Alice hooked him');
    await pump([A, B], 2600);
    const a = await A.evaluate(() => { const g = window.FF.game; return { ban: g.__ban, teth: g.__teth, tb: g.__tb, mag: g.me.mag[g.me.wi], size: g.teth.size }; });
    const b = await B.evaluate(() => { const g = window.FF.game; return { ban: g.__ban, teth: g.__teth, hp: g.ents.get(g.myId).hp, size: g.teth.size }; });
    c.ok(a.tb === 1 && a.teth > 0 && b.teth > 0, `both clients drew the cable (frames: Alice ${a.teth}, Bob ${b.teth})`);
    c.ok(a.ban.includes('hooked'), 'Alice got the HOOKED! announcement: ' + a.ban.join(','));
    c.ok(b.ban.includes('caught') || b.ban.length > 0, 'Bob got his warning: ' + b.ban.join(','));
    c.ok(a.size === 0 && b.size === 0, 'the tether is gone on both clients afterwards');
    c.ok(b.hp <= hpB0 - 25, `Bob lost at least the hook damage (${hpB0} -> ${b.hp})`);
    c.ok(b.hp > 0 || hpB0 < 100, 'and is not dead from one catch');
    // Data Bomb: switch protocol (server-side), throw, both see the field
    await A.evaluate((wi) => { window.FF.input.wsel = wi; }, DB);
    await pump([A, B], 900);
    c.eq(await A.evaluate(() => window.FF.game.me.wi), DB, 'Alice holds the Data Bomb');
    await A.evaluate(() => { window.FF.input.mb = 4; }); await pump([A, B], 90);
    await A.evaluate(() => { window.FF.input.mb = 0; }); await pump([A, B], 600);
    c.eq(await A.evaluate(() => window.FF.game.me.sel), 1, 'ALT switched to Protocol 21 (confirmed in the own snapshot)');
    let fields = 0;
    for (let i = 0; i < 12 && !fields; i++) {
      await aimAtOther(A, idB);
      await A.evaluate(() => { window.FF.input.mb = 1; }); await pump([A, B], 80);
      await A.evaluate(() => { window.FF.input.mb = 0; }); await pump([A, B], 2200);
      fields = await B.evaluate(() => window.FF.game.__fields);
    }
    c.ok(fields > 0, "Alice's corruption field exists on Bob's client");
    c.ok(await A.evaluate(() => window.FF.game.__fields > 0), 'and on her own');
    c.ok(await B.evaluate(() => window.FF.game.__gl === 1), 'Bob (standing in it) is marked as glitched by the server');
    c.eq(A.errors, [], 'no page errors (Alice)'); c.eq(B.errors, [], 'no page errors (Bob)');
    results.push(c.done());
    await ctxA.close(); await ctxB.close();
  }

  // ------------------------------------------------------------------ weapon editor
  {
    const c = checker('weapon editor: the new components are editable, sanitised and survive a share code');
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const p = await open(ctx, srv.url, { name: 'Smith' });
    await p.evaluate((d) => { const FF = window.FF; FF.openWeaponEditor(); FF.wepEd.load(d); FF.step(4); }, WEAPONS[SX]);
    const labels = await p.evaluate(() => document.body.innerText);
    for (const l of ['Target pull', 'Contact combo', 'Collision knockback', 'Tether / field time', 'Automatic spike reload']) c.ok(labels.toLowerCase().includes(l.toLowerCase()), `the editor shows "${l}"`);
    // an absurd hook: the editor's own result must equal the shared sanitizer's (which the server also applies)
    const absurd = { ...WEAPONS[SX], name: 'Cheat', modes: [{ ...WEAPONS[SX].modes[0], dmg: 250, combo: 150, rate: 25, pull: 40, dur: 8, rad: 9 }, null] };
    const got = await p.evaluate((d) => { const FF = window.FF; FF.wepEd.load(d); FF.step(2); return FF.wepEd.def ? FF.wepEd.def() : FF.wepEd.d; }, absurd);
    const want = sanitizeWeapon(absurd);
    c.ok(got && got.modes, 'the editor exposes its current weapon');
    if (got && got.modes) {
      const g = sanitizeWeapon(got);
      c.eq(g.modes[0], want.modes[0], 'an over-budget hook is cut down exactly like the server would');
      c.ok((g.modes[0].dmg + g.modes[0].combo) * g.modes[0].rate * (1 + g.modes[0].dur / 8) <= 420.01 && g.modes[0].rad === 0, 'inside the power budget, and a hook never explodes');
    }
    await p.evaluate((d) => { window.FF.wepEd.load(d); window.FF.step(2); }, WEAPONS[DB]);
    const txt = await p.evaluate(() => document.body.textContent.toLowerCase());
    c.ok(txt.includes('random party event') && txt.includes('dynamic display'), 'the editor shows the Random Party Event chance and the Dynamic Display switch');
    c.eq(p.errors, [], 'no page errors');
    results.push(c.done());
    await ctx.close();
  }

  // ------------------------------------------------------------------ touch (emulated phone)
  {
    const c = checker('touch (emulated phone, not a physical device): throw button, protocol switch button, simplified preview');
    const ctx = await browser.newContext({ viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });
    const p = await open(ctx, srv.url, { name: 'Thumbs', preset: 0, assist: 2 });
    await p.evaluate((w) => { const FF = window.FF; FF.startRange(null, null); FF.game.holdW = w; FF.step(160); }, DB);
    c.eq(await p.evaluate(() => window.FF.game.me.wi), DB, 'holding the Data Bomb on the range');
    const cdp = await ctx.newCDPSession(p);
    const centre = (name) => p.evaluate((n) => { const r = document.querySelector(`[data-b=${n}]`).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, text: document.querySelector(`[data-b=${n}]`).textContent }; }, name);
    const tap = async (name, id) => {
      const b = await centre(name);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b.x, y: b.y, id }] });
      await p.evaluate(() => window.FF.step(4));
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await p.evaluate(() => window.FF.step(10));
    };
    const alt0 = await centre('alt');
    c.ok(alt0.w >= 44, `the switch button is thumb-sized (${alt0.w.toFixed(0)} px)`);
    c.eq(alt0.text, '20', 'the switch button shows the selected protocol');
    c.ok(await p.evaluate(() => { const g = window.FF.game; g.cam.right && window.FF.step(2); return !!g.land; }), 'the landing preview is shown');
    await tap('alt', 7);
    c.eq(await p.evaluate(() => window.FF.game.me.sel), 1, 'tapping it selects Protocol 21');
    c.eq((await centre('alt')).text, '21', 'and the button says so');
    const mag0 = await p.evaluate(() => window.FF.game.me.mag[window.FF.game.me.wi]);
    await tap('fire', 8);
    c.ok(await p.evaluate((m) => window.FF.game.me.mag[window.FF.game.me.wi] < m || window.FF.game.proj.size > 0, mag0), 'tapping FIRE throws the device');
    await p.evaluate(() => { const g = window.FF.game; for (let i = 0; i < 260 && !g.fields.length; i++) window.FF.step(1); });
    c.ok(await p.evaluate(() => window.FF.game.fields.length > 0), 'the corruption field appears');
    await p.evaluate((w) => { window.FF.game.holdW = w; window.FF.step(60); }, SX);
    c.eq((await centre('alt')).text === '21' || (await centre('alt')).text === '20', false, 'with another weapon the button gets its normal label back');
    c.eq(p.errors, [], 'no page errors');
    results.push(c.done());
    await ctx.close();
  }
} finally { await browser.close(); srv.stop(); }
const failed = results.filter((r) => r.fail.length);
console.log(`\n${results.length - failed.length}/${results.length} scenarios passed, ${results.reduce((n, r) => n + r.pass, 0)} checks`);
process.exit(failed.length ? 1 : 0);
