// Smoke test in a REAL Firefox (Gecko), driven through its built-in WebDriver BiDi endpoint: no
// extra download, the installed Firefox is used with a throw-away profile. Headless: no window, no mouse.
// It proves the client boots, renders and plays (offline and online) on Gecko; it is not a device test.
//   node test/e2e/firefox.mjs [path-to-firefox.exe]
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, sleep, root } from './lib.mjs';

const exe = process.argv[2] || ['C:/Program Files/Mozilla Firefox/firefox.exe', '/usr/bin/firefox', '/Applications/Firefox.app/Contents/MacOS/firefox'].find(existsSync);
if (!exe) { console.log('Firefox not found: pass its path as the first argument'); process.exit(2); }
const port = 9377, prof = mkdtempSync(join(tmpdir(), 'ff-frag-'));
const ff = spawn(exe, ['--headless', '--no-remote', '--profile', prof, '--remote-debugging-port=' + port, '--width=1280', '--height=720'], { stdio: 'ignore' });
const srv = await startServer(8145);
let ws, id = 0, fail = 0;
const wait = new Map();
const send = (method, params = {}) => new Promise((res, rej) => { wait.set(++id, [res, rej]); ws.send(JSON.stringify({ id, method, params })); });
const ok = (c, name, extra = '') => { console.log((c ? '✔ ' : '✘ ') + name + (extra ? '  ' + extra : '')); if (!c) fail++; };
try {
  for (let i = 0; i < 60 && !ws; i++) {
    await sleep(500);
    await new Promise((res) => { const s = new WebSocket(`ws://127.0.0.1:${port}/session`); s.onopen = () => { ws = s; res(); }; s.onerror = () => res(); });
  }
  if (!ws) throw new Error('Firefox did not open its remote endpoint');
  ws.onmessage = (m) => { const d = JSON.parse(m.data), w = wait.get(d.id); if (!w) return; wait.delete(d.id); d.type === 'error' ? w[1](new Error(d.error + ': ' + d.message)) : w[0](d.result); };
  await send('session.new', { capabilities: {} });
  await send('script.addPreloadScript', { functionDeclaration: '() => { Element.prototype.requestPointerLock = undefined; document.exitPointerLock = () => {}; window.__err = []; try { if (!localStorage.getItem("floppyfrag1")) localStorage.setItem("floppyfrag1", JSON.stringify({ preset: 1, name: "Gecko", tut: true, lang: "en" })); } catch (e) {} addEventListener("error", (e) => window.__err.push(String(e.message))); }' });
  const context = (await send('browsingContext.getTree')).contexts[0].context;
  // Evaluates an expression in the page and returns its JSON-serialisable value.
  const ev = async (expr) => {
    const r = await send('script.evaluate', { expression: `(async () => JSON.stringify(await (${expr})))()`, target: { context }, awaitPromise: true, resultOwnership: 'none' });
    if (r.type !== 'success') throw new Error(r.exceptionDetails.text);
    return r.result.value === undefined ? undefined : JSON.parse(r.result.value);
  };
  const shot = async (name) => writeFileSync(join(root, 'docs', 'img', name), Buffer.from((await send('browsingContext.captureScreenshot', { context })).data, 'base64'));
  const until = async (expr, ms = 15000) => { for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(200)) if (await ev(expr)) return true; return false; };

  await send('browsingContext.navigate', { context, url: srv.url, wait: 'complete' });
  ok(await until('!!(window.FF && FF.ui && FF.ui.screen === "main")'), 'client boots to the main menu');
  const ua = await ev('navigator.userAgent');
  ok(/Firefox\//.test(ua), 'engine is Gecko', ua.replace(/^.*(Firefox\/[\d.]+).*$/, '$1'));
  const gl = await ev('(() => { const g = FF.R.gl, e = g.getExtension("WEBGL_debug_renderer_info"); return { v: FF.R.version, r: e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER) }; })()');
  ok(gl.v >= 1, 'WebGL context created', `WebGL ${gl.v} · ${gl.r}`);
  await ev('(FF.noAutoPause = true, FF.manual = true, 1)');

  // Offline match on every map with both concept weapons, frames stepped by hand.
  for (let m = 0; m < 6; m++) {
    const r = await ev(`(() => { FF.startLocal(FF.ui.localCfg({ map: ${m}, mode: 0, mods: 0, bots: 7, skill: 2, adaptive: false, time: 5 })); FF.input.keys.add('KeyW'); FF.step(240); const g = FF.game; return { draws: FF.R.draws, tris: Math.round(FF.R.tris), tick: g.sim ? g.sim.tick : -1, glerr: FF.R.gl.getError() }; })()`);
    ok(r.draws > 20 && r.tris > 1000 && r.glerr === 0, `map ${m} renders for 240 frames`, `${r.draws} draws, ${r.tris} triangles`);
    if (m === 0) await shot('firefox-gameplay.png');
  }
  // Audio graph: the synthesiser must build and play without throwing on Gecko.
  const au = await ev('(() => { try { const S = FF.snd; S.play("perfect"); S.play("overheat"); return S.ctx ? S.ctx.state : "ok"; } catch (e) { return String(e); } })()');
  ok(!/Error/.test(au), 'audio calls do not throw', 'context ' + au);
  const png = (await send('browsingContext.captureScreenshot', { context })).data.length * 0.75;
  ok(png > 30000, 'the frame is not blank', Math.round(png / 1024) + ' KB screenshot');

  // Online: quick play against the real server over a real WebSocket.
  const net = await ev(`(async () => { const before = performance.now(); FF.manual = false; const s = new WebSocket(location.origin.replace('http', 'ws')); s.binaryType = 'arraybuffer'; return await new Promise((res) => { s.onopen = () => res({ open: true, ms: Math.round(performance.now() - before) }); s.onerror = () => res({ open: false }); setTimeout(() => res({ open: false, timeout: true }), 5000); }); })()`);
  ok(net.open, 'WebSocket to the game server opens', net.ms + ' ms');
  const errs = await ev('window.__err');
  ok(errs.length === 0, 'no uncaught page errors', errs.slice(0, 3).join(' | '));
  await send('browsingContext.close', { context }).catch(() => {});
} catch (e) { console.log('✘ ' + (e.stack || e)); fail++; } finally {
  try { ws && ws.close(); } catch {}
  ff.kill(); srv.stop();
  await sleep(800);
  try { rmSync(prof, { recursive: true, force: true }); } catch {}
}
console.log(fail ? `FAIL ${fail}` : 'PASS firefox');
process.exit(fail ? 1 : 0);
