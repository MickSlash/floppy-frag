// Pictures and a short clip of the BLAST-BLAH (docs/img/blah-*.png, blah.gif). Headless Edge, software WebGL.
//   node test/e2e/blah.shots.mjs
import { mkdirSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { startServer, launch, open, root } from './lib.mjs';
import { WEAPONS, WI } from '../../src/shared/weapons.js';

const img = join(root, 'docs', 'img');
const browser = await launch(), srv = await startServer(8153);
const snap = (p, name, clip) => p.screenshot({ path: join(img, name), timeout: 30000, animations: 'disabled', clip }).then(() => console.log('wrote docs/img/' + name), (e) => console.log('FAILED ' + name + ': ' + e.message.split('\n')[0]));
const V = WI.BLAH, def = WEAPONS[V];
/** Player at one end of the range, three bots standing `far` metres in front, the others out of the way. */
const lineUp = (p, far = 9) => p.evaluate((far) => {
  const FF = window.FF, g = FF.game, sim = g.room.sim, mine = sim.byId(g.myId);
  const bots = sim.players.filter((q) => q !== mine);
  mine.x = 0; mine.z = -16; mine.y = 0.02; mine.vx = mine.vz = 0;
  bots.forEach((q, i) => { q.x = i < 3 ? -2.5 + i * 2.5 : 11; q.z = i < 3 ? -16 + far + (i % 2) : 16; q.y = 0.02; q.vx = q.vz = 0; if (!q.alive) return; q.bot.path = null; q.bot.goalT = 99; });
  g.yaw = Math.PI / 2; g.pitch = -0.03;
}, far);
/** One step of the player's "script": what to aim at and which buttons to hold, then `ticks` of simulation. */
const act = (p, what, mb, ticks = 3) => p.evaluate(([what, mb, ticks]) => {
  const FF = window.FF, g = FF.game;
  if (what === 'globe') {
    let best = null, bd = 1e9;
    for (const q of g.proj.values()) if (q.glb && !q.trig) { const d = Math.hypot(q.x - g.me.x, q.z - g.me.z); if (d < bd) { bd = d; best = q; } }
    if (best) { g.yaw = Math.atan2(best.z + best.vz * 0.05 - g.me.z, best.x + best.vx * 0.05 - g.me.x); g.pitch = Math.atan2(best.y + best.vy * 0.05 - (g.me.y + 1.6), bd); }
    else mb = 0;
  } else { g.yaw = Math.PI / 2; g.pitch = what === 'lob' ? -0.17 : -0.03; }
  FF.input.mb = mb; FF.step(ticks);
  return { globes: [...g.proj.values()].filter((q) => q.glb).length, trig: [...g.proj.values()].filter((q) => q.trig).length, chain: g.chainT > 0 ? g.chainN : 0, en: g.me.en, oc: g.me.oc, cd2: g.me.cd2 };
}, [what, mb, ticks]);
try {
  // ---- the model, from several sides (weapon editor preview)
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const p = await open(ctx, srv.url, { name: 'You', lang: 'en', gfx: 2 });
  await p.evaluate((d) => { const FF = window.FF; FF.openWeaponEditor(); FF.wepEd.load(d); }, def);
  for (const [name, yaw, pitch] of [['side', Math.PI / 2, 0], ['side-b', -Math.PI / 2, 0], ['quarter', 2.3, -0.3], ['front', Math.PI, -0.1], ['top', Math.PI / 2, -1.45]]) {
    await p.evaluate(([y, pi]) => { const e = window.FF.wepEd; for (let i = 0; i < 2; i++) { e.yaw = y; e.pitch = pi; window.FF.step(1); } e.yaw = y; e.pitch = pi; }, [yaw, pitch]);
    await snap(p, `blah-${name}.png`, { x: 0, y: 60, width: 860, height: 620 });
  }
  await p.evaluate(() => { const FF = window.FF; FF.wepEd.close(); FF.editor = null; FF.ui.main(); });

  // ---- first person on the range
  await p.evaluate((w) => { const FF = window.FF; FF.startRange(null, null); FF.game.holdW = w; FF.step(320); }, V);
  await lineUp(p);
  await p.evaluate(() => window.FF.step(4));
  await snap(p, 'blah-fp-idle.png');
  await snap(p, 'blah-karen.png', { x: 700, y: 380, width: 420, height: 340 });
  for (let i = 0; i < 5; i++) await act(p, 'bots', 1);
  await snap(p, 'blah-fp-burst.png');
  await act(p, 'bots', 0, 30);
  await act(p, 'lob', 4, 4);
  await snap(p, 'blah-fp-launch.png');
  let s = {};
  for (let i = 0; i < 90 && !(s.globes > 0); i++) s = await act(p, 'bots', 0, 2);
  s = await act(p, 'globe', 0, 10);
  console.log('globes:', JSON.stringify(s));
  await snap(p, 'blah-fp-globes.png');
  for (let i = 0; i < 60 && s.globes === 6; i++) s = await act(p, 'bots', 0, 2);            // the first Mini-Karen has just gone off
  await act(p, 'bots', 0, 4);
  await snap(p, 'blah-fp-pop.png');
  await act(p, 'bots', 0, 150); await lineUp(p);
  for (let i = 0; i < 300 && !(s.en >= 100); i++) { s = await act(p, 'bots', 1, 3); if (i % 20 === 19) await lineUp(p); }
  await act(p, 'bots', 0, 20);
  console.log('rage on the range:', JSON.stringify(s));
  await snap(p, 'blah-fp-rage.png');
  s = await act(p, 'bots', 4, 4); s = await act(p, 'bots', 0, 20);
  console.log('after the special button:', JSON.stringify(s));
  for (let i = 0; i < 8; i++) await act(p, 'bots', 1);
  await snap(p, 'blah-fp-meltdown.png');
  await act(p, 'bots', 0, 400);
  await p.evaluate(() => { const FF = window.FF, g = FF.game, me = g.room.sim.byId(g.myId); me.mag[me.wi] = 0; FF.input.mb = 1; FF.step(3); FF.input.mb = 0; g.relV = 0; FF.step(22); });
  await snap(p, 'blah-fp-reload.png');
  await p.evaluate(() => { window.FF.step(104); });
  await snap(p, 'blah-fp-reload2.png');
  await p.evaluate(() => { window.FF.step(150); window.FF.game.inspectT = 2.4; window.FF.step(70); });
  await snap(p, 'blah-fp-inspect.png');
  await p.evaluate(() => { const g = window.FF.game; window.FF.step(150); g.inspectT = 2.4; window.FF.step(2); g.chat.clear(); g.chat.say('star', null, 2); window.FF.step(60); });
  await snap(p, 'blah-fp-review.png');
  console.log('page errors:', JSON.stringify(p.errors));
  await ctx.close();

  // ---- third person: what another player sees (a bot holding it, close up)
  const c3 = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const q = await open(c3, srv.url, { name: 'You', lang: 'en', gfx: 2 });
  await q.evaluate((w) => {
    const FF = window.FF; FF.startRange(null, null); FF.step(300);
    const g = FF.game, sim = g.room.sim, mine = sim.byId(g.myId), b = sim.players.find((x) => x !== mine);
    mine.x = 0; mine.z = -16; mine.y = 0.02;
    for (const x of sim.players) if (x !== mine && x !== b) { x.x = 11; x.z = 16; }
    b.x = 0.4; b.z = -13.2; b.y = 0.02; b.vx = b.vz = 0; b.yaw = 2.6; b.own = 1 << w; b.wi = w; b.bot.path = null; b.bot.goalT = 99;
    g.yaw = Math.PI / 2; g.pitch = -0.12;
    for (let i = 0; i < 12; i++) { b.x = 0.4; b.z = -13.2; b.yaw = 2.6; b.own = 1 << w; b.wi = w; b.sw = 0; FF.step(1); }
    return [b.wi, b.own];
  }, V);
  await snap(q, 'blah-third-person.png', { x: 340, y: 60, width: 600, height: 560 });
  console.log('third person page errors:', JSON.stringify(q.errors));
  await c3.close();

  // ---- clip: both fire modes, a Chain Reaction, reaching Overcharge against the range bots
  const tmp = join(root, 'test', 'e2e', 'out', 'blah');
  rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
  const cg = await browser.newContext({ viewport: { width: 640, height: 360 } });
  const g = await open(cg, srv.url, { name: 'You', lang: 'en', gfx: 2 });
  await g.evaluate((w) => { const FF = window.FF; FF.startRange(null, null); FF.game.holdW = w; FF.step(120); }, V);
  await lineUp(g);
  let n = 0, st = {}, sawChain = 0, sawOc = 0;
  const frame = async (what, mb) => {
    st = await act(g, what, mb, 3);
    sawChain = Math.max(sawChain, st.chain); if (st.oc > 0) sawOc = 1;
    try { await g.screenshot({ path: join(tmp, `f${String(n).padStart(3, '0')}.png`), timeout: 20000, animations: 'disabled' }); n++; } catch (e) { /* busy: skip this frame */ }
  };
  for (let i = 0; i < 8; i++) await frame('bots', 0);                     // idle
  for (let i = 0; i < 16; i++) await frame('bots', 1);                    // Endless Complaints
  for (let i = 0; i < 3; i++) await frame('bots', 0);
  await frame('lob', 4); await frame('lob', 0);                           // Complaint Cluster
  for (let i = 0; i < 46; i++) await frame('bots', 0);                    // the Mini-Karens bounce and go off
  await g.evaluate(() => { const FF = window.FF, m = FF.game.room.sim.byId(FF.game.myId); m.mag[m.wi] = 0; });
  await frame('bots', 1);
  for (let i = 0; i < 54; i++) await frame('bots', 0);                    // reload
  await g.evaluate(() => { window.FF.game.inspectT = 2.4; });
  for (let i = 0; i < 42; i++) await frame('bots', 0);                    // inspect
  await lineUp(g);
  for (let i = 0; i < 90 && !(st.en >= 100); i++) { await frame('bots', 1); if (i % 20 === 19) await lineUp(g); }   // fill the Rage Meter
  for (let i = 0; i < 6; i++) await frame('bots', 0);
  await frame('bots', 4);                                                 // call the manager
  for (let i = 0; i < 40; i++) { await frame('bots', 1); if (i % 20 === 19) await lineUp(g); }   // Manager Meltdown
  for (let i = 0; i < 6; i++) await frame('bots', 0);
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '20', '-i', join(tmp, 'f%03d.png'), '-vf', 'split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer:bayer_scale=4', join(img, 'blah.gif')]);
  console.log(r.status === 0 && existsSync(join(img, 'blah.gif')) ? `wrote docs/img/blah.gif (${n} frames)` : `FAILED blah.gif ${r.stderr}`);
  console.log(`clip: ${(n / 20).toFixed(1)} s at 20 frames a second, Manager Meltdown reached: ${!!sawOc}, page errors: ${JSON.stringify(g.errors)}`);
  await cg.close();
} finally { await browser.close(); srv.stop(); }
