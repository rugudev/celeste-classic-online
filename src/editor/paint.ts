/** What one dab of a brush does to a room. Our own code (MIT). */

import { LEVEL_TILES } from '../game/course-file.ts';
import { GROUND_TILES, paintGround, retileAround } from './autotile.ts';
import type { Brush } from './palette.ts';

const N = LEVEL_TILES;

/** Paints or erases at a cell, fixing the ground's edges around it. */
export function paintTiles(
  tiles: Uint8Array,
  brush: Brush,
  x: number,
  y: number,
  erase: boolean,
): void {
  if (erase) {
    if (GROUND_TILES.has(tiles[y * N + x])) paintGround(tiles, x, y, false);
    else {
      tiles[y * N + x] = 0;
      retileAround(tiles, x, y);
    }
    return;
  }
  if (brush.kind === 'ground') {
    paintGround(tiles, x, y, true);
    return;
  }
  for (let dy = 0; dy < brush.size; dy++) {
    for (let dx = 0; dx < brush.size; dx++) {
      const cx = x + dx;
      const cy = y + dy;
      if (cx >= N || cy >= N) continue;
      tiles[cy * N + cx] = brush.tile + dx + dy * 16;
      retileAround(tiles, cx, cy);
    }
  }
}
