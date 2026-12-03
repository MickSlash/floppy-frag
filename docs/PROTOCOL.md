# FLOPPY FRAG network protocol (version 8)

Version history: 3 first release · 4 charge and heat state, projectile charge, `VENT` event (R-144 Redline) ·
5 `CHAIN` event (ARC-X Emerald Storm), weapon format 3 ·
6 tether, protocol and glitch state in the own block, events 20–25 (SPIKE-X, Data Bomb), weapon format 4, up to 28 weapons ·
7 special-fire rounds, cooldown, core energy and Overcharge time in the own block, events 26–27, the globe bit of
`PSPAWN`, `PEND` code 2 (VOLT-CLUSTER), weapon format 5, up to 30 weapons ·
8 weapon format 6 (manual special mode, rate bonus, energy per kill, characters: BLAST-BLAH), the `OC` event is also
sent when the mode is started by hand; no new messages or fields on the wire.

Source of truth: `src/shared/defs.js` (ids, constants), `src/shared/proto.js` (byte layouts),
`src/shared/room.js` (match logic), `src/server/server.js` (lobby), `src/server/ws.js` (transport).
If this document and the code disagree, the code wins. `PROTO` in `defs.js` is bumped on every wire change.

## 1. Transport

- WebSocket (RFC 6455) on any path of the HTTP port (`ws://host:8080/`, or `wss://` behind a TLS proxy).
- **Binary frames only.** A text frame closes the connection with 1003. One WebSocket message = one protocol
  message. The first byte is the message id.
- All integers are **little-endian**. `str` = `u8` byte length + UTF-8 (max 255 bytes). `blob` = `u16` length + bytes.
  `f32` = IEEE 754 single.
- Maximum message size: **65536 bytes** (also across fragments). Larger messages close the connection with 1009.
- Client frames must be masked (as every browser does); unmasked frames, reserved bits and unknown opcodes close
  with 1002. Fragmented messages and ping/pong control frames are supported.
- The server sends a WebSocket ping every 15 s and drops connections that have been silent (no message at all)
  for 45 s. Browsers answer pings automatically; clients should also send `C.PING` once a second or so.
- No sub-protocol, no extensions (no permessage-deflate).

### Message ids

| Client → server | id | Server → client | id |
|---|---|---|---|
| `C.HELLO` | 1 | `S.WELCOME` | 1 |
| `C.INPUT` | 2 | `S.START` | 2 |
| `C.PING` | 3 | `S.SNAP` | 3 |
| `C.LOBBY` | 4 | `S.PONG` | 4 |
| | | `S.LOBBY` | 5 |
| | | `S.ERR` | 6 |

`S.WELCOME`, `S.LOBBY`, `S.ERR` and `C.LOBBY` are `u8 id` followed by UTF-8 JSON up to the end of the message.

## 2. HELLO / WELCOME

```
C.HELLO   u8 id=1 | u8 PROTO (5) | str name | str token
S.WELCOME u8 id=1 | JSON {"id": 7, "token": "<32 hex chars>", "name": "Alice"}
```

- `name` is passed through `cleanName` (control characters and `< > & " '` removed, trimmed, max 16 characters);
  an empty result becomes `Player`.
- `token` is `''` for a new identity or the token of a previous `WELCOME` to reconnect (section 9).
- `id` is the **member id** used in lobby JSON (`host`, `you`, `players[].id`, `kick`). It is not the in-match
  player id (that one comes with `S.START`).
- Wrong `PROTO` → `S.ERR {"e":"version","proto":5}` and close (1002).
- Any message other than `HELLO` before the welcome, or a second `HELLO` after it, is a strike (section 10).

## 3. Lobby

```
C.LOBBY u8 id=4 | JSON {"op": "...", ...}
S.LOBBY u8 id=5 | JSON <lobby state> | null
```

### Ops

| op | fields | who / when | effect |
|---|---|---|---|
| `quick` | `assist?` 0–2 | anyone | Join a public lobby with a free slot (one that is mid-match is preferred). If there is none, create a public quick-play lobby (random built-in map, mode 0, 6 bots, skill 1, adaptive, maxAssist 2) and start it at once. Quick-play lobbies start and cycle automatically. |
| `create` | `pub` bool | anyone | New lobby in state `lobby`, sender is host. Leaves the current lobby first. |
| `join` | `code` | anyone | Join by code (case-insensitive). Errors `nolobby`, `full`. Joining a lobby whose match is running enters the match immediately. |
| `leave` | | member | Leave; the sender receives `S.LOBBY null`. |
| `set` | see below | host, state `lobby` or `end` | Change settings. All fields are validated first; on error nothing is applied. |
| `team` | `t` 0/1/2 | member | Preferred team for the next team match (0 = auto). |
| `ready` | `r` bool | member | Ready flag. |
| `assist` | `a` 0/1/2 | member | Personal aim-assist level (the match clamps it to `maxAssist`). No lobby broadcast. |
| `start` | `force?` bool | host, state `lobby` | Start the match. Without `force` every other connected member must be ready (`notready`). In state `end` it behaves like `rematch`. |
| `kick` | `id` | host | Remove a member: they get `S.ERR {"e":"kicked"}` then `S.LOBBY null`; their connection stays open. |
| `vote` | `map` 0–5 | member, state `end` | Vote for the next built-in map (one vote per member, last one counts). |
| `rematch` | | host, state `end` | Skip the countdown and start the next match now. |

`set` fields (all optional; numbers are truncated to integers and clamped):

| field | range | notes |
|---|---|---|
| `map` | 0–5 | built-in map index; clears a custom map |
| `mapCode` | string `M…` | custom map share code. Must decode (`mapFromCode`) and pass `checkMap(map).ok`, else `S.ERR {"e":"badmap","errs":[…]}` (`errs` are `checkMap` codes such as `nospawn`, `nofloor`, `spawnblocked:i`, `spawnisolated:i`, or `decode`) |
| `mode` | 0–7 | dm, tdm, gg, insta, koth, surv, party, sand |
| `mods` | bitmask | passed through `sanitizeMods` |
| `bots` | 0–15 | target player count that bots fill up to |
| `skill` | 0–4 | |
| `adaptive` | bool | |
| `maxAssist` | 0–2 | |
| `time` | 0 or 60–1800 s, `null` | 0 = no limit, `null` = mode default |
| `score` | 0–200 | 0 = mode default |
| `weapons` | array of ≤ 12 strings `W…` | custom weapon share codes; replaces the list. A bad entry → `S.ERR {"e":"badweapon","i":index}` |
| `pub` | bool | listed for quick play |

Lobby codes are 5 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no `0 O 1 I`).

### Lobby state

Broadcast to every connected member whenever something changes, and once a second during the end-of-match countdown:

```json
{
  "code": "K7QWZ", "pub": false, "host": 7, "you": 9, "state": "lobby",
  "cfg": { "map": 0, "mapName": "Floppy Arena", "custom": false, "mode": 0, "mods": 0, "bots": 6, "skill": 1,
           "adaptive": true, "maxAssist": 2, "time": null, "score": 0, "weapons": ["Zapinator"] },
  "players": [ { "id": 7, "name": "Alice", "team": 0, "ready": false, "on": true, "ping": 42 } ],
  "votes": { "2": 1 },
  "next": 0
}
```

- `state`: `lobby` (waiting), `game` (match running), `end` (results screen).
- `cfg.time`: `null` = mode default. `cfg.weapons`: names of the custom weapons only. `cfg.map` is meaningless while `custom` is true.
- `players[].on`: false while the member is disconnected but still inside the reconnection window.
  `ping`: last round-trip time the member reported with `C.PING` (ms).
- `votes`: map index → number of votes. `next`: seconds until the next match starts (state `end`, else 0).
- Host leaving for good (`leave`, or reconnection window expired): the first connected member becomes host. A lobby with no members is deleted.

### Match lifecycle

1. `start` (or quick play): the server builds the match configuration (map = built-in or custom, weapons = the 12
   built-ins followed by the custom ones, random `seed`), creates the room and sends every connected member
   `S.START`, then `S.LOBBY` with `state:"game"`.
2. When the simulation ends (`E.END` event in a snapshot) the lobby goes to `end` for 20 s. Snapshots keep flowing.
3. After the countdown, or on `rematch`, the next match starts: the map with the most votes wins; with a tie or no
   votes a private lobby keeps its map and a quick-play lobby rotates to the next built-in map. A new `S.START`
   is sent (new player ids, new seed). A non-quick-play lobby with nobody connected returns to `lobby` instead.
4. A private (`pub:false`) lobby with no connected member pauses its simulation.

## 4. S.START

```
u8 id=2 | u8 PROTO | u8 pid | u8 snapEvery | u32 tick | cfg
```

- `pid`: your player id in this match. `snapEvery`: simulation ticks per snapshot (3 → 20 Hz at 60 ticks/s).
  `tick`: current simulation tick.
- A new `START` resets everything client-side (delta baselines, prediction). It is sent at match start, when
  joining a running match and after a reconnection.

`cfg` (`encodeCfg` / `decodeCfg`):

```
u8  mode
u16 mods
u16 time        seconds, 65535 = mode default
u16 score       0 = mode default
u8  maxAssist
u8  flags       bits 0-1 training, bit 2 adaptive
u8  skill*10
u8  bots
u32 seed
blob map        binary map (below)
u8  nWeapons    17 built-ins + custom ones (max 30)
nWeapons × blob weapon
```

Binary map (`encodeMap`): `u8 version=1 | u8 theme | str name | u32 seed | u16 n | n × item`, item = 12 bytes:
`u8 type | i16 x*2 | i16 y*2 | i16 z*2 | u8 sx*2 | u8 sy*2 (0 for jump pads) | u8 sz*2 | u8 rot|(col<<2) | u8 arg`.
At most 700 items. A map share code is `'M'` + base64url of these bytes.

Binary weapon (`encodeWeapon`): `u8 version=5 | str name | u16 hue | u8 body | u8 size*20 | u16 parts | u8 mag |
u16 res | u8 reload*10 | u8 heat*2 | u8 cool | u8 tog | u8 am2 | u8 cd2*10 | u8 en*20 | u8 ocT*10 | u8 ocB | u8 ocM | u8 ocR | u8 enK | u8 chr (the last four from format 6) |
u8 nModes (1–2) | nModes × 37 bytes`. Decoders also accept
version 1 (no heat/cool bytes, 25-byte modes), version 2 (26-byte modes: adds `chg`) and version 3 (28-byte modes:
adds `chain` and `pc`; no `tog` byte). Version 4 adds `pull`, `combo`, `ck`, `al`, `dur`, `bug` (34-byte modes). Version 5 adds the five header bytes
after `tog` (special-fire rounds, their cooldown, energy per damage point, Overcharge seconds and bonus %) and the
mode fields `sub`, `cap`, `cr`. The 37 mode bytes are the fields of the `MF` table in
`src/shared/weapons.js`, in order, each `round(value * scale)` (`knock` is signed). A weapon share code is `'W'` +
base64url of these bytes.

## 5. C.INPUT

```
u8 id=2 | u16 seq | u32 rtick | u8 n (0–8) | n × cmd
cmd (8 bytes): u8 buttons | u8 weapon | i8 forward | i8 strafe | u16 yaw | i16 pitch
```

- One command per 60 Hz client frame. Resending old commands is not needed (the transport is reliable); `n` > 1
  is only for batching several frames into one message. Commands are in chronological order;
  `seq` is the sequence number of the **last** one (command *i* has `seq - (n-1-i)`, modulo 65536).
- `rtick`: the server tick the client was displaying other players at when the commands were generated
  (interpolation time). Used for lag compensation (section 8).
- `buttons` (`B`): 1 fire, 2 alt, 4 jump, 8 sprint, 16 crouch, 32 reload (upper bits ignored).
  `weapon`: weapon index to switch to, 255 = keep. `forward`/`strafe`: −127…127.
  `yaw` = angle/2π × 65535. `pitch` = radians × 20000, clamped to ±1.55 rad by the server.
- The server queues at most 12 commands per player (extra ones are dropped) and consumes one per tick, two when
  more than 4 are waiting. Each real tick grants one command of credit (at most 6 banked), and a command is only
  consumed against credit: however much a client sends, it gets as many simulation ticks as really elapsed.
- `INPUT` outside a match is ignored. A truncated body or `n` > 8 is a strike.

## 6. S.SNAP

Sent every `snapEvery` ticks to each client, delta-compressed against the previous snapshot **sent to that
client** (WebSocket is reliable and ordered, so no baseline acknowledgement is needed).

### Header (21 bytes)

```
u8  id=3
u32 tick
u16 ack         seq of the last input command the server executed for you
u8  phase       0 warm-up, 1 play, 2 end
u16 time        seconds left (rounded up)
u16 mods        active modifiers (changes over time in party/chaos)
i16 teamScore1
i16 teamScore2
u8  hill        active hill index
u8  hillOwner   player id or 255
u8  wave        survival
u8  lives       survival
u8  mobsLeft    survival (capped at 255)
```

### Own block

```
u8 flags        1 present, 2 on ground, 4 crouching, 8 ammo block follows, 16 alive,
                32 weapon overheated, 64 the charge in progress belongs to the special mode,
                128 second protocol selected (two-mode devices)
```

If bit 0 is clear the block ends here. Otherwise:

```
f32 x, y, z, vx, vy, vz
f32 coy         coyote time
f32 tcd         teleport cooldown
u8  wi          current weapon
f32 cd          fire cooldown
f32 rl          reload timer
f32 sw          switch timer
u8  fh          fire buttons held on the previous tick (1 fire, 2 alt; for semi-auto weapons),
                4 = charge lock (after an automatic release the button must be let go first),
                8 = a special-fire press is waiting for the weapon to be ready
u8  prot*20     spawn protection seconds (rounded up)
u8  respawn*20  respawn timer seconds (rounded up)
f32 heat        heat gauge 0-100
f32 hcd         seconds before cooling starts
f32 ch          seconds of charge held so far (0 = not charging)
u8  tether      0 none, 255 = this player's cable is out (weapon busy), n+1 = hooked by player n
u8  pull*4      current reel-in speed in m/s (the hooked client predicts the same pull)
u8  gl*20       seconds of glitch left (corruption field)
u8  am2         special-fire rounds left for the weapon in hand
u8  cd2*10      special-fire cooldown, seconds (rounded up)
u8  en*2        core energy 0-100 %
u8  oc*20       Overcharge seconds left (rounded up)
[if flags & 8]
u32 own         bitmask of owned weapons
for each set bit i in 0..29: u8 mag[i] | u16 res[i]
```

The ammo block is sent in the first snapshot and whenever the weapon or magazine changes.

### Players (delta groups)

```
u8 count
count × { u8 id | u8 mask | groups selected by mask }
```

| mask bit | group | layout |
|---|---|---|
| 1 | position | `i16 x, i16 y, i16 z` (1/32 m) |
| 2 | view | `u16 yaw` (angle/2π × 65535), `i8 pitch` (radians × 80) |
| 4 | state | `u8 flags` (1 alive, 2 ground, 4 crouch, 8 spawn-protected, 16 zoomed, 32 reloading, 64 charging a shot, 128 weapon overheated), `u8 weapon` |
| 8 | health | `u8 hp`, `u8 armor` (rounded up) |
| 16 | score | `i16 score`, `u16 kills`, `u16 deaths`, `u8 streak`, `u8 gunGameLevel`, `u8 ping/4` |

Only players with at least one changed group are listed. The first time a client hears about a player the mask
is 31. The list includes the receiving player. Players are created by `E.INFO` and removed by `E.LEAVE` events.

### Events

```
u16 count
count × { u8 type | payload }
```

`pos`/`vel` = 3 × `i16` in 1/32 units.

| id | name | payload |
|---|---|---|
| 1 | SHOT | `u8 player, u8 weapon, u8 mode, u8 n, n × pos` (trace end points) |
| 2 | HIT | `u8 victim, u8 attacker, u8 damage, u8 flags (1 head, 2 kill, 4 armor), pos` — only sent to the two players involved, except kills |
| 3 | KILL | `u8 killer (255 = world), u8 victim, u8 weapon (255 = none), u16 medals` |
| 4 | BOOM | `pos, u8 radius*10, u8 weapon (255 = none)` |
| 5 | PSPAWN | `u16 projectile, u8 owner, u8 weapon, u8 mode, pos, vel, u8 charge` — charge × 255; 255 on a perfect-charge mode means "perfect". `mode` bit 0 is the weapon mode, bit 1 marks a globe released by a cluster shell |
| 6 | PEND | `u16 projectile, pos, u8 how (0 fizzle, 1 explode, 2 a cluster shell opened: its globes follow as PSPAWN)` |
| 7 | PBOUNCE | `u16 projectile, pos, vel` |
| 8 | PICK | `u8 player (255 = already taken when you joined), u16 pickupIndex, u8 kind` |
| 9 | PRESP | `u16 pickupIndex` |
| 10 | SPAWN | `u8 player, u8 rot` (facing 0–3) |
| 11 | PAD | `u8 player` |
| 12 | TELE | `u8 player, pos` (where they left from) |
| 13 | INFO | `u8 id, u8 flags (1 bot, 2 mob, bits 2+ bot personality), u8 team, u16 hue, str name` |
| 14 | LEAVE | `u8 id` |
| 15 | SAY | `u8 code, u8 a, u8 b` (announcements, `SAY` in defs.js) |
| 16 | END | `u8 kind, u8 who` — kind 0: winning player id (255 none), 1: winning team (0 draw), 2: survival wave reached |
| 17 | CONE | `u8 player, u8 weapon, u8 mode` |
| 18 | VENT | `u8 player` — that player's weapon overheated |
| 19 | CHAIN | `u8 weapon, u8 n, n × pos` — chain lightning: the first victim followed by each further victim (the damage itself arrives as `HIT` events) |
| 20 | HOOK | `u8 owner, u8 victim` — a tether now joins the two (also sent to a client that joins while it exists) |
| 21 | UNHOOK | `u8 owner, u8 victim, u8 how` — 0 the cable snapped, 1 contact hit, 2 contact with an empty magazine (half damage) |
| 22 | BONK | `u8 owner, u8 dragged, u8 bystander` — Double Trouble |
| 23 | FIELD | `pos, u8 radius*10, u8 seconds*10, u8 weapon` — a corruption field (also sent on join) |
| 24 | ERR | `pos` — Error 404 at that field |
| 25 | BUG | `u8 kind, u8 seed` — Critical Bug: 0 moon gravity, 1 giant heads, 2 holographic ducks, 3 pixel people; lasts 8 s |
| 26 | OC | `u8 player, u8 on` — that player's Overcharge started (1) or ended (0) |
| 27 | REACT | `u8 player, u8 link, u16 projectile` — Chain Reaction: the globe was set off early; `player` shot the first one, `link` counts 1, 2, 3… along the chain |

`HIT` flag 8 marks the contact hit of a tether.

An unknown event id makes the rest of the snapshot undecodable; that is why `PROTO` is checked at `HELLO`.
After `START` the first snapshot carries the whole roster (`INFO`), the pickups currently taken (`PICK` with
player 255) and the live projectiles (`PSPAWN`). A player taken over by a bot (disconnected human) gets a new
`INFO` with the bot flag set, and another one without it when the human returns.

## 7. PING / PONG

```
C.PING u8 id=3 | u32 t | u16 rtt
S.PONG u8 id=4 | u32 t | u16 tickMicros | u16 rooms | u16 players
```

`t` is opaque and echoed. `rtt` is the client's current round-trip estimate in ms; the server stores it as the
member's ping (lobby state, scoreboard). `tickMicros`: server load figure in microseconds (CPU time spent on all
rooms per 60 Hz tick, exponential average, capped at 65535; 16667 would mean a saturated server).
`rooms`: matches running. `players`: connected players.

## 8. Quantization and lag compensation

- Simulation: 60 ticks/s. Snapshots: every 3 ticks (20 Hz).
- Other players: positions 1/32 m in `i16` (±1024 m), yaw 16 bit, pitch 1/80 rad in `i8`, hp/armor rounded up.
- Own player: full `f32` state so prediction can restart from it exactly.
- Input angles are quantised (`quantCmd`) before prediction so client and server simulate identical input.
- Lag compensation: for hitscan shots the server rewinds the other players by `serverTick - rtick` ticks, clamped
  to **0–18 ticks (300 ms)**, using a 64-tick position history.

## 9. Reconnection

When a socket closes while the member is in a lobby, the slot is kept for **60 s** (`graceMs`): the member shows
`on:false`, and in a running match a bot drives their player. A new connection that sends `HELLO` with the same
`token` takes the member over: same member id, same lobby; if the match is still running the same player id
(a fresh `S.START` is sent, followed by full snapshots). If a different match is running by then, the member
joins it as a new player. If the token is already in use by a live connection, that old connection is closed
with code 4001. After the window the player is removed from the match, the member from the lobby, and the
token becomes invalid (a `HELLO` with it simply creates a new identity). Members that are not in a lobby are
forgotten as soon as they disconnect.

## 10. Limits and abuse handling

| limit | value | on violation |
|---|---|---|
| message size | 65536 bytes | close 1009 |
| messages per connection | 150/s sustained, burst 300 (token bucket) | close 1008 |
| lobby ops per connection | 10/s sustained, burst 20 | strike per excess message |
| strikes | 5 per connection | `S.ERR {"e":"malformed"}`, close 1008 |
| connections | 500 total, 8 per IP (`--max-per-ip`) | HTTP 503 on the upgrade request |
| lobbies | 100 | `S.ERR {"e":"busy"}` |
| humans per lobby | 16 | `S.ERR {"e":"full"}` |
| custom weapons per lobby | 12 | `S.ERR {"e":"badweapon"}` |

A strike is given for: an empty message, an unknown message id, anything but `HELLO` before the welcome, a
second `HELLO`, a truncated or oversized `INPUT`/`PING`, invalid JSON, a JSON value that is not an object, an
unknown `op`, and lobby ops above their rate limit.

### S.ERR codes

`u8 id=6 | JSON {"e": code, ...}`

| code | meaning |
|---|---|
| `version` | wrong `PROTO` in `HELLO` (`proto` = server version); connection closed |
| `malformed` | five strikes; connection closed |
| `nolobby` | unknown lobby code, or the op needs a lobby and you are in none |
| `full` | lobby already has 16 members |
| `busy` | lobby limit reached |
| `nothost` | op is host-only |
| `state` | op not allowed in the lobby's current state |
| `notready` | `start` without `force` while a connected member is not ready |
| `noplayer` | `kick` target is not in the lobby (or is yourself) |
| `badmap` | custom map rejected (`errs` lists why) |
| `badweapon` | custom weapon rejected (`i` = index) or more than 12 |
| `kicked` | the host removed you from the lobby |

### WebSocket close codes used by the server

1000 normal, 1001 server shutting down / idle timeout, 1002 protocol error or wrong version, 1003 text frame,
1008 rate limit / strikes, 1009 message too big, 4001 replaced by a newer connection
with the same token. A client whose send queue grows past 1 MiB is disconnected without a close frame (seen as 1006).
