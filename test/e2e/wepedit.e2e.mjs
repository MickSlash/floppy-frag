// End-to-end test of the Weapon Editor: real server process, real browser (Edge, software WebGL), real UI events.
//   node tools/build.mjs --no-img && node test/e2e/wepedit.e2e.mjs
// Exits non-zero on any failed assertion; page errors and unexpected dialogs count as failures.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { WEAPONS, sanitizeWeapon, weaponCode, weaponFromCode } from '../../src/shared/weapons.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..'), out = join(root, 'test', 'e2e', 'out');
mkdirSync(out, { recursive: true });
const PORT = 8132, URL_ = `http://127.0.0.1:${PORT}/`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = JSON.stringify;

let pass = 0;
const fails = [];
const ok = (cond, msg) => { if (cond) { pass++; console.log('  ok   ' + msg); } else { fails.push(msg); console.log('  FAIL ' + msg); } return !!cond; };
const eq = (a, b, msg) => ok(J(a) === J(b), J(a) === J(b) ? msg : `${msg} (got ${J(a)}, want ${J(b)})`);
/** A definition is "valid" when sanitizing changes nothing and its share code round-trips exactly. */
const valid = (d) => J(sanitizeWeapon(d)) === J(d) && J(weaponFromCode(weaponCode(d))) === J(d);

const server = spawn(process.execPath, [join(root, 'dist', 'server.js'), '--port', String(PORT), '--dev'], { cwd: root, stdio: 'ignore' });
let browser;
const errors = [];

async function openPage(ctx) {
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + (e.message || e)));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.location().url)) errors.push('console: ' + m.text() + ' ' + m.location().url); });
  page.on('dialog', (d) => { errors.push('dialog: ' + d.message()); d.dismiss().catch(() => {}); });
  await page.goto(URL_);
  await page.evaluate(() => localStorage.setItem('floppyfrag1', JSON.stringify({ preset: 1, name: 'E2E', tut: true, lang: 'en' })));
  await page.reload();
  await page.waitForFunction(() => window.FF && window.FF.ui && window.FF.ui.screen === 'main');
  return page;
}

async function main() {
  for (let i = 0; ; i++) {
    try { if ((await fetch(URL_)).ok) break; } catch (e) { /* not up yet */ }
    if (i > 60) throw new Error('server did not start');
    await sleep(100);
  }
  browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  // never let a test page lock the real mouse cursor (see noPointerLock in lib.mjs)
  { const make = browser.newContext.bind(browser); browser.newContext = async (o) => { const c = await make(o); await c.addInitScript(() => { Element.prototype.requestPointerLock = undefined; document.exitPointerLock = () => {}; }); return c; }; }
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, acceptDownloads: true });
  let page = await openPage(ctx);

  // ---- small helpers bound to the current page
  const step = (n = 2) => page.evaluate((k) => window.FF.step(k), n);
  const def = () => page.evaluate(() => window.FF.wepEd.d);
  const ctl = (k) => page.locator(`.we [data-k="${k}"]`);
  const act = (a) => page.locator(`.we [data-a="${a}"]`);
  const has = (k) => ctl(k).count().then((n) => n > 0);
  const openSec = async (key) => { if (!(await page.evaluate((s) => document.querySelector(`.we details[data-s="${s}"]`).open, key))) await page.locator(`.we details[data-s="${key}"] > summary`).click(); };
  const slide = async (k, v) => { await ctl(k).fill(String(v)); await step(); };
  const mark = () => page.evaluate(() => { window.__m = window.FF.wepEd.mesh; });
  const rebuilt = () => page.evaluate(() => { const e = window.FF.wepEd; return !!e.mesh && e.mesh !== window.__m; });
  const toast = () => page.evaluate(() => { const e = document.querySelector('.toast'); return e.classList.contains('on') ? e.textContent : ''; });
  const upload = async (name, text) => { await ctl('file').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) }); await sleep(200); await step(); };

  console.log('open');
  await page.getByRole('button', { name: 'Weapon Editor' }).click();
  await step(3);
  ok(await page.evaluate(() => window.FF.editor === window.FF.wepEd && window.FF.ui.screen === 'wepedit'), 'opens from the main menu');
  ok(await page.locator('.we-panel').isVisible() && await page.locator('.we-view').isVisible(), 'panel and preview area are visible');
  ok(await page.evaluate(() => !!window.FF.wepEd.mesh && window.FF.wepEd.mesh.n > 0), 'preview mesh exists');
  ok(valid(await def()), 'initial weapon is valid');

  console.log('basic edits');
  await ctl('name').fill('Zapper');
  eq((await def()).name, 'Zapper', 'name edit updates the def');
  ok((await page.locator('.we-stats').textContent()).includes('Zapper'), 'stats readout shows the name');
  await mark(); await slide('hue', 300);
  eq((await def()).hue, 300, 'hue slider updates the def');
  ok(await rebuilt(), 'hue change rebuilds the preview mesh');
  ok(/300/.test(await page.locator('.we-hue .sw').evaluate((e) => e.style.background + getComputedStyle(e).backgroundColor)) || (await page.locator('.we-hue .sw').evaluate((e) => getComputedStyle(e).backgroundColor)) !== 'rgba(0, 0, 0, 0)', 'colour swatch is painted');
  await mark(); await ctl('body').locator('button').nth(5).click(); await step();
  eq((await def()).body, 5, 'shape picker updates the def');
  ok(await rebuilt(), 'shape change rebuilds the preview mesh');
  const parts0 = (await def()).parts;
  await mark(); await ctl('parts').locator('button').nth(11).click(); await step();
  eq((await def()).parts, parts0 ^ 2048, 'part chip toggles its bit');
  ok(await rebuilt(), 'part change rebuilds the preview mesh');
  eq(await ctl('parts').locator('button').count(), 12, 'twelve part chips');
  await mark(); await slide('size', 1.5);
  eq((await def()).size, 1.5, 'size slider updates the def');
  ok(await rebuilt(), 'size change rebuilds the preview mesh');
  await openSec('w_ammo');
  await slide('mag', 17); await slide('res', 123); await slide('reload', 2.5);
  const a = await def();
  eq([a.mag, a.res, a.reload], [17, 123, 2.5], 'clip / spare ammo / reload sliders');
  await mark(); await slide('m0.dmg', 33);
  eq((await def()).modes[0].dmg, 33, 'damage slider updates the def');
  ok(!(await rebuilt()), 'non-visual change keeps the same mesh');
  eq(await ctl('m0.dmg').evaluate((e) => e.closest('.we-n').querySelector('b').textContent), '33', 'numeric value shown next to the slider');
  // +/- buttons
  await ctl('m0.dmg').evaluate((e) => e.closest('.we-n').querySelectorAll('button')[1].click());
  eq((await def()).modes[0].dmg, 34, '+ button nudges by one step');
  // power budget is visible
  await slide('m0.rate', 25); await slide('m0.dmg', 250);
  const b = await def();
  ok(b.modes[0].dmg < 250 && b.modes[0].dmg * b.modes[0].n * b.modes[0].rate <= 421, `budget lowers damage (now ${b.modes[0].dmg})`);
  eq(await ctl('m0.dmg').evaluate((e) => e.closest('.we-n').querySelector('b').textContent), String(b.modes[0].dmg), 'slider label shows the sanitized damage');
  ok(await has('budget0'), 'budget notice is shown');
  await slide('m0.rate', 2); await slide('m0.dmg', 20);
  ok(!(await has('budget0')), 'budget notice disappears when within budget');
  // drag on the preview rotates it
  const yaw0 = await page.evaluate(() => window.FF.wepEd.yaw), box = await page.locator('.we-view').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 20, { steps: 4 }); await page.mouse.up();
  ok(Math.abs(await page.evaluate(() => window.FF.wepEd.yaw) - yaw0) > 0.5, 'dragging the preview rotates the weapon');
  ok(await page.evaluate(() => !document.pointerLockElement), 'drag does not grab the pointer');

  console.log('type switching');
  const kind = async (i, k) => { await ctl(`m${i}.k`).selectOption(String(k)); await step(); };
  const shown = async (i, list) => { const r = []; for (const f of list) if (await has(`m${i}.${f}`)) r.push(f); return r.join(); };
  const ALLF = ['dmg', 'rate', 'n', 'spread', 'spd', 'grav', 'bnc', 'life', 'rad', 'knock', 'self', 'cost', 'head', 'ps', 'psz', 'flags', 'fx', 'sw', 'sf0', 'auto'];
  await kind(0, 0);
  eq(await shown(0, ALLF), 'dmg,rate,n,spread,rad,knock,self,cost,head,fx,sw,sf0,auto', 'instant bullet: no speed/gravity/bounces/look');
  eq(await ctl('m0.knock').getAttribute('min'), '0', 'instant bullet cannot pull');
  ok(await page.evaluate(() => window.FF.wepEd.pmesh === null), 'no projectile preview for bullets');
  await kind(0, 1);
  eq(await shown(0, ALLF), 'dmg,rate,n,spread,spd,grav,bnc,life,rad,knock,self,cost,ps,psz,flags,fx,sw,sf0,auto', 'flying shot: full projectile controls');
  ok(await page.evaluate(() => !!window.FF.wepEd.pmesh), 'projectile preview mesh exists');
  eq(await ctl('m0.flags').locator('button').count(), 5, 'five behaviour toggles');
  await ctl('m0.flags').locator('button').nth(0).click(); await ctl('m0.flags').locator('button').nth(3).click();
  eq((await def()).modes[0].flags, 9, 'behaviour toggles combine (follows + proximity)');
  await page.evaluate(() => { window.__p = window.FF.wepEd.pmesh; });
  await ctl('m0.ps').locator('button').nth(3).click(); await step();
  ok(await page.evaluate(() => window.FF.wepEd.d.modes[0].ps === 3 && window.FF.wepEd.pmesh !== window.__p), 'projectile look change rebuilds its preview');
  await slide('m0.bnc', 7);
  await kind(0, 2);
  eq(await shown(0, ALLF), 'dmg,rate,n,spread,knock,self,cost,head,fx,sw,sf0,auto', 'beam: no explosion or projectile controls');
  eq([(await def()).modes[0].bnc, (await def()).modes[0].flags], [0, 0], 'hidden fields are neutralised on type change');
  await kind(0, 3);
  eq(await shown(0, ALLF), 'dmg,rate,spread,spd,knock,self,cost,fx,sw,sf0,auto', 'shove blast: reach + push only');
  eq(await ctl('m0.knock').getAttribute('min'), '-30', 'shove blast can pull');
  await kind(0, 0);

  console.log('secondary mode');
  await openSec('w_sec');
  await kind(1, -1);
  ok((await def()).modes[1] === null && !(await has('m1.dmg')), 'secondary: none');
  await kind(1, 4);
  ok((await def()).modes[1].k === 4 && !(await has('m1.dmg')), 'secondary: zoom (no other controls)');
  await kind(1, 1);
  ok((await def()).modes[1].k === 1 && await has('m1.dmg') && await has('m1.bnc'), 'secondary: full mode');
  await slide('m1.bnc', 3);
  eq((await def()).modes[1].bnc, 3, 'secondary slider edits the secondary mode');
  ok(valid(await def()), 'edited weapon is valid');
  await kind(1, -1);
  eq((await def()).modes[1], null, 'secondary back to none');

  console.log('recipes');
  await openSec('we_ideas');
  const rec = async (i) => { await openSec('we_ideas'); await act('rec' + i).click(); await step(); return def(); };
  let r = await rec(0), m = r.modes[0];
  ok(valid(r) && r.body === 3 && m.k === 1 && m.n >= 4 && m.ps === 1 && m.psz <= 0.4 && m.rad > 0, 'recipe: shotgun that fires small rockets');
  r = await rec(1); m = r.modes[0];
  ok(valid(r) && r.body === 0 && m.k === 1 && m.bnc === 10, 'recipe: pistol whose shots bounce ten times');
  r = await rec(2); m = r.modes[0];
  ok(valid(r) && r.body === 5 && m.k === 1 && m.self >= 20 && m.rad > 0, 'recipe: cannon that launches the shooter backwards');
  r = await rec(3); m = r.modes[0];
  ok(valid(r) && m.k === 3 && m.knock < 0 && r.modes[1] && (r.modes[1].flags & 4) === 4, 'recipe: weapon that pulls opponents in');
  r = await rec(4); m = r.modes[0];
  ok(valid(r) && m.k === 1 && m.ps === 3 && m.rate >= 8 && m.auto === 1, 'recipe: machine gun that shoots ducks');
  r = await rec(5); m = r.modes[0];
  ok(valid(r) && r.body === 4 && m.k === 1 && m.psz >= 3 && m.spd <= 6 && m.dmg >= 50, 'recipe: rifle firing giant, very slow projectiles');
  ok(!(await has('budget0')) && !(await has('budget1')), 'recipes fit the power budget untouched');

  console.log('random + templates');
  const codes = new Set();
  let allValid = true;
  for (let i = 0; i < 10; i++) { await act('random').click(); await step(); const d = await def(); allValid = allValid && valid(d); codes.add(weaponCode(d)); }
  ok(allValid, 'ten random weapons are all valid (sanitize + code round-trip)');
  eq(codes.size, 10, 'ten random weapons are all different');
  await ctl('base').selectOption('6'); await step();
  eq(await def(), WEAPONS[6], 'start-from picker loads a built-in');
  eq(await ctl('base').locator('option').count(), 15, 'the fourteen built-ins are offered');

  console.log('save / reload');
  await rec(4);
  await openSec('w_look'); await openSec('w_mine');
  await ctl('name').fill('Keeper'); await ctl('name').blur();
  await act('save').click(); await step();
  const saved = await def();
  eq(await page.evaluate(() => window.FF.set.weapons), [saved], 'save stores the sanitized def');
  eq(await toast(), 'Saved on this device', 'save shows a toast');
  await page.reload();
  await page.waitForFunction(() => window.FF && window.FF.ui && window.FF.ui.screen === 'main');
  await page.getByRole('button', { name: 'Weapon Editor' }).click(); await step(3);
  eq(await page.evaluate(() => window.FF.set.weapons), [saved], 'saved weapon survives a page reload, identical');
  await openSec('w_mine');
  eq(await ctl('mine').locator('button').allTextContents(), ['Keeper'], 'saved weapon is listed');
  await ctl('mine').locator('button').first().click(); await step();
  ok(J(await def()) === J(saved) && await page.evaluate(() => window.FF.wepEd.slot === 0), 'selecting it loads it');
  await act('dup').click(); await step();
  eq(await page.evaluate(() => window.FF.set.weapons.map((d) => d.name)), ['Keeper', 'Keeper 2'], 'duplicate adds a copy');
  await act('del').click(); await step();
  eq(await page.evaluate(() => window.FF.set.weapons.map((d) => d.name)), ['Keeper'], 'delete removes the selected one');
  await act('new').click(); await step();
  ok(await page.evaluate(() => window.FF.wepEd.slot === -1 && window.FF.set.weapons.length === 1), 'new starts an unsaved weapon');

  console.log('share code');
  await rec(3);
  const orig = await def();
  await openSec('e_code');
  const code = await ctl('code').inputValue();
  eq(code, weaponCode(orig), 'share code matches weaponCode');
  await act('random').click(); await step();
  ok(J(await def()) !== J(orig), 'weapon changed before pasting');
  await ctl('paste').fill(code); await act('usecode').click(); await step();
  eq(await def(), orig, 'pasting the code restores the weapon exactly');
  for (const bad of ['Wgarbage!!', '', 'hello', 'W' + 'A'.repeat(600), code.slice(0, 12)]) {
    await ctl('paste').fill(bad); await act('usecode').click(); await step();
    ok(await toast() === 'That code is not valid.' && J(await def()) === J(orig), `malformed code rejected (${J(bad.slice(0, 14))})`);
    await page.evaluate(() => document.querySelector('.toast').classList.remove('on'));
  }

  console.log('file import / export');
  const [dl] = await Promise.all([page.waitForEvent('download'), act('export').click()]);
  ok(dl.suggestedFilename().endsWith('.ffweapon'), 'export downloads a .ffweapon file');
  const text = readFileSync(await dl.path(), 'utf8');
  eq(JSON.parse(text), orig, 'exported file is the sanitized def as JSON');
  await act('random').click(); await step();
  await upload('x.ffweapon', text);
  eq(await def(), orig, 'importing the exported file restores the weapon');
  const before = await def();
  const rejects = { 'not json': 'this is not json {', array: '[]', number: '42', 'null': 'null', 'no modes': '{"name":"x"}', 'object name': '{"name":{"toString":1},"modes":[]}',
    'modes not array': '{"name":"x","modes":"zz"}', huge: J({ name: 'x', modes: [], junk: 'A'.repeat(1 << 20) }), 'long name': J({ name: 'N'.repeat(5000), modes: [] }) };
  for (const [label, body] of Object.entries(rejects)) {
    await page.evaluate(() => document.querySelector('.toast').classList.remove('on'));
    await upload('bad.ffweapon', body);
    ok(await toast() === 'That file is not a weapon.' && J(await def()) === J(before), `hostile file rejected: ${label}`);
  }
  const evil = '{"name":"<img src=x onerror=alert(1)>","__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":2}},"hue":"1e999","body":{"a":1},"size":null,"parts":-5,"mag":1e308,"res":"<script>alert(2)</script>","reload":[],' +
    '"modes":[{"k":"1","dmg":"NaN","rate":-1e9,"flags":999,"ps":"<b>","__proto__":{"x":1}},{"constructor":{"prototype":{"p":1}},"k":[4]}]}';
  await upload('evil.ffweapon', evil);
  await act('save').click(); await step();
  const e = await def();
  ok(valid(e), 'hostile-but-parsable file is neutralised into a valid weapon');
  ok(!/[<>]/.test(e.name) && e.name.length <= 20, `name is stripped of markup (${J(e.name)})`);
  ok(await page.evaluate(() => document.querySelectorAll('img,script:not(:first-of-type),b>b').length === 0 && document.querySelectorAll('.we img, .we script').length === 0), 'no DOM nodes were created from the name');
  ok(await page.evaluate(() => ({}).polluted === undefined && ({}).x === undefined && ({}).p === undefined), 'no prototype pollution');
  ok((await page.locator('.we-stats').textContent()).includes(e.name), 'the name is shown as plain text');
  // the same payload stored directly in localStorage is re-sanitized on open
  await page.evaluate((s) => { const set = JSON.parse(localStorage.getItem('floppyfrag1')); set.weapons = [JSON.parse(s), 5, null, 'x']; localStorage.setItem('floppyfrag1', JSON.stringify(set)); }, evil);
  await page.reload();
  await page.waitForFunction(() => window.FF && window.FF.ui && window.FF.ui.screen === 'main');
  await page.getByRole('button', { name: 'Weapon Editor' }).click(); await step(3);
  ok((await page.evaluate(() => window.FF.set.weapons)).every(valid), 'tampered saved list is sanitized when the editor opens');
  ok(await page.evaluate(() => document.querySelectorAll('img').length === 0), 'still no injected nodes');

  console.log('listen');
  await rec(1);
  await openSec('w_pri');
  await ctl('m0.sw').locator('button').nth(2).click();
  await slide('m0.sf0', 120); await slide('m0.sf1', 20); await slide('m0.sd', 0.4); await slide('m0.sn', 0.5);
  const s = (await def()).modes[0];
  eq([s.sw, s.sf0, s.sf1, s.sd, s.sn], [2, 120, 20, 0.4, 0.5], 'sound controls edit the procedural sound');
  const nErr = errors.length;
  await act('hear0').click(); await step(5);
  ok(errors.length === nErr, 'Listen does not throw');
  ok(await page.evaluate(() => !!window.FF.snd.ctx), 'Listen unlocked the audio context');

  console.log('screenshot (desktop)');
  await rec(4);
  await page.evaluate(() => { window.FF.wepEd.yaw = 2.2; window.FF.wepEd.pitch = -0.3; window.FF.step(2); });
  await page.screenshot({ path: join(out, 'wepedit.png') });

  console.log('test range');
  await rec(1);
  const edited = await def();
  await act('test').click();
  ok(await page.evaluate(() => window.FF.game.active && window.FF.editor === null && window.FF.ui.screen === ''), 'test range starts a match');
  eq(await page.evaluate(() => window.FF.game.defs.length), 15, 'range has the 14 built-ins + the new weapon');
  eq(await page.evaluate(() => window.FF.game.defs[14]), edited, 'last weapon def equals the edited weapon');
  await step(30);
  eq(await page.evaluate(() => window.FF.game.me.wi), 14, 'player holds the new weapon');
  const fired = await page.evaluate((mag) => {
    const FF = window.FF; let seen = false;
    FF.input.mb = 1;
    for (let i = 0; i < 120; i++) { FF.step(1); if (FF.game.proj.size > 0 || FF.game.me.mag[14] < mag) seen = true; }
    FF.input.mb = 0;
    return seen;
  }, edited.mag);
  ok(fired, 'firing it consumes ammo or spawns projectiles');
  await page.evaluate(() => window.FF.pause());
  await page.locator('#ui .panel').getByRole('button', { name: 'Back', exact: true }).click(); await step(3);
  ok(await page.evaluate(() => window.FF.editor === window.FF.wepEd && window.FF.ui.screen === 'wepedit' && !window.FF.game.active), 'Back returns to the editor');
  eq(await def(), edited, 'the weapon being edited is restored');
  ok(await page.evaluate(() => !!window.FF.wepEd.mesh), 'preview mesh is rebuilt after returning');
  await act('back').click(); await step(2);
  ok(await page.evaluate(() => window.FF.editor === null && window.FF.ui.screen === 'main' && window.FF.wepEd.mesh === null), 'leaving frees the preview and shows the main menu');
  await ctx.close();

  console.log('mobile (touch, 667x375)');
  const mctx = await browser.newContext({ viewport: { width: 667, height: 375 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  page = await openPage(mctx);
  await page.getByRole('button', { name: 'Weapon Editor' }).tap(); await step(3);
  ok(await page.evaluate(() => window.FF.editor === window.FF.wepEd), 'opens with a tap');
  const pr = await page.locator('.we-panel').boundingBox(), vr = await page.locator('.we-view').boundingBox(), br = await page.locator('.we .bar').boundingBox();
  ok(pr.x >= 0 && pr.x + pr.width <= 667 && pr.y >= 0 && pr.y + pr.height <= 375, 'panel fits the phone screen');
  ok(vr.width >= 200 && vr.height >= 150, `preview area stays usable (${Math.round(vr.width)}x${Math.round(vr.height)})`);
  ok(br.x + br.width <= pr.x + 1, 'toolbar does not overlap the panel');
  ok(await page.evaluate(() => { const p = document.querySelector('.we-panel'); return p.scrollHeight > p.clientHeight && getComputedStyle(p).overflowY === 'auto' && getComputedStyle(p).touchAction === 'pan-y'; }), 'panel scrolls by touch');
  const hue0 = (await def()).hue;
  const plus = ctl('hue').locator('xpath=following-sibling::button');
  await plus.scrollIntoViewIfNeeded(); await plus.tap(); await plus.tap(); await step();
  eq((await def()).hue, hue0 + 2, 'tapping + changes a slider');
  const sb = await ctl('hue').boundingBox();
  await page.touchscreen.tap(sb.x + sb.width * 0.8, sb.y + sb.height / 2); await step();
  ok(Math.abs((await def()).hue - 287) < 40, `tapping on the slider track sets it (${(await def()).hue})`);
  const before2 = J(await def());
  await act('random').tap(); await step();
  ok(J(await def()) !== before2 && valid(await def()), 'tapping Random gives a new valid weapon');
  await page.locator('.we details[data-s="w_look"] > summary').tap();
  ok(await page.evaluate(() => !document.querySelector('.we details[data-s="w_look"]').open), 'sections collapse with a tap');
  await page.locator('.we details[data-s="w_look"] > summary').tap();
  await page.evaluate(() => { window.FF.wepEd.yaw = 2.2; window.FF.wepEd.pitch = -0.3; window.FF.wepEd.recipe(4); window.FF.step(2); });
  await page.screenshot({ path: join(out, 'wepedit-mobile.png') });
  await mctx.close();

  ok(errors.length === 0, `no page errors or dialogs${errors.length ? ': ' + errors.join(' | ') : ''}`);
}

let crashed = null;
try { await main(); } catch (e) { crashed = e; console.error(e); }
if (browser) await browser.close().catch(() => {});
server.kill();
console.log(`${fails.length || crashed ? 'FAIL' : 'PASS'} wepedit e2e: ${pass} passed, ${fails.length} failed${crashed ? ' (crashed: ' + crashed.message + ')' : ''}`);
for (const f of fails) console.log('  - ' + f);
process.exit(fails.length || crashed ? 1 : 0);
