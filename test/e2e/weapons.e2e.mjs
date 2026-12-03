// End-to-end checks for the two concept-art weapons, R-144 Redline and ARC-X Emerald Storm, in real
// browsers (Edge headless, software WebGL = emulation, not physical devices) against the real server.
//   node test/e2e/weapons.e2e.mjs
import { startServer, launch, open, pump, checker } from './lib.mjs';
import { WEAPONS, WI } from '../../src/shared/weapons.js';

const results = [];
const browser = await launch();
const srv = await startServer(8146);
const RED = WI.REDLINE, ARC = WI.ARCX;
/** Start the practice range holding weapon wi and wait until it is in the hands. */
const range = (p, wi) => p.evaluate((wi) => { const FF = window.FF; FF.startRange(null, null); FF.game.holdW = wi; FF.step(120); return FF.game.me.wi; }, wi);
const me = (p) => p.evaluate(() => { const g = window.FF.game, m = g.me; return { wi: m.wi, mag: m.mag[m.wi], heat: m.heat, oh: m.oh, ch: m.ch, alive: m.alive, proj: [...g.proj.values()].map((x) => ({ wi: x.wi, mi: x.mi, sz: x.sz, perfect: !!x.perfect })), chK: g.chK || 0, perfT: g.perfT || 0, beams: g.fx.beams.length, draws: g.R.draws, tris: g.R.tris }; });

try {
  // ------------------------------------------------------------------ Redline, offline
  {
    const c = checker('R-144 Redline in the browser: model, plasma, heat, overcharge');
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const p = await open(ctx, srv.url, { name: 'Red' });
    c.eq(await range(p, RED), RED, 'the range starts with the Redline in the hands');
    const model = await p.evaluate((wi) => { const g = window.FF.game; return { hull: g.wmesh(wi, 0, 1).n / 3, cells: g.wmesh(wi, 0, 2).n / 3, lod: (g.wmesh(wi, 1, 1).n + g.wmesh(wi, 1, 2).n) / 3, zap: g.wmesh(wi, 0, 3) }; }, RED);
    c.ok(model.hull + model.cells >= 400 && model.hull + model.cells <= 800, `first-person model has ${model.hull + model.cells} triangles (target 400-800)`);
    c.ok(model.lod < (model.hull + model.cells) * 0.6 && model.zap === null, `simplified third-person model: ${model.lod} triangles`);
    await p.evaluate(() => { const g = window.FF.game; g.yaw = Math.PI / 2 + 0.25; g.pitch = 0; window.FF.input.mb = 1; window.FF.step(30); });
    let s = await me(p);
    c.ok(s.heat > 10 && s.mag < 30 && s.proj.some((x) => x.wi === RED && x.mi === 0), `plasma bolts fly, the clip drains (${s.mag}), heat builds (${s.heat.toFixed(0)}%)`);
    await p.evaluate(() => window.FF.step(150));
    s = await me(p);
    c.ok(s.oh === 1, 'holding the trigger overheats the weapon');
    const mag = s.mag;
    await p.evaluate(() => window.FF.step(20));
    c.eq((await me(p)).mag, mag, 'no shots while overheated');
    await p.evaluate(() => { window.FF.input.mb = 0; window.FF.step(240); });
    s = await me(p);
    c.ok(!s.oh && s.heat < 5, 'it cools down by itself');
    // overcharge: hold the special, watch the charge ring, release a big ball
    await p.evaluate(() => { window.FF.input.mb = 4; window.FF.step(50); });
    s = await me(p);
    c.ok(s.ch > 0.6 && s.chK > 0.6, `holding the special charges (${(s.chK * 100).toFixed(0)}% on the HUD ring)`);
    await p.evaluate(() => { window.FF.step(30); window.FF.input.mb = 0; window.FF.step(4); });
    s = await me(p);
    const ball = s.proj.find((x) => x.mi === 1);
    c.ok(ball && ball.sz > WEAPONS[RED].modes[0].psz * 2, `release fires the big ball (size ${ball && ball.sz.toFixed(2)})`);
    c.ok(s.heat > 20, 'the charged shot adds a chunk of heat');
    // the scope of a zoom weapon: the lens must be clear all the way round (a wedge of the mask once covered it)
    await range(p, 4);
    const lens = await p.evaluate(() => {
      const FF = window.FF, g = FF.game; FF.input.mb = 4; FF.step(40);
      const cv = document.getElementById('h'), x = cv.getContext('2d'), W = cv.width, H = cv.height, r = Math.min(W, H) * 0.42;
      let black = 0, out = 0;
      for (let i = 0; i < 64; i++) {
        const t = (i + 0.5) / 64 * Math.PI * 2;
        black += x.getImageData(W / 2 + Math.cos(t) * r * 0.85 | 0, H / 2 + Math.sin(t) * r * 0.85 | 0, 1, 1).data[3] > 200;
        out += x.getImageData(W / 2 + Math.cos(t) * r * 1.08 | 0, H / 2 + Math.sin(t) * r * 1.08 | 0, 1, 1).data[3] > 200;
      }
      const z = g.zoomK; FF.input.mb = 0; FF.step(30);
      return { z, black, out };
    });
    c.ok(lens.z > 0.9 && lens.black === 0 && lens.out === 64, `Longshot scope: the lens is clear all round and the mask is whole outside it (zoom ${lens.z.toFixed(2)}, ${lens.black} of 64 lens points covered, ${lens.out} of 64 mask points dark)`);
    c.eq(p.errors, [], 'no page errors');
    results.push(c.done());
    await ctx.close();
  }

  // ------------------------------------------------------------------ ARC-X, offline
  {
    const c = checker('ARC-X Emerald Storm in the browser: model, chain lightning, vortex, perfect charge');
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const p = await open(ctx, srv.url, { name: 'Arc' });
    c.eq(await range(p, ARC), ARC, 'the range starts with the ARC-X in the hands');
    const model = await p.evaluate((wi) => { const g = window.FF.game; return { full: (g.wmesh(wi, 0, 1).n + g.wmesh(wi, 0, 2).n) / 3, zap: [3, 4, 5].map((i) => g.wmesh(wi, 0, i).n / 3) }; }, ARC);
    c.ok(model.full >= 400 && model.full <= 800, `first-person model has ${model.full} triangles (target 400-800)`);
    c.ok(model.zap.every((n) => n > 10), `three animated lightning shapes in the arc (${model.zap} triangles)`);
    // put three robots in a row in front of the player and shoot the first: the bolt must chain
    const chain = await p.evaluate(() => {
      const FF = window.FF, g = FF.game, sim = g.room.sim, mine = sim.byId(g.myId);
      const bots = sim.players.filter((q) => q !== mine).slice(0, 3);
      mine.x = 0; mine.z = -15; mine.y = 0.02; mine.vx = mine.vz = 0;
      bots.forEach((q, i) => { q.x = 0; q.z = -9 + i * 3; q.y = 0.02; q.vx = q.vz = 0; q.hp = 100; q.alive = true; q.bot.path = null; });
      for (const q of sim.players) if (q !== mine && !bots.includes(q)) { q.x = 12; q.z = 16; }
      FF.step(3);
      g.yaw = Math.PI / 2; g.pitch = -0.02;
      const hp0 = bots.map((q) => q.hp);
      let beams = 0, hits = 0;
      FF.input.mb = 1; FF.step(2); FF.input.mb = 0;
      for (let i = 0; i < 40; i++) { bots.forEach((q, k) => { q.x = 0; q.z = -9 + k * 3; q.vx = q.vz = 0; }); FF.step(1); beams = Math.max(beams, g.fx.beams.length); if (g.hitT > 0) hits++; }
      return { lost: bots.map((q, i) => Math.round(hp0[i] - q.hp)), beams, hits };
    });
    c.ok(chain.lost[0] >= 30 && chain.lost[1] >= 15 && chain.lost[2] >= 8 && chain.lost[0] > chain.lost[1] && chain.lost[1] > chain.lost[2], `one bolt hurt three robots, less each jump (${chain.lost})`);
    c.ok(chain.beams >= 6, `lightning was drawn between them (${chain.beams} beam segments)`);
    c.ok(chain.hits > 0, 'the hit marker fired');
    // perfect charge: release right after the charge fills
    const full = Math.round(WEAPONS[ARC].modes[1].chg * 60);
    await p.evaluate((n) => { const FF = window.FF; FF.game.yaw = Math.PI / 2; FF.input.mb = 4; FF.step(n + 5); }, full);
    let s = await me(p);
    c.ok(s.chK >= 1, 'the charge ring is full');
    await p.evaluate(() => { window.FF.input.mb = 0; window.FF.step(3); });
    s = await me(p);
    c.ok(s.perfT > 0 && s.proj.some((x) => x.mi === 1 && x.perfect), 'released in the window: PERFECT CHARGE is shown and the vortex is flagged perfect');
    // a late release is an ordinary vortex
    await p.evaluate((n) => { const FF = window.FF; FF.step(240); FF.game.perfT = 0; FF.game.me.mag[FF.game.me.wi] = 8; FF.input.mb = 4; FF.step(n + 40); FF.input.mb = 0; FF.step(3); }, full);
    s = await me(p);
    c.ok(s.perfT <= 0 && s.proj.some((x) => x.mi === 1 && !x.perfect), 'released late: a normal vortex, no penalty');
    // Easy Fun widens the window
    const wide = await p.evaluate(() => { const g = window.FF.game; return g.me.assist; });
    c.eq(wide, 1, 'Classic preset uses the normal window (assist 1)');
    c.eq(p.errors, [], 'no page errors');
    results.push(c.done());
    await ctx.close();
  }

  // ------------------------------------------------------------------ both weapons online
  {
    const c = checker('online: charge, heat, chain lightning and perfect charge are synchronised between two clients');
    const ctxA = await browser.newContext({ viewport: { width: 960, height: 540 } }), ctxB = await browser.newContext({ viewport: { width: 960, height: 540 } });
    const A = await open(ctxA, srv.url, { name: 'Alice' }), B = await open(ctxB, srv.url, { name: 'Bob' });
    await A.getByRole('button', { name: 'Play with Friends', exact: true }).click();
    await A.getByRole('button', { name: 'Create private room', exact: true }).click();
    await A.waitForFunction(() => window.FF.ui.screen === 'lobby');
    const code = await A.evaluate(() => window.FF.net.lobby.code);
    await B.evaluate((cd) => window.FF.net.connect().then(() => window.FF.net.op('join', { code: cd })), code);
    await A.waitForFunction(() => window.FF.net.lobby.players.length === 2);
    // Sandbox: everybody owns every weapon; no bots so the two humans find each other
    await A.evaluate(() => { window.FF.net.op('set', { mode: 7, bots: 0, map: 0 }); window.FF.net.op('start', { force: true }); });
    for (let i = 0; i < 100; i++) { await pump([A, B], 150); if ((await Promise.all([A, B].map((p) => p.evaluate(() => window.FF.game.active && !window.FF.game.local)))).every(Boolean)) break; }
    await pump([A, B], 3500);
    // Bob's client logs every projectile it is told about (a fast ball can be gone again before a poll would see it)
    await B.evaluate(() => { const g = window.FF.game; g.__seen = []; const set = g.proj.set.bind(g.proj); g.proj.set = (k, v) => { g.__seen.push({ o: v.o, wi: v.wi, mi: v.mi, perfect: !!v.perfect }); return set(k, v); }; });
    const proto = await A.evaluate(() => window.FF.game.defs.length);
    c.eq(proto, WEAPONS.length, `the match has all ${WEAPONS.length} built-in weapons`);
    // Alice takes the Redline and charges: Bob must see the "charging" flag, then the projectile
    await A.evaluate((wi) => { window.FF.input.wsel = wi; }, RED);
    await pump([A, B], 700);
    c.eq(await A.evaluate(() => window.FF.game.me.wi), RED, 'Alice switched to the Redline (server confirmed)');
    await A.evaluate(() => { window.FF.input.mb = 4; });
    await pump([A, B], 900);
    const idA = await A.evaluate(() => window.FF.game.myId);
    c.ok(await B.evaluate((id) => !!(window.FF.game.ents.get(id).flags & 64), idA), 'Bob sees that Alice is charging');
    await A.evaluate(() => { window.FF.input.mb = 0; });
    let seen = false;
    for (let i = 0; i < 12 && !seen; i++) { await pump([A, B], 120); seen = await B.evaluate(([id, wi]) => window.FF.game.__seen.some((x) => x.o === id && x.wi === wi && x.mi === 1), [idA, RED]); }
    c.ok(seen, "Alice's charged ball exists on Bob's client");
    // overheat is authoritative: hold fire until the server says "overheated"; Bob sees the flag
    await A.evaluate(() => { window.FF.input.mb = 1; });
    let oh = false;
    for (let i = 0; i < 40 && !oh; i++) { await pump([A, B], 150); oh = await B.evaluate((id) => !!(window.FF.game.ents.get(id).flags & 128), idA); }
    c.ok(oh, 'Bob sees that Alice overheated');
    c.ok(await A.evaluate(() => window.FF.game.me.oh === 1), 'and Alice is locked out by the server');
    await A.evaluate(() => { window.FF.input.mb = 0; });
    // ARC-X: a perfect charge released by Alice arrives flagged perfect at Bob
    await A.evaluate((wi) => { window.FF.input.wsel = wi; }, ARC);
    await pump([A, B], 2500);
    c.eq(await A.evaluate(() => window.FF.game.me.wi), ARC, 'Alice switched to the ARC-X');
    const perfect = await (async () => {
      await A.evaluate(() => { window.FF.input.mb = 4; });
      for (let i = 0; i < 60; i++) {
        await pump([A, B], 40);
        const st = await A.evaluate(() => { const g = window.FF.game, m = g.defs[g.me.wi].modes[1]; return g.me.ch >= m.chg + 0.05; });
        if (st) break;
      }
      await A.evaluate(() => { window.FF.input.mb = 0; });
      for (let i = 0; i < 12; i++) { await pump([A, B], 120); const r = await B.evaluate(([id, wi]) => { const x = window.FF.game.__seen.find((q) => q.o === id && q.wi === wi && q.mi === 1); return x ? !!x.perfect : null; }, [idA, ARC]); if (r !== null) return r; }
      return null;
    })();
    c.eq(perfect, true, "Alice's perfect vortex is perfect on Bob's screen too (decided by the server)");
    c.eq([...A.errors, ...B.errors], [], 'no page errors on either client');
    results.push(c.done());
    await ctxA.close(); await ctxB.close();
  }

  // ------------------------------------------------------------------ touch + editor
  {
    const c = checker('touch (emulated phone) and Weapon Editor support for the new mechanics');
    const ctx = await browser.newContext({ viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const p = await open(ctx, srv.url, { name: 'Thumb', preset: 0, assist: 2, autofire: true });
    await range(p, ARC);
    const alt = await p.evaluate(() => { const e = document.querySelector('[data-b=alt]'), r = e.getBoundingClientRect(); return { shown: getComputedStyle(e).display !== 'none', x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    c.ok(alt.shown, 'the special-fire touch button is visible even in Easy Fun');
    c.eq(await p.evaluate(() => window.FF.game.me.assist), 2, 'Easy Fun: wide perfect-charge window (assist 2)');
    const cdp = await ctx.newCDPSession(p);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: alt.x, y: alt.y, id: 1 }] });
    // auto-fire may have shot at a passing robot a moment ago: the charge starts when that shot's cooldown is over
    await p.evaluate(() => { const g = window.FF.game; for (let i = 0; i < 60 && !(g.me.ch > 0); i++) window.FF.step(1); window.FF.step(49); });
    c.ok((await me(p)).ch > 0.5, 'holding the touch button charges the vortex (and takes the trigger away from auto-fire)');
    await p.evaluate(() => window.FF.step(42));
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await p.evaluate(() => window.FF.step(3));
    const s = await me(p);
    c.ok(s.proj.some((x) => x.mi === 1), 'letting go fires it');
    c.ok(s.perfT > 0, 'a release that would be late on Classic is still a Perfect Charge on Easy Fun');
    const fits = await p.evaluate(() => { const g = window.FF.game; return g.R.draws < 200; });
    c.ok(fits, 'draw calls stay low on the phone-sized view');
    await p.evaluate(() => { window.FF.quitGame(); window.FF.ui.main(); window.FF.openWeaponEditor(); });
    // editor: start from each new weapon; the new fields are editable and the preview builds
    for (const wi of [RED, ARC]) {
      const r = await p.evaluate((d) => {
        const ed = window.FF.wepEd;
        ed.load(JSON.parse(JSON.stringify(d)));
        window.FF.step(3);
        const keys = [...document.querySelectorAll('[data-k]')].map((e) => e.getAttribute('data-k'));
        return { body: ed.w.body, name: ed.w.name, mesh: !!ed.mesh && ed.mesh.n > 300, keys };
      }, WEAPONS[wi]);
      c.ok(r.mesh && r.body === WEAPONS[wi].body, `${r.name}: loads in the editor with its own 3D shape`);
      c.ok(['chg', 'chain', 'pc'].every((k) => r.keys.some((x) => x.endsWith(k))) && r.keys.some((x) => x.endsWith('heat')), `${r.name}: charge, chain, perfect-charge and heat controls are present`);
    }
    // make a brand-new weapon that reuses the behaviours and check it survives the share code
    const made = await p.evaluate(() => {
      const ed = window.FF.wepEd;
      ed.load({ name: 'Storm Pistol', hue: 200, body: 0, size: 1, parts: 0, mag: 12, res: 60, reload: 1, heat: 8, cool: 30, modes: [{ k: 0, dmg: 22, rate: 3, chain: 2 }, { k: 1, dmg: 40, rate: 1, spd: 10, rad: 3, chg: 1, pc: 1, flags: 4, cost: 3 }] });
      ed.save();
      const w = window.FF.set.weapons[window.FF.set.weapons.length - 1];
      return { chain: w.modes[0].chain, pc: w.modes[1].pc, chg: w.modes[1].chg, pull: w.modes[1].flags & 4, heat: w.heat };
    });
    c.eq(made, { chain: 2, pc: 1, chg: 1, pull: 4, heat: 8 }, 'a custom weapon can combine chain lightning, a pulling charged shot with perfect charge, and heat');
    c.eq(p.errors, [], 'no page errors');
    results.push(c.done());
    await ctx.close();
  }
} catch (e) {
  console.error('run aborted:', e);
  results.push({ name: 'run', pass: 0, fail: [String(e.stack || e)] });
} finally {
  srv.stop();
  await browser.close();
}
const failed = results.reduce((n, r) => n + r.fail.length, 0), passed = results.reduce((n, r) => n + r.pass, 0);
console.log(`\nE2E weapons: ${passed} checks passed, ${failed} failed, ${results.length} scenarios`);
for (const r of results) for (const f of r.fail) console.log(`  FAILED [${r.name}] ${f}`);
process.exit(failed ? 1 : 0);
