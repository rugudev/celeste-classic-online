/**
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import type { Gfx } from '../../engine/gfx.ts';
import { GameObject } from '../object.ts';
import { typeRegistry } from '../type-registry.ts';
import { Player } from './player.ts';
import { Smoke } from './smoke.ts';

// port of: fall_floor
export class FallFloor extends GameObject {
  static override readonly tile = 23;
  // The floor's own orange, so the outline names what dropped without
  // having to draw it.
  static override readonly hintOutline = 9;

  state = 0;
  delay = 0;

  // port of: fall_floor.init
  override init(): void {
    this.state = 0;
    // The cart sets `solid` here, not `solids`. It is a dead field - `solids`
    // is already true from init_object. Kept so the port matches line for line.
  }

  /** State 2 is the stretch after it has dropped, before it comes back. */
  override get isHiddenFromRoom(): boolean {
    return this.state === 2;
  }

  // port of: fall_floor.update
  override update(): void {
    if (this.state === 0) {
      // idling
      if (this.check(Player, 0, -1) || this.check(Player, -1, 0) || this.check(Player, 1, 0)) {
        this.break();
      }
    } else if (this.state === 1) {
      // shaking
      this.delay -= 1;
      if (this.delay <= 0) {
        this.state = 2;
        this.delay = 60; // how long it hides for
        this.collideable = false;
      }
    } else if (this.state === 2) {
      // invisible, waiting to reset
      this.delay -= 1;
      if (this.delay <= 0 && !this.check(Player, 0, 0)) {
        this.world.psfx(7);
        this.state = 0;
        this.collideable = true;
        this.world.initObject(Smoke, this.x, this.y);
      }
    }
  }

  // port of: fall_floor.draw
  override draw(g: Gfx): void {
    if (this.state !== 2) {
      if (this.state !== 1) {
        g.spr(23, this.x, this.y);
      } else {
        g.spr(23 + (15 - this.delay) / 5, this.x, this.y);
      }
    }
  }

  /** port of: break_fall_floor */
  break(): void {
    if (this.state === 0) {
      this.world.psfx(15);
      this.state = 1;
      this.delay = 15; // how long until it falls
      this.world.initObject(Smoke, this.x, this.y);
      const spring = typeRegistry.spring;
      if (spring !== null) {
        // Cast: the registry is untyped to break the import cycle, and only
        // Spring is ever registered here.
        const hit = this.collide(spring, 0, -1) as { hideIn: number } | null;
        if (hit !== null) hit.hideIn = 15; // port of: break_spring
      }
    }
  }
}
