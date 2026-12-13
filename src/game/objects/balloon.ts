/**
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import type { Gfx } from '../../engine/gfx.ts';
import { sin } from '../../engine/p8math.ts';
import { GameObject } from '../object.ts';
import { Player } from './player.ts';
import { Smoke } from './smoke.ts';

// port of: balloon
export class Balloon extends GameObject {
  static override readonly tile = 22;

  offset = 0;
  start = 0;
  timer = 0;

  // port of: balloon.init
  override init(): void {
    this.offset = this.world.rng.rnd(1);
    this.start = this.y;
    this.timer = 0;
    this.hitbox = { x: -1, y: -1, w: 10, h: 10 };
  }

  /** Popped: `spr` is 0 until the 60-tick timer brings it back. */
  override get isHiddenFromRoom(): boolean {
    return this.spr === 0;
  }

  // port of: balloon.update
  override update(): void {
    const w = this.world;
    if (this.spr === 22) {
      this.offset += 0.01;
      this.y = this.start + sin(this.offset) * 2;
      const hit = this.collide(Player, 0, 0);
      if (hit !== null && hit.djump < w.maxDjump) {
        w.psfx(6);
        w.initObject(Smoke, this.x, this.y);
        hit.djump = w.maxDjump;
        this.spr = 0;
        this.timer = 60;
      }
    } else if (this.timer > 0) {
      this.timer -= 1;
    } else {
      w.psfx(7);
      w.initObject(Smoke, this.x, this.y);
      this.spr = 22;
    }
  }

  // port of: balloon.draw
  override draw(g: Gfx): void {
    if (this.spr === 22) {
      g.spr(13 + ((this.offset * 8) % 3), this.x, this.y + 6);
      g.spr(this.spr, this.x, this.y);
    }
  }
}
