/**
 * Clouds as the editor handles them: one object each, however long. A cloud is
 * kept in the leftmost cell it was drawn over, and reaches half a tile past
 * its cells at each end, as the cart's does. Our own code (MIT).
 */

import { maxCloudWidth } from '../game/course-file.ts';
import { TILE_PLATFORM_LEFT, TILE_PLATFORM_RIGHT } from '../game/constants.ts';
import { CART_CLOUD, isCloud, type CloudSettings } from '../game/own/cloud.ts';
import type { DraftLevel } from './draft.ts';
import { paintTiles } from './paint.ts';
import { GROUND } from './palette.ts';

export interface Cell {
  readonly x: number;
  readonly y: number;
}

/** A cell as a draft's messages and clouds are keyed. */
export function cellKey({ x, y }: Cell): string {
  return `${x},${y}`;
}

export function cloudSettings(level: DraftLevel, home: Cell): CloudSettings {
  return level.clouds.get(cellKey(home)) ?? CART_CLOUD;
}

/** From where to where a cloud is, in room pixels. */
export function cloudSpan(home: Cell, width: number): { x0: number; x1: number } {
  return { x0: home.x * 8 - 4, x1: home.x * 8 - 4 + width * 8 };
}

/** The cell of the cloud at a spot in room pixels, or null. Anything else in the spot's cell hides it. */
export function cloudAt(level: DraftLevel, at: Cell): Cell | null {
  const { tiles, width } = level;
  const y = Math.floor(at.y / 8);
  const under = tiles[y * width + Math.floor(at.x / 8)];
  if (isCloud(under)) return { x: Math.floor(at.x / 8), y };
  if (under !== 0) return null;
  // The one drawn last is on top.
  for (let x = width - 1; x >= 0; x--) {
    if (!isCloud(tiles[y * width + x])) continue;
    const { x0, x1 } = cloudSpan({ x, y }, cloudSettings(level, { x, y }).width);
    if (at.x >= x0 && at.x < x1) return { x, y };
  }
  return null;
}

function put(level: DraftLevel, home: Cell, tile: number, settings: CloudSettings): void {
  paintTiles(level, { kind: 'tile', name: '', tile, size: 1 }, home.x, home.y, false);
  setCloud(level, home, settings);
}

/** Changes a cloud's length or speed. */
export function setCloud(level: DraftLevel, home: Cell, over: Partial<CloudSettings>): void {
  const next = { ...cloudSettings(level, home), ...over };
  if (next.width === CART_CLOUD.width && next.speed === CART_CLOUD.speed) {
    level.clouds.delete(cellKey(home));
  } else level.clouds.set(cellKey(home), next);
}

/** Puts a cloud over the cells from one to another along a row, and returns its own cell. */
export function drawOutCloud(level: DraftLevel, tile: number, from: Cell, toX: number): Cell {
  const home = { x: Math.min(from.x, toX), y: from.y };
  put(level, home, tile, { ...CART_CLOUD, width: Math.abs(toX - from.x) + CART_CLOUD.width });
  return home;
}

/** Sends a cloud the other way. */
export function turnCloud(level: DraftLevel, { x, y }: Cell): void {
  const i = y * level.width + x;
  level.tiles[i] = level.tiles[i] === TILE_PLATFORM_LEFT ? TILE_PLATFORM_RIGHT : TILE_PLATFORM_LEFT;
}

export function removeCloud(level: DraftLevel, home: Cell): void {
  paintTiles(level, GROUND, home.x, home.y, true);
  level.clouds.delete(cellKey(home));
}

/** Moves a cloud to another cell, or as near as the room's sides allow. Null if something is there. */
export function moveCloud(level: DraftLevel, home: Cell, to: Cell): Cell | null {
  const settings = cloudSettings(level, home);
  const last = Math.max(0, level.width + 1 - settings.width);
  const next = {
    x: Math.max(0, Math.min(last, to.x)),
    y: Math.max(0, Math.min(level.height - 1, to.y)),
  };
  if (cellKey(next) === cellKey(home) || level.tiles[next.y * level.width + next.x] !== 0) {
    return null;
  }
  const tile = level.tiles[home.y * level.width + home.x];
  removeCloud(level, home);
  put(level, next, tile, settings);
  return next;
}

/** The clouds' settings for a room of another size: each in its place, and no longer than the room. */
export function cloudsMoved(
  clouds: ReadonlyMap<string, CloudSettings>,
  down: number,
  width: number,
): Map<string, CloudSettings> {
  const out = new Map<string, CloudSettings>();
  for (const [key, cloud] of clouds) {
    const [x, y] = key.split(',').map(Number);
    if (x >= width || y + down < 0) continue;
    const longest = Math.max(CART_CLOUD.width, maxCloudWidth(width) - x);
    out.set(cellKey({ x, y: y + down }), {
      ...cloud,
      width: Math.min(cloud.width, longest),
    });
  }
  return out;
}
