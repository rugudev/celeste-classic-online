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
import { LEVEL_COUNT, SUMMIT_LEVEL } from '../game/classic-course.ts';

const KEY = 'celeste-classic-online.runs';

const BEST_KEY = KEY + '.best';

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
  /** Strawberries collected, 0 to `LEVEL_COUNT`. */
  berries: number;
  /** The highest level reached, 0 to `SUMMIT_LEVEL`. */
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
function parseRun(value: unknown): RunRecord | null {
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
    berries: clamp(berries, 0, LEVEL_COUNT),
    level: clamp(level, 0, SUMMIT_LEVEL),
    completed: completed === true,
  };
}

/** Most recent first. */
export function loadRuns(): RunRecord[] {
  const parsed = readStored(KEY);
  if (!Array.isArray(parsed)) return [];

  const runs = parsed.map(parseRun).filter((run): run is RunRecord => run !== null);
  runs.sort((a, b) => b.startedAt - a.startedAt);
  return runs.slice(0, MAX_RUNS);
}

// Include older saves before the rolling history can evict their best run.
export function loadBestLevel(runs = loadRuns()): number {
  const stored = readStored(BEST_KEY);
  return Math.max(bestLevel(runs), isFiniteNumber(stored) ? clamp(stored, 0, SUMMIT_LEVEL) : 0);
}

export function saveRun(run: RunRecord): RunRecord[] {
  const history = [run, ...loadRuns()];
  writeStored(BEST_KEY, loadBestLevel(history));
  const runs = history.slice(0, MAX_RUNS);
  writeStored(KEY, runs);
  return runs;
}

/** The highest level ever reached, for the height bar's best-ever marker. */
export function bestLevel(runs: readonly RunRecord[]): number {
  let best = 0;
  for (const run of runs) best = Math.max(best, run.completed ? SUMMIT_LEVEL : run.level);
  return best;
}

/**
 * How high a level is, using the cart's own reckoning: level 0 is 100 m and
 * each room is another 100 m, with the last one named rather than numbered.
 */
export function formatAltitude(level: number, completed = false): string {
  if (completed || level >= SUMMIT_LEVEL) return 'summit';
  return `${(clamp(level, 0, SUMMIT_LEVEL) + 1) * 100} m`;
}

export class SoloRun {
  private readonly startedAt = Date.now();
  level = 0;

  advance(level: number): boolean {
    if (level <= this.level || level > SUMMIT_LEVEL) return false;
    this.level = level;
    return true;
  }

  finish(world: World): void {
    const seconds = world.minutes * 60 + world.seconds;
    if (!this.level && !world.deaths && !seconds) return;
    saveRun({
      startedAt: this.startedAt,
      seconds,
      deaths: world.deaths,
      berries: world.fruitCount(),
      level: this.level,
      completed: this.level === SUMMIT_LEVEL,
    });
  }
}
