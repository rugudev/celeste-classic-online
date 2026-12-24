/**
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import type { Gfx } from '../../engine/gfx.ts';
import { abs, fx, mod, mul } from '../../engine/p8math.ts';
import { K_DASH, K_DOWN, K_JUMP, K_LEFT, K_RIGHT, K_UP } from '../constants.ts';
import { appr, clamp, sign } from '../helpers.ts';
import {
  createHair,
  drawHair,
  setHairColor,
  unsetHairColor,
  updateHair,
  type HairNode,
} from '../hair.ts';
import { GameObject } from '../object.ts';
import { Smoke } from './smoke.ts';

// port of: player
export class Player extends GameObject {
  override readonly isPlayer: boolean = true;

  pJump = false;
  pDash = false;
  grace = 0;
  jbuffer = 0;
  djump = 0;
  dashTime = 0;
  dashEffectTime = 0;
  dashTarget = { x: 0, y: 0 };
  dashAccel = { x: 0, y: 0 };
  sprOff = 0;
  wasOnGround = false;
  hair: HairNode[] = [];

  // port of: player.init
  override init(): void {
    this.pJump = false;
    this.pDash = false;
    this.grace = 0;
    this.jbuffer = 0;
    this.djump = this.world.maxDjump;
    this.dashTime = 0;
    this.dashEffectTime = 0;
    this.dashTarget = { x: 0, y: 0 };
    this.dashAccel = { x: 0, y: 0 };
    this.hitbox = { x: 1, y: 3, w: 6, h: 5 };
    this.sprOff = 0;
    this.wasOnGround = false;
    this.hair = createHair(this);
  }

  // port of: player.update
  override update(): void {
    const w = this.world;
    if (w.pausePlayer) return;

    // Right wins ties.
    const input = w.btn(K_RIGHT) ? 1 : w.btn(K_LEFT) ? -1 : 0;

    // spikes collide
    if (
      w.spikesAt(
        this.x + this.hitbox.x,
        this.y + this.hitbox.y,
        this.hitbox.w,
        this.hitbox.h,
        this.spd.x,
        this.spd.y,
      )
    ) {
      w.killPlayer(this);
    }

    // bottom death
    // Neither death check returns, so the rest of update runs on an object
    // that has already been destroyed - and both can fire on one frame,
    // counting two deaths. That is the cart's behaviour; left as is.
    // The cart's 128 is the height of its rooms.
    if (this.y > w.roomHeight) {
      w.killPlayer(this);
    }

    const onGround = this.isSolid(0, 1);
    const onIce = this.isIce(0, 1);

    // smoke particles
    if (onGround && !this.wasOnGround) {
      w.initObject(Smoke, this.x, this.y + 4);
    }

    const jump = w.btn(K_JUMP) && !this.pJump;
    this.pJump = w.btn(K_JUMP);
    if (jump) {
      this.jbuffer = 4;
    } else if (this.jbuffer > 0) {
      this.jbuffer -= 1;
    }

    const dash = w.btn(K_DASH) && !this.pDash;
    this.pDash = w.btn(K_DASH);

    if (onGround) {
      this.grace = 6;
      if (this.djump < w.maxDjump) {
        w.psfx(54);
        this.djump = w.maxDjump;
      }
    } else if (this.grace > 0) {
      this.grace -= 1;
    }

    this.dashEffectTime -= 1;
    if (this.dashTime > 0) {
      // Mid-dash: no gravity, no friction, no steering, no jump.
      w.initObject(Smoke, this.x, this.y);
      this.dashTime -= 1;
      this.spd.x = appr(this.spd.x, this.dashTarget.x, this.dashAccel.x);
      this.spd.y = appr(this.spd.y, this.dashTarget.y, this.dashAccel.y);
    } else {
      // move
      const maxrun = 1;
      let accel = fx(0.6);
      const deccel = fx(0.15);

      if (!onGround) {
        accel = fx(0.4);
      } else if (onIce) {
        accel = fx(0.05);
        // The cart assigns 0.05 again here; in other Celeste Classic variants
        // this line sets deccel. Kept as written - on ice, grounded accel is
        // a flat 0.05 and deccel is untouched.
        if (input === (this.flip.x ? -1 : 1)) {
          accel = fx(0.05);
        }
      }

      // deccel only ever applies above maxrun: this bleeds off excess speed
      // from a dash or a spring. Normal stopping uses accel toward 0.
      if (abs(this.spd.x) > maxrun) {
        this.spd.x = appr(this.spd.x, mul(sign(this.spd.x), maxrun), deccel);
      } else {
        this.spd.x = appr(this.spd.x, mul(input, maxrun), accel);
      }

      // facing
      if (this.spd.x !== 0) {
        this.flip.x = this.spd.x < 0;
      }

      // gravity
      let maxfall = 2;
      let gravity = fx(0.21);

      // Float a little at the apex.
      if (abs(this.spd.y) <= fx(0.15)) {
        gravity = mul(gravity, 0.5);
      }

      // wall slide
      if (input !== 0 && this.isSolid(input, 0) && !this.isIce(input, 0)) {
        maxfall = fx(0.4);
        if (w.rng.rnd(10) < 2) {
          w.initObject(Smoke, this.x + input * 6, this.y);
        }
      }

      if (!onGround) {
        this.spd.y = appr(this.spd.y, maxfall, gravity);
      }

      // jump
      if (this.jbuffer > 0) {
        if (this.grace > 0) {
          // normal jump
          w.psfx(1);
          this.jbuffer = 0;
          this.grace = 0;
          this.spd.y = -2;
          w.initObject(Smoke, this.x, this.y + 4);
        } else {
          // wall jump - the probe is +-3 and does not depend on input, so
          // you do not have to be holding towards the wall.
          const wallDir = this.isSolid(-3, 0) ? -1 : this.isSolid(3, 0) ? 1 : 0;
          if (wallDir !== 0) {
            w.psfx(2);
            this.jbuffer = 0;
            this.spd.y = -2;
            this.spd.x = -wallDir * (maxrun + 1);
            if (!this.isIce(wallDir * 3, 0)) {
              w.initObject(Smoke, this.x + wallDir * 6, this.y);
            }
          }
        }
      }

      // dash
      const dFull = 5;
      const dHalf = mul(dFull, fx(0.70710678118));

      if (this.djump > 0 && dash) {
        w.initObject(Smoke, this.x, this.y);
        this.djump -= 1;
        this.dashTime = 4;
        w.hasDashed = true;
        this.dashEffectTime = 10;
        const vInput = w.btn(K_UP) ? -1 : w.btn(K_DOWN) ? 1 : 0;
        if (input !== 0) {
          if (vInput !== 0) {
            this.spd.x = mul(input, dHalf);
            this.spd.y = mul(vInput, dHalf);
          } else {
            this.spd.x = mul(input, dFull);
            this.spd.y = 0;
          }
        } else if (vInput !== 0) {
          this.spd.x = 0;
          this.spd.y = mul(vInput, dFull);
        } else {
          // A neutral dash is only magnitude 1, so it accelerates up to the
          // target of 2 rather than decaying down to it.
          this.spd.x = this.flip.x ? -1 : 1;
          this.spd.y = 0;
        }

        w.psfx(3);
        w.freeze = 2;
        w.shake = 6;
        this.dashTarget.x = mul(2, sign(this.spd.x));
        this.dashTarget.y = mul(2, sign(this.spd.y));
        this.dashAccel.x = 1.5;
        this.dashAccel.y = 1.5;

        if (this.spd.y < 0) {
          this.dashTarget.y = mul(this.dashTarget.y, 0.75);
        }
        if (this.spd.y !== 0) {
          this.dashAccel.x = mul(this.dashAccel.x, fx(0.70710678118));
        }
        if (this.spd.x !== 0) {
          this.dashAccel.y = mul(this.dashAccel.y, fx(0.70710678118));
        }
      } else if (dash && this.djump <= 0) {
        w.psfx(9);
        w.initObject(Smoke, this.x, this.y);
      }
    }

    // animation
    this.sprOff += 0.25;
    if (!onGround) {
      if (this.isSolid(input, 0)) {
        this.spr = 5;
      } else {
        this.spr = 3;
      }
    } else if (w.btn(K_DOWN)) {
      this.spr = 6;
    } else if (w.btn(K_UP)) {
      this.spr = 7;
    } else if (this.spd.x === 0 || (!w.btn(K_LEFT) && !w.btn(K_RIGHT))) {
      this.spr = 1;
    } else {
      // Fractional: gfx.spr floors it into the 1..4 run cycle.
      this.spr = 1 + mod(this.sprOff, 4);
    }

    // next level
    if (this.y < -4 && w.levelIndex() < w.course.summitLevel) {
      w.nextLevel();
    }

    // was on the ground
    this.wasOnGround = onGround;
  }

  /**
   * port of: the mutating half of player.draw
   *
   * The cart clamps x inside draw, which is a state change, so it belongs
   * here - and it has to happen before the hair, which anchors off x. The
   * cart's 121 is 7 short of its rooms' width.
   */
  override updateLate(): void {
    const right = this.world.roomWidth - 7;
    if (this.x < -1 || this.x > right) {
      this.x = clamp(this.x, -1, right);
      this.spd.x = 0;
    }
    updateHair(this.hair, this, this.flip.x ? -1 : 1, this.world.btn(K_DOWN));
  }

  // port of: the drawing half of player.draw
  override draw(g: Gfx): void {
    setHairColor(g, this.djump, this.world.frames);
    drawHair(g, this.hair);
    g.spr(this.spr, this.x, this.y, 1, 1, this.flip.x, this.flip.y);
    unsetHairColor(g);
  }
}
