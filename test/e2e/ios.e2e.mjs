// The iPad-app build (dist/app.html) in a browser stripped of what iOS 12 WebKit lacks: no WebGL 2,
// no pointer events, no Array.at / replaceChildren / Blob.text. This is an EMULATION in headless Edge:
// it checks the compatibility layer, not a real iPad and not the real Safari 12 engine.
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { launch, open, checker, root } from './lib.mjs';

const c = checker('iOS 12 build (emulated in Edge)');
const src = readFileSync(join(root, 'dist', 'app.html'), 'utf8');
c.ok(!/[\w\])]\?\.[A-Za-z_$([]|\?\?/.test(src.replace('a?.b??0', '')), 'no optional chaining or ?? left in the script');
const browser = await launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  await ctx.addInitScript(() => {
    const g = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (t, o) { return t === 'webgl2' ? null : g.call(this, t, o); };
    delete window.PointerEvent;
    for (const n of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) window.addEventListener(n, (e) => { if (e.isTrusted) e.stopImmediatePropagation(); }, true);
    for (const C of [Array, String, Uint8Array, Float32Array]) delete C.prototype.at;
    for (const C of [Element, Document, DocumentFragment]) delete C.prototype.replaceChildren;
    delete Blob.prototype.text;
  });
  const p = await open(ctx, pathToFileURL(join(root, 'dist', 'app.html')).href, { name: 'iPad', preset: 0 });
  c.ok(true, 'boots to the main menu from a file URL');
  c.eq(await p.evaluate(() => [typeof [].at, typeof document.body.replaceChildren, typeof new Blob([]).text, typeof document.body.setPointerCapture]), ['function', 'function', 'function', 'function'], 'missing functions are filled in');
  c.eq(await p.evaluate(() => window.FF.net.url()), 'wss://floppy-frag-eu.onrender.com', 'the public server is the default address');
  c.ok(await p.evaluate(() => window.FF.input.isTouch), 'touch controls are on');
  const g = await p.evaluate(() => { const FF = window.FF; FF.startLocal(FF.ui.localCfg({ map: 0, mode: 0, mods: 0, bots: 5, skill: 1, adaptive: true, time: 5 })); FF.step(180); return { v: FF.R.version, active: FF.game.active, draws: FF.R.draws }; });
  c.ok(g.v === 1 && g.active && g.draws > 10, `a match renders on WebGL 1 (${g.draws} draw calls)`);
  // touch → synthetic pointer events: drag on the weapon preview turns the model
  await p.evaluate(() => { window.FF.game.active = false; window.FF.openWeaponEditor(); });
  await p.waitForSelector('.we-view');
  const box = await p.locator('.we-view').boundingBox(), cdp = await ctx.newCDPSession(p);
  const x = box.x + box.width / 2, y = box.y + box.height / 2, yaw0 = await p.evaluate(() => window.FF.wepEd.yaw);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
  for (let i = 1; i <= 4; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + i * 30, y: y + 5, id: 1 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  c.ok(Math.abs(await p.evaluate(() => window.FF.wepEd.yaw) - yaw0) > 0.5, 'a finger drag reaches the editor through the rebuilt pointer events');
  c.ok(await p.evaluate(() => window.FF.wepEd.drag === null), 'lifting the finger ends the drag');
  c.eq(p.errors, [], 'no page errors');
} catch (e) { c.ok(false, String(e.stack || e)); } finally { await browser.close(); }
process.exit(c.done().fail.length ? 1 : 0);
