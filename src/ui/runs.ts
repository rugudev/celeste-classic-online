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

import { LEVEL_COUNT, SUMMIT_LEVEL } from '../game/constants.ts';

const KEY = 'celeste-classic-online.runs';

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
  let parsed: unknown;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === null) return [];
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const runs = parsed.map(parseRun).filter((run): run is RunRecord => run !== null);
  runs.sort((a, b) => b.startedAt - a.startedAt);
  return runs.slice(0, MAX_RUNS);
}

function write(runs: readonly RunRecord[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(runs));
  } catch {
    // Private browsing, or the quota is full. The run is simply not kept.
  }
}

/** Adds a run and returns the new history, most recent first. */
export function saveRun(run: RunRecord): RunRecord[] {
  const runs = [run, ...loadRuns()].slice(0, MAX_RUNS);
  write(runs);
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
