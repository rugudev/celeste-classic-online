/**
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import type { Gfx } from '../../engine/gfx.ts';
import { flr, fx, max, mod, mul, sin } from '../../engine/p8math.ts';
import { appr, sign } from '../helpers.ts';
import { GameObject } from '../object.ts';
import type { World } from '../world.ts';
import { LifeUp } from './lifeup.ts';
import { Player } from './player.ts';

/** How long the bob takes to come round: `step` climbs 0.05 of a turn a tick. */
const FLAP_TICKS = 20;

// port of: fly_fruit
export class FlyFruit extends GameObject {
  static override readonly tile = 28;
  static override readonly ifNotFruit = true;

  start = 0;
  fly = false;
  step = 0.5;
  sfxDelay = 8;

  /**
   * port of: fly_fruit.draw, waiting rather than flying.
   *
   * Waiting because that is the half a peer can still be in: theirs flies
   * off the moment they dash, and one that has flown is gone from their
   * world as surely as from this one.
   *
   * Its rise and fall is not a position but a speed - `sin(step) * 0.5`,
   * added a tick at a time and rounded to whole pixels by `move` - so it is
   * replayed a tick at a time rather than solved for. That is cheap because
   * it repeats: `step` climbs 0.05 a tick, so twenty ticks is a whole turn
   * of it and the fruit is back where it started, three pixels below.
   */
  static override drawHidden(g: Gfx, w: World, x: number, y: number): void {
    let rem = 0;
    let spd = 0;
    let step = 0.5;
    let drop = 0;
    for (let i = w.roomTicks % FLAP_TICKS; i > 0; i--) {
      // port of: obj.move's y half, with nothing solid to stop it
      rem += spd;
      const amount = flr(rem + 0.5);
      rem -= amount;
      drop += amount;
      // port of: fly_fruit.update's waiting half
      step += fx(0.05);
      spd = mul(sin(step), 0.5);
    }

    // port of: fly_fruit.draw's wing frame, which the drop feeds
    let off = 0;
    if (sin(step) < 0) off = 1 + max(0, sign(drop));
    g.spr(45 + off, x - 6, y + drop - 2, 1, 1, true, false);
    g.spr(FlyFruit.tile, x, y + drop);
    g.spr(45 + off, x + 6, y + drop - 2);
  }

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
      this.step += fx(0.05);
      this.spd.y = mul(sin(this.step), 0.5);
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
      off = mod(off + 0.25, 3);
    }
    g.spr(45 + off, this.x - 6, this.y - 2, 1, 1, true, false);
    g.spr(this.spr, this.x, this.y);
    g.spr(45 + off, this.x + 6, this.y - 2);
  }
}
