// Runs every end-to-end suite one after the other and prints a summary.  npm run e2e
// (Headless Edge; pointer lock is disabled in all test pages so the tests never touch the real mouse.)
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { root } from './lib.mjs';

const suites = ['play.e2e.mjs', 'weapons.e2e.mjs', 'newwep.e2e.mjs', 'volt.e2e.mjs', 'blah.e2e.mjs', 'mapedit.e2e.mjs', 'wepedit.e2e.mjs', 'ios.e2e.mjs'];
let failed = 0;
const lines = [];
for (const s of suites) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [join(root, 'test', 'e2e', s)], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 });
  const out = (r.stdout || '') + (r.stderr || '');
  const pass = (out.match(/✔|^\s*ok\b|PASS /gm) || []).length;
  if (r.status !== 0) { failed++; process.stdout.write(out.split('\n').filter((l) => /✘|FAIL|Error/.test(l)).join('\n') + '\n'); }
  const tail = out.trim().split('\n').slice(-1)[0];
  lines.push(`${r.status === 0 ? 'PASS' : 'FAIL'}  ${s.padEnd(18)} ${((Date.now() - t0) / 1000).toFixed(0).padStart(4)} s   ${tail}`);
  void pass;
}
console.log(lines.join('\n'));
process.exit(failed ? 1 : 0);
