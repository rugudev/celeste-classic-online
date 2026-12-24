/**
 * Springs on walls and ceilings. Not from the cart, whose only spring is the
 * floor's: that one stays `Spring`, untouched.
 *
 * The launch off a wall is Celeste Classic: Spring Edition's. The picture is
 * the cart's spring, turned, so this is CC BY-NC-SA 4.0 with the rest of
 * `src/game` (see LICENSE-ASSETS).
 */

import type { Gfx } from '../../engine/gfx.ts';
import { fx, mul } from '../../engine/p8math.ts';
import {
  TILE_SPRING_CEILING,
  TILE_SPRING_LEFT_WALL,
  TILE_SPRING_RIGHT_WALL,
} from '../constants.ts';
import { GameObject, type ObjectCtor } from '../object.ts';
import { FallFloor } from '../objects/fall-floor.ts';
import { Player } from '../objects/player.ts';
import { Smoke } from '../objects/smoke.ts';
import type { World } from '../world.ts';

/** Which way a spring throws: one of the two is 0. */
interface Facing {
  readonly x: number;
  readonly y: number;
}

/** The cart's spring at rest, and pressed. */
const RESTING = 18;
const PRESSED = 19;

const FACING: ReadonlyMap<number, Facing> = new Map([
  [TILE_SPRING_LEFT_WALL, { x: 1, y: 0 }],
  [TILE_SPRING_CEILING, { x: 0, y: 1 }],
  [TILE_SPRING_RIGHT_WALL, { x: -1, y: 0 }],
]);

/** Draws a sprite that points up so that it points the way `to` does. */
function drawTurned(g: Gfx, spr: number, x: number, y: number, to: Facing): void {
  for (let v = 0; v < 8; v++) {
    for (let u = 0; u < 8; u++) {
      const colour = g.sprPixel(spr, u, v);
      if (colour === 0) continue;
      const px = to.x === 0 ? 7 - u : to.x > 0 ? 7 - v : v;
      const py = to.y === 0 ? (to.x > 0 ? u : 7 - u) : 7 - v;
      g.pset(x + px, y + py, colour);
    }
  }
}

/**
 * Draws a turned spring's tile, if `tile` is one: the sheet has no picture
 * for it. Where a tile is drawn as placed, not by its object.
 */
export function drawTurnedTile(g: Gfx, tile: number, x: number, y: number): boolean {
  const to = FACING.get(tile);
  if (!to) return false;
  drawTurned(g, RESTING, x, y, to);
  return true;
}

abstract class TurnedSpring extends GameObject {
  abstract readonly to: Facing;

  /** Ticks left pressed. It throws nobody until it is back. */
  delay = 0;
  /** The crumbling block it is fixed to, if it is on one: it goes when that does. */
  private block: FallFloor | null = null;

  static override drawHidden(this: ObjectCtor, g: Gfx, _w: World, x: number, y: number): void {
    drawTurnedTile(g, this.tile, x, y);
  }

  override init(): void {
    this.solids = false;
  }

  override get isHiddenFromRoom(): boolean {
    return this.block !== null && this.block.isHiddenFromRoom;
  }

  override update(): void {
    const { to, world: w } = this;
    // Not in `init`: the block may be placed after the spring.
    this.block ??= this.collide(FallFloor, -to.x, -to.y);
    if (this.delay > 0) this.delay -= 1;
    if (this.delay > 0 || this.isHiddenFromRoom) return;

    const hit = this.collide(Player, 0, 0);
    // As the floor's, it does nothing to someone already on their way off it.
    if (hit === null || mul(hit.spd.x, to.x) > 0 || mul(hit.spd.y, to.y) > 0) return;

    // Always from the same distance, unless something is in the way.
    const dx = to.x === 0 ? 0 : this.x + to.x * 4 - hit.x;
    const dy = to.y === 0 ? 0 : this.y + 1 - hit.y;
    if (!hit.isSolid(dx, dy)) {
      hit.x += dx;
      hit.y += dy;
    }
    if (to.x === 0) {
      hit.spd.x = mul(hit.spd.x, fx(0.2));
      hit.spd.y = 3;
    } else {
      hit.spd.x = to.x * 3;
      hit.spd.y = -1.5;
    }
    // A dash would steer straight back to its own speed.
    hit.dashTime = 0;
    hit.dashEffectTime = 0;
    hit.djump = w.maxDjump;
    this.delay = 10;
    w.initObject(Smoke, this.x, this.y);
    this.block?.break();
    w.psfx(8);
  }

  override draw(g: Gfx): void {
    if (this.isHiddenFromRoom) return;
    drawTurned(g, this.delay > 0 ? PRESSED : RESTING, this.x, this.y, this.to);
  }
}

/** On a left wall, throwing to the right. */
export class SpringLeftWall extends TurnedSpring {
  static override readonly tile = TILE_SPRING_LEFT_WALL;
  readonly to = { x: 1, y: 0 };
}

/** On a ceiling, throwing down. */
export class SpringCeiling extends TurnedSpring {
  static override readonly tile = TILE_SPRING_CEILING;
  readonly to = { x: 0, y: 1 };
}

/** On a right wall, throwing to the left. */
export class SpringRightWall extends TurnedSpring {
  static override readonly tile = TILE_SPRING_RIGHT_WALL;
  readonly to = { x: -1, y: 0 };
}
