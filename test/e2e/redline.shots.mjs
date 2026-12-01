// Pictures and a short clip of the R-144 Redline (docs/img/redline-*.png, redline.gif).
//   node test/e2e/redline.shots.mjs
import { mkdirSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { startServer, launch, open, root } from './lib.mjs';
import { WEAPONS, WI, weaponCode } from '../../src/shared/weapons.js';

const img = join(root, 'docs', 'img'), tmp = join(root, 'test', 'e2e', 'out', 'redline');
mkdirSync(img, { recursive: true });
rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
const browser = await launch(), srv = await startServer(8145);
const snap = (p, name, clip) => p.screenshot({ path: join(img, name), timeout: 30000, animations: 'disabled', clip }).then(() => console.log('wrote docs/img/' + name), (e) => console.log('FAILED ' + name + ': ' + e.message.split('\n')[0]));
const code = weaponCode(WEAPONS[WI.REDLINE]);
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const p = await open(ctx, srv.url, { name: 'You', lang: 'en', gfx: 2 });
  // model views in the Weapon Editor preview: both sides, front quarter, top
  await p.evaluate((c) => { const FF = window.FF; FF.openWeaponEditor(); FF.wepEd.useCode(c); }, code);
  for (const [name, yaw, pitch] of [['redline-side.png', Math.PI / 2, 0], ['redline-side-b.png', -Math.PI / 2, 0], ['redline-quarter.png', 2.3, -0.3], ['redline-front.png', Math.PI, -0.1], ['redline-top.png', Math.PI / 2, -1.45]]) {
    await p.evaluate(([y, pi]) => { const e = window.FF.wepEd; e.yaw = y; e.pitch = pi; e.time = 0; window.FF.step(1); e.yaw = y; e.pitch = pi; window.FF.step(1); }, [yaw, pitch]);
    await snap(p, name, { x: 0, y: 60, width: 860, height: 620 });
  }
  await p.evaluate(() => { const FF = window.FF; FF.wepEd.close(); FF.editor = null; FF.ui.main(); });

  // in the hands: idle, firing, charging, overheated, recharging
  const start = (cfg) => p.evaluate((cfg) => { const FF = window.FF; FF.startRange(null, null); FF.game.holdW = 12; FF.step(90); void cfg; }, cfg);
  await start();
  const look = () => p.evaluate(() => { const g = window.FF.game; g.yaw = Math.PI / 2 + 0.25; g.pitch = -0.04; window.FF.step(2); });
  await look();
  await snap(p, 'redline-fp-idle.png');
  await p.evaluate(() => { window.FF.input.mb = 1; window.FF.step(22); });
  await snap(p, 'redline-fp-fire.png');
  await p.evaluate(() => { window.FF.step(150); });
  await snap(p, 'redline-fp-overheat.png');
  await p.evaluate(() => { window.FF.input.mb = 0; window.FF.step(200); window.FF.input.mb = 4; window.FF.step(62); });
  await snap(p, 'redline-fp-charge.png');
  await p.evaluate(() => { window.FF.input.mb = 0; window.FF.step(14); });
  await snap(p, 'redline-fp-release.png');
  await p.evaluate(() => { window.FF.step(60); window.FF.input.keys.add('KeyR'); window.FF.step(40); window.FF.input.keys.delete('KeyR'); });
  await snap(p, 'redline-fp-recharge.png');
  await p.evaluate(() => { window.FF.step(120); window.FF.game.inspectT = 2.4; window.FF.step(70); });
  await snap(p, 'redline-fp-inspect.png');

  // third person: a match where everybody carries the Redline; look at the nearest robot
  await p.evaluate((c) => {
    const FF = window.FF;
    FF.startLocal({ ...FF.ui.localCfg({ map: 0, mode: 0, mods: 0, bots: 5, skill: 0, adaptive: false, time: 5 }), training: 1, weapons: [c] });
  }, WEAPONS[WI.REDLINE]);
  await p.evaluate(() => {
    const FF = window.FF, g = FF.game;
    FF.app = 0;
    for (let i = 0; i < 900; i++) {
      FF.step(1);
      let best = null, bd = 1e9;
      for (const e of g.ents.values()) if (e.id !== g.myId && e.flags & 1) { const d = Math.hypot(e.x - g.me.x, e.z - g.me.z); if (d < bd) { bd = d; best = e; } }
      if (best) { g.yaw = Math.atan2(best.z - g.me.z, best.x - g.me.x); g.pitch = Math.atan2(best.y + 1 - (g.me.y + 1.6), bd); FF.input.keys[bd > 4 ? 'add' : 'delete']('KeyW'); if (bd < 4.5 && i > 200 && best.vis) break; }
    }
    FF.input.keys.clear(); FF.hideWeapon = true; FF.step(2);
  });
  await snap(p, 'redline-third-person.png');
  await p.evaluate(() => { window.FF.hideWeapon = false; });

  // clip: fire -> overheat -> cool -> charge -> release -> recharge
  const g = await ctx.newPage();
  await g.setViewportSize({ width: 640, height: 360 });
  await g.addInitScript(() => localStorage.setItem('floppyfrag1', JSON.stringify({ preset: 1, name: 'You', tut: true, lang: 'en', gfx: 2 })));
  await g.goto(srv.url);
  await g.waitForFunction(() => window.FF && window.FF.ui && window.FF.ui.screen === 'main');
  await g.evaluate(() => { const FF = window.FF; FF.noAutoPause = true; FF.manual = true; FF.startRange(null, null); FF.game.holdW = 12; FF.step(90); FF.game.yaw = Math.PI / 2 + 0.25; FF.game.pitch = -0.04; });
  let n = 0;
  // [frames, mouse buttons, key]
  const script = [[10, 0], [75, 1], [45, 0], [35, 4], [25, 0], [8, 0, 'KeyR'], [40, 0], [20, 1]];
  for (const [frames, mb, key] of script) {
    for (let f = 0; f < frames; f++) {
      await g.evaluate(([mb, key]) => { const FF = window.FF; FF.input.mb = mb; if (key) FF.input.keys.add(key); else FF.input.keys.clear(); FF.game.yaw = Math.PI / 2 + 0.25; FF.step(3); }, [mb, key]);
      try { await g.screenshot({ path: join(tmp, `f${String(n).padStart(3, '0')}.png`), timeout: 20000, animations: 'disabled' }); n++; } catch (e) { /* busy: skip this frame */ }
    }
  }
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '20', '-i', join(tmp, 'f%03d.png'), '-vf', 'split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=bayer:bayer_scale=4', join(img, 'redline.gif')]);
  console.log(r.status === 0 && existsSync(join(img, 'redline.gif')) ? `wrote docs/img/redline.gif (${n} frames)` : 'FAILED redline.gif ' + String(r.stderr));
} finally {
  srv.stop();
  await browser.close();
}
