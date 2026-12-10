/**
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import { flr, sin } from '../../engine/p8math.ts';
import { GameObject } from '../object.ts';
import { Player } from './player.ts';

// port of: key
export class Key extends GameObject {
  static override readonly tile = 8;
  static override readonly ifNotFruit = true;

  // port of: key.update
  override update(): void {
    const w = this.world;
    const was = flr(this.spr);
    this.spr = 9 + (sin(w.frames / 30) + 0.5) * 1;
    const is = flr(this.spr);
    if (is === 10 && is !== was) this.flip.x = !this.flip.x;

    if (this.check(Player, 0, 0)) {
      w.audio.sfx(23);
      w.sfxTimer = 10;
      w.destroyObject(this);
      w.hasKey = true;
    }
  }
}
