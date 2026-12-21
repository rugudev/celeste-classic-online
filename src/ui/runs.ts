/**
 * Single-player run history, kept in `localStorage`. Our own code (MIT).
 *
 * A run is one attempt at the mountain: it starts when you press "play solo"
 * and ends when you reach the summit or leave. Keeping them lets a player see
 * their own progress - how far they got, how long it took, how often they
 * died - without any of it leaving the machine.
 *
 * Nothing here is important enough to break the game over, so a corrupt or
 * unavailable store is treated as "no history" rather than an error. The runs
 * live under their own key so that a bad blob here cannot take the player's
 * settings with it.
 */

import type { World } from '../game/world.ts';
import { readStored, writeStored } from './storage.ts';

/** What the run history needs to know about a course. A `Course` is one. */
export interface RunCourse {
  readonly id: string;
  readonly summitLevel: number;
}

/**
 * Each course keeps its own history. Classic's keys are the ones from before
 * there were other courses, so nobody's history moves.
 */
function keys(course: RunCourse): { runs: string; best: string } {
  const runs =
    course.id === 'classic'
      ? 'celeste-classic-online.runs'
      : `celeste-classic-online.course.${course.id}.runs`;
  return { runs, best: runs + '.best' };
}

/** Keep the history short: it is a progress log, not an archive. */
export const MAX_RUNS = 20;

export interface RunRecord {
  /** Wall-clock milliseconds at which the run started. */
  startedAt: number;
  /**
   * Elapsed time on the cart's own clock, in seconds. That clock stops at the
   * summit, so for a finished run this is the time that counts.
   */
  seconds: number;
  deaths: number;
  /** Strawberries collected: at most one per level below the summit. */
  berries: number;
  /** The highest level reached, 0 to the summit. */
  level: number;
  completed: boolean;
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, Math.floor(v)));
}

/** Rejects anything that is not a plausible run, rather than trusting the store. */
function parseRun(value: unknown, summit: number): RunRecord | null {
  if (typeof value !== 'object' || value === null) return null;
  const { startedAt, seconds, deaths, berries, level, completed } = value as Partial<RunRecord>;
  if (
    !isFiniteNumber(startedAt) ||
    !isFiniteNumber(seconds) ||
    !isFiniteNumber(deaths) ||
    !isFiniteNumber(berries) ||
    !isFiniteNumber(level)
  ) {
    return null;
  }
  return {
    startedAt,
    seconds: Math.max(0, Math.floor(seconds)),
    deaths: Math.max(0, Math.floor(deaths)),
    berries: clamp(berries, 0, summit),
    level: clamp(level, 0, summit),
    completed: completed === true,
  };
}

/** Most recent first. */
export function loadRuns(course: RunCourse): RunRecord[] {
  const parsed = readStored(keys(course).runs);
  if (!Array.isArray(parsed)) return [];

  const runs = parsed
    .map((run) => parseRun(run, course.summitLevel))
    .filter((run): run is RunRecord => run !== null);
  runs.sort((a, b) => b.startedAt - a.startedAt);
  return runs.slice(0, MAX_RUNS);
}

// Include older saves before the rolling history can evict their best run.
export function loadBestLevel(course: RunCourse, runs = loadRuns(course)): number {
  const stored = readStored(keys(course).best);
  const summit = course.summitLevel;
  return Math.max(bestLevel(runs, summit), isFiniteNumber(stored) ? clamp(stored, 0, summit) : 0);
}

export function saveRun(course: RunCourse, run: RunRecord): RunRecord[] {
  const history = [run, ...loadRuns(course)];
  const { runs: runsKey, best } = keys(course);
  writeStored(best, loadBestLevel(course, history));
  const runs = history.slice(0, MAX_RUNS);
  writeStored(runsKey, runs);
  return runs;
}

/** The highest level ever reached, for the height bar's best-ever marker. */
export function bestLevel(runs: readonly RunRecord[], summit: number): number {
  let best = 0;
  for (const run of runs) best = Math.max(best, run.completed ? summit : run.level);
  return best;
}

/**
 * How high a level is, using the cart's own reckoning: level 0 is 100 m and
 * each room is another 100 m, with the last one named rather than numbered.
 */
export function formatAltitude(level: number, summit: number, completed = false): string {
  if (completed || level >= summit) return 'summit';
  return `${(clamp(level, 0, summit) + 1) * 100} m`;
}

export class SoloRun {
  private readonly startedAt = Date.now();
  level = 0;

  constructor(private readonly course: RunCourse) {}

  advance(level: number): boolean {
    if (level <= this.level || level > this.course.summitLevel) return false;
    this.level = level;
    return true;
  }

  finish(world: World): void {
    const seconds = world.minutes * 60 + world.seconds;
    if (!this.level && !world.deaths && !seconds) return;
    saveRun(this.course, {
      startedAt: this.startedAt,
      seconds,
      deaths: world.deaths,
      berries: world.fruitCount(),
      level: this.level,
      completed: this.level === this.course.summitLevel,
    });
  }
}
