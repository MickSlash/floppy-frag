// End-to-end: BLAST-BLAH "Karen's Wrath" in a real browser (headless Edge, software WebGL; an emulated phone for the
// touch part — NOT physical devices). Two clients on a real server, local modes, the weapon editor, the quips setting, touch.
//   node test/e2e/blah.e2e.mjs
import { startServer, launch, open, pump, checker } from './lib.mjs';
import { WEAPONS, WI, sanitizeWeapon } from '../../src/shared/weapons.js';
import { T, M } from '../../src/shared/defs.js';
import { sanitizeMap, mapCode } from '../../src/shared/maps.js';

const browser = await launch(), srv = await startServer(8153);
const results = [];
const V = WI.BLAH, D = WEAPONS[V];
/** Record what a client is shown: banners, lines said, waves, Mini-Karens, gauges. */
const spy = (p) => p.evaluate(() => {
  const g = window.FF.game; g.__ban = []; g.__said = []; g.__waves = 0; g.__pink = 0; g.__globes = new Set(); g.__maxGl = 0; g.__oc = 0; g.__ocOther = 0; g.__en = 0; g.__cd2 = 0; g.__bub = 0; g.__enOc = 0;
  const b = g.banner.bind(g); g.banner = (k, ...r) => { g.__ban.push(k); return b(k, ...r); };
  const say = g.chat.say.bind(g.chat); g.chat.say = (k, pos, how) => { const l = say(k, pos, how); if (l) g.__said.push([k, pos ? 1 : 0, l]); return l; };
  const u = g.update.bind(g);
  g.update = (dt) => {
    u(dt);
    let n = 0;
    for (const p of g.proj.values()) { if (g.defs[p.wi].body !== 13) continue; if (p.glb) { n++; g.__globes.add(p.id); } else if (!p.mi) { g.__waves++; if (p.col[0] > 0.9 && p.col[1] < 0.6) g.__pink++; } }
    g.__maxGl = Math.max(g.__maxGl, n); g.__oc = Math.max(g.__oc, g.me.oc); g.__en = Math.max(g.__en, g.me.en); g.__cd2 = Math.max(g.__cd2, g.me.cd2); g.__bub = Math.max(g.__bub, g.chat.b.length);
    if (g.me.oc > 0) g.__enOc = Math.max(g.__enOc, g.me.en);
    for (const e of g.ents.values()) if (e.id !== g.myId && e.oc) g.__ocOther = 1;
  };
});
try {
  // ------------------------------------------------------------------ two clients, real server
  {
    const c = checker('online: Endless Complaints, Rage Meter, Manager Meltdown and Complaint Cluster between two browser clients');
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
    const idB = await B.evaluate(() => window.FF.game.myId);
    await spy(A); await spy(B);
    const aim = (pitch = -0.02) => A.evaluate(([id, pt]) => {
      const g = window.FF.game, e = g.ents.get(id); if (!e) return;
      g.yaw = Math.atan2(e.z - g.me.z, e.x - g.me.x); g.pitch = pt;
    }, [idB, pitch]);
    const mb = (v) => A.evaluate((x) => { window.FF.input.mb = x; }, v);
    await A.evaluate((wi) => { window.FF.input.wsel = wi; }, V);
    await pump([A, B], 700);
    c.eq(await A.evaluate(() => window.FF.game.me.wi), V, 'Alice holds the BLAST-BLAH (server confirmed)');
    c.eq(await A.evaluate(() => { const g = window.FF.game; return [g.me.am2[g.me.wi], g.me.cd2, g.me.en, g.me.oc]; }), [2, 0, 0, 0], 'two cluster rounds, no cooldown, calm');

    // ---- Endless Complaints
    const hp0 = await B.evaluate(() => window.FF.game.ents.get(window.FF.game.myId).hp);
    for (let i = 0; i < 10; i++) { await aim(); await mb(1); await pump([A, B], 150); }
    await mb(0); await pump([A, B], 300);
    const b1 = await B.evaluate(() => { const g = window.FF.game; return { hp: g.ents.get(g.myId).hp, waves: g.__waves }; });
    c.ok(b1.waves > 10, `Bob's client drew Alice's sound waves (${b1.waves} wave-frames)`);
    c.ok(b1.hp < hp0, `Bob lost health on the server (${hp0} -> ${b1.hp})`);
    c.ok(await A.evaluate(() => window.FF.game.__en > 0), 'Alice\'s Rage Meter moved with the hits');
    const said1 = await A.evaluate(() => window.FF.game.__said.map((s) => s[0]));
    c.ok(said1.includes('fire'), `Karen commented while firing (${[...new Set(said1)].join(', ')})`);

    // ---- Rage Meter: fill it, and see that it waits
    let full = false;
    for (let i = 0; i < 220 && !full; i++) { await aim(); await mb(1); await pump([A, B], 150); full = await A.evaluate(() => window.FF.game.me.en >= 100); }
    await mb(0); await pump([A, B], 900);
    c.ok(full, 'the meter reached 100 by hitting Bob');
    c.eq(await A.evaluate(() => { const g = window.FF.game; return [g.me.en, g.me.oc, g.__oc, g.__ban.includes('mgr')]; }), [100, 0, 0, false], 'and nothing started by itself: it waits for the special button');

    // ---- Manager Meltdown: one press of the special button
    await aim(); await mb(4); await pump([A, B], 130); await mb(0); await pump([A, B], 250);
    const a2 = await A.evaluate(() => { const g = window.FF.game; return { ban: g.__ban, oc: g.__oc, en: g.me.en, gl: g.__maxGl, cd2: g.__cd2, said: g.__said.filter((s) => s[0] === 'mgr').map((s) => s[2]) }; });
    c.ok(a2.ban.includes('mgr'), 'Alice got the MANAGER MELTDOWN! announcement: ' + a2.ban.join(','));
    c.ok(a2.oc > 5 && a2.oc <= 6.01, `the countdown starts at six seconds (${a2.oc.toFixed(2)})`);
    c.eq(a2.en, 0, 'the meter is back at zero');
    c.ok(a2.gl === 0 && a2.cd2 === 0, 'that press launched no shell and started no cooldown');
    c.ok(a2.said.includes('I WANT TO SPEAK TO THE MANAGER!'), `Karen said it (${a2.said.join(' / ')})`);
    // keep firing until a Meltdown wave was drawn (a reload may fall into the first seconds)
    for (let i = 0; i < 30; i++) { await aim(); await mb(1); await pump([A, B], 150); if (i >= 5 && await A.evaluate(() => window.FF.game.__pink > 0 || window.FF.game.me.oc <= 0)) break; }
    await mb(0);
    const a2b = await A.evaluate(() => { const g = window.FF.game; return { pink: g.__pink, enOc: g.__enOc, oc: g.me.oc }; });
    c.ok(a2b.oc > 0 && a2b.enOc === 0, `no rage is gained while it runs (highest value seen ${a2b.enOc})`);
    c.ok(a2b.pink > 0, `Meltdown waves are drawn fuchsia (${a2b.pink} wave-frames)`);
    const b2 = await B.evaluate(() => { const g = window.FF.game; return { oc: g.__ocOther, said: g.__said.filter((s) => s[0] === 'mgr' && s[1]).length }; });
    c.ok(b2.oc === 1, 'Bob\'s client was told that Alice is in Meltdown');
    c.ok(b2.said >= 1, 'and Bob sees the line above Alice');
    await pump([A, B], 6200);
    c.eq(await A.evaluate(() => window.FF.game.me.oc), 0, 'it ends by itself');

    // ---- Complaint Cluster: shell at the floor in front
    await A.evaluate(() => { window.FF.game.__said.length = 0; });
    await aim(-0.5); await mb(4); await pump([A, B], 130); await mb(0);
    await pump([A, B], 3200);
    const a3 = await A.evaluate(() => { const g = window.FF.game; return { globes: g.__globes.size, maxGl: g.__maxGl, cd2: g.__cd2, left: [...g.proj.values()].filter((p) => p.glb).length, pop: g.__said.filter((s) => s[0] === 'pop').map((s) => s[2]), bub: g.__bub }; });
    const b3 = await B.evaluate(() => { const g = window.FF.game; return { globes: g.__globes.size, maxGl: g.__maxGl, left: [...g.proj.values()].filter((p) => p.glb).length, bub: g.__bub }; });
    c.ok(a3.cd2 > 6 && a3.cd2 <= 7.01, `the cluster cooldown reached Alice's HUD state (${a3.cd2.toFixed(2)} s)`);
    c.ok(a3.maxGl === 6 && b3.maxGl === 6, `both clients drew six Mini-Karens at once (Alice ${a3.maxGl}, Bob ${b3.maxGl})`);
    c.ok(a3.globes === 6 && b3.globes === 6, `the same six on both clients (${a3.globes} / ${b3.globes})`);
    c.ok(a3.pop.length >= 1 && a3.pop.every((l) => ['UNACCEPTABLE!', 'REFUND!', 'HOW DARE YOU!', 'ONE STAR!', 'EXCUSE ME!', 'MANAGER!'].includes(l)), `they went off with their words (${a3.pop.join(' / ')})`);
    c.ok(a3.left === 0 && b3.left === 0, 'none is left on either client');
    c.ok(a3.bub <= 6 && b3.bub <= 6, `never more than six speech bubbles on screen (Alice ${a3.bub}, Bob ${b3.bub})`);
    c.eq([...A.errors, ...B.errors], [], 'no page errors on either client');
    results.push(c.done());
    await ctxA.close(); await ctxB.close();
  }

  // ------------------------------------------------------------------ local modes
  {
    const c = checker('offline: Gun Game starts with it, cluster rounds are used up, bots use both fires and call the manager, Survival and range have it');
    const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });
    const p = await open(ctx, srv.url, { name: 'Solo' });
    await p.evaluate(() => { const FF = window.FF; FF.noAutoPause = true; FF.startLocal(FF.ui.localCfg({ map: 0, mode: 2, mods: 0, bots: 3, skill: 2, adaptive: false, time: 5 })); FF.step(260); });
    const gg = await p.evaluate(() => { const g = window.FF.game; return { wi: g.me.wi, name: g.defs[g.me.wi].name, mode: g.cfg.mode, am2: g.me.am2[g.me.wi] }; });
    c.eq([gg.mode, gg.wi, gg.name], [M.GG, V, 'BLAST-BLAH'], 'Gun Game: the first weapon of the ladder');
    c.eq(gg.am2, 2, 'with two cluster rounds');
    await p.evaluate(() => { const g = window.FF.game, u = g.update.bind(g); g.update = (dt) => { u(dt); if (!g.me.alive) g.__died = 1; }; });
    const same = () => p.evaluate((wi) => { const g = window.FF.game; return g.me.alive && g.me.wi === wi && !g.__died; }, V);
    const fireAlt = () => p.evaluate(() => { const FF = window.FF, g = FF.game; g.pitch = -1.2; FF.input.mb = 4; FF.step(6); FF.input.mb = 0; FF.step(6); return [g.me.am2[g.me.wi], g.me.cd2]; });
    const r1 = await fireAlt();
    if (await same()) c.ok(r1[0] === 1 && r1[1] > 6.5, `first round gone, cooldown running (${r1[0]} left, ${r1[1].toFixed(1)} s)`);
    else console.log('  - cluster-round checks not run: the player died or was promoted meanwhile');
    // bots: forty seconds of an eight-player Gun Game, everybody starts with the BLAST-BLAH
    const seen = await p.evaluate(() => {
      const FF = window.FF;
      FF.startLocal(FF.ui.localCfg({ map: 0, mode: 2, mods: 0, bots: 7, skill: 3, adaptive: false, time: 5 }));
      const g = FF.game; let globes = 0, waves = 0, mgr = 0, bub = 0, lines = 0;
      const say = g.chat.say.bind(g.chat); g.chat.say = (k, pos, how) => { const l = say(k, pos, how); if (l && pos) lines++; return l; };
      const sim = g.room.sim;
      for (let i = 0; i < 60 * 40; i++) {
        if (i % 30 === 0) for (const q of sim.players) if (q.bot && q.alive && q.wi === 17 && q.oc <= 0) q.en = Math.max(q.en, 97);   // nearly furious, so the test does not depend on their aim
        FF.step(1);
        for (const q of g.proj.values()) if (q.o !== g.myId && g.defs[q.wi].body === 13) { if (q.glb) globes++; else if (!q.mi) waves++; }
        for (const e of g.ents.values()) if (e.id !== g.myId && e.oc) mgr++;
        bub = Math.max(bub, g.chat.b.length);
      }
      return { globes, waves, mgr, bub, lines, err: g.R && g.R.gl ? g.R.gl.getError() : 0 };
    });
    c.ok(seen.waves > 0, `bots fire Endless Complaints (${seen.waves} wave-frames)`);
    c.ok(seen.globes > 0, `bots fire the Complaint Cluster (${seen.globes} Mini-Karen-frames)`);
    c.ok(seen.mgr > 0, `bots start the Manager Meltdown when their meter fills (${seen.mgr} frames with a bot in Meltdown)`);
    c.ok(seen.lines > 0 && seen.bub <= 6, `their weapons talk too, never more than six bubbles (${seen.lines} lines, at most ${seen.bub} at once)`);
    c.eq(seen.err, 0, 'no WebGL error after forty seconds of bot play');
    // Survival and the range
    const sv = await p.evaluate((wi) => {
      const FF = window.FF; FF.startLocal(FF.ui.localCfg({ map: 0, mode: 5, mods: 0, bots: 0, skill: 1, adaptive: false, time: 5 })); FF.step(200);
      const g = FF.game, sim = g.room.sim, me = sim.byId(g.myId); const mode = g.cfg.mode;
      me.own |= 1 << wi; me.mag[wi] = 36; me.am2[wi] = 2; FF.input.wsel = wi; FF.step(60);
      FF.input.mb = 1; FF.step(40); FF.input.mb = 0; FF.step(4);
      return { mode, wi: g.me.wi, mag: g.me.mag[g.me.wi], err: g.R.gl.getError() };
    }, V);
    c.ok(sv.mode === M.SURV && sv.wi === V && sv.mag < 36, `Survival: the weapon works there (mode ${sv.mode}, ${sv.mag} left in the magazine)`);
    const rg = await p.evaluate((w) => {
      const FF = window.FF; FF.startRange(null, null); FF.game.holdW = w; FF.step(120);
      const g = FF.game;
      g.inspectT = 2.4; FF.step(30); const ins = g.insOn;
      FF.step(60);
      return { wi: g.me.wi, ins, bub: g.chat.b.length, err: g.R.gl.getError() };
    }, V);
    c.ok(rg.wi === V, 'range: the weapon can be held');
    c.ok(rg.ins === 1 && rg.bub >= 1, `inspecting it makes Karen speak (${rg.bub} bubble)`);
    c.eq(rg.err, 0, 'no WebGL error');
    c.eq(p.errors, [], 'no page errors');
    results.push(c.done());
    await ctx.close();
  }

  // ------------------------------------------------------------------ quips setting
  {
    const c = checker('settings: quips can be turned off completely without changing the game');
    const run = async (quips) => {
      const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });
      const p = await open(ctx, srv.url, { name: 'Quiet', quips });
      const r = await p.evaluate((w) => {
        const FF = window.FF; FF.startRange(null, null); FF.game.holdW = w; FF.step(120);
        const g = FF.game; let voices = 0, bub = 0;
        const v = FF.snd.voice.bind(FF.snd); FF.snd.voice = (...a) => { voices++; return v(...a); };
        const sim = g.room.sim, me = sim.byId(g.myId);
        const b = sim.players.find((q) => q !== me);
        me.x = 0; me.z = -16; b.x = 0; b.z = -8; b.hp = 400; g.yaw = Math.PI / 2; g.pitch = -0.03;
        const hp0 = b.hp;
        for (let i = 0; i < 150; i++) { b.x = 0; b.z = -8; b.vx = b.vz = 0; if (b.bot) { b.bot.path = null; b.bot.goalT = 99; } FF.input.mb = i < 100 ? 1 : 0; FF.step(1); bub = Math.max(bub, g.chat.b.length); }
        g.inspectT = 2.4; FF.step(30); bub = Math.max(bub, g.chat.b.length);
        return { set: FF.set.quips, voices, bub, mag: g.me.mag[g.me.wi], en: +g.me.en.toFixed(3), dmg: hp0 - b.hp };
      }, V);
      r.errors = p.errors;
      // the setting is in the sound options
            await ctx.close();
      return r;
    };
    const on = await run(2), bubbles = await run(1), off = await run(0);
    c.ok(on.set === 2 && on.voices > 0 && on.bub > 0, `on: voice and bubbles (${on.voices} syllables, ${on.bub} bubbles at once)`);
    c.ok(bubbles.set === 1 && bubbles.voices === 0 && bubbles.bub > 0, `bubbles only: no voice (${bubbles.voices}), ${bubbles.bub} bubbles`);
    c.ok(off.set === 0 && off.voices === 0 && off.bub === 0, `off: nothing said, nothing shown (${off.voices} / ${off.bub})`);
    c.eq([off.mag, off.dmg, off.en], [on.mag, on.dmg, on.en], `same shots, same damage, same rage with and without (${on.mag} left, ${on.dmg} damage, ${on.en}%)`);
    c.eq([...on.errors, ...bubbles.errors, ...off.errors], [], 'no page errors');
    const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });
    const p = await open(ctx, srv.url, { name: 'Menu' });
    await p.evaluate(() => window.FF.ui.settings ? window.FF.ui.settings() : 0);
    const txt = await p.evaluate(() => document.body.textContent);
    c.ok(/quips/i.test(txt), 'the options screen offers the setting');
    results.push(c.done());
    await ctx.close();
  }

  // ------------------------------------------------------------------ weapon editor
  {
    const c = checker('weapon editor: manual special mode, rate bonus, energy per kill and the characters are editable and sanitised');
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const p = await open(ctx, srv.url, { name: 'Smith' });
    await p.evaluate((d) => { const FF = window.FF; FF.openWeaponEditor(); FF.wepEd.load(d); FF.step(4); }, D);
    const cur = await p.evaluate(() => { const FF = window.FF; return FF.wepEd.def ? FF.wepEd.def() : FF.wepEd.d; });
    c.eq(sanitizeWeapon(cur), D, 'loading the built-in gives exactly the built-in');
    const keys = await p.evaluate(() => [...document.querySelectorAll('[data-k]')].map((e) => e.getAttribute('data-k')));
    for (const k of ['ocM', 'ocR', 'enK', 'chr']) c.ok(keys.some((x) => x === k || x.startsWith(k)), `the editor has a control for "${k}"`);
    const ps = await p.evaluate(() => { const s = document.querySelector('[data-k="m0.ps"]'); return s ? [...s.children].map((o) => o.textContent) : []; });
    c.ok(ps.length === 12 && ps.includes('Sound wave') && ps.includes('Angry face'), `the projectile shapes include the two new ones (${ps.length} shapes)`);
    // the characters on another weapon
    const fun = { ...WEAPONS[WI.RIFLE], name: 'Karen Rifle', chr: 7 };
    const got = await p.evaluate((d) => { const FF = window.FF; FF.wepEd.load(d); FF.step(20); return FF.wepEd.def ? FF.wepEd.def() : FF.wepEd.d; }, fun);
    c.eq(sanitizeWeapon(got).chr, 7, 'another weapon can carry the magazine person, the mascot and the voice');
    const absurd = { ...D, name: 'Cheat', ocR: 999, enK: 999, chr: 255, ocT: 99, modes: [{ ...D.modes[0], dmg: 250, rate: 25 }, { ...D.modes[1], dmg: 250, sub: 99, cap: 9999 }] };
    const g2 = await p.evaluate((d) => { const FF = window.FF; FF.wepEd.load(d); FF.step(2); return FF.wepEd.def ? FF.wepEd.def() : FF.wepEd.d; }, absurd);
    const want = sanitizeWeapon(absurd), g = sanitizeWeapon(g2);
    c.eq(g, want, 'an over-budget copy is cut down exactly like the server would');
    c.ok(g.ocR === 50 && g.enK === 50 && g.chr === 7 && g.ocT === 10, `clamped: +${g.ocR}% rate, ${g.enK} per kill, ${g.ocT} s`);
    c.eq(await p.evaluate(() => { const FF = window.FF; FF.step(30); const R = FF.wepEd.R || (FF.game && FF.game.R); return R && R.gl ? R.gl.getError() : 0; }), 0, 'the preview draws without WebGL errors');
    c.eq(p.errors, [], 'no page errors');
    results.push(c.done());
    await ctx.close();
  }

  // ------------------------------------------------------------------ touch (emulated phone)
  {
    const c = checker('touch (emulated phone, not a physical device): both fire buttons, the manager label, Easy Fun rage');
    const ctx = await browser.newContext({ viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });
    const p = await open(ctx, srv.url, { name: 'Thumbs', preset: 0, assist: 2 });
    await p.evaluate((w) => { const FF = window.FF; FF.startRange(null, null); FF.game.holdW = w; FF.step(160); }, V);
    c.eq(await p.evaluate(() => window.FF.game.me.wi), V, 'holding the BLAST-BLAH on the range');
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
    c.ok(alt0.w >= 44, `the special button is thumb-sized (${alt0.w.toFixed(0)} px)`);
    c.ok(alt0.text.startsWith('◉'), `it shows that the cluster is loaded ("${alt0.text}")`);
    const m0 = await p.evaluate(() => window.FF.game.me.mag[window.FF.game.me.wi]);
    await tap('fire', 8, 30);
    c.ok(await p.evaluate((n) => window.FF.game.me.mag[window.FF.game.me.wi] < n, m0), 'holding FIRE shoots waves');
    // Easy Fun: the same damage gives a quarter more rage (server-side rule, checked here through the local sim)
    const rage = await p.evaluate(() => {
      const FF = window.FF, g = FF.game, sim = g.room.sim, me = sim.byId(g.myId), b = sim.players.find((q) => q !== me);
      me.en = 0; b.hp = 500; sim.damage(b, 40, me, me.wi, 0, b.x, 1, b.z); return [me.assist, +me.en.toFixed(3)];
    });
    c.eq(rage, [2, 15], 'Easy Fun: 40 damage give 15% rage instead of 12%');
    // full meter: the button changes into the manager call; a tap starts the Meltdown and launches nothing
    await p.evaluate(() => { const FF = window.FF, g = FF.game; g.room.sim.byId(g.myId).en = 100; FF.step(6); });
    const full = (await centre('alt')).text;
    c.ok(full.startsWith('☎'), `with a full meter the button shows the manager call ("${full}")`);
    await p.evaluate(() => { window.FF.game.pitch = 0; window.FF.step(2); });
    await tap('alt', 9);
    const a = await p.evaluate(() => { const g = window.FF.game; return { oc: g.me.oc, cd2: g.me.cd2, en: g.me.en, gl: [...g.proj.values()].filter((q) => q.mi).length }; });
    c.ok(a.oc > 5 && a.cd2 <= 0 && a.gl === 0 && a.en === 0, `a tap starts the Manager Meltdown (${a.oc.toFixed(1)} s), no shell`);
    await tap('alt', 10);
    const after = await p.evaluate(() => window.FF.game.me.cd2);
    c.ok(after > 6, `the next tap launches the Complaint Cluster (cooldown ${after.toFixed(1)} s)`);
    c.ok(/^\d+s$/.test((await centre('alt')).text), `and the button counts the wait down ("${(await centre('alt')).text}")`);
    const gl = await p.evaluate(() => { const FF = window.FF, g = FF.game; let m = 0; for (let i = 0; i < 90; i++) { FF.step(1); m = Math.max(m, [...g.proj.values()].filter((q) => q.glb).length); } return m; });
    c.eq(gl, 6, 'six Mini-Karens on the phone too');
    c.eq(await p.evaluate(() => { const g = window.FF.game; return g.R && g.R.gl ? g.R.gl.getError() : 0; }), 0, 'no WebGL error');
    c.eq(p.errors, [], 'no page errors');
    results.push(c.done());
    await ctx.close();
  }
} finally { await browser.close(); srv.stop(); }
const failed = results.filter((r) => r.fail.length);
console.log(`\n${results.length - failed.length}/${results.length} scenarios passed, ${results.reduce((n, r) => n + r.pass, 0)} checks`);
process.exit(failed.length ? 1 : 0);
