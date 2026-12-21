/**
 * Courses: everything that makes a set of rooms what it is, as data, so the
 * game code holds nothing specific to one map.
 *
 * The shape follows the level model of Evercore, the community's base for
 * Celeste Classic mods (a level table with position, size and title, map
 * strings, music switches), so that mods stay possible to add later.
 */

/** The current course format. Bump it, and convert old files, when the shape changes. */
export const COURSE_FORMAT = 1;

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
  /** Size in tiles. The game only supports 16x16 rooms so far. */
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

/** A tile in `level`, or 0 outside it, as `mget` gives outside the map. */
export function levelTile(level: Level, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= level.width || y >= level.height) return 0;
  return level.tiles[y * level.width + x];
}
