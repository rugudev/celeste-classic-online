/** Making a room larger or smaller. Our own code (MIT). */

import { MAX_LEVEL_AREA, MAX_LEVEL_SIDE } from '../game/course-file.ts';
import { SCREEN_TILES } from '../game/course.ts';
import { retile } from './autotile.ts';
import { cloudsMoved } from './clouds.ts';
import type { DraftLevel } from './draft.ts';

/**
 * The nearest size a room may have along one side, when it is `other` tiles
 * along the other: from the screen's, to what the course file's limits allow.
 */
export function allowedSide(tiles: number, other: number): number {
  const most = Math.min(MAX_LEVEL_SIDE, Math.floor(MAX_LEVEL_AREA / other));
  return Math.max(SCREEN_TILES, Math.min(most, Math.round(tiles) || SCREEN_TILES));
}

/**
 * Resizes `level` in place, keeping everything that still fits. Columns are
 * added or taken at the right and rows at the top, so that its floor, and the
 * start on it, stay where they are. Messages and clouds move with their tiles, and rails
 * too, unless part of one no longer fits: then it goes. The
 * ground along a side that moved gets its edges picked again. Returns how many
 * tiles down what was there moved.
 */
export function resizeLevel(level: DraftLevel, width: number, height: number): number {
  const old = { tiles: level.tiles, width: level.width, height: level.height };
  const down = height - old.height;
  const tiles = new Uint8Array(width * height);
  const inside = (x: number, y: number): boolean => y >= 0 && x < width;
  for (let y = 0; y < old.height; y++) {
    for (let x = 0; x < old.width; x++) {
      if (inside(x, y + down)) tiles[(y + down) * width + x] = old.tiles[y * old.width + x];
    }
  }
  const messages = new Map<string, string>();
  for (const [key, text] of level.messages) {
    const [x, y] = key.split(',').map(Number);
    if (inside(x, y + down)) messages.set(`${x},${y + down}`, text);
  }
  const rails = level.rails
    .map((rail) => ({ ...rail, points: rail.points.map(([x, y]) => [x, y + down] as const) }))
    .filter((rail) => rail.points.every(([x, y]) => inside(x, y)));
  const clouds = cloudsMoved(level.clouds, down, width);
  Object.assign(level, { tiles, width, height, messages, clouds, rails });

  // The outermost cells of what was kept, on the sides that moved.
  if (width !== old.width) {
    for (let y = 0; y < height; y++) retile(level, Math.min(width, old.width) - 1, y);
  }
  if (height !== old.height) {
    for (let x = 0; x < width; x++) retile(level, x, Math.max(0, down));
  }
  return down;
}
