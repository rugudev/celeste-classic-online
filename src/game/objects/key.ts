/**
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import type { Gfx } from '../../engine/gfx.ts';
import { div, flr, mul, sin } from '../../engine/p8math.ts';
import { GameObject } from '../object.ts';
import type { World } from '../world.ts';
import { Player } from './player.ts';

// port of: key
export class Key extends GameObject {
  static override readonly tile = 8;
  static override readonly ifNotFruit = true;

  /**
   * port of: key.update's sprite, which is already a function of the clock.
   *
   * The turn is exact, since the cart drives it from `frames` rather than
   * from anything the key remembers. The flip is not: it is toggled each
   * time the turn comes round, and `frames` wraps every 30, so there is
   * nothing left to count the turns with. One facing it is.
   */
  static override drawHidden(g: Gfx, w: World, x: number, y: number): void {
    g.spr(9 + mul(sin(div(w.frames, 30)) + 0.5, 1), x, y);
  }

  // port of: key.update
  override update(): void {
    const w = this.world;
    const was = flr(this.spr);
    this.spr = 9 + mul(sin(div(w.frames, 30)) + 0.5, 1);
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
