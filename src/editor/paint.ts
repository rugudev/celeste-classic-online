/** What one dab of a brush does to a room. Our own code (MIT). */

import type { TileSource } from '../engine/gfx.ts';
import { GROUND_TILES, paintGround, retileAround } from './autotile.ts';
import type { Brush } from './palette.ts';

/** Paints or erases at a cell, fixing the ground's edges around it. */
export function paintTiles(
  room: TileSource,
  brush: Brush,
  x: number,
  y: number,
  erase: boolean,
): void {
  const { tiles, width, height } = room;
  if (erase) {
    if (GROUND_TILES.has(tiles[y * width + x])) paintGround(room, x, y, false);
    else {
      tiles[y * width + x] = 0;
      retileAround(room, x, y);
    }
    return;
  }
  if (brush.kind === 'ground') {
    paintGround(room, x, y, true);
    return;
  }
  for (let dy = 0; dy < brush.size; dy++) {
    for (let dx = 0; dx < brush.size; dx++) {
      const cx = x + dx;
      const cy = y + dy;
      if (cx >= width || cy >= height) continue;
      tiles[cy * width + cx] = brush.tile + dx + dy * 16;
      retileAround(room, cx, cy);
    }
  }
}
