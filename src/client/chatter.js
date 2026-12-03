// Weapons with a character (def.chr): what it says, when, the speech bubbles and the synthetic voice.
// Purely cosmetic and local: nothing here is sent over the network or changes the match.
// set.quips: 0 = silent (no lines at all), 1 = bubbles only, 2 = bubbles and voice.

/** Mood names of the Rage Meter, by quarter; the last one means "full, press the special button". */
export const MOODS = ['Mildly Annoyed', 'Unacceptable', 'Furious', 'Absolute Meltdown', 'Manager Requested'];
export const mood = (en) => Math.min(4, (en / 25) | 0);

const LINES = {
  fire: ['BLAH!', 'NO!', 'EXCUSE ME!', 'WHAT?!'],
  pop: ['UNACCEPTABLE!', 'REFUND!', 'HOW DARE YOU!', 'ONE STAR!', 'EXCUSE ME!', 'MANAGER!'],
  dead: ['THIS IS RIDICULOUS!', "I'M LEAVING A BAD REVIEW!"],
  empty: ["I'VE HAD ENOUGH!", 'EXCUSE ME?!'],
  kill: ["THAT'S WHAT I THOUGHT!", 'NEXT!'],
  miss: ['SERIOUSLY?!', 'ARE YOU EVEN TRYING?'],
  idle: ['HELLO?!', "I'M STILL WAITING!"],
  look: ["DON'T LOOK AT ME LIKE THAT!"],
  mgr: ['I WANT TO SPEAK TO THE MANAGER!'],
  rel: ['HANDS OFF!', 'I WAS HERE FIRST!', 'CAREFUL!', 'UNBELIEVABLE!'],
  mut: ['HMPH.', 'TSK.', 'UGH.'],
  star: ['★ ONE STAR REVIEW'],
};
const MAX = 6;                       // bubbles on screen at once

export class Chatter {
  constructor(app) { this.app = app; this.b = []; this.cd = 0; this.fcd = 0; this.wcd = 0; this.vcd = 0; this.talk = 0; this.said = 0; }
  /**
   * kind: a key of LINES. pos: world position [x, y, z] for somebody else's weapon or an explosion, null for my own.
   * how: 0 = normal (obeys the pause between lines), 1 = small aside (own short pause, no voice), 2 = always (big moments).
   * Returns the line, or '' when it was not said.
   */
  say(kind, pos, how = 0) {
    const lvl = this.app.set.quips;
    if (!lvl) return '';
    if (how === 1 ? this.fcd > 0 : how < 2 && (pos ? this.wcd : this.cd) > 0) return '';
    const L = LINES[kind], txt = L[(Math.random() * L.length) | 0], n = Math.min(8, txt.split(/[ ']/).length + 1);
    if (how === 1) this.fcd = 1.1; else if (pos) this.wcd = 0.35; else this.cd = 3.5;
    if (this.b.length >= MAX) this.b.shift();
    const t = how === 1 ? 0.8 : 1.3 + txt.length * 0.05;
    this.b.push({ txt, pos, t, max: t, small: how === 1, big: how === 2, hot: kind === 'pop' || kind === 'mgr', x: Math.random() - 0.5 });
    this.said++;
    // the voice: mine always, other people's only one at a time
    if (lvl > 1 && how !== 1 && (!pos || this.vcd <= 0)) {
      if (pos) this.vcd = 1.8;
      this.app.snd.voice(n, pos, how === 2 ? 0.5 : pos ? 0.3 : 0.38, kind === 'mut' ? 0.7 : how === 2 ? 1.25 : 1);
    }
    if (!pos) this.talk = 0.2 + n * 0.11;
    return txt;
  }
  step(dt) {
    this.cd -= dt; this.fcd -= dt; this.wcd -= dt; this.vcd -= dt; this.talk -= dt;
    for (let i = this.b.length - 1; i >= 0; i--) if ((this.b[i].t -= dt) <= 0) this.b.splice(i, 1);
  }
  clear() { this.b.length = 0; }
}
