/**
 * Courses as JSON: what is saved to disk, shipped in `public/courses/`, and
 * sent to other players.
 *
 * A course from a file or a peer is untrusted. `parseCourse` is the only way
 * one becomes a `Course`, and it rejects anything the game could not play
 * safely, with a reason fit to show a person.
 *
 * Tiles are a hex string per level, two characters a tile, row by row: the
 * encoding Evercore uses for its `mapdata` strings.
 */

import { TILE_PLATFORM_LEFT, TILE_PLATFORM_RIGHT } from './constants.ts';
import { CART_TYPES } from './objects/index.ts';
import {
  COURSE_FORMAT,
  COURSE_FORMAT_LARGE,
  SCREEN_TILES,
  formatFor,
  type Course,
  type Level,
  type LevelHint,
  type LevelProp,
} from './course.ts';

/** The most tiles a room can be along one side. */
export const MAX_LEVEL_SIDE = 128;
/** The most tiles in one room: 64x64, say, or 128x32. */
export const MAX_LEVEL_AREA = 4096;
/**
 * The most things in one room: as many as a room of one screen can hold.
 * Everything in a room is checked against everything else, so the time a tick
 * takes grows with the square of this: a full 64x64 room took most of a second.
 */
export const MAX_LEVEL_OBJECTS = 256;
/** The most tiles in a whole course: as many as MAX_LEVELS rooms of one screen. */
export const MAX_COURSE_AREA = 65536;
export const MAX_LEVELS = 256;
export const MAX_COURSE_TITLE = 40;
export const MAX_LEVEL_TITLE = 24;
export const MAX_PROP_TEXT = 200;
export const MAX_LEVEL_LABEL = 12;
/** Hint lines that fit across the screen, at 4px a character with a margin. */
export const MAX_HINT_LINES = 4;
export const MAX_HINT_LINE = 30;
/** A line of the PICO-8 font, with its black band. */
const HINT_LINE_HEIGHT = 8;
/** PICO-8 has 64 music patterns; -1 stops the music. */
const MUSIC_RANGE = [-1, 63] as const;

/** Whether `id` can name a course: lowercase letters, digits and dashes, as used in file names. */
export function isCourseId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(id);
}

export interface LevelJson {
  width: number;
  height: number;
  tiles: string;
  title?: string;
  music?: number;
  props?: LevelProp[];
  hint?: LevelHint;
}

export interface CourseJson {
  formatVersion: number;
  id: string;
  title: string;
  levels: LevelJson[];
  titleLevel?: number;
  summitLevel: number;
  levelLabel?: string;
}

/** Why a course file could not be read. */
export class CourseError extends Error {
  override readonly name = 'CourseError';
}

/** Tiles as text: two hex digits each. */
export function tilesToHex(tiles: Uint8Array): string {
  let out = '';
  for (const t of tiles) out += t.toString(16).padStart(2, '0');
  return out;
}

/** The other way: `count` tiles, or null if `hex` is not that many. */
export function hexToTiles(hex: unknown, count: number): Uint8Array | null {
  if (typeof hex !== 'string' || hex.length !== count * 2 || !/^[0-9a-f]*$/i.test(hex)) return null;
  return Uint8Array.from({ length: count }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16));
}

/** A course as JSON, in a fixed key order so that equal courses serialise equally. */
export function serializeCourse(course: Course): CourseJson {
  return {
    formatVersion: course.formatVersion,
    id: course.id,
    title: course.title,
    levels: course.levels.map((level) => ({
      width: level.width,
      height: level.height,
      tiles: tilesToHex(level.tiles),
      ...(level.title === undefined ? {} : { title: level.title }),
      ...(level.music === undefined ? {} : { music: level.music }),
      ...(level.props === undefined
        ? {}
        : {
            props: level.props.map((p) => ({
              x: p.x,
              y: p.y,
              ...(p.text === undefined ? {} : { text: p.text }),
            })),
          }),
      ...(level.hint === undefined
        ? {}
        : { hint: { lines: [...level.hint.lines], y: level.hint.y } }),
    })),
    ...(course.titleLevel === undefined ? {} : { titleLevel: course.titleLevel }),
    summitLevel: course.summitLevel,
    ...(course.levelLabel === undefined ? {} : { levelLabel: course.levelLabel }),
  };
}

/**
 * A short fingerprint of a course's content. Peers compare it to be sure they
 * are playing the same rooms, not just courses with the same name.
 */
export function courseHash(course: Course): string {
  return textHash(JSON.stringify(serializeCourse(course)));
}

/** A short fingerprint of `text`. Not a security measure: cyrb53, a fast 53-bit string hash. */
export function textHash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

// -- reading -----------------------------------------------------------------

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isInt(v: unknown, lo: number, hi: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
}

/** Text the game will print: no control characters, bounded. */
function cleanText(v: unknown, max: number, what: string): string {
  if (typeof v !== 'string') throw new CourseError(`${what} should be text`);
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(v)) throw new CourseError(`${what} has control characters`);
  if (v.length > max) throw new CourseError(`${what} is longer than ${max} characters`);
  return v;
}

function parseTiles(v: unknown, width: number, height: number, what: string): Uint8Array {
  const tiles = hexToTiles(v, width * height);
  if (!tiles) throw new CourseError(`${what} should be ${width * height} tiles as hex`);
  return tiles;
}

function parseProps(v: unknown, width: number, height: number, what: string): LevelProp[] {
  if (!Array.isArray(v)) throw new CourseError(`${what} props should be a list`);
  return v.map((p, i) => {
    const at = `${what} prop ${i + 1}`;
    if (!isObject(p)) throw new CourseError(`${at} should be an object`);
    if (!isInt(p.x, 0, width - 1) || !isInt(p.y, 0, height - 1)) {
      throw new CourseError(`${at} is not on a cell of the level`);
    }
    return {
      x: p.x,
      y: p.y,
      ...(p.text === undefined ? {} : { text: cleanText(p.text, MAX_PROP_TEXT, `${at}'s text`) }),
    };
  });
}

function parseHint(v: unknown, what: string): LevelHint {
  const at = `${what}'s hint`;
  if (!isObject(v) || !Array.isArray(v.lines)) throw new CourseError(`${at} should have lines`);
  if (v.lines.length === 0 || v.lines.length > MAX_HINT_LINES) {
    throw new CourseError(`${at} should have 1 to ${MAX_HINT_LINES} lines`);
  }
  const lines = v.lines.map((line, i) => cleanText(line, MAX_HINT_LINE, `${at}, line ${i + 1},`));
  if (!isInt(v.y, 0, 128 - lines.length * HINT_LINE_HEIGHT)) {
    throw new CourseError(`${at} should fit on the screen`);
  }
  return { lines, y: v.y };
}

/** Tiles an object spawns from. The cart's `load_room` handles the platforms' two itself. */
const OBJECT_TILES: ReadonlySet<number> = new Set([
  TILE_PLATFORM_LEFT,
  TILE_PLATFORM_RIGHT,
  ...CART_TYPES.types.map((type) => type.tile),
]);

function parseLevel(v: unknown, index: number): Level {
  const what = `level ${index + 1}`;
  if (!isObject(v)) throw new CourseError(`${what} should be an object`);
  const { width, height } = v;
  // Before the tiles are read: the size says how many to expect.
  if (!isInt(width, SCREEN_TILES, MAX_LEVEL_SIDE) || !isInt(height, SCREEN_TILES, MAX_LEVEL_SIDE)) {
    throw new CourseError(
      `${what} should be ${SCREEN_TILES} to ${MAX_LEVEL_SIDE} tiles wide and high`,
    );
  }
  if (width * height > MAX_LEVEL_AREA) {
    throw new CourseError(`${what} has more than ${MAX_LEVEL_AREA} tiles`);
  }
  if (v.music !== undefined && !isInt(v.music, ...MUSIC_RANGE)) {
    throw new CourseError(`${what}'s music should be a song number`);
  }
  const tiles = parseTiles(v.tiles, width, height, what);
  if (tiles.filter((t) => OBJECT_TILES.has(t)).length > MAX_LEVEL_OBJECTS) {
    throw new CourseError(`${what} has more than ${MAX_LEVEL_OBJECTS} objects`);
  }
  return {
    tiles,
    width,
    height,
    ...(v.title === undefined
      ? {}
      : { title: cleanText(v.title, MAX_LEVEL_TITLE, `${what}'s title`) }),
    ...(v.music === undefined ? {} : { music: v.music }),
    ...(v.props === undefined ? {} : { props: parseProps(v.props, width, height, what) }),
    ...(v.hint === undefined ? {} : { hint: parseHint(v.hint, what) }),
  };
}

/** Reads a course from JSON, or throws a `CourseError` saying what is wrong with it. */
export function parseCourse(json: unknown): Course {
  if (!isObject(json)) throw new CourseError('a course should be an object');
  if (json.formatVersion !== COURSE_FORMAT && json.formatVersion !== COURSE_FORMAT_LARGE) {
    throw new CourseError(
      typeof json.formatVersion === 'number' && json.formatVersion > COURSE_FORMAT_LARGE
        ? 'this course was made by a newer version of the game'
        : 'this is not a course file the game can read',
    );
  }
  if (!isCourseId(json.id)) {
    throw new CourseError('the course id should be lowercase letters, digits and dashes');
  }
  const title = cleanText(json.title, MAX_COURSE_TITLE, 'the course title');
  if (!Array.isArray(json.levels) || json.levels.length === 0) {
    throw new CourseError('a course needs at least one level');
  }
  if (json.levels.length > MAX_LEVELS) {
    throw new CourseError(`a course can have at most ${MAX_LEVELS} levels`);
  }
  let area = 0;
  const levels = json.levels.map((v, i) => {
    const level = parseLevel(v, i);
    area += level.width * level.height;
    if (area > MAX_COURSE_AREA) {
      throw new CourseError(`a course can have at most ${MAX_COURSE_AREA} tiles in all`);
    }
    return level;
  });
  if (!isInt(json.summitLevel, 0, levels.length - 1)) {
    throw new CourseError('the summit should be one of the levels');
  }
  if (
    json.titleLevel !== undefined &&
    !isInt(json.titleLevel, json.summitLevel + 1, levels.length - 1)
  ) {
    throw new CourseError('the title screen should be a level after the summit');
  }
  return {
    // From the rooms, not the file, so that equal courses hash equally.
    formatVersion: formatFor(levels),
    id: json.id,
    title,
    levels,
    ...(json.titleLevel === undefined ? {} : { titleLevel: json.titleLevel }),
    summitLevel: json.summitLevel,
    ...(json.levelLabel === undefined
      ? {}
      : { levelLabel: cleanText(json.levelLabel, MAX_LEVEL_LABEL, 'the level label') }),
  };
}
