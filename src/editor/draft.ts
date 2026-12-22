/**
 * A course being edited: a mutable copy that becomes a `Course` to play,
 * check or save. Our own code (MIT).
 *
 * The editor keeps the climb simple: the levels in order, the last of them
 * the summit, and no title screen. That is all our own courses need; the
 * format can say more (the cart's course does), the editor need not.
 */

import { LEVEL_TILES, MAX_LEVELS, parseCourse, serializeCourse } from '../game/course-file.ts';
import { COURSE_FORMAT, type Course, type LevelHint, type LevelProp } from '../game/course.ts';
import { Message, PlayerSpawn } from '../game/objects/index.ts';
import {
  MAX_ROUTES_PER_ROOM,
  courseRoutesJson,
  parseEncodedRoute,
  type EncodedRoute,
} from '../ui/routes.ts';

const N = LEVEL_TILES;

export interface DraftLevel {
  tiles: Uint8Array;
  title: string;
  /** A song to start on arriving here, or none to keep what is playing. */
  music: number | null;
  /** Up to four lines, or empty for no hint. */
  hintLines: string[];
  hintY: number;
  /** Text for each message tile, by cell as `x,y`. */
  messages: Map<string, string>;
  /**
   * Recorded clears of this room, newest first: proof it can be finished,
   * and what the title race plays. Optional; painting the room drops them.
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
  /** The banner's "lesson 3 of 10" word, or empty for altitude-style banners. */
  levelLabel: string;
  levels: DraftLevel[];
}

/** An id no bundled course will have: editor courses start with `my-`. */
export function newCourseId(random: () => number = Math.random): string {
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
    title: '',
    music: null,
    hintLines: [],
    hintY: 12,
    messages: new Map(),
    routes: [],
  };
}

export function newDraft(random: () => number = Math.random): Draft {
  return {
    id: newCourseId(random),
    fileId: '',
    title: 'My course',
    levelLabel: '',
    levels: [blankLevel()],
  };
}

/**
 * Whether the draft is still just as `newDraft` made it, apart from its id:
 * nothing worth keeping, so it is not stored or offered as a course.
 */
export function isBlank(draft: Draft): boolean {
  const fresh = newDraft();
  if (draft.levels.length !== 1) return false;
  const [level] = draft.levels;
  const blank = fresh.levels[0];
  return (
    draft.fileId === fresh.fileId &&
    draft.title === fresh.title &&
    draft.levelLabel === fresh.levelLabel &&
    level.tiles.every((t, i) => t === blank.tiles[i]) &&
    level.title === blank.title &&
    level.music === blank.music &&
    level.hintLines.length === 0 &&
    level.hintY === blank.hintY &&
    level.messages.size === 0 &&
    level.routes.length === 0
  );
}

export function cloneLevel(level: DraftLevel): DraftLevel {
  return {
    ...level,
    tiles: level.tiles.slice(),
    hintLines: [...level.hintLines],
    messages: new Map(level.messages),
    routes: [...level.routes],
  };
}

/** Keeps a new clear of a room, newest first, as many as a file may carry. */
export function addRoute(level: DraftLevel, route: EncodedRoute): void {
  level.routes = [route, ...level.routes].slice(0, MAX_ROUTES_PER_ROOM);
}

/** The draft's routes by level, as `courseRoutesJson` and `finishingRoutes` take them. */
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

/** Message tiles without an entry get one, and entries without a tile go. */
export function syncMessages(level: DraftLevel): void {
  const cells = new Set<string>();
  level.tiles.forEach((t, i) => {
    if (t === Message.tile) cells.add(`${i % N},${Math.floor(i / N)}`);
  });
  for (const key of [...level.messages.keys()]) if (!cells.has(key)) level.messages.delete(key);
  for (const key of cells) if (!level.messages.has(key)) level.messages.set(key, '');
}

/**
 * The draft as a course: the last level is the summit. `forFile` gives it
 * the id its file has, rather than the one it has in this browser.
 */
export function toCourse(draft: Draft, forFile = false): Course {
  return {
    formatVersion: COURSE_FORMAT,
    id: forFile && draft.fileId ? draft.fileId : draft.id,
    title: draft.title.trim() || 'Untitled',
    levels: draft.levels.map((level) => {
      const props: LevelProp[] = [...level.messages].map(([key, text]) => {
        const [x, y] = key.split(',').map(Number);
        return { x, y, text };
      });
      const lines = level.hintLines.map((l) => l.trimEnd()).filter((l) => l.length > 0);
      const hint: LevelHint | undefined = lines.length > 0 ? { lines, y: level.hintY } : undefined;
      return {
        tiles: level.tiles.slice(),
        width: N,
        height: N,
        ...(level.title.trim() ? { title: level.title.trim() } : {}),
        ...(level.music === null ? {} : { music: level.music }),
        ...(props.length > 0 ? { props } : {}),
        ...(hint ? { hint } : {}),
      };
    }),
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
  const ours = /^my-[a-z0-9-]{1,36}$/.test(course.id);
  return {
    id: ours ? course.id : newCourseId(random),
    fileId: ours ? '' : course.id,
    title: course.title,
    levelLabel: course.levelLabel ?? '',
    levels: course.levels.slice(0, course.summitLevel + 1).map((level, i) => {
      const messages = new Map<string, string>();
      for (const p of level.props ?? []) messages.set(`${p.x},${p.y}`, p.text ?? '');
      const draft: DraftLevel = {
        tiles: level.tiles.slice(),
        title: level.title ?? '',
        music: level.music ?? null,
        hintLines: [...(level.hint?.lines ?? [])],
        hintY: level.hint?.y ?? 12,
        messages,
        routes: [...(routes.get(i) ?? [])],
      };
      syncMessages(draft);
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
export interface DraftJson {
  id: string;
  fileId: string;
  title: string;
  levelLabel: string;
  levels: {
    tiles: string;
    title: string;
    music: number | null;
    hintLines: string[];
    hintY: number;
    messages: Record<string, string>;
    routes?: EncodedRoute[];
  }[];
}

export function draftToJson(draft: Draft): DraftJson {
  return {
    id: draft.id,
    fileId: draft.fileId,
    title: draft.title,
    levelLabel: draft.levelLabel,
    levels: draft.levels.map((l) => ({
      tiles: Array.from(l.tiles, (t) => t.toString(16).padStart(2, '0')).join(''),
      title: l.title,
      music: l.music,
      hintLines: [...l.hintLines],
      hintY: l.hintY,
      messages: Object.fromEntries(l.messages),
      routes: [...l.routes],
    })),
  };
}

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);

/** A stored draft, or null if it is not one. Kept loose: problems() says what is wrong. */
export function draftFromJson(json: unknown): Draft | null {
  if (typeof json !== 'object' || json === null) return null;
  const j = json as Partial<Record<keyof DraftJson, unknown>>;
  if (typeof j.id !== 'string' || !/^my-[a-z0-9-]{1,36}$/.test(j.id) || !Array.isArray(j.levels)) {
    return null;
  }
  const levels: DraftLevel[] = [];
  for (const raw of j.levels as unknown[]) {
    if (typeof raw !== 'object' || raw === null) return null;
    const l = raw as Record<string, unknown>;
    const hex = str(l.tiles);
    if (!/^[0-9a-f]*$/.test(hex) || hex.length !== N * N * 2) return null;
    const tiles = new Uint8Array(N * N);
    for (let i = 0; i < tiles.length; i++) tiles[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    const messages = new Map<string, string>();
    if (typeof l.messages === 'object' && l.messages !== null) {
      for (const [k, v] of Object.entries(l.messages)) messages.set(k, str(v));
    }
    const level: DraftLevel = {
      tiles,
      title: str(l.title),
      music: typeof l.music === 'number' ? l.music : null,
      hintLines: Array.isArray(l.hintLines) ? l.hintLines.map((x) => str(x)) : [],
      hintY: typeof l.hintY === 'number' ? l.hintY : 12,
      messages,
      routes: Array.isArray(l.routes)
        ? (l.routes as unknown[])
            .slice(0, MAX_ROUTES_PER_ROOM)
            .map(parseEncodedRoute)
            .filter((r): r is EncodedRoute => r !== null)
        : [],
    };
    syncMessages(level);
    levels.push(level);
  }
  if (levels.length === 0) return null;
  const fileId = str(j.fileId);
  return {
    id: j.id,
    fileId: /^[a-z0-9][a-z0-9-]{0,39}$/.test(fileId) ? fileId : '',
    title: str(j.title),
    levelLabel: str(j.levelLabel),
    levels,
  };
}
