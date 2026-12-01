# FLOPPY FRAG — engine architecture

Everything is custom: no engine, no framework, no runtime dependency. The client is one HTML file
(inline CSS + one minified script); the server is one JavaScript file for Node.js. Both are built
from the same sources and both fit on the floppy image.

```
src/shared/   simulation: identical code in the browser, on the server and in the tests
  defs.js       constants: item types, buttons, modes, modifiers, events, message ids
  util.js       seeded RNG, binary Writer/Reader, base64url, name cleaning
  world.js      level collision (boxes + ramps), character movement, ray casts, doors
  weapons.js    weapon schema, the 12 built-ins, validation + power budget, codes, weapon state machine
  maps.js       themes, the 6 maps (as recipes), seeded arena generator, binary map format + codes
  nav.js        automatic bot navigation graph, A*, map validity/reachability check
  sim.js        authoritative match: players, shooting, projectiles, pickups, modes, modifiers
  bots.js       bot perception, goals, path following, aiming, personalities, difficulty
  proto.js      wire encoding: match config, events, delta snapshots, input commands
  room.js       one match + its clients: input queues, snapshots, lag compensation, bot takeover
src/client/
  main.js       boot, frame loop, dynamic resolution, battery saver
  gl.js         WebGL 2/1 renderer, shaders, matrices, procedural mesh builder
  models.js     level mesh, robot parts, weapon parts, projectiles, pickups (all generated)
  fx.js         particles, beams, debris (two batched draw calls)
  audio.js      synthesiser voice, named effects, generative music and ambience
  game.js       client match: prediction, reconciliation, interpolation, events, rendering
  hud.js        2D canvas HUD, scoreboard, accessibility indicators, diagnostics
  input.js      keyboard/mouse, multitouch controls with editable layout, gamepad
  net.js        WebSocket session, lobby messages, ping, reconnection
  ui.js         menus, lobby, settings, about
  i18n.js       English/Italian strings, persistent settings, the three play-style presets
  tutorial.js   interactive tutorial
  mapedit.js    map editor          wepedit.js   weapon editor
src/server/
  ws.js         RFC 6455 WebSocket server on node:http (no dependency)
  server.js     HTTP (serves the client, /health), lobbies, matchmaking, reconnection, abuse limits
tools/
  build.mjs     bundle + minify + size budget check + size report + floppy image
  mkfloppy.mjs  FAT12 image writer and an independent reader used for verification
```

## One simulation, three places

`Sim` (sim.js) is the only implementation of the game rules. It runs:

1. on the dedicated server, inside a `Room`, for online play;
2. **inside the browser**, inside the very same `Room` class, for offline play, training, the
   tutorial and editor test runs. The client talks to that local room through an in-memory loopback
   that carries the same binary messages a WebSocket would. There is therefore a single client code
   path: offline play exercises the real protocol, prediction and interpolation on every frame;
3. in the Node test suite, headless.

Consequences: no "fake multiplayer" code, the bots are the same online and offline, and the server
runtime is automatically small enough to ship on the floppy (it is mostly code the client already has).

## Fixed tick, client prediction, reconciliation

- The simulation ticks at **60 Hz** (`DT = 1/60`). One input command = one tick of movement.
- The client samples input at 60 Hz, applies it immediately with `pmove()` + `wepStep()` (the same
  functions the server runs), stores the command with a sequence number and sends it (8 bytes).
- Commands carry angles quantised exactly as on the wire (`quantCmd`), so client and server feed
  bit-identical numbers into the same code.
- Every snapshot contains the full-precision state of the receiving player plus the last processed
  sequence number. The client rewinds to that state and replays the commands the server has not
  seen yet. The visible correction is smoothed (`ex/ey/ez` decays in ~100 ms); errors over 3 m snap.
- Firing is predicted cosmetically (muzzle flash, recoil, sound, tracer). Damage, ammunition and
  hits are decided by the server only; the hit marker appears when the server confirms the hit.
- Other players are rendered `2 × snapshot interval + 1.5 ticks` in the past and interpolated
  between snapshots (no extrapolation). Projectiles are spawned by events and integrated locally
  between server events (bounces, homing corrections, end).
- **Lag compensation**: each input states which server tick the client was looking at. For hitscan
  the server rewinds the other players to that tick using a 64-tick history, capped at 18 ticks
  (300 ms) so high ping cannot be abused.
- The server consumes one command per tick per player (two when a small backlog builds up) from a
  queue of at most 12: a client cannot move faster than real time by flooding inputs.

## Rendering

- One vertex format (position, normal, colour + emissive, face UV + face size), one lit/fogged
  shader for all solids, a sky shader and a batched quad shader for particles and beams.
  Shaders are GLSL ES 1.00 so the same program compiles on WebGL 2 and WebGL 1.
- **No textures at all.** Surfaces are vertex-coloured; the fragment shader draws panel seams and
  darkened face edges from the face UV/size, which gives the chunky outlined look for free.
- Static level geometry is baked into one mesh with point lights pre-multiplied into vertex colours;
  translucent pieces (hazards, portals) go into a second mesh. A level is two draw calls.
- Characters are five reusable part meshes animated with matrices (walk cycle, squash on landing,
  aim pitch, recoil, reload wiggle); when eliminated they fall apart into the same parts.
- Weapons are assembled from 8 bodies and 12 optional parts by `weaponMesh(def)`: built-in and
  player-made weapons use the same generator, so any editor creation has a model.
- Particles live in one pool (1 400 max) and are drawn in two batches (additive glow, alpha).
- Dynamic resolution lowers the render scale when frames run long and raises it again when there
  is headroom; presets cap the device pixel ratio (1 / 1.5 / 2) and particle density.

## Audio

`Sound.tone()` is the only voice: an oscillator with a pitch sweep and/or filtered noise through an
exponential envelope, optionally positioned with a PannerNode. Each weapon mode stores five numbers
(waveform, start pitch, end pitch, length, noise) that drive this voice, which is how the Weapon
Editor designs sounds and why weapons are recognisable by ear. Music is a 64-step sequencer whose
tempo, key, scale, drum and note patterns are derived from the map theme.

## Bots

`buildNav()` samples every standable 1 m cell of a level, links neighbours (walk, drop, jump,
running jump across gaps), traces jump pads ballistically and links teleporters. This runs for any
map, including editor and generated ones, in a few milliseconds. `checkMap()` uses the same graph
to verify that spawn points can reach each other.

A bot is an ordinary player whose input command comes from `botThink()`: it sees only enemies
inside its field of view with a clear ray (plus very close ones, shooters it can hear and whoever
just hit it), reacts after a delay, aims with smoothed error and a turn-rate limit, and fires in
bursts. Skill (Beginner…Nightmare) interpolates the reaction, error, turn-rate, spread and damage
tables; adaptive difficulty shifts the effective skill with the human's results. Personality
changes preferred range, cover use, weapon taste and movement. Weapon choice is scored from the
weapon's numbers (`weaponScore`), so bots can use weapons they have never seen.

## Data formats

- **Map**: list of items `[type, x, y, z, sx, sy, sz, rot, colour, arg]` on a 0.5 m grid. Binary:
  12 bytes per item (the six built-in maps are about 1 KB each). Share code = `M` + base64url.
- **Weapon**: ~70 bytes. Share code = `W` + base64url. Weapons are data only; `sanitizeWeapon`
  clamps every field and applies a power budget, on the client and again on the server.
- **Network**: see [PROTOCOL.md](PROTOCOL.md).

## Security model

The server trusts nothing: inputs are clamped, rate-limited and consumed in real time; movement,
health, damage, ammunition, score and match state exist only on the server; custom maps and weapons
are decoded, sanitised and validated server-side before a match starts; malformed messages are
counted as strikes and close the connection. User-made content never contains code and names are
inserted into the page as text only.
