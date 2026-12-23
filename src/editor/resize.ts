/** Making a room larger or smaller. Our own code (MIT). */

import { MAX_LEVEL_AREA, MAX_LEVEL_SIDE } from '../game/course-file.ts';
import { SCREEN_TILES } from '../game/course.ts';
import { retile } from './autotile.ts';
import type { DraftLevel } from './draft.ts';

/** Which sides tiles are added to or taken from. */
export interface ResizeSides {
  readonly x: 'left' | 'right';
  readonly y: 'top' | 'bottom';
}

/**
 * The nearest size a room may have along one side, when it is `other` tiles
 * along the other: from the screen's, to what the course file's limits allow.
 */
export function allowedSide(tiles: number, other: number): number {
  const most = Math.min(MAX_LEVEL_SIDE, Math.floor(MAX_LEVEL_AREA / other));
  return Math.max(SCREEN_TILES, Math.min(most, Math.round(tiles) || SCREEN_TILES));
}

/**
 * Resizes `level` in place, keeping everything that still fits. Its messages
 * move with their tiles, and the ground along a side that moved gets its edges
 * picked again. Returns how far what was there moved, in tiles.
 */
export function resizeLevel(
  level: DraftLevel,
  width: number,
  height: number,
  sides: ResizeSides,
): { x: number; y: number } {
  const old = { tiles: level.tiles, width: level.width, height: level.height };
  const dx = sides.x === 'left' ? width - old.width : 0;
  const dy = sides.y === 'top' ? height - old.height : 0;
  const tiles = new Uint8Array(width * height);
  const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height;
  for (let y = 0; y < old.height; y++) {
    for (let x = 0; x < old.width; x++) {
      if (inside(x + dx, y + dy)) {
        tiles[(y + dy) * width + x + dx] = old.tiles[y * old.width + x];
      }
    }
  }
  const messages = new Map<string, string>();
  for (const [key, text] of level.messages) {
    const [x, y] = key.split(',').map(Number);
    if (inside(x + dx, y + dy)) messages.set(`${x + dx},${y + dy}`, text);
  }
  Object.assign(level, { tiles, width, height, messages });

  // The outermost cells of what was kept, on the sides that moved.
  if (width !== old.width) {
    const x = sides.x === 'right' ? Math.min(width, old.width) - 1 : Math.max(0, dx);
    for (let y = 0; y < height; y++) retile(level, x, y);
  }
  if (height !== old.height) {
    const y = sides.y === 'bottom' ? Math.min(height, old.height) - 1 : Math.max(0, dy);
    for (let x = 0; x < width; x++) retile(level, x, y);
  }
  return { x: dx, y: dy };
}
