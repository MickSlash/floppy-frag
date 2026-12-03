// Pictures and short clips of the SPIKE-X and the Data Bomb (docs/img/spikex-*.png, databomb-*.png, *.gif).
//   node test/e2e/newwep.shots.mjs [spikex|databomb]
import { mkdirSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { startServer, launch, open, pump, root } from './lib.mjs';
import { T, M } from '../../src/shared/defs.js';
import { sanitizeMap, mapCode } from '../../src/shared/maps.js';
import { WEAPONS, WI } from '../../src/shared/weapons.js';

const which = process.argv[2] ? [process.argv[2]] : ['spikex', 'databomb'];
const img = join(root, 'docs', 'img');
const browser = await launch(), srv = await startServer(8146);
const snap = (p, name, clip) => p.screenshot({ path: join(img, name), timeout: 30000, animations: 'disabled', clip }).then(() => console.log('wrote docs/img/' + name), (e) => console.log('FAILED ' + name + ': ' + e.message.split('\n')[0]));
const gif = (dir, name, n) => {
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '20', '-i', join(dir, 'f%03d.png'), '-vf', 'split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=bayer:bayer_scale=4', join(img, name)]);
  console.log(r.status === 0 && existsSync(join(img, name)) ? `wrote docs/img/${name} (${n} frames)` : `FAILED ${name} ${r.stderr}`);
};
const lineUp = (p, far = 8) => p.evaluate((far) => {
  const FF = window.FF, g = FF.game, sim = g.room.sim, mine = sim.byId(g.myId);
  const bots = sim.players.filter((q) => q !== mine);
  mine.x = 0; mine.z = -16; mine.y = 0.02; mine.vx = mine.vz = 0;
  bots.forEach((q, i) => { q.x = i < 3 ? -2.5 + i * 2.5 : 11; q.z = i < 3 ? -16 + far + (i % 2) : 16; q.y = 0.02; q.vx = q.vz = 0; q.hkT = 0; if (!q.alive) return; q.bot.path = null; q.bot.goalT = 99; });
  g.yaw = Math.PI / 2; g.pitch = -0.03;
}, far);
try {
  for (const id of which) {
    const wi = id === 'spikex' ? WI.SPIKEX : WI.BOMB, def = WEAPONS[wi];
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const p = await open(ctx, srv.url, { name: 'You', lang: 'en', gfx: 2 });
    await p.evaluate((d) => { const FF = window.FF; FF.openWeaponEditor(); FF.wepEd.load(d); }, def);
    for (const [name, yaw, pitch] of [['side', Math.PI / 2, 0], ['side-b', -Math.PI / 2, 0], ['quarter', 2.3, -0.3], ['front', Math.PI, -0.1], ['top', Math.PI / 2, -1.45]]) {
      await p.evaluate(([y, pi]) => { const e = window.FF.wepEd; for (let i = 0; i < 2; i++) { e.yaw = y; e.pitch = pi; window.FF.step(1); } e.yaw = y; e.pitch = pi; }, [yaw, pitch]);
      await snap(p, `${id}-${name}.png`, { x: 0, y: 60, width: 860, height: 620 });
    }
    await p.evaluate(() => { const FF = window.FF; FF.wepEd.close(); FF.editor = null; FF.ui.main(); });
    await p.evaluate((w) => { const FF = window.FF; FF.startRange(null, null); FF.game.holdW = w; FF.step(120); }, wi);
    await lineUp(p);
    await p.evaluate(() => window.FF.step(4));
    await snap(p, `${id}-fp-idle.png`);
    if (id === 'spikex') {
      await lineUp(p, 22);
      await p.evaluate(() => { window.FF.input.mb = 1; window.FF.step(8); window.FF.input.mb = 0; });
      await snap(p, 'spikex-fp-launch.png');
      await p.evaluate(() => window.FF.step(22));
      await snap(p, 'spikex-fp-hooked.png');
      await p.evaluate(() => window.FF.step(22));
      await snap(p, 'spikex-fp-pull.png');
      await p.evaluate(() => { const g = window.FF.game; for (let i = 0; i < 90 && g.teth.size; i++) window.FF.step(1); window.FF.step(5); });
      await snap(p, 'spikex-fp-combo.png');
      await p.evaluate(() => { window.FF.step(80); window.FF.input.mb = 4; window.FF.step(30); window.FF.input.mb = 0; window.FF.step(3); });
      await snap(p, 'spikex-fp-shower.png');
      await p.evaluate(() => window.FF.step(100));
      await snap(p, 'spikex-fp-reload.png');
      await p.evaluate(() => { window.FF.step(150); window.FF.game.inspectT = 2.4; window.FF.step(50); });
      await snap(p, 'spikex-fp-inspect.png');
    } else {
      await p.evaluate(() => { window.FF.input.mb = 1; window.FF.step(4); window.FF.input.mb = 0; window.FF.step(36); });
      await snap(p, 'databomb-fp-thrown.png');
      await p.evaluate(() => { const g = window.FF.game; for (let i = 0; i < 200 && g.proj.size; i++) window.FF.step(1); window.FF.step(6); });
      await snap(p, 'databomb-fp-explosion.png');
      await p.evaluate(() => { window.FF.step(60); window.FF.input.mb = 4; window.FF.step(3); window.FF.input.mb = 0; window.FF.step(8); });
      await snap(p, 'databomb-fp-switch.png');
      await p.evaluate(() => { window.FF.step(30); window.FF.input.mb = 1; window.FF.step(4); window.FF.input.mb = 0; const g = window.FF.game; for (let i = 0; i < 200 && !g.fields.length; i++) window.FF.step(1); window.FF.step(50); });
      await snap(p, 'databomb-fp-corruption.png');
      await p.evaluate(() => { window.FF.input.mb = 4; window.FF.step(3); window.FF.input.mb = 0; window.FF.step(70); window.FF.input.mb = 1; window.FF.step(4); window.FF.input.mb = 0; const g = window.FF.game; for (let i = 0; i < 200 && !(g.errT > 0); i++) window.FF.step(1); window.FF.step(10); });
      await snap(p, 'databomb-fp-error404.png');
    }
    console.log(id, 'page errors:', JSON.stringify(p.errors));
    await ctx.close();

    // clip against the range bots: the whole sequence
    const tmp = join(root, 'test', 'e2e', 'out', id);
    rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
    const cg = await browser.newContext({ viewport: { width: 640, height: 360 } });
    const g = await open(cg, srv.url, { name: 'You', lang: 'en', gfx: 2 });
    await g.evaluate((w) => { const FF = window.FF; FF.startRange(null, null); FF.game.holdW = w; FF.step(120); }, wi);
    await lineUp(g, id === 'spikex' ? 20 : 9);
    let n = 0;
    // [frames (3 ticks each), mouse buttons, key, line the bots up again afterwards]
    const script = id === 'spikex' ? [[6, 0], [2, 1], [44, 0, null, 1], [2, 1], [44, 0, null, 1], [24, 4], [60, 0, null, 1], [45, 0, 'I']]
      : [[8, 0], [2, 1], [56, 0, null, 1], [2, 4], [14, 0], [2, 1], [40, 0], [2, 4], [8, 0], [2, 1], [60, 0]];
    for (const [frames, mb, key, again] of script) {
      for (let f = 0; f < frames; f++) {
        await g.evaluate(([mb, key]) => { const FF = window.FF; FF.input.mb = mb; if (key === 'I' && !(FF.game.inspectT > 0) && !FF.game.__ins) { FF.game.__ins = 1; FF.game.inspectT = 2.4; } FF.game.yaw = Math.PI / 2; FF.game.pitch = -0.03; FF.step(3); }, [mb, key]);
        try { await g.screenshot({ path: join(tmp, `f${String(n).padStart(3, '0')}.png`), timeout: 20000, animations: 'disabled' }); n++; } catch (e) { /* busy: skip this frame */ }
      }
      if (again) await lineUp(g, id === 'spikex' ? 20 : 9);
    }
    gif(tmp, `${id}.gif`, n);
    console.log(id, 'clip page errors:', JSON.stringify(g.errors));
    await cg.close();
  }

  // clip from a second client on the real server: Bob's view of being hooked and reeled in by Alice
  if (which.includes('spikex')) {
    const ctxA = await browser.newContext({ viewport: { width: 640, height: 360 } }), ctxB = await browser.newContext({ viewport: { width: 640, height: 360 } });
    const A = await open(ctxA, srv.url, { name: 'Alice', gfx: 2 }), B = await open(ctxB, srv.url, { name: 'Bob', gfx: 2 });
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
      [SPAWN, -9, 0, -0.5, 1, 1, 1, 0, 0, 0], [SPAWN, 8, 0, -0.5, 1, 1, 1, 0, 0, 0], [SPAWN, -0.5, 0, 8, 1, 1, 1, 0, 0, 0], [SPAWN, -0.5, 0, -9, 1, 1, 1, 0, 0, 0]] });
    await A.evaluate(([mc, mode]) => { window.FF.net.op('set', { mode, bots: 0, mapCode: mc }); window.FF.net.op('start', { force: true }); }, [mapCode(map), M.SAND]);
    for (let i = 0; i < 100; i++) { await pump([A, B], 150); if ((await Promise.all([A, B].map((p) => p.evaluate(() => window.FF.game.active && !window.FF.game.local)))).every(Boolean)) break; }
    await pump([A, B], 3600);
    const idA = await A.evaluate(() => window.FF.game.myId), idB = await B.evaluate(() => window.FF.game.myId);
    await A.evaluate((wi) => { window.FF.input.wsel = wi; }, WI.SPIKEX);
    await pump([A, B], 800);
    const face = (p, other) => p.evaluate((id) => { const g = window.FF.game, e = g.ents.get(id); if (e) { g.yaw = Math.atan2(e.z - g.me.z, e.x - g.me.x); g.pitch = -0.02; } }, other);
    const tmp = join(root, 'test', 'e2e', 'out', 'spikex-online');
    rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
    let n = 0, seen = false;
    for (let f = 0; f < 150; f++) {
      await face(A, idB); await face(B, idA);
      await A.evaluate((fire) => { window.FF.input.mb = fire ? 1 : 0; }, f % 22 === 4 || f % 22 === 5);
      await pump([A, B], 50);
      try { await B.screenshot({ path: join(tmp, `f${String(n).padStart(3, '0')}.png`), timeout: 20000, animations: 'disabled' }); n++; } catch (e) { /* skip */ }
      if (await B.evaluate(() => window.FF.game.teth.size > 0)) seen = true;
      if (seen && f > 60 && !(await B.evaluate(() => window.FF.game.teth.size))) { if (f % 22 > 12) break; }
    }
    console.log('online clip: Bob saw the tether:', seen, 'errors:', JSON.stringify([...A.errors, ...B.errors]));
    gif(tmp, 'spikex-online.gif', n);
    await ctxA.close(); await ctxB.close();
  }
} finally { await browser.close(); srv.stop(); }
