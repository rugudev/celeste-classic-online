/**
 * Builds the tutorial's map from the room drawings in rooms.ts. Our own code
 * (MIT).
 *
 * The result has the cart's shape - 128x64 cells, eight rooms to a row - so
 * a `World` plays it exactly as it plays the mountain: lesson n is level n,
 * and leaving a room through the top loads the next one. Every cell outside
 * the lessons is empty, so leaving the last lesson lands in an empty room,
 * which is how the caller knows the course is finished.
 */

import { ROOM_TILES } from '../game/constants.ts';
import type { MapData } from '../game/types.ts';
import { LESSONS, type Lesson } from './rooms.ts';

const MAP_W = 128;
const MAP_H = 64;

/** Tiles for the non-ground symbols. */
const SYMBOLS: Readonly<Record<string, number>> = {
  '.': 0,
  P: 1, // player_spawn
  '^': 17, // spikes, floor
  v: 27, // spikes, ceiling
  s: 18, // spring
  o: 22, // balloon
  '=': 23, // fall_floor
};

/**
 * The cart's snow ground, by which sides face air. Its own rooms use these
 * the same way: a block shows an edge only where it meets open space.
 */
function groundTile(n: boolean, s: boolean, w: boolean, e: boolean): number {
  if (!n && !s) {
    if (w && e) return 53;
    if (e) return 52;
    if (w) return 54;
    return 32;
  }
  if (!w && !e) {
    if (n && s) return 48;
    return s ? 39 : 55;
  }
  if (!n) return !w ? 33 : !e ? 35 : 34;
  if (!s) return !w ? 49 : !e ? 51 : 50;
  return !w ? 36 : !e ? 38 : 37;
}

/** The tiles of one lesson, row-major, 16x16. Throws on a malformed room. */
export function lessonTiles(lesson: Lesson): number[] {
  const { rows } = lesson;
  if (rows.length !== ROOM_TILES || rows.some((r) => r.length !== ROOM_TILES)) {
    throw new Error(`tutorial room "${lesson.name}" is not ${ROOM_TILES}x${ROOM_TILES}`);
  }
  // Beyond the room's sides and floor counts as ground, so walls running off
  // the screen do not show an edge there. Above it is the exit: air.
  const ground = (x: number, y: number): boolean => {
    if (y < 0) return false;
    if (x < 0 || x >= ROOM_TILES || y >= ROOM_TILES) return true;
    return rows[y][x] === '#';
  };
  const out: number[] = [];
  for (let y = 0; y < ROOM_TILES; y++) {
    for (let x = 0; x < ROOM_TILES; x++) {
      const ch = rows[y][x];
      if (ch === '#') {
        // A ground cell at the top edge still reads as covered from above,
        // as the cart's own ceilings do.
        const n = y === 0 ? true : ground(x, y - 1);
        out.push(groundTile(n, ground(x, y + 1), ground(x - 1, y), ground(x + 1, y)));
        continue;
      }
      const tile = SYMBOLS[ch];
      if (tile === undefined) throw new Error(`tutorial room "${lesson.name}": unknown "${ch}"`);
      out.push(tile);
    }
  }
  return out;
}

/** The whole tutorial as a map, sharing the cart's sprite flags. */
export function buildTutorialMap(flags: Uint8Array): MapData {
  const tiles = new Uint8Array(MAP_W * MAP_H);
  LESSONS.forEach((lesson, level) => {
    const ox = (level % 8) * ROOM_TILES;
    const oy = Math.floor(level / 8) * ROOM_TILES;
    lessonTiles(lesson).forEach((tile, i) => {
      tiles[(oy + Math.floor(i / ROOM_TILES)) * MAP_W + ox + (i % ROOM_TILES)] = tile;
    });
  });
  return { tiles, flags, width: MAP_W, height: MAP_H };
}
