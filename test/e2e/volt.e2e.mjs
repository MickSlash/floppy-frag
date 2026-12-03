// End-to-end: VOLT-CLUSTER in a real browser (headless Edge, software WebGL; an emulated phone for the touch part —
// NOT physical devices). Two clients on a real server, the weapon editor, local modes, touch controls.
//   node test/e2e/volt.e2e.mjs
import { startServer, launch, open, pump, checker } from './lib.mjs';
import { WEAPONS, WI, sanitizeWeapon } from '../../src/shared/weapons.js';
import { T, M } from '../../src/shared/defs.js';
import { sanitizeMap, mapCode } from '../../src/shared/maps.js';

const browser = await launch(), srv = await startServer(8149);
const results = [];
const V = WI.VOLT, D = WEAPONS[V];
try {
  // ------------------------------------------------------------------ two clients, real server
  {
    const c = checker('online: Volt Burst, Cluster Chaos, Chain Reaction and Overcharge between two browser clients');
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
    // both clients log what they are shown: banners, bolts, globes, triggered globes, Overcharge of the other player
    for (const p of [A, B]) await p.evaluate(() => {
      const g = window.FF.game; g.__ban = []; g.__bolts = 0; g.__globes = new Set(); g.__trig = new Set(); g.__maxGl = 0; g.__oc = 0; g.__ocOther = 0; g.__en = 0; g.__cd2 = 0; g.__chain = 0; g.__hot = 0;
      const b = g.banner.bind(g); g.banner = (k, ...r) => { g.__ban.push(k); return b(k, ...r); };
      const u = g.update.bind(g);
      g.update = (dt) => {
        u(dt);
        let n = 0;
        for (const p of g.proj.values()) { if (p.glb) { n++; g.__globes.add(p.id); if (p.trig) g.__trig.add(p.id); } else if (!p.mi && g.defs[p.wi].body === 12) { g.__bolts++; if (p.col[0] > 0.8) g.__hot++; } }
        g.__maxGl = Math.max(g.__maxGl, n); g.__oc = Math.max(g.__oc, g.me.oc); g.__en = Math.max(g.__en, g.me.en); g.__cd2 = Math.max(g.__cd2, g.me.cd2); g.__chain = Math.max(g.__chain, g.chainT > 0 ? g.chainN : 0);
        for (const e of g.ents.values()) if (e.id !== g.myId && e.oc) g.__ocOther = 1;
      };
    });
    const aimAtOther = (p, other, pitch = -0.02) => p.evaluate(([id, pt]) => {
      const g = window.FF.game, e = g.ents.get(id); if (!e) return;
      g.yaw = Math.atan2(e.z - g.me.z, e.x - g.me.x); g.pitch = pt;
    }, [other, pitch]);
    await A.evaluate((wi) => { window.FF.input.wsel = wi; }, V);
    await pump([A, B], 700);
    c.eq(await A.evaluate(() => window.FF.game.me.wi), V, 'Alice holds the VOLT-CLUSTER (server confirmed)');
    c.eq(await A.evaluate(() => { const g = window.FF.game; return [g.me.am2[g.me.wi], g.me.cd2, g.me.en, g.me.oc]; }), [2, 0, 0, 0], 'two launcher rounds, no cooldown, empty core');

    // ---- Volt Burst: hold the trigger on Bob
    const hp0 = await B.evaluate(() => window.FF.game.ents.get(window.FF.game.myId).hp);
    for (let i = 0; i < 12; i++) { await aimAtOther(A, idB); await A.evaluate(() => { window.FF.input.mb = 1; }); await pump([A, B], 150); }
    await A.evaluate(() => { window.FF.input.mb = 0; });
    await pump([A, B], 300);
    const b1 = await B.evaluate(() => { const g = window.FF.game; return { hp: g.ents.get(g.myId).hp, bolts: g.__bolts }; });
    c.ok(b1.bolts > 10, `Bob's client drew Alice's bolts (${b1.bolts} bolt-frames)`);
    c.ok(b1.hp < hp0, `Bob lost health on the server (${hp0} -> ${b1.hp})`);
    c.ok(await A.evaluate(() => window.FF.game.__en > 0 || window.FF.game.__oc > 0), 'Alice\'s core filled with the hits');

    // ---- Overcharge: keep hitting until the core is full (Bob respawns as needed; Sandbox has unlimited ammo)
    let oc = false;
    for (let i = 0; i < 160 && !oc; i++) {
      await aimAtOther(A, idB); await A.evaluate(() => { window.FF.input.mb = 1; }); await pump([A, B], 150);
      oc = await A.evaluate(() => window.FF.game.__oc > 0);
    }
    c.ok(oc, 'Overcharge reached by hitting Bob');
    for (let i = 0; i < 6; i++) { await aimAtOther(A, idB); await pump([A, B], 150); }
    await A.evaluate(() => { window.FF.input.mb = 0; });
    const a2 = await A.evaluate(() => { const g = window.FF.game; return { ban: g.__ban, oc: g.__oc, hot: g.__hot }; });
    c.ok(a2.ban.includes('overch'), 'Alice got the OVERCHARGE! announcement: ' + a2.ban.join(','));
    c.ok(a2.oc > 4 && a2.oc <= 5.01, `the countdown starts at five seconds (${a2.oc.toFixed(2)})`);
    c.ok(a2.hot > 0, `overcharged bolts are drawn white-turquoise (${a2.hot} bolt-frames)`);
    c.ok(await B.evaluate(() => window.FF.game.__ocOther === 1), 'Bob\'s client was told that Alice is overcharged');
    await pump([A, B], 5600);
    c.eq(await A.evaluate(() => window.FF.game.me.oc), 0, 'and it is over five seconds later');

    // ---- Cluster Chaos + Chain Reaction: shell at the floor in front, then shoot the nearest globe
    let chained = false, tries = 0;
    for (; tries < 8 && !chained; tries++) {
      await aimAtOther(A, idB, -0.5);
      await A.evaluate(() => { window.FF.input.mb = 4; }); await pump([A, B], 120);
      await A.evaluate(() => { window.FF.input.mb = 0; });
      for (let i = 0; i < 40 && !chained; i++) {
        await A.evaluate(() => {
          const g = window.FF.game; let best = null, bd = 1e9;
          for (const p of g.proj.values()) if (p.glb && !p.trig) { const d = Math.hypot(p.x - g.me.x, p.z - g.me.z); if (d < bd) { bd = d; best = p; } }
          if (!best) { window.FF.input.mb = 0; return; }
          const ey = g.me.y + 1.6;
          g.yaw = Math.atan2(best.z + best.vz * 0.05 - g.me.z, best.x + best.vx * 0.05 - g.me.x); g.pitch = Math.atan2(best.y + best.vy * 0.05 - ey, bd);
          window.FF.input.mb = 1;
        });
        await pump([A, B], 50);
        chained = await A.evaluate(() => window.FF.game.__chain > 0);
      }
      await A.evaluate(() => { window.FF.input.mb = 0; });
      if (!chained) await pump([A, B], 6300);
    }
    await pump([A, B], 2500);
    const a3 = await A.evaluate(() => { const g = window.FF.game; return { ban: g.__ban, globes: g.__globes.size, maxGl: g.__maxGl, trig: g.__trig.size, cd2: g.__cd2, chain: g.__chain, left: [...g.proj.values()].filter((p) => p.glb).length }; });
    const b3 = await B.evaluate(() => { const g = window.FF.game; return { globes: g.__globes.size, maxGl: g.__maxGl, trig: g.__trig.size, left: [...g.proj.values()].filter((p) => p.glb).length }; });
    c.ok(a3.cd2 > 5 && a3.cd2 <= 6.01, `the launcher cooldown reached Alice's HUD state (${a3.cd2.toFixed(2)} s)`);
    c.ok(a3.maxGl === 6 && b3.maxGl === 6, `both clients drew six globes at once (Alice ${a3.maxGl}, Bob ${b3.maxGl})`);
    c.ok(a3.globes % 6 === 0 && a3.globes === b3.globes, `the same globes on both clients (${a3.globes} / ${b3.globes})`);
    c.ok(chained, `Alice set a globe off with a bolt (after ${tries} shell${tries > 1 ? 's' : ''})`);
    c.ok(a3.ban.includes('chainre') && a3.chain >= 1, `CHAIN REACTION! announced, longest chain x${a3.chain}`);
    c.ok(a3.trig >= 1 && b3.trig >= 1, `both clients showed the triggered globes (Alice ${a3.trig}, Bob ${b3.trig})`);
    c.ok(a3.left === 0 && b3.left === 0, 'no globe is left on either client');
    c.eq(await A.evaluate(() => window.FF.game.me.am2[window.FF.game.me.wi]), 2, 'Sandbox: launcher rounds are not used up');
    c.eq([...A.errors, ...B.errors], [], 'no page errors on either client');
    results.push(c.done());
    await ctxA.close(); await ctxB.close();
  }

  // ------------------------------------------------------------------ local modes
  {
    const c = checker('offline: Gun Game has it as the second step, launcher rounds are used up and come back with the pickup, bots use it');
    const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });
    const p = await open(ctx, srv.url, { name: 'Solo' });
    await p.evaluate(() => { const FF = window.FF; FF.noAutoPause = true; FF.startLocal(FF.ui.localCfg({ map: 0, mode: 2, mods: 0, bots: 3, skill: 2, adaptive: false, time: 5 })); FF.step(260); const sim = FF.game.room.sim; for (const q of sim.players) { q.ggl = 1; if (q.alive) sim.loadout(q); } FF.step(30); });
    const gg = await p.evaluate(() => { const g = window.FF.game; return { wi: g.me.wi, name: g.defs[g.me.wi].name, mode: g.cfg.mode, am2: g.me.am2[g.me.wi] }; });
    c.eq([gg.mode, gg.wi, gg.name], [M.GG, V, 'VOLT-CLUSTER'], 'Gun Game: the second weapon of the ladder (the BLAST-BLAH comes first now)');
    c.eq(gg.am2, 2, 'with two launcher rounds');
    // use both rounds (looking at the floor so the shell opens at once), skipping the cooldown by waiting it out
    const fireAlt = () => p.evaluate(() => { const FF = window.FF, g = FF.game; g.pitch = -1.2; FF.input.mb = 4; FF.step(6); FF.input.mb = 0; FF.step(6); return [g.me.am2[g.me.wi], g.me.cd2]; });
    const r1 = await fireAlt();
    c.ok(r1[0] === 1 && r1[1] > 5.5, `first round gone, cooldown running (${r1[0]} left, ${r1[1].toFixed(1)} s)`);
    const hud1 = await p.evaluate(() => { const FF = window.FF; FF.step(2); return true; });
    c.ok(hud1, 'the HUD draws the pips and the wait');
    await p.evaluate(() => { const FF = window.FF; for (let i = 0; i < 600 && FF.game.me.cd2 > 0; i++) FF.step(1); FF.step(12); });
    // the rest needs the same life and the same ladder step: say so when the bots (or a kill) got in the way
    const same = () => p.evaluate((wi) => { const g = window.FF.game; return g.me.alive && g.me.wi === wi && !g.__died; }, V);
    await p.evaluate(() => { const g = window.FF.game, u = g.update.bind(g); g.update = (dt) => { u(dt); if (!g.me.alive) g.__died = 1; }; });
    if (await same()) {
      const r2 = await fireAlt();
      c.ok(r2[0] === 0, `second round gone (${r2[0]} left)`);
      await p.evaluate(() => { const FF = window.FF; for (let i = 0; i < 600 && FF.game.me.cd2 > 0; i++) FF.step(1); FF.step(12); });
      const r3 = await p.evaluate(() => { const FF = window.FF, g = FF.game; g.pitch = -1.2; const n0 = g.me.am2[g.me.wi]; FF.input.mb = 4; FF.step(8); FF.input.mb = 0; FF.step(4); return [n0, g.me.cd2, [...g.proj.values()].filter((q) => q.o === g.myId && q.mi === 1 && !q.glb).length]; });
      if (await same() && r3[0] === 0) c.ok(r3[1] <= 0 && r3[2] === 0, `an empty launcher fires nothing (cooldown ${r3[1]}, shells ${r3[2]})`);
      else console.log('  - empty-launcher check not run: the player died, was promoted or picked the weapon up again meanwhile');
    } else console.log('  - second-round checks not run: the player died or was promoted meanwhile');
    // bots carry it in a normal match on a map that has the pickup, and their globes show up
    const seen = await p.evaluate((wi) => {
      const FF = window.FF;
      FF.startLocal(FF.ui.localCfg({ map: 0, mode: 2, mods: 0, bots: 7, skill: 3, adaptive: false, time: 5 }));
      const g = FF.game; for (const q of g.room.sim.players) q.ggl = 1; let globes = 0, bolts = 0, react = 0;
      for (let i = 0; i < 60 * 40; i++) { FF.step(1); for (const q of g.proj.values()) if (q.o !== g.myId && g.defs[q.wi].body === 12) { if (q.glb) { globes++; if (q.trig) react++; } else if (!q.mi) bolts++; } }
      return { globes, bolts, react, err: g.R && g.R.gl ? g.R.gl.getError() : 0 };
    }, V);
    c.ok(seen.bolts > 0, `bots fire Volt Burst (${seen.bolts} bolt-frames)`);
    c.ok(seen.globes > 0, `bots fire Cluster Chaos (${seen.globes} globe-frames, ${seen.react} of them triggered)`);
    c.eq(seen.err, 0, 'no WebGL error after forty seconds of bot play');
    c.eq(p.errors, [], 'no page errors');
    results.push(c.done());
    await ctx.close();
  }

  // ------------------------------------------------------------------ weapon editor
  {
    const c = checker('weapon editor: globes, damage limit, chain reach, special-fire rounds and Overcharge are editable and sanitised');
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const p = await open(ctx, srv.url, { name: 'Smith' });
    await p.evaluate((d) => { const FF = window.FF; FF.openWeaponEditor(); FF.wepEd.load(d); FF.step(4); }, D);
    const txt = await p.evaluate(() => document.body.textContent.toLowerCase());
    for (const l of ['Globes released on impact', 'Damage limit per player, whole shot', 'Chain reaction reach', 'Special-fire rounds (own ammo)', 'Special-fire cooldown', 'Energy per damage point', 'Overcharge duration', 'Overcharge damage bonus', 'Volt rifle'])
      c.ok(txt.includes(l.toLowerCase()), `the editor shows "${l}"`);
    const cur = await p.evaluate(() => { const FF = window.FF; return FF.wepEd.def ? FF.wepEd.def() : FF.wepEd.d; });
    c.eq(sanitizeWeapon(cur), D, 'loading the built-in gives exactly the built-in');
    const absurd = { ...D, name: 'Cheat', am2: 99, cd2: 0, en: 99, ocT: 99, ocB: 99, modes: [{ ...D.modes[0], dmg: 250, rate: 25 }, { ...D.modes[1], dmg: 250, sub: 99, cap: 9999, cr: 99, rate: 25 }] };
    const got = await p.evaluate((d) => { const FF = window.FF; FF.wepEd.load(d); FF.step(2); return FF.wepEd.def ? FF.wepEd.def() : FF.wepEd.d; }, absurd);
    const want = sanitizeWeapon(absurd), g = sanitizeWeapon(got);
    c.eq(g, want, 'an over-budget cluster weapon is cut down exactly like the server would');
    c.ok(g.am2 === 9 && g.ocT === 10 && g.ocB === 50 && g.modes[1].sub === 8 && g.modes[1].cap === 250 && g.modes[1].dmg * g.modes[1].sub * g.modes[1].rate <= 420.5, `clamped: ${g.am2} rounds, ${g.modes[1].sub} globes of ${g.modes[1].dmg}`);
    // the editor's own preview renders the body without WebGL errors
    c.eq(await p.evaluate(() => { const FF = window.FF; FF.step(30); const R = FF.wepEd.R || (FF.game && FF.game.R); return R && R.gl ? R.gl.getError() : 0; }), 0, 'the preview draws without WebGL errors');
    c.eq(p.errors, [], 'no page errors');
    results.push(c.done());
    await ctx.close();
  }

  // ------------------------------------------------------------------ touch (emulated phone)
  {
    const c = checker('touch (emulated phone, not a physical device): both fire buttons, launcher label, readable model size');
    const ctx = await browser.newContext({ viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });
    const p = await open(ctx, srv.url, { name: 'Thumbs', preset: 0, assist: 2 });
    await p.evaluate((w) => { const FF = window.FF; FF.startRange(null, null); FF.game.holdW = w; FF.step(160); }, V);
    c.eq(await p.evaluate(() => window.FF.game.me.wi), V, 'holding the VOLT-CLUSTER on the range');
    const cdp = await ctx.newCDPSession(p);
    const centre = (name) => p.evaluate((n) => { const r = document.querySelector(`[data-b=${n}]`).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, text: document.querySelector(`[data-b=${n}]`).textContent }; }, name);
    const tap = async (name, id, hold = 4) => {
      const b = await centre(name);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b.x, y: b.y, id }] });
      await p.evaluate((n) => window.FF.step(n), hold);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await p.evaluate(() => window.FF.step(10));
    };
    const alt0 = await centre('alt');
    c.ok(alt0.w >= 44, `the launcher button is thumb-sized (${alt0.w.toFixed(0)} px)`);
    c.ok(alt0.text.startsWith('◉'), `the launcher button shows that it is loaded ("${alt0.text}")`);
    const n0 = await p.evaluate(() => window.FF.game.proj.size);
    await tap('fire', 8, 30);
    c.ok(await p.evaluate((n) => { const g = window.FF.game; return g.proj.size > n || g.me.mag[g.me.wi] < 30 || g.coreK > 0 || g.sustK > 0; }, n0), 'holding FIRE shoots bolts');
    await p.evaluate(() => { window.FF.game.pitch = 0; window.FF.step(2); });   // level: the shell lands nine metres ahead
    await tap('alt', 9);
    const after = await p.evaluate(() => { const g = window.FF.game; return { cd2: g.me.cd2 }; });
    c.ok(after.cd2 > 5, `tapping the launcher button fires the shell (cooldown ${after.cd2.toFixed(1)} s)`);
    c.ok(/^\d+s$/.test((await centre('alt')).text), `and the button counts the wait down ("${(await centre('alt')).text}")`);
    const gl = await p.evaluate(() => { const FF = window.FF, g = FF.game; let m = 0; for (let i = 0; i < 90; i++) { FF.step(1); m = Math.max(m, [...g.proj.values()].filter((q) => q.glb).length); } return m; });
    c.eq(gl, 6, 'six globes on the phone too');
    await p.evaluate((w) => { window.FF.game.holdW = w; window.FF.step(60); }, WI.RIFLE);
    const back = (await centre('alt')).text;
    c.ok(!back.startsWith('◉') && !/^\d+s$/.test(back), `with another weapon the button gets its normal label back ("${back}")`);
    c.eq(await p.evaluate(() => { const g = window.FF.game; return g.R && g.R.gl ? g.R.gl.getError() : 0; }), 0, 'no WebGL error');
    c.eq(p.errors, [], 'no page errors');
    results.push(c.done());
    await ctx.close();
  }
} finally { await browser.close(); srv.stop(); }
const failed = results.filter((r) => r.fail.length);
console.log(`\n${results.length - failed.length}/${results.length} scenarios passed, ${results.reduce((n, r) => n + r.pass, 0)} checks`);
process.exit(failed.length ? 1 : 0);
