/**
 * Rails, and the pieces of a room that ride them: ground, spikes, springs,
 * saws, and most of the cart's own objects. Not from the cart. The editor
 * calls a rail a path.
 *
 * Where a piece is depends only on its rail and on how many ticks the rails
 * have run, never on where it was the tick before. So peers who share a clock
 * agree on it, and a world that fell behind needs no catching up.
 *
 * The objects in a piece are the cart's own, unchanged: a `Carriage` moves them
 * along with it before they update.
 */

import type { Gfx } from '../../engine/gfx.ts';
import { flr } from '../../engine/p8math.ts';
import {
  FLAG_SOLID,
  LAYER_BG,
  LAYER_FG,
  LAYER_MAIN,
  TILE_PLATFORM_LEFT,
  TILE_PLATFORM_RIGHT,
  TILE_SAW,
  TILE_SPIKE_CEILING,
  TILE_SPIKE_FLOOR,
  TILE_SPIKE_LEFT_WALL,
  TILE_SPIKE_RIGHT_WALL,
} from '../constants.ts';
import type { Level, Rail, RailPoint } from '../course.ts';
import { GameObject, type Hitbox, type ObjectCtor, type Vec } from '../object.ts';
import { BigChest } from '../objects/big-chest.ts';
import { Chest } from '../objects/chest.ts';
import { FakeWall } from '../objects/fake-wall.ts';
import { FallFloor } from '../objects/fall-floor.ts';
import { Flag } from '../objects/flag.ts';
import { FlyFruit } from '../objects/fly-fruit.ts';
import { Message } from '../objects/message.ts';
import { Player } from '../objects/player.ts';
import { PlayerSpawn } from '../objects/player-spawn.ts';
import type { World } from '../world.ts';
import { drawTurnedTile } from './turned-spring.ts';

const TICKS_A_SECOND = 30;
const LAYERS = LAYER_BG | LAYER_MAIN | LAYER_FG;

/** What of each spikes tile is sharp: the 3px at the wall, as in the cart. */
const SPIKE_BOXES: ReadonlyMap<number, Hitbox> = new Map([
  [TILE_SPIKE_FLOOR, { x: 1, y: 5, w: 6, h: 3 }],
  [TILE_SPIKE_LEFT_WALL, { x: 0, y: 1, w: 3, h: 6 }],
  [TILE_SPIKE_CEILING, { x: 1, y: 0, w: 6, h: 3 }],
  [TILE_SPIKE_RIGHT_WALL, { x: 5, y: 1, w: 3, h: 6 }],
]);

/** What cannot ride: a room needs it in one place, or it moves by itself. */
const STAYS: ReadonlySet<number> = new Set([
  0,
  PlayerSpawn.tile,
  TILE_PLATFORM_LEFT,
  TILE_PLATFORM_RIGHT,
  // Its text is kept by the cell it is on.
  Message.tile,
  Flag.tile,
  ...[0, 1, 16, 17].map((part) => BigChest.tile + part),
]);

export function canRide(tile: number): boolean {
  return !STAYS.has(tile);
}

export function isSpikes(tile: number): boolean {
  return SPIKE_BOXES.has(tile);
}

/** The saw's two frames, as colours; `.` is see-through. */
const SAW = [
  ['...66...', '.6.66.6.', '..6776..', '66755766', '66755766', '..6776..', '.6.66.6.', '...66...'],
  ['.6...66.', '.66666..', '..67766.', '.6755766', '6675576.', '.66776..', '..66666.', '.66...6.'],
];

// -- where a piece is -----------------------------------------------------------

/** The rail's stretches, end to end. A loop's last one goes back to the first point. */
export function stretches(rail: {
  readonly points: readonly RailPoint[];
  readonly loops: boolean;
}): (readonly [RailPoint, RailPoint])[] {
  const { points, loops } = rail;
  const out = points.slice(1).map((p, i) => [points[i], p] as const);
  return loops ? [...out, [points[points.length - 1], points[0]]] : out;
}

export function stretchLength([a, b]: readonly [RailPoint, RailPoint]): number {
  // Only whole numbers and `sqrt`, which every browser must round the same way.
  return Math.sqrt((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2) * 8;
}

/** One trip round a rail, tick by tick, until it is back where it began. */
interface Trip {
  readonly x: Int16Array;
  readonly y: Int16Array;
  /** How far along the rail each tick is, in pixels from the first point. */
  readonly along: Int32Array;
  /** The tick it turns back on; for a loop, the trip's length. */
  readonly turn: number;
}

/** Kept by the rail, which never changes: the editor replaces the ones it edits. */
const trips = new WeakMap<Rail, Trip>();

function tripOf(rail: Rail): Trip {
  const known = trips.get(rail);
  if (known) return known;
  const x: number[] = [];
  const y: number[] = [];
  const along: number[] = [];
  /** From a point, after the wait there, to just short of the next. */
  const go = (i: number, back: boolean): void => {
    const stretch = parts[i];
    const [from, to] = back ? [stretch[1], stretch[0]] : stretch;
    const length = stretchLength(stretch);
    const put = (u: number): void => {
      x.push(flr((from[0] + (to[0] - from[0]) * u) * 8 + 0.5));
      y.push(flr((from[1] + (to[1] - from[1]) * u) * 8 + 0.5));
      along.push(Math.floor(starts[i] + length * (back ? 1 - u : u)));
    };
    const at = back ? i + 1 : i;
    for (let k = 0; k < rail.wait[at]; k++) put(0);
    const ticks = Math.max(1, Math.round((length * TICKS_A_SECOND) / rail.speed[i]));
    for (let k = 0; k < ticks; k++) {
      const u = k / ticks;
      put(rail.eased ? u * u * (3 - 2 * u) : u);
    }
  };
  const parts = stretches(rail);
  const starts: number[] = [];
  let total = 0;
  for (const part of parts) {
    starts.push(total);
    total += stretchLength(part);
  }
  for (let i = 0; i < parts.length; i++) go(i, false);
  const turn = x.length;
  if (!rail.loops) for (let i = parts.length - 1; i >= 0; i--) go(i, true);
  const trip = {
    x: Int16Array.from(x),
    y: Int16Array.from(y),
    along: Int32Array.from(along),
    turn,
  };
  trips.set(rail, trip);
  return trip;
}

/** How many ticks the rail takes to come back round. */
export function railCycle(rail: Rail): number {
  return tripOf(rail).x.length;
}

/** The tick of the trip a piece sets off on. */
function setsOff({ along, turn }: Trip, start: number): number {
  const i = along.findIndex((d, k) => k < turn && d >= start);
  // Past the end: a loop's end is its start.
  return i < 0 ? turn % along.length : i;
}

/** Where the piece's own cell 0,0 has its top left, in room pixels, once the rails have run for `ticks`. */
export function placeOf(rail: Rail, ticks: number): Vec {
  const trip = tripOf(rail);
  const n = trip.x.length;
  // Plain `%`: a tick count outgrows PICO-8's numbers after 18 minutes.
  const i = (((setsOff(trip, rail.start) + ticks) % n) + n) % n;
  return { x: trip.x[i], y: trip.y[i] };
}

// -- drawing --------------------------------------------------------------------

/** A stretch, as 2px squares every `gap` pixels down the middle of its cells. */
export function drawStretch(
  g: Gfx,
  [a, b]: readonly [RailPoint, RailPoint],
  colour: number,
  gap = 1,
): void {
  const n = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) * 8;
  for (let i = 0; i <= n; i += gap) {
    const x = flr(a[0] * 8 + 3 + ((b[0] - a[0]) * 8 * i) / n + 0.5);
    const y = flr(a[1] * 8 + 3 + ((b[1] - a[1]) * 8 * i) / n + 0.5);
    g.rectfill(x, y, x + 1, y + 1, colour);
  }
}

/** A rail's line: a cap where it turns back, and a stud where it bends or waits. */
export function drawLine(g: Gfx, rail: Rail, line = rail.line): void {
  if (line === 'none') return;
  for (const stretch of stretches(rail)) drawStretch(g, stretch, 5, line === 'dots' ? 4 : 1);
  rail.points.forEach((point, i) => {
    const x = point[0] * 8;
    const y = point[1] * 8;
    if (!rail.loops && (i === 0 || i === rail.points.length - 1)) {
      g.rectfill(x + 2, y + 1, x + 5, y + 6, 5);
      g.rectfill(x + 1, y + 2, x + 6, y + 5, 5);
    } else if (rail.wait[i] > 0) g.rectfill(x + 2, y + 2, x + 5, y + 5, 13);
    g.rectfill(x + 3, y + 3, x + 4, y + 4, 6);
  });
}

/** A saw, at `x`,`y`. `ticks` turns it. */
function drawSaw(g: Gfx, x: number, y: number, ticks = 0): void {
  SAW[Math.floor(ticks / 2) % 2].forEach((row, j) => {
    for (let i = 0; i < row.length; i++) {
      if (row[i] !== '.') g.pset(x + i, y + j, Number(row[i]));
    }
  });
}

/** Draws one of our own objects' tiles, if `tile` is one: the sheet has no picture for them. */
export function drawOwn(g: Gfx, tile: number, x: number, y: number): boolean {
  if (tile !== TILE_SAW) return drawTurnedTile(g, tile, x, y);
  drawSaw(g, x, y);
  return true;
}

/** A tile as placed, whatever it is. */
export function drawPlaced(g: Gfx, tile: number, x: number, y: number): void {
  if (!drawOwn(g, tile, x, y)) g.spr(tile, x, y);
}

/** A room's pieces as they set off, for a picture of it. */
export function drawPieces(g: Gfx, { rails = [] }: Pick<Level, 'rails'>): void {
  for (const rail of rails) {
    const { x, y } = placeOf(rail, 0);
    for (const [cx, cy, tile] of rail.cells) drawPlaced(g, tile, x + cx * 8, y + cy * 8);
  }
}

// -- in the room ----------------------------------------------------------------

/** Every rail's line in the room, behind the terrain. */
export class RailLines extends GameObject {
  override readonly drawsEarly: boolean = true;

  override init(): void {
    this.solids = false;
    this.collideable = false;
  }

  override draw(g: Gfx): void {
    for (const rail of this.world.currentLevel.rails ?? []) drawLine(g, rail);
  }
}

/** A saw: on a rail, or standing still where its tile is. */
export class Saw extends GameObject {
  static override readonly tile = TILE_SAW;

  static override drawHidden(this: ObjectCtor, g: Gfx, _w: World, x: number, y: number): void {
    drawSaw(g, x, y);
  }

  override init(): void {
    this.solids = false;
    this.hitbox = { x: 1, y: 1, w: 6, h: 6 };
  }

  override update(): void {
    const hit = this.collide(Player, 0, 0);
    if (hit !== null) this.world.killPlayer(hit);
  }

  override draw(g: Gfx): void {
    drawSaw(g, this.x, this.y, this.world.roomTicks);
  }
}

/** Spikes on a rail. The room's own are tiles, which the player looks for. */
export class RailSpikes extends GameObject {
  override init(): void {
    this.solids = false;
  }

  /** Which spikes: `spr` is their tile, as the default draw wants it. */
  face(tile: number): void {
    this.spr = tile;
    this.hitbox = { ...(SPIKE_BOXES.get(tile) ?? this.hitbox) };
  }

  override update(): void {
    const hit = this.collide(Player, 0, 0);
    if (hit !== null) this.world.killPlayer(hit);
  }
}

/**
 * A piece of a room on its rail: its ground, and the objects it carries. It
 * takes a player standing on it along, pushes one in its way, and crushes one
 * with nowhere to go, as a moving solid does in Celeste (2018).
 */
export class Carriage extends GameObject {
  // Set by `ride`, straight after it is made.
  rail!: Rail;
  /** The map tiles among its cells, row by row from `left`,`top`: only they are ground. */
  private tiles = new Uint8Array(0);
  private left = 0;
  private top = 0;
  private across = 0;
  /** The objects it carries. They stay in it once destroyed, and are passed over. */
  private readonly load: GameObject[] = [];
  /** Lets the player through while it moves them, so that it is not in its own way. */
  private open = false;

  override init(): void {
    this.solids = false;
    this.collideable = false;
  }

  ride(rail: Rail): void {
    this.rail = rail;
    const { x, y } = placeOf(rail, this.world.railTicks);
    this.x = x;
    this.y = y;
    const xs = rail.cells.map(([cx]) => cx);
    const ys = rail.cells.map(([, cy]) => cy);
    this.left = Math.min(...xs);
    this.top = Math.min(...ys);
    this.across = Math.max(...xs) - this.left + 1;
    this.tiles = new Uint8Array(this.across * (Math.max(...ys) - this.top + 1));
    for (const [cx, cy, tile] of rail.cells) this.put(cx, cy, tile);
    this.world.movingGround.push(this);
  }

  private put(cx: number, cy: number, tile: number): void {
    const { world } = this;
    const type = isSpikes(tile) ? RailSpikes : world.typeOf(tile);
    if (!type) {
      this.tiles[(cy - this.top) * this.across + cx - this.left] = tile;
      return;
    }
    const obj = world.initObject(type, this.x + cx * 8, this.y + cy * 8);
    if (obj instanceof RailSpikes) obj.face(tile);
    // None: a strawberry already taken, for one.
    if (obj) this.load.push(obj);
  }

  /** Whether its ground is in a box, with a flag: `World.tileFlagAt`, for tiles that move. */
  flagAt(x: number, y: number, w: number, h: number, flag: number): boolean {
    if (this.open) return false;
    const { across, tiles, world } = this;
    const down = tiles.length / across;
    const x0 = x - this.x - this.left * 8;
    const y0 = y - this.y - this.top * 8;
    const toX = Math.min(across - 1, Math.floor((x0 + w - 1) / 8));
    const toY = Math.min(down - 1, Math.floor((y0 + h - 1) / 8));
    for (let j = Math.max(0, Math.floor(y0 / 8)); j <= toY; j++) {
      for (let i = Math.max(0, Math.floor(x0 / 8)); i <= toX; i++) {
        if (world.fget(tiles[j * across + i], flag)) return true;
      }
    }
    return false;
  }

  /** The solid objects it carries that are there now: not a block that has crumbled. */
  private walls(): GameObject[] {
    return this.load.filter(
      (o) => !o.destroyed && o.collideable && (o instanceof FallFloor || o instanceof FakeWall),
    );
  }

  /** Whether anything solid of it is where `p` would be, moved by `oy`. */
  private meets(p: Player, oy: number): boolean {
    const { x, y, w, h } = p.hitbox;
    const px = p.x + x;
    const py = p.y + y + oy;
    if (this.flagAt(px, py, w, h, FLAG_SOLID)) return true;
    return this.walls().some(
      ({ x: ox, y: oy2, hitbox: b }) =>
        ox + b.x + b.w > px && oy2 + b.y + b.h > py && ox + b.x < px + w && oy2 + b.y < py + h,
    );
  }

  /** Moves the piece itself, and everything in it, but nobody else. */
  private shift(dx: number, dy: number): void {
    this.x += dx;
    this.y += dy;
    for (const obj of this.load) {
      // Off on its own.
      if (obj instanceof FlyFruit && obj.fly) continue;
      obj.x += dx;
      obj.y += dy;
      // What bobs or shakes does it around here: a chest sideways, the rest up and down.
      const home = obj as { start?: number };
      if (home.start !== undefined) home.start += obj instanceof Chest ? dx : dy;
    }
  }

  /** Moves `p` a pixel, unless something other than this piece is in the way. */
  private nudge(p: Player, dx: number, dy: number): boolean {
    const walls = this.walls();
    this.open = true;
    for (const wall of walls) wall.collideable = false;
    const x = p.x + dx;
    // The sides of the room hold the player too: see `player.draw`.
    const free = !p.isSolid(dx, dy) && x >= -1 && x <= this.world.roomWidth - 7;
    this.open = false;
    for (const wall of walls) wall.collideable = true;
    if (!free) return false;
    p.x = x;
    p.y += dy;
    return true;
  }

  /** One way of a move: the piece, then whoever is on it or in front of it. */
  private go(dx: number, dy: number, p: Player | null, rides: boolean): void {
    if (dx === 0 && dy === 0) return;
    this.shift(dx, dy);
    if (!p || p.destroyed) return;
    const [sx, sy] = [Math.sign(dx), Math.sign(dy)];
    let left = Math.abs(dx + dy);
    if (rides) while (left > 0 && this.nudge(p, sx, sy)) left -= 1;
    // Never more than the move and the player's own size.
    for (let i = Math.abs(dx + dy) + 8; i > 0 && this.meets(p, 0); i--) {
      if (!this.nudge(p, sx, sy)) {
        this.world.killPlayer(p);
        return;
      }
    }
  }

  override update(): void {
    const { x, y } = placeOf(this.rail, this.world.railTicks);
    const p = (this.world.objects.find((o) => o.isPlayer) as Player | undefined) ?? null;
    const rides = p !== null && !this.meets(p, 0) && this.meets(p, 1);
    this.go(x - this.x, 0, p, rides);
    this.go(0, y - this.y, p, rides);
  }

  override draw(g: Gfx): void {
    const { across, tiles, world } = this;
    tiles.forEach((tile, i) => {
      // As `map` draws the room's: only what is on one of its layers.
      if (tile === 0 || (world.flags[tile] & LAYERS) === 0) return;
      const cx = this.left + (i % across);
      g.spr(tile, this.x + cx * 8, this.y + (this.top + Math.floor(i / across)) * 8);
    });
  }
}

/** Puts the level's rails in the room, after everything its tiles spawn. */
export function spawnRails(world: World): void {
  const { rails = [] } = world.currentLevel;
  if (rails.length === 0) return;
  world.initObject(RailLines, 0, 0);
  for (const rail of rails) (world.initObject(Carriage, 0, 0) as Carriage).ride(rail);
}
