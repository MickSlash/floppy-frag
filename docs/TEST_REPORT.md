# Test report

Results of the last full run on the development PC (Windows 11, Node 24.21, Microsoft Edge headless).
Everything below was actually executed; nothing is estimated. What was **not** tested is listed at the end.

## Summary

| Suite | Command | Result |
|---|---|---|
| Unit + integration (Node) | `npm test` | **205 tests, 205 passed**, about 40 s |
| End-to-end: gameplay | `node test/e2e/play.e2e.mjs` | **54 checks, 54 passed**, 6 scenarios |
| End-to-end: Redline + ARC-X | `node test/e2e/weapons.e2e.mjs` | **43 checks, 43 passed**, 4 scenarios |
| End-to-end: SPIKE-X + Data Bomb | `node test/e2e/newwep.e2e.mjs` | **35 checks, 35 passed**, 3 scenarios |
| End-to-end: Map Editor | `node test/e2e/mapedit.e2e.mjs` | **126 checks, 126 passed** |
| End-to-end: Weapon Editor | `node test/e2e/wepedit.e2e.mjs` | **113 checks, 113 passed** |
| Firefox smoke test | `node test/e2e/firefox.mjs` | **13 checks, 13 passed** (Firefox 161, headless, real GPU through ANGLE) — **not re-run** after the SPIKE-X / Data Bomb change |
| Frame rate, real window | `node test/e2e/perf.mjs --slow` | 200 fps avg, 192+ fps 1% low on all 6 maps (display-limited), see PERFORMANCE.md — **not re-run** after the SPIKE-X / Data Bomb change |
| iOS 12 build, emulated | `node test/e2e/ios.e2e.mjs` | **9 checks, 9 passed** (Edge with WebGL 2, pointer events and newer functions removed; not a real iPad) |
| Build size gate | `npm run build` | client 269 836 bytes (18.3% of the floppy), budget 1 450 000: pass |
| Floppy image | `npm run build` | 1 474 560 bytes, FAT12, 3 files read back byte-identical |

`npm run e2e` runs the browser suites in sequence.

## What "end-to-end" means here

- A **real server process** (`dist/server.js`) and **real browser instances** (Microsoft Edge driven
  by playwright-core), talking over real WebSockets.
- The browsers are **headless with software WebGL (SwiftShader)**. This is an emulated environment:
  it proves the code paths work in a real browser engine, not how the game performs or feels on a device.
- "Mobile" scenarios use Edge's touch + mobile-viewport emulation with real multi-touch events
  injected through the DevTools protocol. **No physical phone or tablet was used.**
- Headless tabs throttle `requestAnimationFrame`, so the tests advance frames themselves through the
  game's `FF.step(n)` hook. Online scenarios pump frames in real time.
- Pointer lock is removed from every test page: Edge's headless mode on Windows can otherwise grab
  the real mouse cursor of the person using the PC.

## Unit and integration tests (`test/*.test.js`)

| File | Tests | Area |
|---|---:|---|
| `world.test.js` | 26 | movement, determinism, walls, tunnelling, steps, ramps, pads, teleporters, ray casts, doors |
| `weapons.test.js` | 26 | schema, sanitiser, power budget, share codes, hostile input, every fire kind and projectile flag |
| `maps.test.js` | 9 | built-in maps, binary and code round trips, garbage input, generator |
| `nav.test.js` | 14 | navigation graph, path finding over pads / teleporters / drops / gaps, map validation, 300 generated arenas |
| `sim.test.js` | 36 | damage, armour, spawn protection, headshots, lag compensation, explosions, hazards, respawn, all game modes, modifiers, medals |
| `bots.test.js` | 13 | all-bot matches on every map and 10 generated arenas, no wall hacks, skill levels, custom weapons, adaptive difficulty, autofill |
| `proto.test.js` | 13 | binary reader/writer, every event type, config, commands, snapshot deltas, 2 000-input fuzz per decoder |
| `redline.test.js` | 13 | heat, overheating, charged shots, prediction determinism, bots, v1 code compatibility, input-credit fix in Room |
| `arcx.test.js` | 10 | chain lightning rules, perfect charge window, vortex, v2 code compatibility, bots, pickups |
| `newwep.test.js` | 27 | SPIKE-X: hook rules, reel-in, contact hit, empty magazine, every way the cable breaks (wall, teleporter, weapon change, death, leaving, time, no progress), immunity, Double Trouble and its capped bonus, Spike Shower; Data Bomb: protocol switch, fuse and bounce, corruption field, inverted controls only in Party / Chaos, Error 404, Critical Bug; format 3 codes, budget idempotence, snapshot fields, determinism, triangle counts, bot tactics |
| `server.test.js` | 18 | handshake, lobbies, 8 clients, bots + humans, custom map and weapon sync, reconnection, kick, malformed input, rate limiting, latency, quick play, SPIKE-X and Data Bomb between two clients over a 60–260 ms jittery link |

Bugs found and fixed by these tests include: a power-budget bypass through ammo cost, NaN coordinates
from short map items, a jump pad with its parameters in the wrong field (Retro Lab), unreachable
platforms for bots on generated arenas, a Survival wave-clear block that never ran, kills credited
from a previous life, bots walking off after a teleporter, a client able to run at double speed by
flooding inputs, a doubled respawn timer, non-finite floats accepted in snapshots, a hook weapon whose
contact damage shrank every time it was sanitised again, and a two-protocol device that refused to
throw Protocol 21 on the tick after the switch button was released.

## End-to-end scenarios

**Gameplay** — offline from a `file://` URL with zero network requests, all 8 modes and all 6 maps
starting, pause, WebGL 1 fallback; two browsers in one lobby with a custom map and a custom weapon
synchronised, disconnection (a bot keeps the slot) and reconnection into the same player; 120 ms of
simulated latency each way (prediction immediate, error bounded); eight browser clients in one match;
touch controls on an emulated phone (joystick, look, fire, jump, auto-fire, pause, buttons inside the
screen); first run in Italian, tutorial completed with scripted input, settings persistence, language
switch, About showing the real build size.

**Redline + ARC-X** — triangle budgets; plasma, heat, lockout and cooling; charge ring and charged
ball; a bolt chaining through three robots with lightning drawn; perfect and late vortex releases;
two clients on the server seeing each other's charging, overheating, charged ball and perfect vortex;
the special-fire touch button and the wider Easy Fun window; both weapons and their controls in the
Weapon Editor; a new custom weapon combining chain, pull, perfect charge and heat.

**SPIKE-X + Data Bomb** — two browser clients on the real server in a small open arena: Alice hooks
Bob (Bob's client is told who is reeling him in, both draw the cable, banners on both sides, the
tether is gone afterwards, Bob loses at least 25 and survives), Alice switches to Protocol 21 (confirmed
by the server), throws, and the field exists on both clients with Bob marked as glitched; the Weapon
Editor shows the new components and cuts an absurd hook down exactly like the shared sanitizer; on an
emulated phone the switch button shows `20` / `21`, toggles the protocol, FIRE throws, the landing
preview and the field appear.

**Map Editor** — placing all 12 piece kinds with real mouse events, selection, drag, multi-select,
rotate, copy/paste, more than 100 undo steps, validation messages, navigation overlay, Generate Arena,
save / reload / load, share codes, file export and import, 15 malformed inputs, Test now and back,
touch placement on a 667×375 viewport.

**Weapon Editor** — every control, type switching, six recipes field by field, ten random weapons,
save / reload, share codes, hostile file imports (markup in names, prototype keys), test range and
back, touch.

## Not tested

- **SPIKE-X and Data Bomb**: everything above ran in Node or in headless Edge on the development PC.
  Nobody played them: balance, feel, readability of the effects and all twelve new sounds are
  unjudged. The latency tests delay and reorder-protect messages (WebSocket is TCP, so real packet
  loss appears as late bursts, which the 60–260 ms jitter imitates); no real bad network was used.
  The victim-side prediction of the pull is exercised by the two-client browser test but has no
  numeric error bound. Critical Bug visuals were only checked for "synchronised and no errors".

- **The iPad app (IPA)** compiles on GitHub's macOS runner (Xcode 26.6, arm64, minimum iOS 12.0) but
  was never installed or launched on any device or simulator.
- **The Android app (APK)** builds and its signature verifies on GitHub's runner (min SDK 16, v1+v2+v3
  signatures) but it was never installed on a device or emulator. Android 4.x was not tested in any form:
  the claim that Chrome 71 / Firefox 68 can run `/legacy.html` rests on their documented feature sets.
- **No physical devices**: no iPhone, iPad, Android phone or tablet; no real touchscreen, gyroscope,
  notch, battery or thermal behaviour.
- **No Safari.** Chromium (Edge) has the full suites; Firefox has a smoke test only (boot, WebGL 2,
  all six maps rendering 240 frames with bots, audio calls, a WebSocket to the server, no page errors;
  screenshot in `img/firefox-gameplay.png`) — nobody has played a match in Firefox by hand, and its
  mouse look, pointer lock and sound were not exercised. iOS-specific handling (audio
  unlock, missing pointer lock and fullscreen) is implemented from documentation, not verified.
- **Frame rate on slow hardware**: the only real-window measurement is on one fast desktop GPU.
- **Audio is not verified by ear**: tests only check that sound calls do not fail.
- **No human playtest**: fun, balance, readability for newcomers and the tutorial's clarity have not
  been judged by people. Bot-versus-bot matches are the only balance evidence.
- **Gamepad input** has no automated test.
- **16 players**: covered by the server benchmark with scripted clients, not by 16 browsers or people.
- **Long sessions**: no soak test beyond a few simulated minutes; no memory profiling of the client.
- **Real networks**: latency was simulated with a fixed delay and jitter; no packet-loss or mobile-network test.
- **The Docker image** was not built.
- `room.js` and the build script have no dedicated unit-test file (they are exercised by the server,
  Redline and end-to-end suites).

Use [PLAYTEST_CHECKLIST.md](PLAYTEST_CHECKLIST.md) for the manual part.
