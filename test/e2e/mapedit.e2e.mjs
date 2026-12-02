// End-to-end test of the map editor: real server process, real browser (Edge, software WebGL),
// real pointer / keyboard / touch events. Exits non-zero on any failed assertion or page error.
//   node test/e2e/mapedit.e2e.mjs
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = join(root, 'test', 'e2e', 'out');
mkdirSync(out, { recursive: true });
const PORT = 8131, URL0 = `http://127.0.0.1:${PORT}/`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
const fails = [], errors = [];
const ok = (cond, what) => { if (cond) pass++; else { fails.push(what); console.log('  FAIL ' + what); } };
const eq = (a, b, what) => ok(JSON.stringify(a) === JSON.stringify(b), `${what}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` (got ${JSON.stringify(a).slice(0, 300)}, want ${JSON.stringify(b).slice(0, 300)})`}`);

const T = { BOX: 0, RAMP: 1, PAD: 2, TELE: 3, SPAWN: 4, PICK: 5, LIGHT: 6, HAZ: 7, HILL: 8, DOOR: 9, DECO: 10 };

async function openPage(ctx) {
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { errors.push(String(e.stack || e.message || e)); console.log('  PAGE ERROR ' + e.message); });
  await page.goto(URL0);
  await page.evaluate(() => localStorage.setItem('floppyfrag1', JSON.stringify({ preset: 1, name: 'E2E', tut: true, lang: 'en' })));
  await page.reload();
  await ready(page);
  return page;
}
async function ready(page) {
  await page.waitForFunction(() => window.FF && window.FF.ui && window.FF.ui.screen === 'main');
  await page.evaluate(() => { window.FF.noAutoPause = true; window.FF.manual = true; window.ED = window.FF.mapEd; });
}
/** Editor helpers evaluated in the page. */
const items = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.ED.map.items)));
const state = (page) => page.evaluate(() => { const e = window.ED; return { n: e.map.items.length, sel: e.sel.slice(), undo: e.undo.length, redo: e.redo.length, tool: e.tool, view: e.view, name: e.map.name, theme: e.map.theme }; });
/** Client pixel of a world point in the current view. */
const scr = (page, x, y, z) => page.evaluate(([x, y, z]) => {
  const e = window.ED, c = e.setCam(), m = c.vp, w = m[3] * x + m[7] * y + m[11] * z + m[15];
  return { x: ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w * 0.5 + 0.5) * e.cv.clientWidth, y: (0.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w * 0.5) * e.cv.clientHeight };
}, [x, y, z]);
const step = (page, n = 2) => page.evaluate((n) => window.FF.step(n), n);
const clickWorld = async (page, x, y, z, opt) => { const p = await scr(page, x, y, z); await page.mouse.click(p.x, p.y, opt); await step(page); };
const tool = (page, name) => page.click(`.me-tools button:has-text("${name}")`);
const top = (page, title) => page.click(`.me .bar button[title="${title}"]`);
const side = (page, text) => page.click(`.me .side.on button:has-text("${text}")`);
/** Pick a toolbar piece and click it onto the working plane; returns the new item. */
async function place(page, name, x, z) {
  await tool(page, name);
  const n = (await state(page)).n;
  await clickWorld(page, x, await page.evaluate(() => window.ED.level), z);
  const it = await items(page);
  ok(it.length === n + 1, `placing "${name}" adds one item`);
  return it[it.length - 1];
}

async function desktop(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, acceptDownloads: true });
  let page = await openPage(ctx);

  console.log('open from the main menu');
  await page.click('button:has-text("Map Editor")');
  ok(await page.evaluate(() => window.FF.editor === window.ED && window.FF.ui.screen === 'mapedit' && typeof window.FF.editorKey === 'function'), 'editor is open (app.editor, screen, editorKey)');
  let it = await items(page);
  eq([it.length, it.filter((i) => i[0] === T.SPAWN).length, it.filter((i) => i[0] === T.BOX).length], [7, 2, 5], 'new map = empty room: floor + 4 walls + 2 spawns');
  ok(await page.evaluate(() => window.ED.validate().ok), 'empty room template is playable');
  await step(page, 3);
  await page.screenshot({ path: join(out, 'mapedit-3d-start.png') });

  console.log('place every kind of piece (top view, real clicks)');
  await top(page, 'Top view');
  ok((await state(page)).view === 1, 'top view button switches to the orthographic view');
  const blk = await place(page, 'Block', -6, -6);
  eq(blk, [T.BOX, -7, 0, -7, 2, 2, 2, 0, 3, 0], 'block lands snapped on the grid at the working height');
  const ramp = await place(page, 'Ramp', 0, -6); eq([ramp[0], ramp[1], ramp[2], ramp[3]], [T.RAMP, -2, 0, -7.5], 'ramp placed');
  const pad = await place(page, 'Jump pad', 5, -6); eq([pad[0], pad[5], pad[9]], [T.PAD, 0.2, 5], 'jump pad placed (0.2 m thick, 5 m apex)');
  const t1 = await place(page, 'Teleporter', -6, 6), t2 = await place(page, 'Teleporter', 6, 6);
  ok(t1[0] === T.TELE && t2[0] === T.TELE && t1[9] === t2[9], 'teleporter pair shares a channel');
  const sp = await place(page, 'Start point', 0, 3); eq([sp[0], sp[4], sp[5], sp[6]], [T.SPAWN, 1, 1, 1], 'spawn placed');
  const pk = await place(page, 'Pickup', 3, 3); eq(pk[0], T.PICK, 'pickup placed');
  const li = await place(page, 'Light', -3, 3); eq([li[0], li[2]], [T.LIGHT, 3], 'light placed above the working height');
  const hz = await place(page, 'Danger zone', -6, 0); eq(hz[0], T.HAZ, 'hazard placed');
  const hl = await place(page, 'Hill zone', 0, 9); eq(hl[0], T.HILL, 'hill placed');
  const dr = await place(page, 'Door', 8, 0); eq(dr[0], T.DOOR, 'door placed');
  const pil = await place(page, 'Pillar', 3, -2); eq([pil[0], pil[9]], [T.BOX, 1], 'pillar = cylinder-look box');
  const dc = await place(page, 'Decoration', 6, -2); eq(dc[0], T.DECO, 'decoration placed');
  // property panel on the piece just placed: shape picker, colour swatch, size stepper
  await page.selectOption('.me .side.on select', '5');
  eq((await items(page)).at(-1)[9], 5, 'decoration shape picker sets the tree shape');
  await page.click('.me .side.on .sw >> nth=9');
  eq((await items(page)).at(-1)[8], 9, 'colour swatch recolours the selection');
  await page.click('.me .side.on .me-st:has-text("Size Y") button:has-text("+")');
  eq((await items(page)).at(-1)[5], 2.5, 'size stepper grows the piece by half a metre');
  // pad parameters and pickup kind through the panel
  await tool(page, 'Select');
  await clickWorld(page, 5, 0.2, -6);
  eq((await state(page)).sel, [9], 'clicking the pad in top view selects it');
  await page.click('.me .side.on .me-st:has-text("Jump height") button:has-text("+")');
  await page.click('.me .side.on .me-st:has-text("Jump distance") button:has-text("+")');
  eq((await items(page))[9][9], (1 << 4) | 6, 'pad height and distance steppers edit the pad argument');
  await clickWorld(page, 3, 0.5, 3);
  await page.selectOption('.me .side.on select', { label: await page.evaluate(() => window.ED.propEl.querySelectorAll('option')[9].textContent) });
  eq((await items(page))[13][9], 15, 'pickup kind picker offers the weapons (weapon 5 chosen)');
  ok(await page.evaluate(() => window.ED.propEl.querySelectorAll('option').length === 18), 'pickup picker lists 4 items + 14 weapons');
  await step(page, 3);
  await page.screenshot({ path: join(out, 'mapedit-top.png') });

  console.log('select, move, nudge, undo / redo (real mouse + keyboard)');
  await clickWorld(page, -6, 2, -6);
  eq((await state(page)).sel, [7], 'click selects the block');
  const before = await items(page), u0 = (await state(page)).undo;
  const a = await scr(page, -6, 2, -6), b = await scr(page, -4, 2, -3);
  await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 }); await page.mouse.move(b.x, b.y, { steps: 4 }); await page.mouse.up();
  await step(page);
  it = await items(page);
  eq([it[7][1], it[7][3]], [-5, -4], 'dragging a selected block moves it, snapped to 0.5 m');
  eq((await state(page)).undo, u0 + 1, 'a drag is one undo step');
  await page.keyboard.press('Control+z');
  eq(await items(page), before, 'Ctrl+Z restores the exact item list');
  await page.keyboard.press('Control+y');
  eq((await items(page))[7], it[7], 'Ctrl+Y redoes the move');
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('PageUp');
  eq((await items(page))[7].slice(1, 4), [-4.5, 0.5, -3.5], 'arrow keys / PageUp nudge by half a metre');
  await page.keyboard.press('Shift+ArrowRight');
  eq((await items(page))[7][4], 2.5, 'Shift+arrow resizes');
  await side(page, '←'); await side(page, '⤓');
  eq((await items(page))[7].slice(1, 4), [-5, 0, -3.5], 'on-screen nudge buttons move the piece (incl. down)');
  await page.click('.me .bar button[title="Undo"]'); await page.click('.me .bar button[title="Redo"]');
  eq((await items(page))[7].slice(1, 4), [-5, 0, -3.5], 'undo + redo buttons round-trip');

  console.log('multi-select, group move, rotate, copy / paste');
  await page.keyboard.down('Shift'); await clickWorld(page, 0, 0.5, 3); await page.keyboard.up('Shift');   // spawn
  eq((await state(page)).sel, [7, 12], 'Shift+click adds to the selection');
  await page.keyboard.press('Escape');
  eq((await state(page)).sel, [], 'Escape clears the selection');
  // rubber band around the ramp and the pad (drag starts on the bare floor, which is not selected)
  const r0 = await scr(page, -2.6, 0, -8.5), r1 = await scr(page, 6.6, 0, -4.2);
  await page.mouse.move(r0.x, r0.y); await page.mouse.down(); await page.mouse.move(r1.x, r1.y, { steps: 6 }); await step(page); await page.mouse.up();
  let sel = (await state(page)).sel;
  ok(sel.includes(8) && sel.includes(9) && !sel.includes(7) && !sel.includes(12), `drag rectangle in top view selects what it touches (${sel})`);
  // keep only ramp + pad using the multi toggle (the floor and wall under the rectangle were caught too)
  await top(page, 'Multi-select');
  for (const i of sel.filter((k) => k !== 8 && k !== 9)) await page.evaluate((i) => { const e = window.ED; e.sel = e.sel.filter((k) => k !== i); e.refresh(); }, i);
  await clickWorld(page, -6, 0.2, 0);                                 // hazard: toggled in by a plain click in multi mode
  eq((await state(page)).sel.slice().sort(), [15, 8, 9].sort(), 'multi toggle adds a piece with a plain click');
  await clickWorld(page, -6, 0.2, 0);
  eq((await state(page)).sel, [8, 9], 'multi toggle removes it again');
  await top(page, 'Multi-select');
  const g0 = await items(page);
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
  let g1 = await items(page);
  eq([g1[8][3] - g0[8][3], g1[9][3] - g0[9][3], g1[8][1] - g0[8][1]], [1, 1, 0], 'arrow keys move the whole group');
  // rotate the group: expected result computed here from the documented rule (quarter turn around the snapped centre)
  const rot = (list) => {
    const x0 = Math.min(...list.map((i) => i[1])), x1 = Math.max(...list.map((i) => i[1] + i[4])), z0 = Math.min(...list.map((i) => i[3])), z1 = Math.max(...list.map((i) => i[3] + i[6]));
    const cx = Math.round(x0 + x1) / 2, cz = Math.round(z0 + z1) / 2;
    return list.map((i) => [i[0], cx - (i[3] - cz) - i[6], i[2], cz + (i[1] - cx), i[6], i[5], i[4], (i[7] + 1) & 3, i[8], i[9]]);
  };
  await page.keyboard.press('r');
  let g2 = await items(page);
  eq([g2[8], g2[9]], rot([g1[8], g1[9]]), 'R rotates the group 90° around its centre (footprints swap, directions turn)');
  await page.keyboard.press('r'); await page.keyboard.press('r'); await page.keyboard.press('r');
  eq(await items(page), g1, 'four quarter turns return to the start');
  await page.keyboard.press('Escape');
  await clickWorld(page, 0, 0.5, 3);                                   // single spawn: R turns its facing
  await page.keyboard.press('r');
  eq([(await items(page))[12][7], (await items(page))[12][1]], [1, g1[12][1]], 'R turns a spawn in place');
  // copy / paste the ramp + pad pair
  await page.evaluate(() => { const e = window.ED; e.sel = [8, 9]; e.refresh(); });
  const n0 = (await state(page)).n;
  await page.keyboard.press('Control+c'); await page.keyboard.press('Control+v');
  it = await items(page);
  eq([it.length, it.at(-2)[0], it.at(-1)[0], it.at(-2)[1] - it[8][1], it.at(-1)[3] - it[9][3]], [n0 + 2, T.RAMP, T.PAD, 1, 1], 'Ctrl+C / Ctrl+V pastes copies one metre aside');
  eq((await state(page)).sel, [n0, n0 + 1], 'pasted pieces become the selection');
  await side(page, 'Duplicate');
  eq((await state(page)).n, n0 + 4, 'Duplicate button clones the selection');
  await page.keyboard.press('Delete');
  eq((await state(page)).n, n0 + 2, 'Delete removes the selection');

  console.log('undo / redo walk the whole history exactly');
  const hist = [await items(page)];
  let guard = 0;
  while ((await state(page)).undo && guard++ < 300) { await page.keyboard.press('Control+z'); hist.push(await items(page)); }
  ok(hist.length > 30, `history holds every step (${hist.length - 1} undos)`);
  eq(hist.at(-1).length, 7, 'undoing everything returns to the empty room');
  let same = true;
  for (let i = hist.length - 2; i >= 0; i--) { await page.keyboard.press('Control+Shift+z'); if (JSON.stringify(await items(page)) !== JSON.stringify(hist[i])) same = false; }
  ok(same, 'redoing everything reproduces every intermediate item list exactly');
  eq((await state(page)).redo, 0, 'redo stack is empty at the newest state');
  ok(await page.evaluate(() => { const e = window.ED, n = e.undo.length; e.sel = []; e.nudge(0.5, 0, 0); e.rotate(); e.del(); e.dup(); return e.undo.length === n; }), 'editing commands without a selection are no-ops');
  ok(await page.evaluate(() => { const e = window.ED; e.sel = [7]; const x = e.items[7][1]; for (let i = 0; i < 120; i++) e.nudge(i % 2 ? -0.5 : 0.5, 0, 0); let n = 0; for (; n < 120; n++) e.undoDo(); return e.items[7][1] === x && e.undo.length > 0; }), 'at least 100 undo steps are kept');

  console.log('validation');
  const valid = await items(page);
  ok(await page.evaluate(() => window.ED.validate().ok), 'the furnished room validates');
  ok(await page.evaluate(() => window.ED.chk.nav.x.length > 300), 'bot navigation nodes were generated');
  await page.evaluate(() => { const e = window.ED; e.sel = e.items.map((it, i) => (it[0] === 4 ? i : -1)).filter((i) => i >= 0); e.refresh(); });
  await page.keyboard.press('Delete');
  ok((await items(page)).every((i) => i[0] !== T.SPAWN), 'all spawns deleted');
  await sleep(500);                                                    // the debounced live validation runs by itself
  eq(await page.evaluate(() => window.ED.chk.errs), ['nospawn'], 'live validation reports nospawn');
  ok((await page.textContent('.me .bar button.me-e')).includes('⚠'), 'toolbar shows the problem badge');
  await page.click('.me .bar button.me-e');
  ok((await page.textContent('.me .me-val.on')).includes('Add at least one start point'), 'validation panel explains the problem in plain language');
  await page.click('.me .bar button[title="Test now"]');
  ok(await page.evaluate(() => !window.FF.game.active && window.FF.editor === window.ED), 'Test now is refused for an unplayable map');
  await page.keyboard.press('Control+z');
  await sleep(500);
  ok(await page.evaluate(() => window.ED.chk.ok), 'ok again after the spawns are back');
  ok((await page.textContent('.me .me-val.on')).includes('Bots can walk here'), 'panel shows the nav node count line');
  eq(await items(page), valid, 'undo restored the spawns exactly');
  // a spawn sealed inside a block is reported and highlighted
  await page.evaluate(() => { const e = window.ED; e.edit(() => e.items.push([0, -1, 0, 2, 3, 3, 3, 0, 1, 0])); });
  const bad = await page.evaluate(() => { const c = window.ED.validate(); return { errs: c.errs, bad: [...window.ED.bad] }; });
  ok(bad.errs.some((e) => e.startsWith('spawnblocked')) && bad.bad.includes(12), `blocked spawn is reported and highlighted (${bad.errs})`);
  await page.click('.me .me-val.on button.chip:has-text("Show bot paths")');
  await step(page, 2);
  ok(await page.evaluate(() => window.ED.dots && window.ED.q.n > 300), 'nav overlay draws the nodes as dots');
  await page.click('.me .me-val.on button.chip:has-text("Show bot paths")');
  await page.keyboard.press('Control+z');
  // "hide what is above": the top camera drops to just over the working height, so tall pieces are cut open
  await page.click('.me .me-val.on button.chip:has-text("Hide what is above")');
  await step(page, 2);
  ok(await page.evaluate(() => { const e = window.ED; return e.clip && e.view === 1 && Math.abs(e.cam.y - (e.level + 2.9)) < 1e-6; }), 'cut-away toggle lowers the top camera');
  await page.click('.me .me-val.on button.chip:has-text("Hide what is above")');
  await page.click('.me .bar button[title="Map is playable"]');       // close the validation panel

  console.log('3D view: orbit, zoom, place and select');
  await top(page, '3D view');
  const v0 = await page.evaluate(() => ({ ...window.ED.v }));
  await page.mouse.move(640, 300); await page.mouse.down(); await page.mouse.move(760, 340, { steps: 5 }); await page.mouse.up();
  const v1 = await page.evaluate(() => ({ ...window.ED.v }));
  ok(Math.abs(v1.yaw - v0.yaw) > 0.5 && v1.pitch !== v0.pitch, 'dragging orbits the 3D camera');
  await page.mouse.wheel(0, -400);
  ok((await page.evaluate(() => window.ED.v.dist)) < v1.dist, 'wheel zooms in');
  await top(page, 'Drag moves the view');
  await page.mouse.move(640, 300); await page.mouse.down(); await page.mouse.move(700, 330, { steps: 5 }); await page.mouse.up();
  const v2 = await page.evaluate(() => ({ ...window.ED.v }));
  ok(v2.yaw === v1.yaw && (v2.x !== v1.x || v2.z !== v1.z), 'with the pan toggle a drag pans instead');
  await top(page, 'Drag moves the view');
  await page.evaluate(() => { const e = window.ED; e.fit(); });
  const c3 = await place(page, 'Block', 6, 8);
  eq(c3.slice(0, 4), [T.BOX, 5, 0, 7], 'placing in the 3D view lands on the working plane under the cursor');
  await tool(page, 'Select');
  await page.keyboard.press('Escape');
  await clickWorld(page, 6, 2, 8);
  eq((await state(page)).sel, [(await state(page)).n - 1], 'clicking the block in 3D selects it (ray pick)');
  await page.click('.me .bar button[title="Height"]:has-text("+")');
  eq(await page.evaluate(() => window.ED.level), 0.5, 'working height control steps by 0.5 m');
  await page.click('.me .bar button[title="Height"]:has-text("−")');
  // ghost preview of the piece about to be placed follows the mouse
  await tool(page, 'Ramp');
  const gp = await scr(page, -6, 0, 7);
  await page.mouse.move(gp.x, gp.y);
  await step(page, 2);
  const gh = await page.evaluate(() => { const e = window.ED; return e.hover && e.ghost(e.hover.x, e.hover.z).slice(0, 4); });
  eq(gh, [T.RAMP, -8, 0, 5.5], 'ghost preview sits under the cursor, snapped to the grid');
  await sleep(450);
  await page.evaluate(() => document.querySelector('.toast').classList.remove('on'));
  await step(page, 3);
  await page.screenshot({ path: join(out, 'mapedit-3d.png') });

  console.log('name, theme, save -> reload -> load');
  await top(page, 'Map');
  await page.fill('.me .side.on input[type=text] >> nth=0', 'E2E <b>Room</b>');
  await page.keyboard.press('Tab');
  eq((await state(page)).name, 'E2E bRoom/b', 'map name is cleaned (no markup characters) and applied');
  await page.selectOption('.me .side.on select', '1');
  eq((await state(page)).theme, 1, 'look picker changes the theme');
  await side(page, 'Save');
  const saved = await page.evaluate(() => JSON.parse(JSON.stringify(window.ED.map)));
  eq(await page.evaluate(() => JSON.parse(localStorage.getItem('floppyfrag1')).maps.length), 1, 'map is persisted in settings.maps');
  await side(page, 'Save');
  eq(await page.evaluate(() => window.FF.set.maps.length), 1, 'saving again under the same name overwrites the slot');
  const code = await page.inputValue('.me .side.on textarea');
  ok(/^M[\w-]+$/.test(code) && code === await page.evaluate(() => window.FFcode = window.ED.map && document.querySelector('.me textarea').value), 'share code is shown');

  await page.reload();
  await ready(page);
  await page.click('button:has-text("Map Editor")');
  await top(page, 'Map');
  await side(page, 'Empty room');
  eq((await state(page)).n, 7, 'New > Empty room replaces the map');
  await page.click('.me .side.on .me-st:has-text("E2E bRoom/b") button:has-text("Load")');
  eq(await page.evaluate(() => JSON.parse(JSON.stringify(window.ED.map))), saved, 'save -> reload page -> load gives an identical map');
  await page.keyboard.press('Control+z');
  eq((await state(page)).n, 7, 'Load is undoable');
  await page.keyboard.press('Control+y');

  console.log('share code, file export / import, malformed input');
  await side(page, 'Two floors');
  ok(await page.evaluate(() => window.ED.validate().ok && window.ED.items.length === 12), 'Two floors template is playable');
  await page.fill('.me .side.on input[placeholder="Paste a code here"]', code);
  await page.click('.me .side.on .me-st:has(input[placeholder="Paste a code here"]) button');
  eq(await page.evaluate(() => JSON.parse(JSON.stringify(window.ED.map))), saved, 'export code -> import code round-trips');
  const [dl] = await Promise.all([page.waitForEvent('download'), side(page, 'Export file')]);
  ok(dl.suggestedFilename().endsWith('.ffmap'), `export downloads a .ffmap file (${dl.suggestedFilename()})`);
  const fileText = readFileSync(await dl.path(), 'utf8');
  eq(JSON.parse(fileText).items, saved.items, 'exported file contains the items');
  const mapNow = () => page.evaluate(() => JSON.stringify(window.ED.map));
  await side(page, 'Empty room');
  const empty = await mapNow();
  const junk = ['', 'hello', 'M', 'M!!!!', 'MAAAA', 'M' + code.slice(1, 40), code.slice(0, -9) + '!!', '{', '{"items":5}', '{"items":[1,2]}', '{"items":[]}', 'null', '[]', '{"ffmap":1,"items":"x"}', 'M' + 'A'.repeat(13000)];
  const res = await page.evaluate((junk) => junk.map((s) => { try { return window.ED.importText(s); } catch (e) { return 'threw ' + e.message; } }), junk);
  eq(res, junk.map(() => false), 'malformed codes / file texts are all rejected without throwing');
  eq(await mapNow(), empty, 'rejected input leaves the map untouched');
  await page.fill('.me .side.on input[placeholder="Paste a code here"]', 'Mnot-a-code');
  await page.click('.me .side.on .me-st:has(input[placeholder="Paste a code here"]) button');
  ok((await page.textContent('.toast.on')).includes('not valid'), 'bad pasted code shows the e_badcode toast');
  await page.setInputFiles('.me .side.on input[type=file]', { name: 'bad.ffmap', mimeType: 'application/json', buffer: Buffer.from('{"items": [[0,0,0', 'utf8') });
  await page.waitForFunction(() => document.querySelector('.toast.on') && document.querySelector('.toast').textContent.includes('not a valid map'));
  eq(await mapNow(), empty, 'malformed file is rejected with a toast');
  await page.setInputFiles('.me .side.on input[type=file]', { name: 'bin.ffmap', mimeType: 'application/octet-stream', buffer: Buffer.from([0, 255, 1, 2, 200, 13, 10, 0, 77]) });
  await sleep(300);
  eq(await mapNow(), empty, 'binary garbage file is rejected');
  await page.setInputFiles('.me .side.on input[type=file]', { name: 'good.ffmap', mimeType: 'application/json', buffer: Buffer.from(fileText, 'utf8') });
  await page.waitForFunction((n) => window.ED.map.items.length === n, saved.items.length);
  eq(await page.evaluate(() => JSON.parse(JSON.stringify(window.ED.map))), saved, 'exported file imports back identically');

  console.log('generate arena');
  await page.fill('.me .side.on .me-st:has-text("Seed") input', '4242');
  await side(page, 'Generate Arena');
  const gen = await page.evaluate(() => { const e = window.ED, c = e.validate(); return { name: e.map.name, n: e.items.length, ok: c.ok, seed: e.map.seed }; });
  ok(gen.ok && gen.n > 20 && gen.name.startsWith('Arena #') && gen.seed >= 4242 && gen.seed < 4262, `Generate Arena yields a valid map (${gen.name}, ${gen.n} items)`);
  await side(page, '🎲');
  const gen2 = await page.evaluate(() => { const e = window.ED; return { name: e.map.name, ok: e.validate().ok }; });
  ok(gen2.ok && gen2.name !== gen.name, `random seed button generates another valid arena (${gen2.name})`);
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+z');
  eq(await page.evaluate(() => JSON.parse(JSON.stringify(window.ED.map))), saved, 'Generate is undoable');
  await page.keyboard.press('Control+y');
  await top(page, 'Map');                                              // close the panel

  console.log('test now -> play -> back');
  const pre = await page.evaluate(() => { const e = window.ED; return { map: JSON.stringify(e.map), undo: e.undo.length, redo: e.redo.length, v: JSON.stringify(e.v), view: e.view, level: e.level }; });
  await top(page, 'Test now');
  const g = await page.evaluate(() => {
    const FF = window.FF, pl = () => FF.game.room.sim.players.filter((p) => p.bot).map((p) => [p.x, p.z]);
    const a = pl(); FF.step(300); const b = pl();
    return { active: FF.game.active, name: FF.game.cfg.map.name, editor: FF.editor, key: FF.editorKey, bots: b.length, moved: b.filter((p, i) => a[i] && Math.hypot(p[0] - a[i][0], p[1] - a[i][1]) > 1).length, screen: FF.ui.screen, back: typeof FF.editorReturn };
  });
  ok(g.active && g.editor === null && g.key === null && g.screen === '', 'Test now starts a match and detaches the editor');
  eq(g.name, gen.name, 'the match runs on the edited map');
  ok(g.bots >= 3 && g.moved >= 2, `bots exist and move on the custom map (${g.bots} bots, ${g.moved} moved)`);
  eq(g.back, 'function', 'editorReturn is set');
  await page.evaluate(() => window.FF.pause());
  await page.click('#ui.pause button:has-text("Back")');
  const post = await page.evaluate(() => { const e = window.ED, FF = window.FF; return { open: FF.editor === e && FF.ui.screen === 'mapedit' && !FF.game.active, map: JSON.stringify(e.map), undo: e.undo.length, redo: e.redo.length, v: JSON.stringify(e.v), view: e.view, level: e.level }; });
  ok(post.open, 'Back returns to the editor');
  delete post.open;
  eq(post, pre, 'map, camera and undo history survive the test match');
  await step(page, 3);
  await page.keyboard.press('Control+z');
  eq(await page.evaluate(() => JSON.parse(JSON.stringify(window.ED.map))), saved, 'undo still works after coming back');

  console.log('exit');
  await top(page, 'Back');
  ok(await page.evaluate(() => window.FF.editor === null && window.FF.editorKey === null && window.FF.ui.screen === 'main'), 'exit returns to the main menu and releases the loop + keyboard');
  await page.click('button:has-text("Map Editor")');
  eq(await page.evaluate(() => JSON.parse(JSON.stringify(window.ED.map))), saved, 'reopening restores the map being edited');
  await ctx.close();
}

/** Static check: every translation key the editor uses exists with an English and an Italian text. */
function strings() {
  console.log('i18n');
  const src = readFileSync(join(root, 'src', 'client', 'mapedit.js'), 'utf8'), i18n = readFileSync(join(root, 'src', 'client', 'i18n.js'), 'utf8');
  const keys = new Set([...src.matchAll(/'((?:me|e)_[a-z0-9]+|copied|team|back|hp|armor|ammo)'(?! \+)/g)].map((m) => m[1]));
  for (let i = 0; i < 12; i++) keys.add('it' + i);
  for (const k of ['me_s0', 'me_s1', 'me_s2', 'me_s3', 'me_s5', 'me_tpl0', 'me_tpl1', 't0', 't1', 't2']) keys.add(k);
  const missing = [...keys].filter((k) => {
    const i = i18n.search(new RegExp('[ {,]' + k + ': \\['));          // key: ['English', 'Italiano']
    return i < 0 || !/^\[(['"]).+?\1,\s*(['"]).+?\2\]/.test(i18n.slice(i18n.indexOf('[', i)));
  });
  ok(keys.size > 70 && !missing.length, `all ${keys.size} editor strings exist in English and Italian${missing.length ? ' (missing: ' + missing + ')' : ''}`);
}

async function phone(browser) {
  console.log('touch phone, 667x375 landscape');
  const ctx = await browser.newContext({ viewport: { width: 667, height: 375 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await openPage(ctx);
  const tap = async (sel) => { const b = await page.locator(sel).first().boundingBox(); await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); };
  await tap('button:has-text("Map Editor")');
  ok(await page.evaluate(() => window.FF.editor === window.ED), 'editor opens by tap');
  await step(page, 3);
  const lay = await page.evaluate(() => {
    const r = (s) => document.querySelector(s).getBoundingClientRect(), a = r('.me .bar'), b = r('.me .me-tools');
    const small = [...document.querySelectorAll('.me .bar button')].filter((e) => e.getBoundingClientRect().height < 40).length;
    return { top: a.bottom, bottom: innerHeight - b.top, small, side: !!document.querySelector('.me .side.on'), scroll: document.documentElement.scrollWidth };
  });
  ok(lay.top + lay.bottom < 375 * 0.4, `toolbars leave most of a 667x375 screen free (top ${Math.round(lay.top)} px + bottom ${Math.round(lay.bottom)} px)`);
  eq([lay.small, lay.side], [0, false], 'all toolbar buttons are at least 40 px tall and the property panel starts collapsed');
  await tap('.me .bar button[title="Top view"]');
  await page.evaluate(() => document.querySelector('.me-tools button:nth-of-type(2)').scrollIntoView());
  await tap('.me-tools button:has-text("Block")');
  eq((await state(page)).tool, 0, 'tapping a piece arms the place tool');
  const p = await scr(page, 2, 0, 1);
  await page.touchscreen.tap(p.x, p.y);
  let it = await items(page);
  eq([it.length, it.at(-1).slice(0, 4)], [8, [T.BOX, 1, 0, 0]], 'a tap places the piece');
  await page.evaluate(() => document.querySelector('.me-tools').scrollTo(0, 0));
  await tap('.me-tools button:has-text("Select")');
  await page.evaluate(() => { window.ED.sel = []; window.ED.refresh(); });
  const s = await scr(page, -9.5, 1, 0);
  await page.touchscreen.tap(s.x, s.y);
  eq((await state(page)).sel, [5], 'a tap selects a piece (the first spawn)');
  await page.touchscreen.tap(p.x, p.y);
  eq((await state(page)).sel, [7], 'tapping the new block selects it');
  await tap('.me .bar button[title="Properties"]');
  ok(await page.evaluate(() => { const r = document.querySelector('.me .side.on').getBoundingClientRect(); return r.height > 150 && r.bottom <= innerHeight && r.right <= innerWidth; }), 'property panel opens behind its toggle and fits the screen');
  await tap('.me .side.on button:has-text("→")');
  eq((await items(page)).at(-1)[1], 1.5, 'on-screen nudge works by touch');
  await step(page, 3);
  await page.screenshot({ path: join(out, 'mapedit-phone.png') });
  await tap('.me .bar button[title="Properties"]');
  // two-finger pinch zooms (synthetic pointer events: playwright has no multi-touch helper)
  const z = await page.evaluate(() => {
    const e = window.ED, cv = e.cv, z0 = e.v.zoom, ev = (t, id, x, y) => cv.dispatchEvent(new PointerEvent(t, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true }));
    ev('pointerdown', 11, 300, 180); ev('pointerdown', 12, 360, 180); ev('pointermove', 12, 420, 180); ev('pointermove', 11, 240, 180); ev('pointerup', 11, 240, 180); ev('pointerup', 12, 420, 180);
    return [z0, e.v.zoom, e.items.length, e.pts.size];
  });
  ok(z[1] < z[0] * 0.5 && z[2] === 8 && z[3] === 0, 'two-finger pinch zooms the view without placing or selecting anything');
  await ctx.close();
}

const server = spawn(process.execPath, [join(root, 'dist', 'server.js'), '--port', String(PORT), '--dev'], { cwd: root, stdio: 'ignore' });
let browser, code = 1;
try {
  for (let i = 0; ; i++) {
    try { if ((await fetch(URL0)).ok) break; } catch (e) { /* not listening yet */ }
    if (i > 60) throw new Error('server did not start');
    await sleep(100);
  }
  browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  // never let a test page lock the real mouse cursor (see noPointerLock in lib.mjs)
  { const make = browser.newContext.bind(browser); browser.newContext = async (o) => { const c = await make(o); await c.addInitScript(() => { Element.prototype.requestPointerLock = undefined; document.exitPointerLock = () => {}; }); return c; }; }
  strings();
  await desktop(browser);
  await phone(browser);
  for (const e of errors) fails.push('page error: ' + e);
  console.log(`\nmapedit e2e: ${pass} passed, ${fails.length} failed`);
  for (const f of fails) console.log('  - ' + f);
  code = fails.length ? 1 : 0;
} catch (e) {
  console.log('\nmapedit e2e ABORTED: ' + (e.stack || e));
  for (const f of fails) console.log('  - ' + f);
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill();
}
process.exit(code);
