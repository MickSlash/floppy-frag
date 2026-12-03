# Editors

Both editors are part of the game (main menu → **Map Editor** / **Weapon Editor**), work with
mouse + keyboard or with one finger on a touchscreen, save on the device (browser local storage)
and can share creations as a file or as a short text code. Nothing made in an editor contains code.

## Map Editor

### Views and navigation
- **3D view**: drag to orbit, right/middle drag (or the pan toggle on touch) to pan, wheel or pinch to zoom.
- **Top view**: orthographic, with the grid drawn at the current working height. "Hide what is above"
  cuts away everything over the working height so lower floors can be edited.
- Pieces are placed on the working-height plane and snap to 0.5 m. "Work at this height" on a
  selected piece moves the plane to its top.

### Pieces
| Piece | Notes |
|---|---|
| Block | walls, floors, platforms, crates (quick shapes) |
| Pillar | a block drawn as a cylinder |
| Ramp | stairs/slopes; rotate to choose the rising direction |
| Door | slides open when a player is near |
| Jump pad | height (1–15 m) and distance (0–30 m) with a dotted flight-path preview |
| Teleporter | channel number links teleporters; the arrow is the exit direction |
| Start point | team (any / red / blue) and facing |
| Pickup | health, mega health, armour, ammo or any of the 12 weapons |
| Light | colour and radius (baked into the level colours) |
| Danger zone | hurts players standing in it |
| Hill zone | objective for King of the Hill |
| Decoration | box, cylinder, pyramid roof, ball, tree (no collision) |

### Editing
Select by clicking/tapping (click again to reach the piece behind), Shift+click or the Multi toggle
to add, drag a rectangle in top view. Move by dragging, arrow keys / PageUp / PageDown or the nudge
buttons. Resize with the per-axis steppers (Shift+arrows on a keyboard). **R** rotates 90° (a group
rotates around its centre). 16 theme colours. Copy / paste / duplicate / delete. Undo/redo keeps
200 steps (Ctrl+Z, Ctrl+Y) and covers everything, including Generate and Load.

### Validation and bot navigation
300 ms after every change the editor runs the same `checkMap()` the server uses: it builds the bot
navigation graph and checks that every start point is standable and that all start points can reach
each other. Problems are listed in plain language and the offending piece is highlighted; unreachable
pickups or hill zones are warnings. "Bots can walk here ✓ (N spots)" confirms that navigation data
was generated; an overlay can show the walkable spots. **Test now** starts a match with bots on the
map immediately (refused, with the reason, while the map is invalid); Back returns to the editor
with map, camera and undo history intact.

### Files, codes, generator
- Named slots (max 20), New from templates ("Empty room", "Two floors").
- Export/import `.ffmap` files (JSON: `{ffmap:1, name, theme, seed, items}`), share code (`M…`,
  about 1.3 characters per byte, 12 bytes per piece) with copy and paste boxes. Malformed input is
  rejected with a message.
- **Generate Arena**: a seeded generator lays out a symmetric arena (platforms with ramps, cover,
  jump pads, hazards, a teleporter pair, pickups, a central hill). The editor retries following
  seeds until the result passes validation, so the button always yields a playable map.
- Custom maps can be chosen offline (Play vs Bots → Map) and by the host of an online room; the
  server decodes and validates the map before the match and sends it to every player.

### Known limits
No drag handles for resizing (steppers and keys only). Jump pads are always 0.2 m thick. Maximum
700 pieces per map, coordinates within ±250 m.

## Weapon Editor

A weapon is a set of numbers and switches; behaviours are combined, never programmed.

### What can be changed
- **Looks**: name, colour, one of 14 body shapes (including the Redline rifle, the ARC-X arc crossbow, the SPIKE-X launcher, the Data Bomb device, the Volt rifle and the sonic rifle), optional characters (a living magazine, a mascot, a voice), size, 12 optional parts (scope, stock, magazine,
  drum, fins, tanks, muzzle ring, antenna, coils, stripe, spike, duck mascot). The 3D preview
  rotates by itself or by dragging.
- **Ammo**: clip size, spare ammo (0 = endless), reload time.
- **Heat**: heat per shot (0 = the weapon never overheats) and cooling speed. A weapon that fills its gauge
  locks until it has cooled to 45%; the gauge is shown on the HUD and by the weapon's energy cells.
- **Main fire and special fire** (special can be none, zoom, or a full second mode): type (instant
  bullet, flying shot, piercing beam, shove blast), damage, shots per second, scatter, shots at
  once, shot speed, weight (gravity), bounces, explosion size, push (negative pulls), kickback on
  the shooter, lifetime, ammo per shot, hold-to-fire, shot look and size, sparkles, headshot bonus,
  recoil, **charge time** (hold the button, release to fire: damage, blast and shot size grow with the charge),
  **perfect charge** (releasing just as the charge fills gives +25% damage; the window is wider on Easy Fun),
  **chain lightning** (a hit jumps to up to 3 more enemies within 8 m, 60% of the damage per jump, never
  through walls or to team-mates), and behaviours: follows enemies, sticks to walls, pulls enemies in, explodes when someone
  is near, keeps bouncing until its time runs out, **hooks its catch** (with target pull speed, contact combo damage,
  collision knockback, automatic spike reload and tether time), **leaves a corruption field**, **reacts with a field**
  (Error 404), and the chance of a **random party event**. In the ammo section, **dynamic display** makes the special
  button switch between the two modes instead of firing the second. Controls that do not apply to a type are hidden.
  A flying shot that explodes can also **release globes** (how many, the damage limit per player for the whole shot,
  and how far a chain reaction reaches from globe to globe). In the ammo section the special fire can have **its own
  rounds and cooldown**, and the weapon can have a **core that fills with hits** (energy per damage point, Overcharge
  duration and damage bonus).
  The full lists of components are in [WEAPONS.md](WEAPONS.md#components-added-to-the-weapon-schema-weapon-format-4)
  [further down there](WEAPONS.md#components-added-to-the-weapon-schema-weapon-format-5) and, for the gauge that waits for the
  special button, the rate bonus, the energy per kill and the characters, in
  [format 6](WEAPONS.md#components-added-to-the-weapon-schema-weapon-format-6).
- **Sound**: tone, start pitch, end pitch, length, noise, with a Listen button.

### Power budget
`sanitizeWeapon()` clamps every value and limits `damage × shots × globes × rate × explosion factor × chain factor
(1 + 0.45 per jump) × perfect-charge factor ÷ ammo per shot` (a charged mode counts as firing at most once per
charge time) so that custom weapons stay absurd but playable. When the budget lowers the damage the
editor shows the real value and says so. The same function runs on the server for every weapon a
host adds to a room, so a modified client cannot bring an illegal weapon into a match.

### Shortcuts
Six one-tap recipes (rocket shotgun, ten-bounce pistol, backwards cannon, enemy magnet, duck machine
gun, giant slow shot), **Random Weapon** (a seeded generator that always produces a valid, different
weapon), and "Start from" any of the 12 built-ins.

### Saving, sharing, testing
"My weapons" (max 24) with new / save / duplicate / delete; `.ffweapon` file export and import;
share code (`W…`, roughly 100 characters). **Test range** opens the practice range holding the new
weapon; Back returns to the editor. In Sandbox mode the first 12 saved weapons are available
offline; online, the room host can add them ("Add my weapons") and every player receives them.

### Known limits
Switching the fire type resets the fields the new type ignores. Loading a recipe, a random weapon
or a code starts a new unsaved weapon rather than overwriting the selected one.
