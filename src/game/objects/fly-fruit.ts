/**
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import type { Gfx } from '../../engine/gfx.ts';
import { max, sin } from '../../engine/p8math.ts';
import { appr, sign } from '../helpers.ts';
import { GameObject } from '../object.ts';
import { LifeUp } from './lifeup.ts';
import { Player } from './player.ts';

// port of: fly_fruit
export class FlyFruit extends GameObject {
  static override readonly tile = 28;
  static override readonly ifNotFruit = true;

  start = 0;
  fly = false;
  step = 0.5;
  sfxDelay = 8;

  // port of: fly_fruit.init
  override init(): void {
    this.start = this.y;
    this.fly = false;
    this.step = 0.5;
    this.solids = false;
    this.sfxDelay = 8;
  }

  // port of: fly_fruit.update
  override update(): void {
    const w = this.world;

    // fly away
    if (this.fly) {
      if (this.sfxDelay > 0) {
        this.sfxDelay -= 1;
        if (this.sfxDelay <= 0) {
          w.sfxTimer = 20;
          w.audio.sfx(14);
        }
      }
      this.spd.y = appr(this.spd.y, -3.5, 0.25);
      if (this.y < -16) w.destroyObject(this);
    } else {
      // wait
      if (w.hasDashed) this.fly = true;
      this.step += 0.05;
      this.spd.y = sin(this.step) * 0.5;
    }

    // collect
    const hit = this.collide(Player, 0, 0);
    if (hit !== null) {
      hit.djump = w.maxDjump;
      w.sfxTimer = 20;
      w.audio.sfx(13);
      w.gotFruit[1 + w.levelIndex()] = true;
      w.initObject(LifeUp, this.x, this.y);
      w.destroyObject(this);
    }
  }

  // port of: fly_fruit.draw
  override draw(g: Gfx): void {
    let off = 0;
    if (!this.fly) {
      const dir = sin(this.step);
      if (dir < 0) off = 1 + max(0, sign(this.y - this.start));
    } else {
      // The cart recomputes off from the local 0 here, so it is always 0.25
      // and the wings never actually animate while flying. Kept as written.
      off = (off + 0.25) % 3;
    }
    g.spr(45 + off, this.x - 6, this.y - 2, 1, 1, true, false);
    g.spr(this.spr, this.x, this.y);
    g.spr(45 + off, this.x + 6, this.y - 2);
  }
}
