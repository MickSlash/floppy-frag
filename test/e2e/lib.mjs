// Shared helpers for the end-to-end tests: real server process + real browser (Microsoft Edge via playwright-core).
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const out = join(root, 'test', 'e2e', 'out');
mkdirSync(out, { recursive: true });

/** Start dist/server.js on a port; resolves once it answers /health. */
export async function startServer(port, extra = []) {
  const proc = spawn(process.execPath, [join(root, 'dist', 'server.js'), '--port', String(port), '--max-per-ip', '64', '--dev', ...extra], { cwd: root, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/health`); if (r.ok) return { proc, port, url: `http://127.0.0.1:${port}/`, stop: () => proc.kill() }; } catch (e) { /* not up yet */ }
    await sleep(100);
  }
  proc.kill();
  throw new Error('server did not start');
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Headless Edge with software WebGL (no GPU needed). headed=true uses the real GPU (performance runs). */
export async function launch(headed = false) {
  return noPointerLock(await chromium.launch({
    channel: 'msedge', headless: !headed,
    args: headed ? ['--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
  }));
}

/**
 * IMPORTANT: Edge's headless mode on Windows still owns hidden native windows, so a page that takes
 * pointer lock can grab the REAL mouse cursor of the person using the PC. The game requests pointer
 * lock when a match starts, therefore every test context removes that API up front (the game then
 * uses its no-lock fallback, exactly as on browsers without pointer lock such as iPhone Safari).
 */
export function noPointerLock(browser) {
  const make = browser.newContext.bind(browser);
  browser.newContext = async (o) => {
    const ctx = await make(o);
    await ctx.addInitScript(() => { Element.prototype.requestPointerLock = undefined; document.exitPointerLock = () => {}; });
    return ctx;
  };
  return browser;
}

const SETTINGS = { preset: 1, name: 'E2E', tut: true, lang: 'en' };
/** Open the game with saved settings (so the first-run screen is skipped). Page errors are collected in page.errors. */
export async function open(ctx, url, settings = {}) {
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(String(e.message || e)));
  page.on('console', (m) => { if (m.type() === 'error') page.errors.push('console: ' + m.text()); });
  await page.addInitScript((s) => { if (!localStorage.getItem('floppyfrag1')) localStorage.setItem('floppyfrag1', JSON.stringify(s)); }, { ...SETTINGS, ...settings });
  await page.goto(url);
  await page.waitForFunction(() => window.FF && window.FF.ui && window.FF.ui.screen === 'main');
  await page.evaluate(() => { window.FF.noAutoPause = true; window.FF.manual = true; });
  return page;
}

/**
 * Run the game loop in real time for `ms` on several pages at once (headless tabs throttle
 * requestAnimationFrame, so the tests drive frames themselves through the FF.step hook).
 */
export async function pump(pages, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await Promise.all(pages.map((p) => p.evaluate(() => window.FF.step(2)).catch(() => {})));
    await sleep(33);
  }
}

/** Tiny assertion collector so one failure does not hide the others. */
export function checker(name) {
  const c = { name, pass: 0, fail: [] };
  c.ok = (cond, msg) => { if (cond) { c.pass++; console.log('  ✔ ' + msg); } else { c.fail.push(msg); console.log('  ✘ ' + msg); } return !!cond; };
  c.eq = (a, b, msg) => c.ok(JSON.stringify(a) === JSON.stringify(b), `${msg}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`}`);
  c.done = () => { console.log(`${c.fail.length ? 'FAIL' : 'PASS'} ${name}: ${c.pass} passed, ${c.fail.length} failed`); return c; };
  return c;
}
