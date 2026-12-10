/**
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import type { Gfx } from '../../engine/gfx.ts';
import { GameObject } from '../object.ts';
import { Player } from './player.ts';

// port of: platform
export class Platform extends GameObject {
  /** Drawn behind the main terrain layer, with big_chest. */
  override readonly drawsEarly: boolean = true;

  dir = 0;
  last = 0;

  // port of: platform.init
  override init(): void {
    this.x -= 4;
    this.solids = false;
    this.hitbox.w = 16;
    this.last = this.x;
  }

  // port of: platform.update
  override update(): void {
    this.spd.x = this.dir * 0.65;
    if (this.x < -16) this.x = 128;
    else if (this.x > 128) this.x = -16;

    if (!this.check(Player, 0, 0)) {
      const hit = this.collide(Player, 0, -1);
      // start=1 here, so the rider gets one fewer step than a normal move.
      if (hit !== null) hit.moveX(this.x - this.last, 1);
    }
    this.last = this.x;
  }

  // port of: platform.draw
  override draw(g: Gfx): void {
    g.spr(11, this.x, this.y - 1);
    g.spr(12, this.x + 8, this.y - 1);
  }
}
