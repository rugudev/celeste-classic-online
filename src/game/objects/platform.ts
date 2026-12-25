/**
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import type { Gfx } from '../../engine/gfx.ts';
import { fx, mul } from '../../engine/p8math.ts';
import { GameObject } from '../object.ts';
import { cloudPlace, drawCloud, ownCloud, type CloudSettings } from '../own/cloud.ts';
import { Player } from './player.ts';

/**
 * Ticks in a platform's settled cycle, once it has wrapped at least once.
 *
 * Not from the cart. A platform crosses 145 px at 0.65 px a tick, and neither
 * that crossing nor the sub-pixel `rem` pattern divides the other, so the
 * position only comes back round when both do: 13 crossings, 2900 ticks, 96.7
 * seconds.
 *
 * This exists to bound a catch-up. A clock counting from the moment a room
 * opened runs away without limit, so it is reduced by this first; every peer
 * reduces the same number the same way, which is all that agreeing on a
 * position needs. It is not the period of the whole trajectory: a platform's
 * first leg out of where the room put it is shorter than the ones after it
 * (the wrap snaps to 128 rather than carrying the remainder over), so the
 * reduction steps the platform one pixel each time the count comes round. That
 * happens on every peer at the same instant, which is why it is affordable.
 *
 * Measured, not derived, in tests/game-platform.test.ts.
 */
export const PLATFORM_CYCLE = 2900;

/**
 * The same for a room of any width in pixels: PLATFORM_CYCLE for the cart's
 * 128. A crossing is the room and 17 px more, and thirteen of them at 0.65 px
 * a tick take a whole number of ticks. 0.65 is not exact in fixed point, so in
 * wide rooms a step can fall a tick early or late: a pixel, on every peer alike.
 */
export function platformCycle(roomWidth: number): number {
  return 20 * (roomWidth + 17);
}

// port of: platform
export class Platform extends GameObject {
  /** Drawn behind the main terrain layer, with big_chest. */
  override readonly drawsEarly: boolean = true;

  dir = 0;
  last = 0;
  /** Where this platform started the room. Not from the cart; see `rewind`. */
  spawnX = 0;
  /** Not from the cart: the length and speed the level gives this one, if it does. */
  own: CloudSettings | null = null;

  // port of: platform.init
  override init(): void {
    this.own = ownCloud(this.world.propAt(this.x, this.y));
    this.x -= 4;
    this.solids = false;
    this.hitbox.w = this.own ? this.own.width * 8 : 16;
    this.last = this.x;
    this.spawnX = this.x;
  }

  // port of: platform.update
  override update(): void {
    if (this.own) this.follow(this.own);
    else {
      this.spd.x = mul(this.dir, fx(0.65));
      this.wrap();
    }

    if (!this.check(Player, 0, 0)) {
      const hit = this.collide(Player, 0, -1);
      // start=1 here, so the rider gets one fewer step than a normal move.
      if (hit !== null) hit.moveX(this.x - this.last, 1);
    }
    this.last = this.x;
  }

  /** Not from the cart: puts one with settings of its own where the rails' clock says. */
  private follow(own: CloudSettings): void {
    const { roomWidth, railTicks } = this.world;
    this.x = cloudPlace(own, this.spawnX, this.dir, roomWidth, railTicks);
    // Round to the other side, or put right by the shared clock: nobody rides that.
    if (Math.abs(this.x - this.last) > 8) this.last = this.x;
  }

  /** port of: the wrap in platform.update. The cart's 128 is its rooms' width. */
  private wrap(): void {
    const { roomWidth } = this.world;
    if (this.x < -16) this.x = roomWidth;
    else if (this.x > roomWidth) this.x = -16;
  }

  /**
   * One step of the platform's own motion, with nobody carried along.
   *
   * Not from the cart. The title race and multiplayer draw several `World`s
   * together, and each one pauses on its own dash freezes, so a platform that
   * only ever integrates local ticks drifts out of phase with the platform on
   * screen - issue #8. Replaying the same arithmetic lets a world that has
   * fallen behind a shared clock catch up to exactly the position an unfrozen
   * world would have reached, rather than to a position computed a second way.
   *
   * The rider is deliberately left behind: a frozen player does not move, so
   * catching up slips them a pixel or so across the platform under them.
   */
  /**
   * Back to where this platform started the room, ready to be stepped forward.
   *
   * Not from the cart. A world can be *ahead* of the shared clock as well as
   * behind it - a title-race racer reaches a room before the climber the
   * screen follows does - and the wrap is not a whole number of ticks, so
   * running forwards never comes back round to the same place. Starting over
   * and replaying the steps does, exactly.
   */
  rewind(): void {
    if (this.own) return;
    this.x = this.spawnX;
    this.rem.x = 0;
    this.spd.x = 0;
    this.last = this.spawnX;
  }

  catchUp(): void {
    if (this.own) return;
    // The same order as a real tick: `step` moves by the speed the *previous*
    // update set, then calls update. So a platform that has just loaded stands
    // still for one tick, because `init` leaves `spd.x` at zero - and a
    // catch-up that starts moving straight away ends up a pixel ahead.
    this.move(this.spd.x, 0);
    this.spd.x = mul(this.dir, fx(0.65));
    this.wrap();
    this.last = this.x;
  }

  // port of: platform.draw
  override draw(g: Gfx): void {
    if (this.own) {
      drawCloud(g, this.x, this.y, this.own.width);
      return;
    }
    g.spr(11, this.x, this.y - 1);
    g.spr(12, this.x + 8, this.y - 1);
  }
}
