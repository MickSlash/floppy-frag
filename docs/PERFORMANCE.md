# Performance report

This report separates what was **measured** from what was **not**. Nothing here is an estimate
presented as a result.

## Summary against the targets

| Target | Status |
|---|---|
| 60–144 fps on modern PCs | **Measured, met on the development PC.** `node test/e2e/perf.mjs` in a visible Edge 158 window, 1280×720, WebGL 2, AMD Radeon RX 9060 XT, 8 players: **200 fps average and 192–196 fps 1% low on all six maps**, which is the refresh limit of the display (the game is vsync-bound, so the real headroom is higher). About 100 draw calls and 8–9 thousand triangles per frame. This is one fast desktop GPU; no low-end or integrated-only PC was measured in a full window. |
| 60 fps on mid-range phones, 30 fps on weak devices | **Not measured.** No physical phone or tablet was tested. With 4× CPU throttling (`--slow`, an emulation of a slow CPU only, with the same desktop GPU) the result stayed at 200 fps / 192 fps 1% low on every map. |
| Fast start | The client is one 246 KB file with no further requests; a first-time player is in a match about three clicks after the first screen (automated test: under 5 s including the browser's own latency under software rendering). |
| Low memory | Server: 103 MB RSS / 22 MB heap after the benchmark below. Client memory was not profiled. |
| Low network traffic | **Measured:** about 3.3 KB/s down and 0.9 KB/s up per player in an 8-player match (table below). |
| Light server | **Measured:** an 8-player match costs about 0.1 ms per 60 Hz tick, under 1% of one CPU core. |

## Server benchmark (measured)

`node test/bench.mjs` — 30 simulated seconds per row, scripted clients sending input every tick,
snapshots at 20 Hz. "Share of budget" is the average tick time divided by the 16.7 ms available.

CPU: AMD Ryzen 7 5700G with Radeon Graphics · Node v24.21.0 · win32 x64

| Scenario | avg tick | p99 tick | worst tick | share of 16.7 ms budget | down / client | up / client |
|---|---:|---:|---:|---:|---:|---:|
| Floppy Arena: 2 humans + 6 bots | 0.056 ms | 0.284 ms | 10.76 ms | 0.34% | 3.57 KB/s | 0.94 KB/s |
| Neon Factory: 2 humans + 6 bots | 0.051 ms | 0.262 ms | 12.16 ms | 0.30% | 3.53 KB/s | 0.94 KB/s |
| Sky Islands: 2 humans + 6 bots | 0.040 ms | 0.154 ms | 11.52 ms | 0.24% | 3.39 KB/s | 0.94 KB/s |
| Tiny Town: 2 humans + 6 bots | 0.037 ms | 0.150 ms | 6.68 ms | 0.22% | 3.58 KB/s | 0.94 KB/s |
| Retro Lab: 2 humans + 6 bots | 0.036 ms | 0.144 ms | 7.87 ms | 0.21% | 3.59 KB/s | 0.94 KB/s |
| Gravity Pit: 2 humans + 6 bots | 0.029 ms | 0.197 ms | 2.27 ms | 0.17% | 3.50 KB/s | 0.94 KB/s |
| Floppy Arena: 8 humans, no bots | 0.019 ms | 0.075 ms | 0.33 ms | 0.12% | 3.74 KB/s | 0.94 KB/s |
| Neon Factory: 16 players (4 humans + 12 bots) | 0.050 ms | 0.249 ms | 3.76 ms | 0.30% | 5.25 KB/s | 0.94 KB/s |
| Neon Factory: 16 humans | 0.047 ms | 0.172 ms | 0.67 ms | 0.28% | 5.62 KB/s | 0.94 KB/s |

| Map | collision solids | nav nodes | nav build |
|---|---:|---:|---:|
| Floppy Arena | 30 | 2084 | 3.0 ms |
| Neon Factory | 40 | 2360 | 3.5 ms |
| Sky Islands | 40 | 920 | 3.3 ms |
| Tiny Town | 53 | 2482 | 4.4 ms |
| Retro Lab | 67 | 2152 | 4.1 ms |
| Gravity Pit | 31 | 1196 | 2.2 ms |

Process memory after the runs: RSS 104 MB, heap used 26 MB.

Notes:
- The "worst tick" values of 12–26 ms are the one-off construction of the bot navigation graph on the
  first tick of a match (see the second table); steady-state p99 is under 1 ms for 8 players.
- At 0.1 ms per tick a single core has room for well over a hundred 8-player matches; the practical
  limit will be memory and bandwidth. This was not load-tested with that many real connections.
- Bandwidth excludes WebSocket/TCP/TLS framing (a few bytes per message at 20 + 60 messages/s).

## Client measurements available

| What | Result | How |
|---|---|---|
| CPU time per frame, Floppy Arena, 8 players | about 0.8 ms | 900 frames stepped back to back in the development PC's browser (real GPU), 800×600 |
| Displayed frame rate, same scene | about 85 fps | HUD frame counter in an embedded browser view |
| Draw calls / triangles, typical | 77–90 draw calls, about 6 700 triangles | renderer counters (also shown by the in-game diagnostics panel) |
| Works on WebGL 1 | yes | automated test with WebGL 2 disabled |
| Runs under pure software rendering | yes | all end-to-end tests use SwiftShader |

The in-game diagnostics panel (Settings → Graphics → "Show performance numbers", or F3) shows FPS,
frame time, ping, draw calls, triangles, entities, network traffic, build size and server tick time,
so the same numbers can be read on any device during a playtest.

## How to measure on real hardware

```
node test/e2e/perf.mjs          # opens a real Edge window for ~1 minute; leave the PC alone meanwhile
node test/e2e/perf.mjs --slow   # also with 4x CPU throttling (emulation, not a phone)
```

For phones and tablets: start the server, open the game on the device, enable the diagnostics panel
and note FPS and frame time on each map with 8 players, with the Low / Medium / High presets, with
and without "Keep it smooth automatically" and "Battery saver". Record the results in
[PLAYTEST_CHECKLIST.md](PLAYTEST_CHECKLIST.md).

## What keeps it fast

- A level is two draw calls (static mesh with baked lighting + translucent pieces); no textures.
- Particles and beams are two batched draw calls from one pool with a fixed cap.
- No per-frame allocations in the collision, ray-cast and snapshot hot paths.
- Dynamic resolution drops the render scale when frames run long and restores it when there is
  headroom; presets cap device pixel ratio and particle density; the battery saver halves the frame rate.
- Snapshots are delta-compressed per client; positions are 16-bit, angles 16/8-bit; hit events go
  only to the two players involved.
