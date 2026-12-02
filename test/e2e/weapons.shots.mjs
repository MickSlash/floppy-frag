// Pictures and short clips of the two concept-art weapons (docs/img/redline-*.png, arcx-*.png, *.gif).
//   node test/e2e/weapons.shots.mjs            both
//   node test/e2e/weapons.shots.mjs arcx       one of: redline, arcx
import { mkdirSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { startServer, launch, open, root } from './lib.mjs';
import { WEAPONS, WI } from '../../src/shared/weapons.js';

const which = process.argv[2] ? [process.argv[2]] : ['redline', 'arcx'];
const img = join(root, 'docs', 'img');
mkdirSync(img, { recursive: true });
const browser = await launch(), srv = await startServer(8145);
const snap = (p, name, clip) => p.screenshot({ path: join(img, name), timeout: 30000, animations: 'disabled', clip }).then(() => console.log('wrote docs/img/' + name), (e) => console.log('FAILED ' + name + ': ' + e.message.split('\n')[0]));
/** Line three robots up in front of the player on the range (they are harmless there) and face them. */
const lineUp = (p) => p.evaluate(() => {
  const FF = window.FF, g = FF.game, sim = g.room.sim, mine = sim.byId(g.myId);
  const bots = sim.players.filter((q) => q !== mine);
  mine.x = 0; mine.z = -16; mine.y = 0.02; mine.vx = mine.vz = 0;
  bots.forEach((q, i) => { q.x = i < 3 ? -2.5 + i * 2.5 : 11; q.z = i < 3 ? -8 + (i % 2) : 16; q.y = 0.02; q.vx = q.vz = 0; if (!q.alive) return; q.bot.path = null; q.bot.goalT = 99; });
  g.yaw = Math.PI / 2; g.pitch = -0.03;
});
const gif = (dir, name, n) => {
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '20', '-i', join(dir, 'f%03d.png'), '-vf', 'split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=bayer:bayer_scale=4', join(img, name)]);
  console.log(r.status === 0 && existsSync(join(img, name)) ? `wrote docs/img/${name} (${n} frames)` : `FAILED ${name} ${r.stderr}`);
};

try {
  for (const id of which) {
    const wi = id === 'arcx' ? WI.ARCX : WI.REDLINE, def = WEAPONS[wi];
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const p = await open(ctx, srv.url, { name: 'You', lang: 'en', gfx: 2 });
    // model turnaround in the Weapon Editor preview
    await p.evaluate((d) => { const FF = window.FF; FF.openWeaponEditor(); FF.wepEd.load(d); }, def);
    for (const [name, yaw, pitch] of [['side', Math.PI / 2, 0], ['side-b', -Math.PI / 2, 0], ['quarter', 2.3, -0.3], ['front', Math.PI, -0.1], ['top', Math.PI / 2, -1.45]]) {
      await p.evaluate(([y, pi]) => { const e = window.FF.wepEd; for (let i = 0; i < 2; i++) { e.yaw = y; e.pitch = pi; window.FF.step(1); } e.yaw = y; e.pitch = pi; }, [yaw, pitch]);
      await snap(p, `${id}-${name}.png`, { x: 0, y: 60, width: 860, height: 620 });
    }
    await p.evaluate(() => { const FF = window.FF; FF.wepEd.close(); FF.editor = null; FF.ui.main(); });

    // first person on the range
    await p.evaluate((w) => { const FF = window.FF; FF.startRange(null, null); FF.game.holdW = w; FF.step(120); }, wi);
    await lineUp(p);
    await p.evaluate(() => window.FF.step(4));
    await snap(p, `${id}-fp-idle.png`);
    await p.evaluate(() => { window.FF.input.mb = 1; window.FF.step(14); });
    await lineUp(p);
    await p.evaluate(() => window.FF.step(6));
    await snap(p, `${id}-fp-fire.png`);
    if (id === 'redline') { await p.evaluate(() => window.FF.step(160)); await snap(p, 'redline-fp-overheat.png'); }
    await p.evaluate(() => { window.FF.input.mb = 0; window.FF.step(220); });
    await lineUp(p);
    await p.evaluate((n) => { window.FF.input.mb = 4; window.FF.step(n); }, Math.round(def.modes[1].chg * 60) + 4);
    await snap(p, `${id}-fp-charge.png`);
    await p.evaluate(() => { window.FF.input.mb = 0; window.FF.step(16); });
    await snap(p, `${id}-fp-release.png`);
    await p.evaluate(() => { window.FF.step(70); });
    await snap(p, `${id}-fp-burst.png`);
    await p.evaluate(() => { window.FF.step(60); window.FF.input.keys.add('KeyR'); window.FF.step(45); window.FF.input.keys.delete('KeyR'); });
    await snap(p, `${id}-fp-reload.png`);
    await p.evaluate(() => { window.FF.step(150); window.FF.game.inspectT = 2.4; window.FF.step(70); });
    await snap(p, `${id}-fp-inspect.png`);

    // third person: a match where everybody carries only this weapon; walk up to the nearest robot
    await p.evaluate((d) => { const FF = window.FF; FF.startLocal({ ...FF.ui.localCfg({ map: 0, mode: 0, mods: 0, bots: 5, skill: 0, adaptive: false, time: 5 }), training: 1, weapons: [d] }); }, def);
    await p.evaluate(() => {
      const FF = window.FF, g = FF.game;
      for (let i = 0; i < 1200; i++) {
        FF.step(1);
        let best = null, bd = 1e9;
        for (const e of g.ents.values()) if (e.id !== g.myId && e.flags & 1) { const d = Math.hypot(e.x - g.me.x, e.z - g.me.z); if (d < bd) { bd = d; best = e; } }
        if (best) { g.yaw = Math.atan2(best.z - g.me.z, best.x - g.me.x); g.pitch = Math.atan2(best.y + 1 - (g.me.y + 1.6), bd); FF.input.keys[bd > 3.4 ? 'add' : 'delete']('KeyW'); if (bd < 3.8 && i > 200 && best.vis) break; }
      }
      FF.input.keys.clear(); FF.hideWeapon = true; FF.step(2);
    });
    await snap(p, `${id}-third-person.png`);
    await ctx.close();

    // clip: both fire modes against a group
    const tmp = join(root, 'test', 'e2e', 'out', id);
    rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
    const cg = await browser.newContext({ viewport: { width: 640, height: 360 } });
    const g = await open(cg, srv.url, { name: 'You', lang: 'en', gfx: 2 });
    await g.evaluate((w) => { const FF = window.FF; FF.startRange(null, null); FF.game.holdW = w; FF.step(120); }, wi);
    await lineUp(g);
    let n = 0;
    const full = Math.ceil((Math.round(def.modes[1].chg * 60) + 4) / 3);
    // [frames (3 ticks each), mouse buttons, key]
    const script = id === 'redline' ? [[8, 0], [70, 1], [40, 0], [full, 4], [30, 0], [8, 0, 'KeyR'], [35, 0], [20, 1]]
      : [[8, 0], [50, 1], [20, 0], [full, 4], [60, 0], [8, 0, 'KeyR'], [40, 0], [30, 1]];
    for (const [frames, mb, key] of script) {
      for (let f = 0; f < frames; f++) {
        await g.evaluate(([mb, key]) => { const FF = window.FF; FF.input.mb = mb; if (key) FF.input.keys.add(key); else FF.input.keys.clear(); FF.game.yaw = Math.PI / 2; FF.game.pitch = -0.03; FF.step(3); }, [mb, key]);
        try { await g.screenshot({ path: join(tmp, `f${String(n).padStart(3, '0')}.png`), timeout: 20000, animations: 'disabled' }); n++; } catch (e) { /* busy: skip this frame */ }
      }
      if (mb === 0 && !key) await lineUp(g);
    }
    gif(tmp, `${id}.gif`, n);
    await cg.close();
  }
} finally {
  srv.stop();
  await browser.close();
}
