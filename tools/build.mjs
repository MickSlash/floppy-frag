// Build pipeline: bundle + minify the client into ONE self-contained HTML file, bundle the server,
// enforce the floppy budget (the build FAILS above 1,450,000 bytes), write the per-component size
// report and produce a real 1.44 MB FAT12 floppy image.
//   node tools/build.mjs            full build
//   node tools/build.mjs --no-img   skip the floppy image
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeFloppy, readFloppy } from './mkfloppy.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const BUDGET = 1_450_000, FLOPPY = 1_474_560;
const dist = join(root, 'dist');
mkdirSync(dist, { recursive: true });

/** Minify the GLSL inside template literals (strip indentation and blank lines). */
const glsl = {
  name: 'glsl-min',
  setup(b) {
    b.onLoad({ filter: /gl\.js$/ }, (a) => ({
      contents: readFileSync(a.path, 'utf8').replace(/`\n([\s\S]*?)`/g, (m, s) => '`' + s.split('\n').map((l) => l.trim()).filter(Boolean).join('\n') + '`'),
      loader: 'js',
    }));
  },
};

const client = await build({
  entryPoints: [join(root, 'src/client/main.js')], bundle: true, minify: true, format: 'iife', target: 'es2020',
  write: false, metafile: true, legalComments: 'none', charset: 'utf8', plugins: [glsl],
});
const js = client.outputFiles[0].text.replace(/<\/script/g, '<\\/script');
let html = readFileSync(join(root, 'src/client/index.html'), 'utf8');
// minify the inline CSS and collapse whitespace between tags
html = html.replace(/<style>([\s\S]*?)<\/style>/, (m, css) => '<style>' + css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s*\n\s*/g, '').replace(/\s*([{};,>])\s*/g, '$1').replace(/;}/g, '}') + '</style>')
  .replace(/>\s*\n\s*</g, '><').replace('/*JS*/', () => js);
// stamp the real size of the file into itself (fixed-width field, so the size does not change)
html = html.replace('__BUILD_SIZE__', String(Buffer.byteLength(html)).padEnd(14));
writeFileSync(join(dist, 'index.html'), html);
const clientSize = statSync(join(dist, 'index.html')).size;

// iPad app variant (not on the floppy): same game compiled down to the syntax of iOS 12 WebKit, with the
// compatibility layer in front of it and the public server as the default address.
{
  const old = await build({
    entryPoints: [join(root, 'src/client/main.js')], bundle: true, minify: true, format: 'iife', target: 'es2018',
    write: false, legalComments: 'none', charset: 'utf8', plugins: [glsl],
  });
  const shim = (await build({ entryPoints: [join(root, 'ios/legacy.js')], minify: true, target: 'es5', write: false, legalComments: 'none' })).outputFiles[0].text;
  const pre = `window.FF_SERVER=${JSON.stringify(process.env.FF_SERVER || 'https://floppy-frag-eu.onrender.com')};`;
  const esc = (t) => t.replace(/<\/script/g, '<\\/script');
  const page = (first) => html.replace('<script>' + js, () => '<script>' + esc(first + shim) + '</script><script>' + esc(old.outputFiles[0].text));
  writeFileSync(join(dist, 'legacy.html'), page(''));      // served by the server to old browsers
  writeFileSync(join(dist, 'app.html'), page(pre));        // bundled inside the iOS and Android apps
}

const server = await build({
  entryPoints: [join(root, 'src/server/server.js')], bundle: true, minify: true, format: 'cjs', platform: 'node', target: 'node20',   // CommonJS: runs as a bare .js file (floppy, Docker) on Node 20+
  outfile: join(dist, 'server.js'), legalComments: 'none', metafile: true,
});
// the repository root is an ES-module package; mark dist/ as CommonJS so `node dist/server.js` works from here too
writeFileSync(join(dist, 'package.json'), JSON.stringify({ type: 'commonjs' }));
const serverSize = statSync(join(dist, 'server.js')).size;

// ---- size report per component (bytes each source file contributes to the minified bundle)
const GROUPS = [
  ['Rendering & 3D engine', /client\/(gl|models|fx)\.js$/], ['Gameplay & physics', /shared\/(sim|world|weapons|defs|util)\.js$/],
  ['Multiplayer client', /(client\/net|shared\/(proto|room))\.js$/], ['Bots & AI', /shared\/(bots|nav)\.js$/],
  ['Map editor', /client\/mapedit\.js$/], ['Weapon editor', /client\/wepedit\.js$/],
  ['UI, HUD, input & tutorial', /client\/(ui|hud|i18n|input|tutorial|main|game)\.js$/], ['Procedural audio', /client\/audio\.js$/], ['Maps & content', /shared\/maps\.js$/],
];
const inputs = Object.values(client.metafile.outputs)[0].inputs;
const rows = GROUPS.map(([name]) => [name, 0]);
let other = 0;
const perFile = [];
for (const [file, info] of Object.entries(inputs)) {
  const f = file.replace(/\\/g, '/'), i = GROUPS.findIndex(([, re]) => re.test(f));
  if (i >= 0) rows[i][1] += info.bytesInOutput; else other += info.bytesInOutput;
  perFile.push([f, info.bytesInOutput]);
}
const jsBytes = Buffer.byteLength(js), shell = clientSize - jsBytes;
rows.push(['HTML + CSS shell', shell]);
if (other) rows.push(['Other', other]);
const pct = (n) => (n / FLOPPY * 100).toFixed(2) + '%';
let md = `# Size report\n\nGenerated by \`tools/build.mjs\`. Sizes are real bytes on disk (no gzip/Brotli).\n\n`;
md += `| | Bytes | Share of floppy |\n|---|---:|---:|\n| **Client (dist/index.html)** | **${clientSize}** | **${pct(clientSize)}** |\n| Budget | ${BUDGET} | ${pct(BUDGET)} |\n| Floppy capacity | ${FLOPPY} | 100% |\n| Server bundle (dist/server.js, bonus) | ${serverSize} | ${pct(serverSize)} |\n| Client + server | ${clientSize + serverSize} | ${pct(clientSize + serverSize)} |\n\n`;
md += `## Client by component (minified)\n\n| Component | Bytes |\n|---|---:|\n` + rows.map(([n, b]) => `| ${n} | ${b} |`).join('\n') + `\n| **Total** | **${clientSize}** |\n\n`;
md += `## Client by source file (minified)\n\n| File | Bytes |\n|---|---:|\n` + perFile.sort((a, b) => b[1] - a[1]).map(([f, b]) => `| ${relative('.', f).replace(/\\/g, '/')} | ${b} |`).join('\n') + '\n';
mkdirSync(join(root, 'docs'), { recursive: true });
writeFileSync(join(root, 'docs/SIZE_REPORT.md'), md);

console.log(`client  dist/index.html  ${clientSize} bytes  (${pct(clientSize)} of a floppy, budget ${BUDGET})`);
console.log(`server  dist/server.js   ${serverSize} bytes`);
for (const [n, b] of rows) console.log(`  ${n.padEnd(28)} ${String(b).padStart(8)}`);
if (clientSize > BUDGET) { console.error(`\nBUILD FAILED: client is ${clientSize - BUDGET} bytes over the ${BUDGET}-byte floppy budget.`); process.exit(1); }

if (!process.argv.includes('--no-img')) {
  const readme = `FLOPPY FRAG\r\n===========\r\nA complete multiplayer 3D arena shooter on one floppy disk.\r\n\r\nPLAY:   open INDEX.HTM in a modern web browser.\r\nSERVER: node SERVER.JS   (Node.js 20+), then browse to http://localhost:8080\r\n        (the server looks for INDEX.HTM / index.html next to it)\r\n        If Node refuses the upper-case name, copy the file to your disk as\r\n        server.cjs (with INDEX.HTM beside it) and run: node server.cjs\r\n\r\nClient: ${clientSize} bytes. Server: ${serverSize} bytes.\r\n`;
  const files = [['INDEX.HTM', readFileSync(join(dist, 'index.html'))], ['SERVER.JS', readFileSync(join(dist, 'server.js'))], ['README.TXT', Buffer.from(readme)]];
  const img = makeFloppy(files, 'FLOPPYFRAG');
  writeFileSync(join(dist, 'floppyfrag.img'), img);
  // verify by reading the image back with an independent FAT12 parser
  const back = readFloppy(readFileSync(join(dist, 'floppyfrag.img')));
  for (const [name, data] of files) {
    const f = back.files.find((x) => x.name === name);
    if (!f || Buffer.compare(f.data, data)) { console.error('BUILD FAILED: floppy image verification failed for ' + name); process.exit(1); }
  }
  console.log(`floppy  dist/floppyfrag.img  ${img.length} bytes, FAT12, ${back.files.length} files verified, ${back.freeBytes} bytes free`);
}
