/**
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import type { Gfx } from '../../engine/gfx.ts';
import { GameObject } from '../object.ts';

// port of: lifeup
export class LifeUp extends GameObject {
  duration = 0;
  flash = 0;

  // port of: lifeup.init
  override init(): void {
    this.spd.y = -0.25;
    this.duration = 30;
    this.x -= 2;
    this.y -= 4;
    this.flash = 0;
    this.solids = false;
  }

  // port of: lifeup.update
  override update(): void {
    this.duration -= 1;
    if (this.duration <= 0) this.world.destroyObject(this);
  }

  override updateLate(): void {
    // The cart advances the flash inside draw.
    this.flash += 0.5;
  }

  // port of: lifeup.draw
  override draw(g: Gfx): void {
    g.print('1000', this.x - 2, this.y, 7 + (this.flash % 2));
  }
}
