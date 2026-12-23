/**
 * The automatic ground brush: snow ground that picks its edge tiles from its
 * neighbours, the way the cart's own rooms are drawn. Our own code (MIT).
 *
 * A block shows an edge only where it meets open space. Beyond the level's
 * sides and floor counts as ground, so walls running off the screen show no
 * edge there; above it is the exit, which is air.
 */

import { LEVEL_TILES } from '../game/course-file.ts';

const N = LEVEL_TILES;

/** The cart's snow ground tiles, which the brush owns: it may retile these. */
export const GROUND_TILES: ReadonlySet<number> = new Set([
  32, 33, 34, 35, 36, 37, 38, 39, 48, 49, 50, 51, 52, 53, 54, 55,
]);

/** The ground tile for a cell, by which of its sides face more ground. */
export function groundTile(n: boolean, s: boolean, w: boolean, e: boolean): number {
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

function isGround(tiles: Uint8Array, x: number, y: number): boolean {
  if (y < 0) return false;
  if (x < 0 || x >= N || y >= N) return true;
  return GROUND_TILES.has(tiles[y * N + x]);
}

/** Picks the right edge for the ground cell at (x, y). Leaves other tiles alone. */
function retile(tiles: Uint8Array, x: number, y: number): void {
  if (x < 0 || y < 0 || x >= N || y >= N || !GROUND_TILES.has(tiles[y * N + x])) return;
  // A ground cell at the top edge still reads as covered from above, as the
  // cart's own ceilings do.
  const n = y === 0 ? true : isGround(tiles, x, y - 1);
  tiles[y * N + x] = groundTile(
    n,
    isGround(tiles, x, y + 1),
    isGround(tiles, x - 1, y),
    isGround(tiles, x + 1, y),
  );
}

/**
 * Sets a cell to ground (`true`) or clears it, then fixes the edges of it and
 * its four neighbours.
 */
export function paintGround(tiles: Uint8Array, x: number, y: number, ground: boolean): void {
  if (x < 0 || y < 0 || x >= N || y >= N) return;
  tiles[y * N + x] = ground ? 32 : 0;
  retile(tiles, x, y);
  retileAround(tiles, x, y);
}

/** Fixes the edges of the ground around (x, y), after something else was put there. */
export function retileAround(tiles: Uint8Array, x: number, y: number): void {
  retile(tiles, x, y - 1);
  retile(tiles, x, y + 1);
  retile(tiles, x - 1, y);
  retile(tiles, x + 1, y);
}
