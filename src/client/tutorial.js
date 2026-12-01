// Interactive tutorial: five tiny goals on the practice range, about a minute in total.
// It reads the game state each frame and shows one plain-language hint at a time.
import { angDiff } from '../shared/util.js';
import { t } from './i18n.js';

export class Tutorial {
  constructor(app) { this.app = app; this.step = 0; this.acc = 0; this.t = 0; this.yaw0 = null; this.hits = 0; this.wi = -1; }
  /** Name of the control for the current device. */
  key(k) { return t((this.app.input.isTouch ? 't_' : 'k_') + k); }
  update(dt) {
    const app = this.app, g = app.game, me = g.me;
    if (!g.active || !me) return;
    this.t += dt;
    const next = () => { this.step++; this.acc = 0; app.snd.play('pick'); };
    g.marker = null;
    switch (this.step) {
      case 0:
        if (this.yaw0 == null) this.yaw0 = g.yaw;
        this.acc += Math.abs(angDiff(this.yaw0, g.yaw)); this.yaw0 = g.yaw;
        g.hint = t('tu0').replace('%look', this.key('look'));
        if (this.acc > 2.2 || this.t > 25) next();
        break;
      case 1:
        g.marker = { x: -0.5, y: 0, z: -8 };
        g.hint = t('tu1').replace('%move', this.key('move'));
        if (Math.hypot(me.x + 0.5, me.z + 8) < 1.8) next();
        break;
      case 2:
        g.marker = { x: 10, y: 0, z: -14 };
        g.hint = t('tu2').replace('%jump', this.key('jump'));
        if (me.y > 2.2 || (this.acc += dt) > 30) next();
        break;
      case 3:
        g.hint = t('tu3').replace('%fire', this.key('fire'));
        if (g.hitT > 0.2 && !this.hitLatch) { this.hits++; this.hitLatch = true; } else if (g.hitT <= 0) this.hitLatch = false;
        if (this.hits >= 3 || g.killT > 0) { this.wi = me.wi; next(); }
        break;
      case 4:
        g.hint = t('tu4');
        if (me.wi !== this.wi || (this.acc += dt) > 15) next();
        break;
      default:
        g.hint = t('tu5');
        if ((this.acc += dt) > 2.5) { app.set.tut = true; app.saveSet(); app.quitGame(); app.ui.main(); }
    }
  }
}
