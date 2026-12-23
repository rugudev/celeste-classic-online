/**
 * The base every cart object type extends: the fields `init_object` assigns
 * and the seven methods it closes over.
 *
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import type { Gfx } from '../engine/gfx.ts';
import { abs, flr } from '../engine/p8math.ts';
import { sign } from './helpers.ts';
import { typeRegistry } from './type-registry.ts';
import type { World } from './world.ts';

export interface Vec {
  x: number;
  y: number;
}

export interface Hitbox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * A concrete object type. `tile` and `ifNotFruit` live on the class because
 * the cart keeps them on the *type* table, not the instance - which is why a
 * strawberry spawned by a chest still gets sprite 26.
 */
export interface ObjectCtor {
  new (world: World, x: number, y: number): GameObject;
  readonly tile: number;
  readonly ifNotFruit: boolean;
  readonly hintOutline: number | null;
  readonly hintSize: number;
  drawHidden(g: Gfx, w: World, x: number, y: number): void;
}

export abstract class GameObject {
  /** The map tile that spawns this type; 0 means it is only spawned in code. */
  static readonly tile: number = 0;
  /** Skip the spawn once this level's fruit has been collected. */
  static readonly ifNotFruit: boolean = false;

  /**
   * How a room hints at one of these that it is hiding (issue #13).
   *
   * A palette colour draws a dotted outline of the footprint and nothing
   * else, which is what a *volume* needs - for a wall or a floor the useful
   * fact is the space it filled, and drawing its texture only buries the
   * shape. `null` draws the tile itself, translucent, which is what an
   * *object* needs: there the useful fact is which object it was.
   */
  static readonly hintOutline: number | null = null;
  /** The footprint that hint covers, in pixels. A fake wall is two cells. */
  static readonly hintSize: number = 8;

  readonly world: World;

  // port of: the defaults init_object assigns, in the same order
  collideable = true;
  solids = true;
  /** Seeded from the type's `tile` by init_object; 0 means "do not draw". */
  spr = 0;
  flip = { x: false, y: false };
  x: number;
  y: number;
  hitbox: Hitbox = { x: 0, y: 0, w: 8, h: 8 };
  spd: Vec = { x: 0, y: 0 };
  rem: Vec = { x: 0, y: 0 };

  /**
   * Set by `destroy_object`. Lua's `foreach` tolerates deletion mid-iteration;
   * JS array iteration does not, so loops snapshot the list and skip these.
   */
  destroyed = false;

  /**
   * The cart draws platforms and the big chest in an early pass, behind the
   * main terrain layer (`o.type==platform or o.type==big_chest`). A marker
   * avoids importing those two classes here just to compare types.
   */
  readonly drawsEarly: boolean = false;

  /**
   * Whether this object is in the room but not currently showing.
   *
   * Not from the cart, which has no reason to ask: the cart draws one world.
   * We draw several on top of each other, and a climber out of somebody
   * else's world can be standing on a floor that has already dropped in
   * ours. `World.hiddenAt` uses this to find what to hint at. Issue #13.
   */
  get isHiddenFromRoom(): boolean {
    return false;
  }

  /**
   * How the room draws one of these at a spot it is hiding one (issue #13).
   *
   * Static, because most of what a room hides has been destroyed or was
   * never spawned - a berry you took leaves no object to ask, only the spot
   * it stood on and the room's clock. Types whose drawing is more than their
   * tile, or that would still be moving in a world that still has one,
   * override this: see `fruit`, `key`, `fly_fruit`.
   *
   * Called under `Gfx.blend`, so it may draw and nothing else: resetting the
   * palette would clear the blend along with it.
   */
  static drawHidden(g: Gfx, _w: World, x: number, y: number): void {
    const cells = this.hintSize / 8;
    g.spr(this.tile, x, y, cells, cells);
  }

  /**
   * The same, for one that is still in the room and knows where it is - a
   * crumbled floor, a flattened spring, a popped balloon. Overridden where
   * the object's own state beats the room clock: see `balloon`.
   */
  drawHidden(g: Gfx): void {
    (this.constructor as ObjectCtor).drawHidden(g, this.world, this.x, this.y);
  }

  /** Lets `_draw`'s summit letterboxing find the player without an import. */
  readonly isPlayer: boolean = false;

  /** Not from the cart: whether the camera of a larger room follows this, as the player. */
  get cameraFollows(): boolean {
    return this.isPlayer;
  }

  constructor(world: World, x: number, y: number) {
    this.world = world;
    this.x = x;
    this.y = y;
  }

  // Subclasses override what they need. The cart's types omit what they do
  // not use, and `draw_object` falls back to the plain sprite draw.
  init(): void {}
  update(): void {}

  /**
   * The state changes the cart performs inside `_draw`.
   *
   * PICO-8 draws exactly once per 30 Hz frame, so the cart can mutate state
   * there. We render once per animation frame, so anything that mutates moves
   * here: it still runs after every `update` and is still skipped while
   * frozen, but at a guaranteed 30 Hz.
   */
  updateLate(): void {}

  // port of: draw_object's fallback branch
  draw(g: Gfx): void {
    if (this.spr > 0) g.spr(this.spr, this.x, this.y, 1, 1, this.flip.x, this.flip.y);
  }

  /**
   * port of: obj.is_solid
   *
   * A platform is one-way: solid only when moving down onto it and not
   * already overlapping. fall_floor and fake_wall are solid to everything.
   */
  isSolid(ox: number, oy: number): boolean {
    const { platform, fallFloor, fakeWall } = typeRegistry;
    if (
      oy > 0 &&
      platform !== null &&
      !this.check(platform, ox, 0) &&
      this.check(platform, ox, oy)
    ) {
      return true;
    }
    return (
      this.world.solidAt(
        this.x + this.hitbox.x + ox,
        this.y + this.hitbox.y + oy,
        this.hitbox.w,
        this.hitbox.h,
      ) ||
      (fallFloor !== null && this.check(fallFloor, ox, oy)) ||
      (fakeWall !== null && this.check(fakeWall, ox, oy))
    );
  }

  // port of: obj.is_ice
  isIce(ox: number, oy: number): boolean {
    return this.world.iceAt(
      this.x + this.hitbox.x + ox,
      this.y + this.hitbox.y + oy,
      this.hitbox.w,
      this.hitbox.h,
    );
  }

  /**
   * port of: obj.collide
   *
   * Returns the FIRST overlapping object of that exact type, by position in
   * the object list — so spawn order is observable behaviour. All four edge
   * comparisons are strict, so merely touching does not collide.
   */
  collide<T extends GameObject>(
    type: new (...args: never[]) => T,
    ox: number,
    oy: number,
  ): T | null {
    for (const other of this.world.objects) {
      if (other === this) continue;
      // Exact type identity, as the cart's `other.type==type` is - not
      // `instanceof`, which would also match a subclass.
      if (other.constructor !== type) continue;
      if (!other.collideable) continue;
      if (
        other.x + other.hitbox.x + other.hitbox.w > this.x + this.hitbox.x + ox &&
        other.y + other.hitbox.y + other.hitbox.h > this.y + this.hitbox.y + oy &&
        other.x + other.hitbox.x < this.x + this.hitbox.x + this.hitbox.w + ox &&
        other.y + other.hitbox.y < this.y + this.hitbox.y + this.hitbox.h + oy
      ) {
        return other as T;
      }
    }
    return null;
  }

  // port of: obj.check
  check<T extends GameObject>(type: new (...args: never[]) => T, ox: number, oy: number): boolean {
    return this.collide(type, ox, oy) !== null;
  }

  /**
   * port of: obj.move
   *
   * Sub-pixel accumulation: fractional movement builds up in `rem` until it
   * is worth a whole pixel. The rounding is `flr(rem + 0.5)`, which is
   * round-half-up and so NOT symmetric about zero. X is fully resolved
   * before Y.
   */
  move(ox: number, oy: number): void {
    let amount: number;

    this.rem.x += ox;
    amount = flr(this.rem.x + 0.5);
    this.rem.x -= amount;
    this.moveX(amount, 0);

    this.rem.y += oy;
    amount = flr(this.rem.y + 0.5);
    this.rem.y -= amount;
    this.moveY(amount);
  }

  /**
   * port of: obj.move_x
   *
   * The loop bound is inclusive, so with `start = 0` it attempts
   * `abs(amount) + 1` steps - one more than the distance asked for. That
   * off-by-one is in the original and is load-bearing, so it stays. Note too
   * that `sign(0)` is 0, so a zero amount still runs one iteration and can
   * zero `spd`/`rem` if something is already overlapping.
   */
  moveX(amount: number, start: number): void {
    if (this.solids) {
      const step = sign(amount);
      for (let i = start; i <= abs(amount); i++) {
        if (!this.isSolid(step, 0)) {
          this.x += step;
        } else {
          this.spd.x = 0;
          this.rem.x = 0;
          break;
        }
      }
    } else {
      this.x += amount;
    }
  }

  // port of: obj.move_y
  moveY(amount: number): void {
    if (this.solids) {
      const step = sign(amount);
      for (let i = 0; i <= abs(amount); i++) {
        if (!this.isSolid(0, step)) {
          this.y += step;
        } else {
          this.spd.y = 0;
          this.rem.y = 0;
          break;
        }
      }
    } else {
      this.y += amount;
    }
  }
}
