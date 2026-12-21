/**
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import { fx, mul } from '../../engine/p8math.ts';
import { GameObject } from '../object.ts';
import { FallFloor } from './fall-floor.ts';
import { Player } from './player.ts';
import { Smoke } from './smoke.ts';

// port of: spring
export class Spring extends GameObject {
  static override readonly tile = 18;

  hideIn = 0;
  hideFor = 0;
  delay = 0;

  // port of: spring.init
  override init(): void {
    this.hideIn = 0;
    this.hideFor = 0;
  }

  /** `break_spring` sets `spr` to 0, which the default draw skips. */
  override get isHiddenFromRoom(): boolean {
    return this.spr === 0;
  }

  // port of: spring.update
  override update(): void {
    const w = this.world;

    if (this.hideFor > 0) {
      this.hideFor -= 1;
      if (this.hideFor <= 0) {
        this.spr = 18;
        this.delay = 0;
      }
    } else if (this.spr === 18) {
      const hit = this.collide(Player, 0, 0);
      if (hit !== null && hit.spd.y >= 0) {
        this.spr = 19;
        hit.y = this.y - 4;
        hit.spd.x = mul(hit.spd.x, fx(0.2));
        hit.spd.y = -3;
        hit.djump = w.maxDjump;
        this.delay = 10;
        w.initObject(Smoke, this.x, this.y);

        // breaking through the floor below
        const below = this.collide(FallFloor, 0, 1);
        if (below !== null) below.break();

        w.psfx(8);
      }
    } else if (this.delay > 0) {
      this.delay -= 1;
      if (this.delay <= 0) this.spr = 18;
    }

    // begin hiding
    if (this.hideIn > 0) {
      this.hideIn -= 1;
      if (this.hideIn <= 0) {
        this.hideFor = 60;
        this.spr = 0; // spr 0 means the default draw skips it
      }
    }
  }
}
