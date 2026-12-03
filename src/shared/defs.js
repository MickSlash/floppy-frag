// Shared constants: item types, buttons, game modes, modifiers, events, protocol ids.

export const TICK = 60;            // simulation ticks per second
export const DT = 1 / TICK;
export const PROTO = 7;            // protocol version (bump on wire changes)
export const MAX_PLAYERS = 16;
export const MAX_WEAPONS = 30;     // per room: 17 built-in + up to 12 custom (and one spare)

/** Map item types. Item = [type, x, y, z, sx, sy, sz, rot, col, arg] (min corner + size, 0.5 m grid). */
export const T = { BOX: 0, RAMP: 1, PAD: 2, TELE: 3, SPAWN: 4, PICK: 5, LIGHT: 6, HAZ: 7, HILL: 8, DOOR: 9, DECO: 10 };
export const T_COUNT = 11;
/** rot -> horizontal direction: 0=+x 1=+z 2=-x 3=-z */
export const DX = [1, 0, -1, 0], DZ = [0, 1, 0, -1];

/** Pickup kinds (item arg). 10+n = weapon n. */
export const PK = { HP: 0, MEGA: 1, ARMOR: 2, AMMO: 3, WEAPON: 10 };

/** Input buttons. */
export const B = { FIRE: 1, ALT: 2, JUMP: 4, SPRINT: 8, CROUCH: 16, RELOAD: 32 };

export const MODES = ['dm', 'tdm', 'gg', 'insta', 'koth', 'surv', 'party', 'sand'];
export const M = { DM: 0, TDM: 1, GG: 2, INSTA: 3, KOTH: 4, SURV: 5, PARTY: 6, SAND: 7 };

/** Match modifiers (bitmask). */
export const MOD = {
  MOON: 1, BIGHEAD: 2, RANDWEP: 4, FAST: 8, BOUNCY: 16,
  ROCKETS: 32, BIGBOOM: 64, MINI: 128, HIJUMP: 256, CHAOS: 512,
};
export const MOD_NAMES = ['moon', 'bighead', 'randwep', 'fast', 'bouncy', 'rockets', 'bigboom', 'mini', 'hijump', 'chaos'];

/** Remove contradictory combinations and cap the number of simultaneous modifiers. */
export function sanitizeMods(m) {
  m &= 1023;
  if (m & MOD.CHAOS) return MOD.CHAOS;                 // chaos picks its own rotating set
  if (m & MOD.ROCKETS) m &= ~MOD.RANDWEP;              // "everyone has rockets" wins over random weapons
  if ((m & MOD.FAST) && (m & MOD.MOON) && (m & MOD.HIJUMP)) m &= ~MOD.HIJUMP; // would leave the map
  let n = 0;
  for (let i = 0; i < 10; i++) if (m & (1 << i)) { if (++n > 4) m &= ~(1 << i); }
  return m;
}

/** Simulation events (sent to clients inside snapshots). */
export const E = {
  SHOT: 1,      // player, weapon, mode, n, n * end(x,y,z)
  HIT: 2,       // victim, attacker, dmg, flags(1=head,2=kill,4=armor), x,y,z
  KILL: 3,      // killer, victim, weapon, medals(u16)
  BOOM: 4,      // x,y,z, radius, weapon
  PSPAWN: 5,    // id, owner, weapon, mode, pos, vel, charge (0..1)
  PEND: 6,      // id, x,y,z, how(0 fizzle,1 boom)
  PBOUNCE: 7,   // id, pos, vel
  PICK: 8,      // player, pickIndex, kind
  PRESP: 9,     // pickIndex
  SPAWN: 10,    // player, rot (facing 0-3)
  PAD: 11,      // player
  TELE: 12,     // player, x,y,z (from)
  INFO: 13,     // id, flags, team, hue, name
  LEAVE: 14,    // id
  SAY: 15,      // code, a, b  (announcements)
  END: 16,      // winner id / team
  CONE: 17,     // player, weapon, mode
  VENT: 18,     // player (weapon overheated)
  CHAIN: 19,    // weapon, points[] (lightning jumping from victim to victim)
  HOOK: 20,     // owner, victim (a tether now joins the two)
  UNHOOK: 21,   // owner, victim, how (0 snapped, 1 combo, 2 arrived but no spike was left)
  BONK: 22,     // owner, dragged, bystander ("Double Trouble")
  FIELD: 23,    // x,y,z, radius, seconds, weapon (a field of reality corruption)
  ERR: 24,      // x,y,z (Error 404: a blast inside a corruption field)
  OC: 26,       // player, on (1 = Overcharge started, 0 = it ended)
  REACT: 27,    // player who set it off, link number (1 = the globe that was shot), projectile id (Chain Reaction)
  BUG: 25,      // kind, seed (Critical Bug: a short, harmless party event)
};

/** Kill medals bitmask. */
export const MEDAL = {
  HEAD: 1, DOUBLE: 2, MULTI: 4, STREAK3: 8, STREAK5: 16, STREAK8: 32,
  FIRST: 64, REVENGE: 128, AIR: 256, LONG: 512, DUCK: 1024, COMEBACK: 2048, ENDER: 4096,
};

/** Announcement codes for E.SAY. */
export const SAY = { WAVE: 1, WAVE_CLEAR: 2, MODS: 3, HILL_MOVE: 4, GG_LEVEL: 5, WARMUP: 6, LAST_MIN: 7, LEAD: 8 };

/** Client -> server message ids. */
export const C = { HELLO: 1, INPUT: 2, PING: 3, LOBBY: 4 };
/** Server -> client message ids. */
export const S = { WELCOME: 1, START: 2, SNAP: 3, PONG: 4, LOBBY: 5, ERR: 6 };

export const PHASE = { WARM: 0, PLAY: 1, END: 2 };
