/**
 * The courses this build can play: the classic one, cut from the cart's map,
 * and the ones shipped in `public/courses/`. Our own code (MIT).
 *
 * `public/courses/index.json` lists the shipped courses by id, and each is
 * `public/courses/<id>.json`. A course that fails to load is left out with a
 * warning rather than stopping the game: classic always works.
 */

import { courseHash, CourseError, parseCourse, serializeCourse } from './game/course-file.ts';
import type { Course } from './game/course.ts';
import type { GameData } from './game/types.ts';
import type { JsonValue } from './net/protocol.ts';
import type { RoomCourse } from './net/session.ts';
import { decodeRoutes, parseCourseRoutes, type RouteBook } from './ui/routes.ts';

/** A course ready to play, with the fingerprint peers compare. */
export interface CourseEntry {
  readonly game: GameData;
  readonly hash: string;
  /**
   * Whether every build of this version has it, so a room only needs to name
   * it. Courses that are not (made in the editor, say) are
   * sent to whoever joins.
   */
  readonly shared: boolean;
  /**
   * Routes through its rooms, if the course came with any: the title race
   * plays them when it is picked. Only ones that still finish their room.
   */
  readonly routes: RouteBook;
}

/**
 * The courses offered first, by id, in the order they are offered: on the
 * shelf, on the course page and anywhere else courses are listed. Any course
 * not named here comes after these, in the order it came.
 */
export const COURSE_ORDER: readonly string[] = ['tutorial', 'classic'];

/** How far forward a course is offered: higher first. */
export type CourseRank = (course: Course) => number;

/** Ranks the courses `ids` names first, in that order, and every other course after them, all alike. */
export function rankByIds(ids: readonly string[]): CourseRank {
  const at = new Map(ids.map((id, i) => [id, ids.length - i]));
  return (course) => at.get(course.id) ?? 0;
}

/**
 * `entries` in the order they are offered: highest `rank` first, and those
 * ranked alike in the order they came. By default the order of COURSE_ORDER;
 * any other rule (by size, by what you played last) is a rank of its own.
 */
export function orderCourses<T extends { readonly game: { readonly course: Course } }>(
  entries: readonly T[],
  rank: CourseRank = rankByIds(COURSE_ORDER),
): T[] {
  return entries
    .map((entry, i) => ({ entry, i, rank: rank(entry.game.course) }))
    .sort((a, b) => b.rank - a.rank || a.i - b.i)
    .map(({ entry }) => entry);
}

export function courseEntry(
  course: Course,
  flags: Uint8Array,
  shared = true,
  routes: RouteBook = new Map(),
): CourseEntry {
  return { game: { course, flags }, hash: courseHash(course), shared, routes };
}

/**
 * A course and the routes its file carries. They are outside the course
 * proper, and so outside its hash: recording a better route is not a new
 * version of the rooms, and a room playing it still matches.
 */
export function courseEntryFromJson(json: unknown, flags: Uint8Array, shared = true): CourseEntry {
  const course = parseCourse(json);
  const routes = decodeRoutes(parseCourseRoutes(json, course.levels.length));
  return courseEntry(course, flags, shared, routes);
}

/** Whether two courses play the same, whatever they are called and whoever made them. */
export function sameContent(a: Course, b: Course): boolean {
  const content = (course: Course): string => courseHash({ ...course, id: '', title: '' });
  return content(a) === content(b);
}

/** What a host tells its room about the course it plays. */
export function roomCourse(entry: CourseEntry): RoomCourse {
  const { course } = entry.game;
  const ref = { id: course.id, hash: entry.hash };
  if (entry.shared) return { ref };
  // A JSON round trip of JSON-shaped data: the cast only restates that.
  const data = JSON.parse(JSON.stringify(serializeCourse(course))) as JsonValue;
  return { ref, data };
}

/**
 * The course to play in a room, from what its host said: one this build has,
 * or the one the host sent. Otherwise a reason to show, for not joining.
 */
export function resolveRoomCourse(
  known: readonly CourseEntry[],
  room: RoomCourse | null,
  flags: Uint8Array,
): CourseEntry | string {
  if (!room) return "The host didn't say which course the room plays.";
  const { id, hash } = room.ref;
  const same = known.find((c) => c.game.course.id === id && c.hash === hash);
  if (same) return same;
  if (room.data !== undefined) {
    try {
      const entry = courseEntry(parseCourse(room.data), flags, false);
      if (entry.hash === hash && entry.game.course.id === id) return entry;
      return "The course the host sent doesn't match the one it named.";
    } catch (err) {
      const why = err instanceof CourseError ? err.message : 'it could not be read';
      return `The host's course can't be played: ${why}.`;
    }
  }
  const named = known.find((c) => c.game.course.id === id);
  if (named) {
    return (
      `This room plays a different version of ${named.game.course.title}. ` +
      'Both of you need to reload to get the same version.'
    );
  }
  return "This room plays a course this game doesn't have. Reloading may bring it.";
}

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** The shipped courses, in the order the index lists them. */
export async function loadBundledCourses(base: string, flags: Uint8Array): Promise<CourseEntry[]> {
  let ids: unknown;
  try {
    ids = await fetchJson(`${base}index.json`);
  } catch (err) {
    console.warn('no course index:', err);
    return [];
  }
  if (!Array.isArray(ids)) return [];
  const loaded = await Promise.all(
    ids.map(async (id): Promise<CourseEntry | null> => {
      try {
        if (typeof id !== 'string') throw new Error('not an id');
        const entry = courseEntryFromJson(
          await fetchJson(`${base}${encodeURIComponent(id)}.json`),
          flags,
        );
        const course = entry.game.course;
        if (course.id !== id) throw new Error(`the file says it is "${course.id}"`);
        return entry;
      } catch (err) {
        console.warn(`course ${String(id)} left out:`, err);
        return null;
      }
    }),
  );
  return loaded.filter((entry): entry is CourseEntry => entry !== null);
}
