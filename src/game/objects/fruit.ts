/**
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import type { Gfx } from '../../engine/gfx.ts';
import { div, mul, sin } from '../../engine/p8math.ts';
import { GameObject } from '../object.ts';
import type { World } from '../world.ts';
import { LifeUp } from './lifeup.ts';
import { Player } from './player.ts';

// port of: fruit
export class Fruit extends GameObject {
  static override readonly tile = 26;
  static override readonly ifNotFruit = true;

  start = 0;
  off = 0;

  /**
   * port of: fruit.draw's position, from the room's clock.
   *
   * A berry bobs on `off`, which climbs a frame at a time from the moment it
   * spawns. The one being hinted at has been taken, so it has no `off` left
   * to climb - but the berry a peer still has is bobbing, and a hint that
   * sits dead still reads as a drawing fault rather than as their berry. The
   * room's clock stands in: a different phase from theirs, which nobody can
   * see, and the same movement, which everybody can.
   */
  static override drawHidden(g: Gfx, w: World, x: number, y: number): void {
    g.spr(Fruit.tile, x, y + mul(sin(div(w.roomTicks, 40)), 2.5));
  }

  // port of: fruit.init
  override init(): void {
    this.start = this.y;
    this.off = 0;
  }

  // port of: fruit.update
  override update(): void {
    const w = this.world;
    const hit = this.collide(Player, 0, 0);
    if (hit !== null) {
      hit.djump = w.maxDjump;
      w.sfxTimer = 20;
      w.audio.sfx(13);
      w.gotFruit[1 + w.levelIndex()] = true;
      w.initObject(LifeUp, this.x, this.y);
      w.destroyObject(this);
    }
    // The cart keeps bobbing after destroying itself. Harmless, and kept.
    this.off += 1;
    this.y = this.start + mul(sin(div(this.off, 40)), 2.5);
  }
}
