/**
 * Courses: everything that makes a set of rooms what it is, as data, so the
 * game code holds nothing specific to one map.
 *
 * The shape follows the level model of Evercore, the community's base for
 * Celeste Classic mods (a level table with position, size and title, map
 * strings, music switches), so that mods stay possible to add later.
 */

import { TILE_SPRING_CEILING, TILE_SPRING_LEFT_WALL, TILE_SPRING_RIGHT_WALL } from './constants.ts';

const TURNED_SPRINGS: ReadonlySet<number> = new Set([
  TILE_SPRING_LEFT_WALL,
  TILE_SPRING_CEILING,
  TILE_SPRING_RIGHT_WALL,
]);

/** The course format every build reads: rooms of one screen. */
export const COURSE_FORMAT = 1;
/** Rooms larger than the screen. Builds before it had no camera. */
export const COURSE_FORMAT_LARGE = 2;
/** The newest format: springs on walls and ceilings. */
export const COURSE_FORMAT_SPRINGS = 3;
/** The screen, and so the smallest room, in tiles. */
export const SCREEN_TILES = 16;

/** Something to configure one object, at the cell it spawns from. */
export interface LevelProp {
  /** The cell, in tiles from the level's top left. */
  readonly x: number;
  readonly y: number;
  /** A message's text, with `#` as the line break the cart uses. */
  readonly text?: string;
}

/**
 * Text that stays on screen for as long as the level is open, centred, one
 * line under another. Drawn over the terrain and under every object, so it
 * never hides the climber or what the level is about.
 */
export interface LevelHint {
  readonly lines: readonly string[];
  /** Where the first line sits, in screen pixels from the top. */
  readonly y: number;
}

/** One room. */
export interface Level {
  /** Tile numbers, row-major, `width` x `height`. */
  readonly tiles: Uint8Array;
  /** Size in tiles: at least the screen's 16x16. The camera follows the player around more. */
  readonly width: number;
  readonly height: number;
  /** Shown on entering the level; without one, the altitude (`N00 m`). */
  readonly title?: string;
  /** A song to start on arriving here from the level before, as `music(n, 500, 7)`. */
  readonly music?: number;
  readonly props?: readonly LevelProp[];
  readonly hint?: LevelHint;
}

export interface Course {
  readonly formatVersion: number;
  readonly id: string;
  readonly title: string;
  /**
   * Played in order. The climb is everything before `summitLevel`; levels
   * after the summit are not part of it (the cart's title screen is one).
   */
  readonly levels: readonly Level[];
  /**
   * The level shown behind the cart's title screen, after the summit. Our own
   * courses have none: they start from the app's menus, not a title screen.
   */
  readonly titleLevel?: number;
  /** Where the clock stops and the exit at the top no longer leads anywhere. */
  readonly summitLevel: number;
  /**
   * What to call a level in its banner, as in "lesson 3 of 10" over its
   * title. Without one, a level's banner is its title or altitude alone.
   */
  readonly levelLabel?: string;
}

/** Whether a level is exactly the screen, as all of the cart's are. The camera stays put in one. */
export function fitsScreen(level: { readonly width: number; readonly height: number }): boolean {
  return level.width === SCREEN_TILES && level.height === SCREEN_TILES;
}

/**
 * The format to write a course as: the oldest one that can hold it, so that
 * a course of ordinary rooms keeps its hash, and older builds can play it.
 */
export function formatFor(levels: readonly Level[]): number {
  if (levels.some((l) => l.tiles.some((t) => TURNED_SPRINGS.has(t)))) return COURSE_FORMAT_SPRINGS;
  return levels.every(fitsScreen) ? COURSE_FORMAT : COURSE_FORMAT_LARGE;
}

/** A tile in `level`, or 0 outside it, as `mget` gives outside the map. */
export function levelTile(level: Level, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= level.width || y >= level.height) return 0;
  return level.tiles[y * level.width + x];
}
