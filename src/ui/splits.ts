/**
 * The climb to race: when it reached each room after the first, in ticks of
 * the game's clock. Our own code (MIT).
 *
 * It is the one that got furthest, and of those the fastest, so once there is
 * a timed finish it is the fastest of them. Like a best time it belongs to the
 * rooms it was set in. It is kept apart from the bests, so that an unfinished
 * climb of an edited course takes none of them away.
 */

import type { Course } from '../game/course.ts';
import { roomsHash } from './bests.ts';
import { runsKey } from './runs.ts';
import { readStored, writeStored } from './storage.ts';

interface StoredSplits {
  /** The rooms they were set in, as `roomsHash` has them. */
  rooms: string;
  times: readonly number[];
}

function key(course: Course): string {
  return `${runsKey(course)}.splits`;
}

/** The times to race, as far as that climb got. Empty without one. */
export function loadSplits(course: Course): readonly number[] {
  const stored = readStored(key(course));
  if (typeof stored !== 'object' || stored === null) return [];
  const { rooms, times } = stored as Partial<StoredSplits>;
  if (rooms !== roomsHash(course) || !Array.isArray(times)) return [];
  const plausible =
    times.length <= course.summitLevel &&
    times.every((t, i) => Number.isInteger(t) && t >= (i > 0 ? times[i - 1] : 0));
  return plausible ? times : [];
}

/** Keeps a climb's times so far, if it is now the one to race. */
export function recordSplits(course: Course, times: readonly number[]): void {
  const old = loadSplits(course);
  if (times.length === 0 || times.length < old.length) return;
  const last = times.length - 1;
  if (times.length === old.length && times[last] >= old[last]) return;
  writeStored(key(course), { rooms: roomsHash(course), times } satisfies StoredSplits);
}
