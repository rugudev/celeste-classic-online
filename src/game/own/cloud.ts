/**
 * Clouds of any length and speed. Not from the cart, whose clouds are all two
 * tiles long and as fast as each other: one without settings of its own is
 * still moved by the cart's code, in `Platform`.
 *
 * As with a rail, where one is depends only on how many ticks the rails have
 * run, never on where it was the tick before, so friends agree on it.
 */

import type { Gfx } from '../../engine/gfx.ts';
import { TILE_PLATFORM_LEFT, TILE_PLATFORM_RIGHT } from '../constants.ts';
import type { LevelProp } from '../course.ts';

/** The cart's: two tiles, at 0.65 pixels a tick. */
export const CLOUD_WIDTH = 2;
export const CLOUD_SPEED = 19.5;

const TICKS_A_SECOND = 30;

export interface CloudSettings {
  /** In tiles. */
  readonly width: number;
  /** In pixels a second. */
  readonly speed: number;
}

export const CART_CLOUD: CloudSettings = { width: CLOUD_WIDTH, speed: CLOUD_SPEED };

export function isCloud(tile: number): boolean {
  return tile === TILE_PLATFORM_LEFT || tile === TILE_PLATFORM_RIGHT;
}

/** What a level says of the cloud at a cell, or null for one that is just the cart's. */
export function ownCloud(prop: LevelProp | undefined): CloudSettings | null {
  if (prop?.width === undefined && prop?.speed === undefined) return null;
  return { width: prop.width ?? CLOUD_WIDTH, speed: prop.speed ?? CLOUD_SPEED };
}

/**
 * Where a cloud that started at `from` is after `ticks`, in pixels. It leaves
 * the room whole before it comes back in at the other side.
 */
export function cloudPlace(
  { width, speed }: CloudSettings,
  from: number,
  dir: number,
  roomWidth: number,
  ticks: number,
): number {
  const long = width * 8;
  const round = roomWidth + long;
  // Plain numbers: a tick count outgrows PICO-8's after 18 minutes.
  const gone = Math.floor((speed * ticks) / TICKS_A_SECOND);
  return ((((from + long + dir * gone) % round) + round) % round) - long;
}

/** A cloud with its top left at `x`,`y`: the cart's two tiles, with the second repeated between them. */
export function drawCloud(g: Gfx, x: number, y: number, width: number): void {
  g.spr(TILE_PLATFORM_LEFT, x, y - 1);
  for (let i = 1; i < width; i++) g.spr(TILE_PLATFORM_RIGHT, x + i * 8, y - 1);
}
