// Produces the screenshots and the short gameplay GIF used in the documentation (docs/img).
// Headless Edge with software WebGL: the pictures are real frames of the real build.
//   node test/e2e/shots.mjs
import { mkdirSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { startServer, launch, open, root } from './lib.mjs';

const img = join(root, 'docs', 'img'), tmp = join(root, 'test', 'e2e', 'out', 'gif');
mkdirSync(img, { recursive: true });
rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
const browser = await launch(), srv = await startServer(8143);
const snap = (p, name) => p.screenshot({ path: join(img, name), timeout: 30000, animations: 'disabled' }).then(() => console.log('wrote docs/img/' + name), (e) => console.log('FAILED ' + name + ': ' + e.message.split('\n')[0]));
/** Start a local match and let it run; the camera follows the nearest visible enemy so there is something to see. */
const play = (p, cfg, frames, weapon) => p.evaluate(([cfg, frames, weapon]) => {
  const FF = window.FF, g = FF.game;
  FF.set.autofire = true; FF.set.assist = 2; FF.set.diag = false;
  FF.startLocal(FF.ui.localCfg(cfg));
  FF.input.keys.add('KeyW');
  for (let i = 0; i < frames; i++) {
    if (weapon != null && i === 200) FF.input.wsel = weapon;
    const e = g.target;
    if (e) { g.yaw = Math.atan2(e.z - g.me.z, e.x - g.me.x); g.pitch = Math.atan2(e.y + 1.1 - (g.me.y + 1.6), Math.hypot(e.x - g.me.x, e.z - g.me.z)); }
    else if (i % 3 === 0) g.yaw += 0.05;
    FF.step(1);
  }
}, [cfg, frames, weapon]);

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const p = await open(ctx, srv.url, { name: 'You', lang: 'en' });
  await snap(p, 'menu.png');
  const maps = ['floppy-arena', 'neon-factory', 'sky-islands', 'tiny-town', 'retro-lab', 'gravity-pit'];
  const weapons = [5, 8, 11, 3, 7, 6];
  for (let m = 0; m < 6; m++) {
    await play(p, { map: m, mode: 7, mods: 0, bots: 7, skill: 2, adaptive: false, time: 5 }, 520 + m * 37, weapons[m]);
    await snap(p, `map-${maps[m]}.png`);
  }
  await play(p, { map: 0, mode: 6, mods: 0, bots: 7, skill: 2, adaptive: false, time: 5 }, 700, null);
  await p.evaluate(() => { window.FF.input.showScores = true; window.FF.input.isTouch = true; window.FF.step(2); });
  await snap(p, 'scoreboard.png');
  await p.evaluate(() => { window.FF.input.isTouch = false; window.FF.input.showScores = false; window.FF.set.diag = true; window.FF.step(30); });
  await snap(p, 'diagnostics.png');
  await p.evaluate(() => { window.FF.set.diag = false; window.FF.quitGame(); window.FF.ui.main(); window.FF.ui.settings(); });
  await snap(p, 'settings.png');
  await p.evaluate(() => window.FF.ui.about());
  await snap(p, 'about.png');
  await p.evaluate(() => { window.FF.ui.main(); window.FF.openMapEditor(); window.FF.step(5); });
  await snap(p, 'map-editor.png');
  await p.evaluate(() => { const FF = window.FF; if (FF.editor && FF.editor.close) FF.editor.close(); FF.editor = null; FF.ui.main(); FF.openWeaponEditor(); FF.step(40); });
  await snap(p, 'weapon-editor.png');
  await p.evaluate(() => { const FF = window.FF; if (FF.editor && FF.editor.close) FF.editor.close(); FF.editor = null; FF.ui.main(); });
  // online lobby
  await p.getByRole('button', { name: 'Play with Friends', exact: true }).click();
  await p.getByRole('button', { name: 'Create private room', exact: true }).click();
  await p.waitForFunction(() => window.FF.ui.screen === 'lobby');
  await snap(p, 'lobby.png');
  await p.evaluate(() => { window.FF.net.op('leave'); window.FF.net.close(); window.FF.ui.main(); });

  // gameplay GIF: 5 seconds at 20 fps, 640x360
  const g = await ctx.newPage();
  await g.setViewportSize({ width: 640, height: 360 });
  await g.addInitScript(() => localStorage.setItem('floppyfrag1', JSON.stringify({ preset: 1, name: 'You', tut: true, lang: 'en', gfx: 2 })));
  await g.goto(srv.url);
  await g.waitForFunction(() => window.FF && window.FF.ui && window.FF.ui.screen === 'main');
  await g.evaluate(() => { window.FF.noAutoPause = true; window.FF.manual = true; });
  await play(g, { map: 0, mode: 7, mods: 0, bots: 8, skill: 2, adaptive: false, time: 5 }, 420, 5);
  let n = 0;
  for (let f = 0; f < 100; f++) {
    await g.evaluate(() => {
      const FF = window.FF, gm = FF.game, e = gm.target;
      for (let i = 0; i < 3; i++) {
        if (e) { gm.yaw += (Math.atan2(e.z - gm.me.z, e.x - gm.me.x) - gm.yaw) * 0.3; gm.pitch = Math.atan2(e.y + 1.1 - (gm.me.y + 1.6), Math.hypot(e.x - gm.me.x, e.z - gm.me.z)); } else gm.yaw += 0.03;
        FF.step(1);
      }
    });
    try { await g.screenshot({ path: join(tmp, `f${String(n).padStart(3, '0')}.png`), timeout: 20000, animations: 'disabled' }); n++; } catch (e) { /* skip a frame when the browser is busy */ }
  }
  if (n > 20) {
    const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '20', '-i', join(tmp, 'f%03d.png'), '-vf', 'split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=bayer:bayer_scale=4', join(img, 'gameplay.gif')]);
    console.log(r.status === 0 && existsSync(join(img, 'gameplay.gif')) ? `wrote docs/img/gameplay.gif (${n} frames)` : 'FAILED gameplay.gif: ' + String(r.stderr));
  } else console.log('FAILED gameplay.gif: too few frames captured');

  // phone-sized shot with touch controls
  const m = await browser.newContext({ viewport: { width: 812, height: 375 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const mp = await open(m, srv.url, { name: 'You', preset: 0, assist: 2, autofire: true, lang: 'en' });
  await play(mp, { map: 3, mode: 0, mods: 0, bots: 6, skill: 0, adaptive: true, time: 5 }, 420, null);
  await snap(mp, 'mobile.png');
} finally {
  srv.stop();
  await browser.close();
}
