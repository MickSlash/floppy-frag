// Measures what each concept-art weapon adds to the minified client, by bundling the client in memory
// with that weapon's model generator and definition removed. Nothing is written to dist/.
//   node tools/weapon-cost.mjs
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
/** Remove `function name(...) {...}` (brace matched) and leave a stub. */
function stub(src, name) {
  const a = src.indexOf('function ' + name + '(');
  if (a < 0) throw new Error('no function ' + name);
  let i = src.indexOf('{', src.indexOf(')', a)), depth = 0;
  for (; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) break; }
  return src.slice(0, a) + 'function ' + name + '() { return null; }' + src.slice(i + 1);
}
/** Remove one W('Name', ...) entry from the built-in list. */
function dropWeapon(src, name) {
  const a = src.indexOf("  W('" + name + "'");
  if (a < 0) throw new Error('no weapon ' + name);
  let i = src.indexOf('(', a), depth = 0;
  for (; i < src.length; i++) { if (src[i] === '(') depth++; else if (src[i] === ')' && --depth === 0) break; }
  return src.slice(0, a) + src.slice(src.indexOf('\n', i) + 1);
}
async function size(edit) {
  const r = await build({
    entryPoints: [join(root, 'src/client/main.js')], bundle: true, minify: true, format: 'iife', target: 'es2020', write: false, legalComments: 'none', charset: 'utf8',
    plugins: [{ name: 'edit', setup(b) { b.onLoad({ filter: /(models|weapons)\.js$/ }, (x) => ({ contents: edit(readFileSync(x.path, 'utf8').replace(/\r\n/g, '\n'), x.path), loader: 'js' })); } }],
  });
  return r.outputFiles[0].contents.length;
}
const full = await size((s) => s);
const noRedModel = await size((s, p) => (p.endsWith('models.js') ? stub(s, 'redline') : s));
const noRed = await size((s, p) => (p.endsWith('models.js') ? stub(s, 'redline') : dropWeapon(s, 'R-144 Redline')));
const noArcModel = await size((s, p) => (p.endsWith('models.js') ? stub(s, 'arcx') : s));
const noArc = await size((s, p) => (p.endsWith('models.js') ? stub(s, 'arcx') : dropWeapon(s, 'ARC-X Emerald Storm')));
const stubs = (names) => (s, p) => (p.endsWith('models.js') ? names.reduce(stub, s) : s);
const noSpikeModel = await size(stubs(['spikex', 'spike']));
const noSpike = await size((s, p) => (p.endsWith('models.js') ? stubs(['spikex', 'spike'])(s, p) : dropWeapon(s, 'SPIKE-X')));
const noBombModel = await size(stubs(['bombGun', 'bomb', 'glyphMesh', 'zigMesh']));
const noBomb = await size((s, p) => (p.endsWith('models.js') ? stubs(['bombGun', 'bomb', 'glyphMesh', 'zigMesh'])(s, p) : dropWeapon(s, 'Data Bomb')));
const noVoltModel = await size(stubs(['volt']));
const noVolt = await size((s, p) => (p.endsWith('models.js') ? stubs(['volt'])(s, p) : dropWeapon(s, 'VOLT-CLUSTER')));
const noBlahModel = await size(stubs(['blah']));
const noBlah = await size((s, p) => (p.endsWith('models.js') ? stubs(['blah'])(s, p) : dropWeapon(s, 'BLAST-BLAH')));
console.log(`client script, minified: ${full} bytes`);
console.log(`R-144 Redline         model ${full - noRedModel} bytes, model + definition ${full - noRed} bytes`);
console.log(`ARC-X Emerald Storm   model ${full - noArcModel} bytes, model + definition ${full - noArc} bytes`);
console.log(`SPIKE-X               model (gun + shared spike) ${full - noSpikeModel} bytes, model + definition ${full - noSpike} bytes`);
console.log(`Data Bomb             model (device + display glyphs) ${full - noBombModel} bytes, model + definition ${full - noBomb} bytes`);
console.log(`VOLT-CLUSTER          model ${full - noVoltModel} bytes, model + definition ${full - noVolt} bytes`);
console.log(`BLAST-BLAH            model (gun, lettering, characters) ${full - noBlahModel} bytes, model + definition ${full - noBlah} bytes`);
console.log('(mechanics, effects, sounds, HUD, texts, editor rows, bot logic and protocol of the last three are shared code: see docs/SIZE_REPORT.md)');
