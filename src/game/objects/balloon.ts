/**
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import type { Gfx } from '../../engine/gfx.ts';
import { fx, mul, sin } from '../../engine/p8math.ts';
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
      this.offset += fx(0.01);
      this.y = this.start + mul(sin(this.offset), 2);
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

  /**
   * The room's hint: the balloon as a world that still has it would be
   * drawing it, string and all, still bobbing.
   *
   * `update` only moves a balloon that is showing, so a popped one's
   * `offset` stands still - but the peer's has not stopped, and a hint that
   * freezes reads as a drawing fault rather than as somebody else's balloon.
   * `offset` climbs 0.01 a frame and `timer` counts the 60 it hides for, so
   * what it would have reached is arithmetic. Worked out here rather than
   * kept, because nothing drawn may touch the simulation.
   */
  override drawHidden(g: Gfx): void {
    const offset = this.offset + (60 - this.timer) * 0.01;
    const y = this.start + sin(offset) * 2;
    g.spr(13 + ((offset * 8) % 3), this.x, y + 6);
    g.spr(Balloon.tile, this.x, y);
  }

  // port of: balloon.draw
  override draw(g: Gfx): void {
    if (this.spr === 22) {
      g.spr(13 + ((this.offset * 8) % 3), this.x, this.y + 6);
      g.spr(this.spr, this.x, this.y);
    }
  }
}
