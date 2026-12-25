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

import type { TileSource } from '../engine/gfx.ts';
import { TILE_PLATFORM_LEFT, TILE_PLATFORM_RIGHT } from './constants.ts';
import { CART_TYPES } from './objects/index.ts';
import { CLOUD_WIDTH, isCloud } from './own/cloud.ts';
import { canRide, isSpikes } from './own/rail.ts';
import {
  COURSE_FORMAT,
  COURSE_FORMAT_CLOUDS,
  SCREEN_TILES,
  formatFor,
  type Course,
  type Level,
  type LevelHint,
  type LevelProp,
  type Rail,
  type RailCell,
  type RailPoint,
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
export const MAX_RAILS = 32;
export const MAX_RAIL_POINTS = 16;
/** The most tiles one rail can carry. */
export const MAX_RAIL_CELLS = 256;
/** Pixels a second, for clouds too: from a crawl to nearly the speed of a dash. */
const RAIL_SPEED_RANGE = [10, 120] as const;
/** Ten seconds. */
const MAX_RAIL_WAIT = 300;
/** Further than any rail goes; past its own end, a piece sets off from there. */
const MAX_RAIL_START = 65535;
export const MAX_COURSE_TITLE = 40;
export const MAX_COURSE_AUTHOR = 24;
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
  rails?: Rail[];
}

export interface CourseJson {
  formatVersion: number;
  id: string;
  title: string;
  author?: string;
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

/** A rail in a fixed key order, with nothing else that came with it. */
function railJson(rail: Rail): Rail {
  return {
    points: rail.points.map(([x, y]): RailPoint => [x, y]),
    speed: [...rail.speed],
    wait: [...rail.wait],
    loops: rail.loops,
    eased: rail.eased,
    line: rail.line,
    start: rail.start,
    cells: rail.cells.map(([x, y, tile]): RailCell => [x, y, tile]),
  };
}

/** A course as JSON, in a fixed key order so that equal courses serialise equally. */
export function serializeCourse(course: Course): CourseJson {
  return {
    formatVersion: course.formatVersion,
    id: course.id,
    title: course.title,
    ...(course.author === undefined ? {} : { author: course.author }),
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
              ...(p.width === undefined ? {} : { width: p.width }),
              ...(p.speed === undefined ? {} : { speed: p.speed }),
            })),
          }),
      ...(level.hint === undefined
        ? {}
        : { hint: { lines: [...level.hint.lines], y: level.hint.y } }),
      ...(level.rails?.length ? { rails: level.rails.map(railJson) } : {}),
    })),
    ...(course.titleLevel === undefined ? {} : { titleLevel: course.titleLevel }),
    summitLevel: course.summitLevel,
    ...(course.levelLabel === undefined ? {} : { levelLabel: course.levelLabel }),
  };
}

/**
 * A short fingerprint of a course's content. Peers compare it to be sure they
 * are playing the same rooms, not just courses with the same name. The author is
 * left out: builds from before there was one drop it from a course they are
 * sent, and would refuse a room whose hash counted it.
 */
export function courseHash(course: Course): string {
  return textHash(JSON.stringify({ ...serializeCourse(course), author: undefined }));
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

/** The longest a cloud can be in a room: all of it, and half a tile past each side. */
export function maxCloudWidth(roomWidth: number): number {
  return roomWidth + 1;
}

/** A cloud's own length and speed, if it has them. */
function parseCloud(
  p: Record<string, unknown>,
  tile: number,
  roomWidth: number,
  at: string,
): Pick<LevelProp, 'width' | 'speed'> {
  const { width, speed } = p;
  if (width === undefined && speed === undefined) return {};
  if (!isCloud(tile)) throw new CourseError(`${at} is for a cloud, but there is none`);
  if (width !== undefined && !isInt(width, CLOUD_WIDTH, maxCloudWidth(roomWidth))) {
    throw new CourseError(`${at}'s cloud should be ${CLOUD_WIDTH} tiles to the room's width long`);
  }
  if (speed !== undefined && !isInt(speed, ...RAIL_SPEED_RANGE)) {
    throw new CourseError(
      `${at}'s cloud should go ${RAIL_SPEED_RANGE.join(' to ')} pixels a second`,
    );
  }
  return {
    // The usual length is left out, so that equal courses hash equally.
    ...(width === undefined || width === CLOUD_WIDTH ? {} : { width }),
    ...(speed === undefined ? {} : { speed }),
  };
}

function parseProps(v: unknown, level: TileSource, what: string): LevelProp[] {
  const { tiles, width, height } = level;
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
      ...parseCloud(p, tiles[p.y * width + p.x], width, at),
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

/** Whether every stretch goes somewhere, so that a rail can have these points. */
export function railGoes(points: readonly RailPoint[], loops: boolean): boolean {
  if (points.length < (loops ? 3 : 2)) return false;
  return points.every(([x, y], i) => {
    if (i === 0 && !loops) return true;
    const before = points[(i || points.length) - 1];
    return x !== before[0] || y !== before[1];
  });
}

function parseCells(v: unknown, at: string): RailCell[] {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_RAIL_CELLS) {
    throw new CourseError(`${at} should carry 1 to ${MAX_RAIL_CELLS} tiles`);
  }
  const seen = new Set<string>();
  return v.map((c: unknown): RailCell => {
    if (!Array.isArray(c) || c.length !== 3 || !isInt(c[2], 0, 255) || !canRide(c[2])) {
      throw new CourseError(`${at} carries something that cannot ride`);
    }
    const [x, y, tile] = c as unknown[];
    const far = MAX_LEVEL_SIDE - 1;
    if (!isInt(x, -far, far) || !isInt(y, -far, far) || seen.has(`${x},${y}`)) {
      throw new CourseError(`${at} should carry each tile at a place of its own`);
    }
    seen.add(`${x},${y}`);
    return [x, y, tile as number];
  });
}

/** Reads a room's rails, or throws a `CourseError`. */
export function parseRails(v: unknown, width: number, height: number, what: string): Rail[] {
  if (!Array.isArray(v) || v.length > MAX_RAILS) {
    throw new CourseError(`${what} rails should be a list of at most ${MAX_RAILS}`);
  }
  return v.map((r: unknown, i) => {
    const at = `${what} rail ${i + 1}`;
    if (!isObject(r)) throw new CourseError(`${at} should be an object`);
    const { points, speed, wait, loops, eased, line, start, cells } = r;
    if (typeof loops !== 'boolean' || typeof eased !== 'boolean') {
      throw new CourseError(`${at} should say whether it loops and is eased`);
    }
    if (line !== 'track' && line !== 'dots' && line !== 'none') {
      throw new CourseError(`${at}'s line should be track, dots or none`);
    }
    if (!Array.isArray(points) || points.length > MAX_RAIL_POINTS) {
      throw new CourseError(`${at} should have at most ${MAX_RAIL_POINTS} points`);
    }
    const path = points.map((p: unknown): RailPoint => {
      if (
        !Array.isArray(p) ||
        p.length !== 2 ||
        !isInt(p[0], 0, width - 1) ||
        !isInt(p[1], 0, height - 1)
      ) {
        throw new CourseError(`${at} has a point that is not on a cell of the level`);
      }
      return [p[0], p[1]];
    });
    if (!railGoes(path, loops)) {
      throw new CourseError(`${at} needs two points, or three to loop, each away from the last`);
    }
    const count = loops ? path.length : path.length - 1;
    const isSpeed = (n: unknown): n is number => isInt(n, ...RAIL_SPEED_RANGE);
    if (!Array.isArray(speed) || speed.length !== count || !speed.every(isSpeed)) {
      throw new CourseError(`${at} should have a speed for each stretch`);
    }
    const isWait = (n: unknown): n is number => isInt(n, 0, MAX_RAIL_WAIT);
    if (!Array.isArray(wait) || wait.length !== path.length || !wait.every(isWait)) {
      throw new CourseError(`${at} should have a wait for each point`);
    }
    if (!isInt(start, 0, MAX_RAIL_START)) {
      throw new CourseError(`${at} should say where it sets off`);
    }
    return {
      points: path,
      speed,
      wait,
      loops,
      eased,
      line,
      start,
      cells: parseCells(cells, at),
    };
  });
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
  const rails = v.rails === undefined ? [] : parseRails(v.rails, width, height, what);
  // On a rail spikes are objects too, and so is what carries the rest.
  const riding = rails.reduce(
    (n, { cells }) => n + 1 + cells.filter(([, , t]) => OBJECT_TILES.has(t) || isSpikes(t)).length,
    0,
  );
  if (tiles.filter((t) => OBJECT_TILES.has(t)).length + riding > MAX_LEVEL_OBJECTS) {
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
    ...(v.props === undefined
      ? {}
      : { props: parseProps(v.props, { tiles, width, height }, what) }),
    ...(v.hint === undefined ? {} : { hint: parseHint(v.hint, what) }),
    ...(rails.length > 0 ? { rails } : {}),
  };
}

/** Reads a course from JSON, or throws a `CourseError` saying what is wrong with it. */
export function parseCourse(json: unknown): Course {
  if (!isObject(json)) throw new CourseError('a course should be an object');
  if (!isInt(json.formatVersion, COURSE_FORMAT, COURSE_FORMAT_CLOUDS)) {
    throw new CourseError(
      typeof json.formatVersion === 'number' && json.formatVersion > COURSE_FORMAT_CLOUDS
        ? 'this course was made by a newer version of the game'
        : 'this is not a course file the game can read',
    );
  }
  if (!isCourseId(json.id)) {
    throw new CourseError('the course id should be lowercase letters, digits and dashes');
  }
  const title = cleanText(json.title, MAX_COURSE_TITLE, 'the course title');
  const author =
    json.author === undefined
      ? ''
      : cleanText(json.author, MAX_COURSE_AUTHOR, "the author's name").trim();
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
    ...(author ? { author } : {}),
    levels,
    ...(json.titleLevel === undefined ? {} : { titleLevel: json.titleLevel }),
    summitLevel: json.summitLevel,
    ...(json.levelLabel === undefined
      ? {}
      : { levelLabel: cleanText(json.levelLabel, MAX_LEVEL_LABEL, 'the level label') }),
  };
}
