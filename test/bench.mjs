// Server-side benchmark (pure Node, no browser): simulation cost per tick and network traffic per client.
//   node test/bench.mjs            prints a Markdown table (used in docs/PERFORMANCE.md)
import os from 'node:os';
import { builtinMap, MAP_NAMES } from '../src/shared/maps.js';
import { Room } from '../src/shared/room.js';
import { Writer, Reader } from '../src/shared/util.js';
import { writeCmd } from '../src/shared/proto.js';
import { buildWorld } from '../src/shared/world.js';
import { buildNav } from '../src/shared/nav.js';

/** One match with `humans` scripted clients and bots filling up to `total`, simulated for `secs` seconds. */
function run(map, humans, total, secs) {
  const room = new Room({ map: builtinMap(map), mode: 0, bots: total, skill: 2, seed: 11, score: 9999, time: 0 }, { snapEvery: 3 });
  const clients = [];
  for (let i = 0; i < humans; i++) {
    const c = { name: 'H' + i, assist: 1, bytes: 0, msgs: 0, seq: 0, send(b) { this.bytes += b.length; this.msgs++; } };
    c.p = room.join(c);
    clients.push(c);
  }
  const ticks = secs * 60, times = new Float64Array(ticks);
  let up = 0;
  for (let t = 0; t < ticks; t++) {
    for (const c of clients) {
      const w = new Writer(16);
      c.seq = (c.seq + 1) & 65535;
      w.u16(c.seq).u32(room.sim.tick).u8(1);
      writeCmd(w, { b: t % 90 < 45 ? 1 : 0, w: 255, f: 127, s: t % 200 < 100 ? 60 : -60, yaw: t * 0.02 + c.p.id, pitch: 0 });
      const b = w.out();
      up += b.length + 1;
      room.onInput(c.p.id, new Reader(b));
    }
    const t0 = performance.now();
    room.tick();
    times[t] = performance.now() - t0;
  }
  const sorted = Array.from(times).sort((a, b) => a - b);
  return {
    avg: sorted.reduce((a, b) => a + b, 0) / ticks, p99: sorted[Math.floor(ticks * 0.99)], max: sorted[ticks - 1],
    down: clients.length ? clients.reduce((a, c) => a + c.bytes, 0) / clients.length / secs : 0,
    up: clients.length ? up / clients.length / secs : 0,
  };
}

console.log(`CPU: ${os.cpus()[0].model.trim()} · Node ${process.version} · ${os.platform()} ${os.arch()}\n`);
run(0, 2, 8, 5);   // warm up the JIT
console.log('| Scenario | avg tick | p99 tick | worst tick | share of 16.7 ms budget | down / client | up / client |');
console.log('|---|---:|---:|---:|---:|---:|---:|');
const row = (name, r) => console.log(`| ${name} | ${r.avg.toFixed(3)} ms | ${r.p99.toFixed(3)} ms | ${r.max.toFixed(2)} ms | ${(r.avg / 16.667 * 100).toFixed(2)}% | ${(r.down / 1024).toFixed(2)} KB/s | ${(r.up / 1024).toFixed(2)} KB/s |`);
for (let m = 0; m < 6; m++) row(`${MAP_NAMES[m]}: 2 humans + 6 bots`, run(m, 2, 8, 30));
row('Floppy Arena: 8 humans, no bots', run(0, 8, 8, 30));
row('Neon Factory: 16 players (4 humans + 12 bots)', run(1, 4, 16, 30));
row('Neon Factory: 16 humans', run(1, 16, 16, 30));

console.log('\n| Map | collision solids | nav nodes | nav build |');
console.log('|---|---:|---:|---:|');
for (let m = 0; m < 6; m++) {
  const w = buildWorld(builtinMap(m)), t0 = performance.now(), nav = buildNav(w);
  console.log(`| ${MAP_NAMES[m]} | ${w.solids.length} | ${nav.x.length} | ${(performance.now() - t0).toFixed(1)} ms |`);
}
const mem = process.memoryUsage();
console.log(`\nProcess memory after the runs: RSS ${(mem.rss / 1048576).toFixed(0)} MB, heap used ${(mem.heapUsed / 1048576).toFixed(0)} MB.`);
