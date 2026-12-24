/**
 * Personal bests: the fastest finish of a course (any%), and the fastest with
 * every strawberry (100%). Our own code (MIT).
 *
 * They are kept apart from the run history, which only holds the last few
 * runs. A best belongs to the rooms it was set in: once they change it no
 * longer counts, and the next finish replaces it. Having finished the course
 * at all is the highest room reached (runs.ts), which no edit takes away.
 */

import { textHash, tilesToHex } from '../game/course-file.ts';
import type { Course } from '../game/course.ts';
import { strawberryCount } from '../game/strawberries.ts';
import { loadBestLevel, loadRuns, runsKey, saveBestLevel, type RunRecord } from './runs.ts';
import { readStored, writeStored } from './storage.ts';

/** The simulation's rate, and so the game clock's. */
const TICK_HZ = 30;

export interface BestTime {
  /** On the game's own clock, which stops on reaching the summit. */
  ticks: number;
  /**
   * Set for a run from before ticks were saved, when only its second is
   * known. Its `ticks` are then the last of that second.
   */
  whole?: true;
}

interface StoredBests {
  /** The rooms these were set in, as `roomsHash` has them. */
  rooms: string;
  any: BestTime | null;
  full: BestTime | null;
  /** When the any% best reached each room after the first, in ticks. Older bests have none. */
  splits?: readonly number[];
}

/** How far you have got with a course, for the course pickers. */
export interface CourseProgress {
  finished: boolean;
  /** How many strawberries the course has: with none, there is no 100% to tell apart. */
  strawberries: number;
  /** The fastest finish of the course as it is now. */
  any: BestTime | null;
  /** The fastest with every strawberry. Null in a course without any. */
  full: BestTime | null;
}

function key(course: Course): string {
  return `${runsKey(course)}.times`;
}

/** A fingerprint of the rooms climbed. Titles and messages are not part of it: they change no time. */
export function roomsHash(course: Course): string {
  return textHash(
    course.levels
      .slice(0, course.summitLevel)
      .map((level) => `${level.width}x${level.height}:${tilesToHex(level.tiles)}`)
      .join('|'),
  );
}

function parseTime(value: unknown): BestTime | null {
  if (typeof value !== 'object' || value === null) return null;
  const { ticks, whole } = value as Partial<BestTime>;
  if (typeof ticks !== 'number' || !Number.isInteger(ticks) || ticks < 0) return null;
  return whole === true ? { ticks, whole } : { ticks };
}

function areSplits(value: unknown): value is readonly number[] {
  return (
    Array.isArray(value) &&
    value.every((t, i) => Number.isInteger(t) && t >= (i > 0 ? value[i - 1] : 0))
  );
}

function parseBests(value: unknown): StoredBests | null {
  if (typeof value !== 'object' || value === null) return null;
  const { rooms, any, full, splits } = value as Partial<StoredBests>;
  if (typeof rooms !== 'string') return null;
  return {
    rooms,
    any: parseTime(any),
    full: parseTime(full),
    ...(areSplits(splits) ? { splits } : {}),
  };
}

/** The faster of two times. An exact one wins a tie with one known only to the second. */
function faster(a: BestTime | null, b: BestTime): BestTime {
  if (!a || b.ticks < a.ticks) return b;
  return b.ticks === a.ticks && a.whole ? b : a;
}

function withFinish(
  bests: StoredBests,
  time: BestTime,
  berries: number,
  strawberries: number,
  splits?: readonly number[],
): StoredBests {
  const every = strawberries > 0 && berries >= strawberries;
  const any = faster(bests.any, time);
  const kept = any === time ? splits : bests.splits;
  return {
    rooms: bests.rooms,
    any,
    full: every ? faster(bests.full, time) : bests.full,
    ...(kept ? { splits: kept } : {}),
  };
}

/** A run's time, as precisely as it was saved. */
export function runTime(run: RunRecord): BestTime {
  if (run.ticks !== undefined) return { ticks: run.ticks };
  return { ticks: run.seconds * TICK_HZ + TICK_HZ - 1, whole: true };
}

/**
 * The bests on the course as it is now. The first time, they come from the
 * finished runs still in the history, and are saved at once: those runs do not
 * say which rooms they were in, so they must not be read again after an edit.
 */
function loadBests(course: Course, strawberries: number): StoredBests {
  const rooms = roomsHash(course);
  const none: StoredBests = { rooms, any: null, full: null };
  const stored = parseBests(readStored(key(course)));
  if (stored) return stored.rooms === rooms ? stored : none;

  const finished = loadRuns(course).filter((run) => run.completed);
  if (finished.length === 0) return none;
  const seeded = finished.reduce(
    (bests, run) => withFinish(bests, runTime(run), run.berries, strawberries),
    none,
  );
  writeStored(key(course), seeded);
  return seeded;
}

export function loadProgress(course: Course): CourseProgress {
  const strawberries = strawberryCount(course);
  const { any, full } = loadBests(course, strawberries);
  return {
    // A course that is all summit has no climb to finish.
    finished: course.summitLevel > 0 && loadBestLevel(course) >= course.summitLevel,
    strawberries,
    any,
    full: strawberries > 0 ? full : null,
  };
}

/**
 * Files a finish, alone or in a room: the summit reached, and a best if it is
 * one, any% or 100%. Returns whether it is; a first finish always is.
 * `splits` is when the climb reached each room after the first.
 */
export function recordFinish(
  course: Course,
  ticks: number,
  berries: number,
  splits?: readonly number[],
): boolean {
  const strawberries = strawberryCount(course);
  const bests = loadBests(course, strawberries);
  const next = withFinish(bests, { ticks }, berries, strawberries, splits);
  writeStored(key(course), next);
  saveBestLevel(course, course.summitLevel);
  return next.any !== bests.any || next.full !== bests.full;
}

/**
 * When your any% best reached each room after the first, the summit last.
 * Null without one, or for one set before these were kept.
 */
export function loadSplits(course: Course): readonly number[] | null {
  const { any, splits } = loadBests(course, strawberryCount(course));
  if (!any || splits?.length !== course.summitLevel) return null;
  return splits[splits.length - 1] === any.ticks ? splits : null;
}

/** `-2.0` or `+0.8`: seconds ahead of or behind a best, over a minute as `+1:02.5`. */
export function formatDelta(ticks: number): string {
  const tenths = Math.round((Math.abs(ticks) * 10) / TICK_HZ);
  const minutes = Math.floor(tenths / 600);
  const seconds = ((tenths % 600) / 10).toFixed(1);
  const sign = ticks < 0 ? '-' : ticks > 0 ? '+' : '';
  return `${sign}${minutes > 0 ? `${minutes}:${seconds.padStart(4, '0')}` : seconds}`;
}

/** `1:02.33`, `1:00:02.33`, or `1:02` where only the second is known. */
export function formatTime({ ticks, whole }: BestTime): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  const seconds = Math.floor(ticks / TICK_HZ);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor(seconds / 60) % 60;
  const clock = `${h > 0 ? `${h}:${pad(m)}` : m}:${pad(seconds % 60)}`;
  if (whole) return clock;
  return `${clock}.${pad(Math.floor(((ticks % TICK_HZ) * 100) / TICK_HZ))}`;
}

/** The times to show for a course, each with what to call it. */
export function bestTimes(progress: CourseProgress): { label: string; time: string }[] {
  const { strawberries, any, full } = progress;
  return [
    ...(any ? [{ label: strawberries > 0 ? 'ANY%' : 'BEST', time: formatTime(any) }] : []),
    ...(full ? [{ label: '100%', time: formatTime(full) }] : []),
  ];
}
