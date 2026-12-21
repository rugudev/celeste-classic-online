/**
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import { fx } from '../../engine/p8math.ts';
import { maybe } from '../helpers.ts';
import { GameObject } from '../object.ts';

// port of: smoke
export class Smoke extends GameObject {
  // port of: smoke.init
  override init(): void {
    const { rng } = this.world;
    this.spr = 29;
    this.spd.y = fx(-0.1);
    this.spd.x = fx(0.3) + rng.rnd(fx(0.2));
    this.x += -1 + rng.rnd(2);
    this.y += -1 + rng.rnd(2);
    this.flip.x = maybe(rng);
    this.flip.y = maybe(rng);
    this.solids = false;
  }

  // port of: smoke.update
  override update(): void {
    this.spr += fx(0.2);
    if (this.spr >= 32) this.world.destroyObject(this);
  }
}
