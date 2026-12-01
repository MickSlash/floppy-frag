// Client frame-rate measurement with a REAL window and the REAL GPU of this machine.
// It opens a visible Edge window for about a minute: do not use the PC meanwhile (a background or
// covered window is throttled by the browser and would give wrong numbers). The mouse is never locked.
//   node test/e2e/perf.mjs            desktop numbers
//   node test/e2e/perf.mjs --slow     additionally with 4x CPU throttling (a rough stand-in for a phone CPU;
//                                     this is an EMULATION and says nothing about a phone's GPU)
import { startServer, launch, open, sleep } from './lib.mjs';
import { MAP_NAMES } from '../../src/shared/maps.js';

const slow = process.argv.includes('--slow');
const browser = await launch(true), srv = await startServer(8144);
const rows = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const p = await open(ctx, srv.url, { name: 'Perf', gfx: 2, dynRes: false });
  await p.evaluate(() => { window.FF.manual = false; });       // real requestAnimationFrame loop
  const cdp = await ctx.newCDPSession(p);
  for (const rate of slow ? [1, 4] : [1]) {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate });
    for (let m = 0; m < 6; m++) {
      await p.evaluate((map) => { const FF = window.FF; FF.startLocal(FF.ui.localCfg({ map, mode: 0, mods: 0, bots: 7, skill: 2, adaptive: false, time: 5 })); FF.input.keys.add('KeyW'); }, m);
      await sleep(1500);
      const r = await p.evaluate(() => new Promise((res) => {
        const t = [], g = window.FF.game;
        let last = performance.now(), draws = 0, tris = 0;
        const f = (now) => {
          t.push(now - last); last = now; g.yaw += 0.01; draws = Math.max(draws, window.FF.R.draws); tris = Math.max(tris, window.FF.R.tris);
          if (t.length < 600) requestAnimationFrame(f);
          else { t.shift(); t.sort((a, b) => a - b); res({ avg: 1000 / (t.reduce((a, b) => a + b, 0) / t.length), low: 1000 / t[Math.floor(t.length * 0.99)], draws, tris, res: window.FF.R.canvas.width + 'x' + window.FF.R.canvas.height, gl: window.FF.R.version }); }
        };
        requestAnimationFrame(f);
      }));
      rows.push([rate, MAP_NAMES[m], r]);
    }
  }
  const info = await p.evaluate(() => { const gl = window.FF.R.gl, e = gl.getExtension('WEBGL_debug_renderer_info'); return (e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown GPU') + ' · ' + navigator.userAgent.replace(/^.*(Edg\/[\d.]+).*$/, '$1') + ' · refresh-limited by the display'; });
  console.log(info + '\n');
  console.log('| CPU throttle | Map (8 players) | avg fps | 1% low fps | draw calls | triangles | render size |');
  console.log('|---|---|---:|---:|---:|---:|---|');
  for (const [rate, name, r] of rows) console.log(`| ${rate === 1 ? 'none' : rate + 'x (emulated)'} | ${name} | ${r.avg.toFixed(0)} | ${r.low.toFixed(0)} | ${r.draws} | ${Math.round(r.tris)} | ${r.res} (WebGL ${r.gl}) |`);
} finally {
  srv.stop();
  await browser.close();
}
