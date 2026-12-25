/**
 * A course being edited: a mutable copy that becomes a `Course` to play,
 * check or save. Our own code (MIT).
 *
 * The editor keeps the climb simple: the levels in order, the last of them
 * the summit, and no title screen. That is all our own courses need; the
 * format can say more (the cart's course does), the editor need not.
 */

import {
  MAX_LEVELS,
  MAX_LEVEL_SIDE,
  hexToTiles,
  isCourseId,
  parseCourse,
  parseRails,
  serializeCourse,
  tilesToHex,
} from '../game/course-file.ts';
import {
  SCREEN_TILES,
  formatFor,
  type Course,
  type Level,
  type LevelHint,
  type LevelProp,
  type Rail,
} from '../game/course.ts';
import { Message, PlayerSpawn } from '../game/objects/index.ts';
import {
  CLOUD_SPEED,
  CLOUD_WIDTH,
  isCloud,
  ownCloud,
  type CloudSettings,
} from '../game/own/cloud.ts';
import { courseRoutesJson, parseRouteList, type EncodedRoute } from '../ui/routes.ts';

const N = SCREEN_TILES;
/** Where a room's hint sits until it is moved, in pixels from the top. */
const HINT_Y = 12;

export interface DraftLevel {
  /** Tile numbers, row by row, `width` x `height`. */
  tiles: Uint8Array;
  width: number;
  height: number;
  title: string;
  /** A song to start on arriving here, or none to keep what is playing. */
  music: number | null;
  /** Up to four lines, or empty for no hint. */
  hintLines: string[];
  hintY: number;
  /** Text for each message tile, by cell as `x,y`. */
  messages: Map<string, string>;
  /** The length and speed of each cloud that is not just the cart's, by cell as `x,y`. */
  clouds: Map<string, CloudSettings>;
  /** Replaced to change one, never changed in place: see pieces.ts. */
  rails: Rail[];
  /**
   * The recorded clear of this room: proof it can be finished, and what the
   * title race plays. Optional; painting the room drops it. A list, as files
   * can carry several, until the room is recorded again (`setRoute`).
   */
  routes: EncodedRoute[];
}

export interface Draft {
  /** The id in this browser, and in the game's picker. Always starts `my-`. */
  id: string;
  /**
   * The id the course has in its file, when it came from one under another
   * id (the shipped tutorial is `tutorial`): saved files keep it, so that
   * saving over the file changes the course rather than forking it. Empty
   * for the draft's own id.
   */
  fileId: string;
  title: string;
  /** Who made it, or empty for nobody named. */
  author: string;
  /** The banner's "lesson 3 of 10" word, or empty for altitude-style banners. */
  levelLabel: string;
  levels: DraftLevel[];
}

/** An id of ours, which no bundled course has: they all start with `my-`. */
function isOwnId(id: unknown): id is string {
  return typeof id === 'string' && /^my-[a-z0-9-]{1,36}$/.test(id);
}

function newCourseId(random: () => number = Math.random): string {
  const part = () =>
    Math.floor(random() * 36 ** 6)
      .toString(36)
      .padStart(6, '0');
  return `my-${part()}`;
}

/** A room with a floor and somewhere to land, to start from. */
export function blankLevel(): DraftLevel {
  const tiles = new Uint8Array(N * N);
  for (let x = 0; x < N; x++) {
    tiles[14 * N + x] = x === 0 ? 33 : x === N - 1 ? 35 : 34;
    tiles[15 * N + x] = x === 0 ? 36 : x === N - 1 ? 38 : 37;
  }
  tiles[13 * N + 2] = PlayerSpawn.tile;
  return {
    tiles,
    width: N,
    height: N,
    title: '',
    music: null,
    hintLines: [],
    hintY: HINT_Y,
    messages: new Map(),
    clouds: new Map(),
    rails: [],
    routes: [],
  };
}

export function newDraft(random: () => number = Math.random, author = ''): Draft {
  return {
    id: newCourseId(random),
    fileId: '',
    title: 'My course',
    author,
    levelLabel: '',
    levels: [blankLevel()],
  };
}

/**
 * Whether the draft is still just as `newDraft` made it, apart from its id and author:
 * nothing worth keeping, so it is not stored or offered as a course.
 */
export function isBlank(draft: Draft): boolean {
  const content = (d: Draft): string => JSON.stringify({ ...draftToJson(d), id: '', author: '' });
  return draft.levels.length === 1 && content(draft) === content(newDraft(() => 0));
}

/** What a level without a title is called: how high it is. `i` counts from 0. */
export function altitude(i: number): string {
  return `${(i + 1) * 100} m`;
}

export function cloneLevel(level: DraftLevel): DraftLevel {
  return {
    ...level,
    tiles: level.tiles.slice(),
    hintLines: [...level.hintLines],
    messages: new Map(level.messages),
    clouds: new Map(level.clouds),
    rails: [...level.rails],
    routes: [...level.routes],
  };
}

/** Keeps a new clear of a room, in place of any it had. */
export function setRoute(level: DraftLevel, route: EncodedRoute): void {
  level.routes = [route];
}

/** The draft's routes by level, as `courseRoutesJson` and `decodeRoutes` take them. */
export function draftRoutes(draft: Draft): Map<number, EncodedRoute[]> {
  const out = new Map<number, EncodedRoute[]>();
  draft.levels.forEach((level, i) => {
    if (level.routes.length > 0) out.set(i, level.routes);
  });
  return out;
}

/** What a course file holds: the course, then its routes if it has any. */
export function draftFileJson(draft: Draft): object {
  const routes = courseRoutesJson(draftRoutes(draft));
  return {
    ...serializeCourse(toCourse(draft, true)),
    ...(Object.keys(routes).length > 0 ? { routes } : {}),
  };
}

/** Message tiles without an entry get one, and entries of theirs or of clouds without a tile go. */
export function syncCells(level: DraftLevel): void {
  const cells = new Set<string>();
  level.tiles.forEach((t, i) => {
    if (t === Message.tile) cells.add(`${i % level.width},${Math.floor(i / level.width)}`);
  });
  for (const key of [...level.messages.keys()]) if (!cells.has(key)) level.messages.delete(key);
  for (const key of cells) if (!level.messages.has(key)) level.messages.set(key, '');
  for (const key of [...level.clouds.keys()]) {
    const [x, y] = key.split(',').map(Number);
    if (!isCloud(level.tiles[y * level.width + x])) level.clouds.delete(key);
  }
}

/** A room of the draft as the game plays it. */
function toLevel(level: DraftLevel): Level {
  const props: LevelProp[] = [...level.messages].map(([key, text]) => {
    const [x, y] = key.split(',').map(Number);
    return { x, y, text };
  });
  for (const [key, { width, speed }] of level.clouds) {
    const [x, y] = key.split(',').map(Number);
    if (width === CLOUD_WIDTH && speed === CLOUD_SPEED) continue;
    props.push({
      x,
      y,
      ...(width === CLOUD_WIDTH ? {} : { width }),
      ...(speed === CLOUD_SPEED ? {} : { speed }),
    });
  }
  const lines = level.hintLines.map((l) => l.trimEnd()).filter((l) => l.length > 0);
  const hint: LevelHint | undefined = lines.length > 0 ? { lines, y: level.hintY } : undefined;
  return {
    tiles: level.tiles.slice(),
    width: level.width,
    height: level.height,
    ...(level.title.trim() ? { title: level.title.trim() } : {}),
    ...(level.music === null ? {} : { music: level.music }),
    ...(props.length > 0 ? { props } : {}),
    ...(hint ? { hint } : {}),
    ...(level.rails.length > 0 ? { rails: [...level.rails] } : {}),
  };
}

/**
 * The draft as a course: the last level is the summit. `forFile` gives it
 * the id its file has, rather than the one it has in this browser.
 */
export function toCourse(draft: Draft, forFile = false): Course {
  const levels = draft.levels.map(toLevel);
  return {
    formatVersion: formatFor(levels),
    id: forFile && draft.fileId ? draft.fileId : draft.id,
    title: draft.title.trim() || 'Untitled',
    ...(draft.author.trim() ? { author: draft.author.trim() } : {}),
    levels,
    summitLevel: draft.levels.length - 1,
    ...(draft.levelLabel.trim() ? { levelLabel: draft.levelLabel.trim() } : {}),
  };
}

/**
 * A course to edit. Anything after its summit (a title screen) is left out.
 * A course that is not one of ours keeps its id for its file, and gets a new
 * one of ours, so it never stands in for the original in the picker.
 */
export function fromCourse(
  course: Course,
  random: () => number = Math.random,
  routes: ReadonlyMap<number, readonly EncodedRoute[]> = new Map(),
): Draft {
  const ours = isOwnId(course.id);
  return {
    id: ours ? course.id : newCourseId(random),
    fileId: ours ? '' : course.id,
    title: course.title,
    author: course.author ?? '',
    levelLabel: course.levelLabel ?? '',
    levels: course.levels.slice(0, course.summitLevel + 1).map((level, i) => {
      const messages = new Map<string, string>();
      const clouds = new Map<string, CloudSettings>();
      for (const p of level.props ?? []) {
        messages.set(`${p.x},${p.y}`, p.text ?? '');
        const own = ownCloud(p);
        if (own) clouds.set(`${p.x},${p.y}`, own);
      }
      const draft: DraftLevel = {
        tiles: level.tiles.slice(),
        width: level.width,
        height: level.height,
        title: level.title ?? '',
        music: level.music ?? null,
        hintLines: [...(level.hint?.lines ?? [])],
        hintY: level.hint?.y ?? HINT_Y,
        messages,
        clouds,
        rails: [...(level.rails ?? [])],
        routes: [...(routes.get(i) ?? [])],
      };
      syncCells(draft);
      return draft;
    }),
  };
}

/** What would stop the draft being played, one line each, worst first. */
export function problems(draft: Draft): string[] {
  const out: string[] = [];
  if (draft.levels.length > MAX_LEVELS) out.push(`A course can have at most ${MAX_LEVELS} levels.`);
  draft.levels.forEach((level, i) => {
    const name = `Level ${i + 1}`;
    const spawns = level.tiles.filter((t) => t === PlayerSpawn.tile).length;
    if (spawns === 0) out.push(`${name} has nowhere to land: place the player.`);
    if (spawns > 1) out.push(`${name} has ${spawns} places to land: keep one.`);
  });
  if (out.length === 0) {
    try {
      parseCourse(serializeCourse(toCourse(draft)));
    } catch (err) {
      out.push(
        err instanceof Error
          ? `${err.message[0].toUpperCase()}${err.message.slice(1)}.`
          : String(err),
      );
    }
  }
  return out;
}

// -- storing drafts ------------------------------------------------------------

/** A draft as stored: like a course file, but kept even while it is unplayable. */
interface DraftJson {
  id: string;
  fileId: string;
  title: string;
  /** Missing in drafts from before there was one. */
  author?: string;
  levelLabel: string;
  levels: {
    tiles: string;
    /** Missing in drafts from before rooms could be resized: one screen. */
    width?: number;
    height?: number;
    title: string;
    music: number | null;
    hintLines: string[];
    hintY: number;
    messages: Record<string, string>;
    /** Missing in drafts from before they had settings. */
    clouds?: Record<string, CloudSettings>;
    /** Missing in drafts from before there were any. */
    rails?: Rail[];
    routes?: EncodedRoute[];
  }[];
}

export function draftToJson(draft: Draft): DraftJson {
  return {
    id: draft.id,
    fileId: draft.fileId,
    title: draft.title,
    author: draft.author,
    levelLabel: draft.levelLabel,
    levels: draft.levels.map((l) => ({
      tiles: tilesToHex(l.tiles),
      width: l.width,
      height: l.height,
      title: l.title,
      music: l.music,
      hintLines: [...l.hintLines],
      hintY: l.hintY,
      messages: Object.fromEntries(l.messages),
      clouds: Object.fromEntries(l.clouds),
      rails: [...l.rails],
      routes: [...l.routes],
    })),
  };
}

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);

/** A stored room's width or height, or null if it cannot be one. */
function side(v: unknown): number | null {
  if (v === undefined) return N;
  return Number.isInteger(v) && (v as number) >= N && (v as number) <= MAX_LEVEL_SIDE
    ? (v as number)
    : null;
}

/** A stored room's rails; none if they cannot be read, rather than losing the draft. */
function storedRails(v: unknown, width: number, height: number): Rail[] {
  if (v === undefined) return [];
  try {
    return parseRails(v, width, height, 'the room');
  } catch {
    return [];
  }
}

/** A stored room's clouds, without any that make no sense. */
function storedClouds(v: unknown): Map<string, CloudSettings> {
  const out = new Map<string, CloudSettings>();
  if (typeof v !== 'object' || v === null) return out;
  for (const [key, cloud] of Object.entries(v as Record<string, Partial<CloudSettings> | null>)) {
    const { width, speed } = cloud ?? {};
    if (typeof width === 'number' && typeof speed === 'number') out.set(key, { width, speed });
  }
  return out;
}

/** A stored draft, or null if it is not one. Kept loose: problems() says what is wrong. */
export function draftFromJson(json: unknown): Draft | null {
  if (typeof json !== 'object' || json === null) return null;
  const j = json as Partial<Record<keyof DraftJson, unknown>>;
  if (!isOwnId(j.id) || !Array.isArray(j.levels)) return null;
  const levels: DraftLevel[] = [];
  for (const raw of j.levels as unknown[]) {
    if (typeof raw !== 'object' || raw === null) return null;
    const l = raw as Record<string, unknown>;
    const width = side(l.width);
    const height = side(l.height);
    if (width === null || height === null) return null;
    const tiles = hexToTiles(l.tiles, width * height);
    if (!tiles) return null;
    const messages = new Map<string, string>();
    if (typeof l.messages === 'object' && l.messages !== null) {
      for (const [k, v] of Object.entries(l.messages)) messages.set(k, str(v));
    }
    const level: DraftLevel = {
      tiles,
      width,
      height,
      title: str(l.title),
      music: typeof l.music === 'number' ? l.music : null,
      hintLines: Array.isArray(l.hintLines) ? l.hintLines.map((x) => str(x)) : [],
      hintY: typeof l.hintY === 'number' ? l.hintY : HINT_Y,
      messages,
      clouds: storedClouds(l.clouds),
      rails: storedRails(l.rails, width, height),
      routes: parseRouteList(l.routes),
    };
    syncCells(level);
    levels.push(level);
  }
  if (levels.length === 0) return null;
  return {
    id: j.id,
    fileId: isCourseId(j.fileId) ? j.fileId : '',
    title: str(j.title),
    author: str(j.author),
    levelLabel: str(j.levelLabel),
    levels,
  };
}
