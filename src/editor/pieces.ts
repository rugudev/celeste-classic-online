/**
 * Pieces of a room that move, as the editor changes them: lifting one off the
 * room onto a path, bending the path, and putting it back. Our own code (MIT).
 *
 * The game calls a path a rail. One is never changed in place, only replaced:
 * the game keeps each one's trip by the rail itself.
 */

import { MAX_RAIL_CELLS, MAX_RAIL_POINTS, railGoes } from '../game/course-file.ts';
import { TILE_SAW } from '../game/constants.ts';
import type { Rail, RailCell, RailPoint } from '../game/course.ts';
import { FakeWall, PlayerSpawn } from '../game/objects/index.ts';
import { canRide, isSpikes, placeOf, stretchLength, stretches } from '../game/own/rail.ts';
import { GROUND_TILES, paintGround } from './autotile.ts';
import type { DraftLevel } from './draft.ts';
import { paintTiles } from './paint.ts';
import { GROUND, type Brush } from './palette.ts';

/** How near the pointer must be, in room pixels, to take hold of a path. */
const REACH = 5;
const SPEED = 30;
/** Half a second at each end, where it turns back. */
const REST = 15;

/** Cells of a room, from one corner to the other, both included. */
export interface Area {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** Part of a path of the room, by its place in the lists. */
export interface PathPart {
  readonly rail: number;
  readonly kind: 'piece' | 'point' | 'stretch';
  readonly at: number;
}

export type Route = 'back' | 'clockwise' | 'anticlockwise';

/** A copy of `list` with `count` items from `at` taken out, and `items` in their place. */
export function spliced<T>(list: readonly T[], at: number, count: number, ...items: T[]): T[] {
  return [...list.slice(0, at), ...items, ...list.slice(at + count)];
}

export function replaced<T>(list: readonly T[], at: number, item: T): T[] {
  return spliced(list, at, 1, item);
}

// -- what a piece is made of ---------------------------------------------------------

/** The cells with the ground's edges picked again, as if nothing else were around them. */
function edged(cells: readonly RailCell[]): RailCell[] {
  const ground = cells.filter(([, , tile]) => GROUND_TILES.has(tile));
  if (ground.length === 0) return [...cells];
  const xs = ground.map(([x]) => x);
  const ys = ground.map(([, y]) => y);
  // With a cell to spare all round: past a room's own sides counts as ground.
  const [left, top] = [Math.min(...xs) - 1, Math.min(...ys) - 1];
  const width = Math.max(...xs) - left + 2;
  const height = Math.max(...ys) - top + 2;
  const room = { tiles: new Uint8Array(width * height), width, height };
  for (const [x, y] of ground) paintGround(room, x - left, y - top, true);
  return cells.map(([x, y, tile]) => [
    x,
    y,
    GROUND_TILES.has(tile) ? room.tiles[(y - top) * width + x - left] : tile,
  ]);
}

/** What in an area of the room can move. A breakable wall is taken whole. */
function movable(level: DraftLevel, { x0, y0, x1, y1 }: Area): RailCell[] {
  const { tiles, width, height } = level;
  const found = new Map<number, RailCell>();
  const take = (x: number, y: number): void => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const tile = tiles[y * width + x];
    if (canRide(tile)) found.set(y * width + x, [x, y, tile]);
  };
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const part = tiles[y * width + x] - FakeWall.tile;
      if (![0, 1, 16, 17].includes(part)) take(x, y);
      else for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) take(x - (part % 16) + i, y - (part >> 4) + j); // prettier-ignore
    }
  }
  return [...found.values()];
}

/** The area drawn in to what in it can move, or null if nothing can. */
export function fitArea(level: DraftLevel, area: Area): Area | null {
  const cells = movable(level, area);
  if (cells.length === 0) return null;
  const xs = cells.map(([x]) => x);
  const ys = cells.map(([, y]) => y);
  return {
    x0: Math.min(...xs),
    y0: Math.min(...ys),
    x1: Math.max(...xs),
    y1: Math.max(...ys),
  };
}

/** The cell of an area its path starts from: its middle. */
export function anchorOf({ x0, y0, x1, y1 }: Area): RailPoint {
  return [Math.floor((x0 + x1) / 2), Math.floor((y0 + y1) / 2)];
}

/** Takes what is in an area out of the room. */
export function clearArea(level: DraftLevel, area: Area): void {
  for (const [x, y] of movable(level, area)) paintTiles(level, GROUND, x, y, true);
}

/** Lifts what is in an area onto a new path to `to`, or returns null if it cannot go there. */
export function lift(level: DraftLevel, area: Area, to: RailPoint): Rail | null {
  const from = anchorOf(area);
  const found = movable(level, area);
  if (found.length === 0 || found.length > MAX_RAIL_CELLS || !railGoes([from, to], false)) {
    return null;
  }
  const cells = edged(found.map(([x, y, tile]) => [x - from[0], y - from[1], tile]));
  clearArea(level, area);
  // A line behind plain ground is only in the way. One to what hurts is a warning.
  const hurts = cells.some(([, , tile]) => tile === TILE_SAW || isSpikes(tile));
  return {
    points: [from, to],
    speed: [SPEED],
    wait: [REST, REST],
    loops: false,
    eased: true,
    line: hurts ? 'track' : 'none',
    start: 0,
    cells,
  };
}

/** Puts a piece back in the room where it sets off, but never over the player's start. */
export function putDown(level: DraftLevel, rail: Rail): void {
  const at = placeOf(rail, 0);
  const [left, top] = [Math.round(at.x / 8), Math.round(at.y / 8)];
  for (const [cx, cy, tile] of rail.cells) {
    const [x, y] = [left + cx, top + cy];
    if (x < 0 || y < 0 || x >= level.width || y >= level.height) continue;
    if (level.tiles[y * level.width + x] === PlayerSpawn.tile) continue;
    if (GROUND_TILES.has(tile)) paintGround(level, x, y, true);
    else paintTiles(level, { kind: 'tile', name: '', tile, size: 1 }, x, y, false);
  }
}

/** The tiles one dab of a brush puts down, from its top left. */
function dab(brush: Brush): RailCell[] {
  if (brush.kind === 'ground') return [[0, 0, 32]];
  const side = Array.from({ length: brush.size }, (_, i) => i);
  return side.flatMap((y) => side.map((x): RailCell => [x, y, brush.tile + x + y * 16]));
}

/** Whether a brush can paint on a piece that moves. */
export function brushRides(brush: Brush): boolean {
  return dab(brush).every(([, , tile]) => canRide(tile));
}

/** The cell of a piece, as it sets off, that `x`,`y` is in. */
export function cellOf(rail: Rail, x: number, y: number): RailPoint {
  const at = placeOf(rail, 0);
  return [Math.floor((x - at.x) / 8), Math.floor((y - at.y) / 8)];
}

/** The piece with a dab of `brush` at `x`,`y`, or wiped there. Null if nothing is left of it. */
export function paintPiece(
  rail: Rail,
  brush: Brush,
  x: number,
  y: number,
  erase: boolean,
): Rail | null {
  const [cx, cy] = cellOf(rail, x, y);
  const put = (erase ? [[0, 0, 0] as const] : dab(brush)).map(([dx, dy, tile]): RailCell => [
    cx + dx,
    cy + dy,
    tile,
  ]);
  const kept = rail.cells.filter(([a, b]) => !put.some(([c, d]) => a === c && b === d));
  const cells = edged(erase ? kept : [...kept, ...put]);
  if (cells.length === 0) return null;
  const same = (a: RailCell): boolean => rail.cells.some((b) => a.every((v, i) => v === b[i]));
  if (cells.length === rail.cells.length && cells.every(same)) return rail;
  return cells.length > MAX_RAIL_CELLS ? rail : { ...rail, cells };
}

// -- changing paths ------------------------------------------------------------------

/** The path with another point halfway along a stretch, or null if there is no room for one. */
export function splitStretch(rail: Rail, at: number): Rail | null {
  const [a, b] = stretches(rail)[at];
  const middle: RailPoint = [Math.round((a[0] + b[0]) / 2), Math.round((a[1] + b[1]) / 2)];
  const points = spliced(rail.points, at + 1, 0, middle);
  if (points.length > MAX_RAIL_POINTS || !railGoes(points, rail.loops)) return null;
  return {
    ...rail,
    points,
    speed: spliced(rail.speed, at + 1, 0, rail.speed[at]),
    wait: spliced(rail.wait, at + 1, 0, 0),
  };
}

/** The path without a point, or null if that leaves only one. */
export function withoutPoint(rail: Rail, at: number): Rail | null {
  // Two points are no loop, but there is still a way there and back.
  const open = rail.points.length <= 3 ? withLoop(rail, false) : rail;
  if (!open || open.points.length <= 2) return null;
  const points = spliced(open.points, at, 1);
  // The stretch into the point stays, and takes over the one out of it.
  const speed = spliced(open.speed, Math.min(at, open.speed.length - 1), 1);
  const next = { ...open, points, speed, wait: spliced(open.wait, at, 1) };
  // It went there and straight back again: those two are one point now.
  const twin = stretches(next).findIndex(([a, b]) => a[0] === b[0] && a[1] === b[1]);
  return twin < 0 ? next : withoutPoint(next, twin);
}

/** The path as a loop or not, or null if it cannot loop. */
export function withLoop(rail: Rail, loops: boolean): Rail | null {
  if (loops === rail.loops) return rail;
  if (!railGoes(rail.points, loops)) return null;
  const last = rail.points.length - 1;
  const speed = loops ? [...rail.speed, rail.speed[last - 1]] : rail.speed.slice(0, last);
  return { ...rail, loops, speed };
}

/** Which way a loop goes round, by the area it encloses. */
export function routeOf(rail: Rail): Route {
  if (!rail.loops) return 'back';
  const twice = stretches(rail).reduce((sum, [a, b]) => sum + a[0] * b[1] - b[0] * a[1], 0);
  return twice >= 0 ? 'clockwise' : 'anticlockwise';
}

/** The path taking another route, or null if it cannot. */
export function withRoute(rail: Rail, route: Route): Rail | null {
  const next = withLoop(rail, route !== 'back');
  if (!next || routeOf(next) === route) return next;
  // The other way round, from the same first point and the same place.
  const turned = <T>([first, ...rest]: readonly T[]): T[] => [first, ...rest.reverse()];
  const length = stretches(next).reduce((sum, stretch) => sum + stretchLength(stretch), 0);
  return {
    ...next,
    points: turned(next.points),
    wait: turned(next.wait),
    speed: [...next.speed].reverse(),
    start: next.start === 0 ? 0 : Math.max(0, Math.round(length) - next.start),
  };
}

/** The path going on from one of its ends to `to`, or closed if that is its other end. */
export function extended(rail: Rail, fromStart: boolean, to: RailPoint): Rail | null {
  const last = rail.points.length - 1;
  const other = rail.points[fromStart ? last : 0];
  if (to[0] === other[0] && to[1] === other[1]) {
    const loop = withLoop(rail, true);
    // Round a corner it would only stutter.
    return loop && { ...loop, eased: false, wait: loop.wait.map(() => 0) };
  }
  const add = <T>(list: readonly T[], item: T): T[] => (fromStart ? [item, ...list] : [...list, item]); // prettier-ignore
  const points = add(rail.points, to);
  if (points.length > MAX_RAIL_POINTS || !railGoes(points, false)) return null;
  // What was an end is a corner now: its rest moves on to the new one.
  const end = fromStart ? 0 : last;
  return {
    ...rail,
    points,
    speed: add(rail.speed, rail.speed[fromStart ? 0 : last - 1]),
    wait: add(replaced(rail.wait, end, 0), rail.wait[end]),
    // It stays where it was.
    start: rail.start + (fromStart ? Math.round(stretchLength([to, rail.points[0]])) : 0),
  };
}

/** The path and its piece moved over, or null if a point would leave the room. */
export function shifted(rail: Rail, dx: number, dy: number, level: DraftLevel): Rail | null {
  const points = rail.points.map(([x, y]): RailPoint => [x + dx, y + dy]);
  const inside = ([x, y]: RailPoint): boolean =>
    x >= 0 && y >= 0 && x < level.width && y < level.height;
  return points.every(inside) ? { ...rail, points } : null;
}

// -- finding them --------------------------------------------------------------------

/** The nearest spot of a stretch to `x`,`y`: how far off it is, and how far along, in pixels. */
function nearest(stretch: readonly [RailPoint, RailPoint], x: number, y: number) {
  const [a, b] = stretch;
  const [ax, ay] = [a[0] * 8 + 4, a[1] * 8 + 4];
  const [dx, dy] = [(b[0] - a[0]) * 8, (b[1] - a[1]) * 8];
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return {
    off: Math.hypot(x - ax - dx * t, y - ay - dy * t),
    along: stretchLength(stretch) * t,
  };
}

/** How far along the path its nearest spot to `x`,`y` is, in pixels from its first point. */
export function placeAlong(rail: Rail, x: number, y: number): number {
  let before = 0;
  let best = { off: Infinity, along: 0 };
  for (const stretch of stretches(rail)) {
    const { off, along } = nearest(stretch, x, y);
    if (off < best.off) best = { off, along: before + along };
    before += stretchLength(stretch);
  }
  return Math.round(best.along);
}

/** The piece at `x`,`y`, by its place in `rails`, the one drawn last first; or -1. */
export function pieceAt(rails: readonly Rail[], x: number, y: number): number {
  for (let i = rails.length - 1; i >= 0; i--) {
    const [cx, cy] = cellOf(rails[i], x, y);
    if (rails[i].cells.some(([a, b]) => a === cx && b === cy)) return i;
  }
  return -1;
}

/** The point or stretch of one path at `x`,`y`, a point before a stretch. */
export function lineAt(
  rails: readonly Rail[],
  rail: number,
  x: number,
  y: number,
): PathPart | null {
  const path = rails[rail];
  const point = path.points.findIndex(
    ([px, py]) => Math.abs(x - px * 8 - 4) <= REACH && Math.abs(y - py * 8 - 4) <= REACH,
  );
  if (point >= 0) return { rail, kind: 'point', at: point };
  const at = stretches(path).findIndex((stretch) => nearest(stretch, x, y).off <= REACH);
  return at < 0 ? null : { rail, kind: 'stretch', at };
}
