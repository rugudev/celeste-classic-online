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

const KEY = 'celeste-online.runs';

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
  let raw: string | null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    return [];
  }
  if (raw === null) return [];

  let parsed: unknown;
  try {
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

export function clearRuns(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing to do; it was not readable in the first place.
  }
}

/**
 * The run worth bragging about: the fastest finish, or - before the mountain
 * has ever been finished - whichever attempt got highest.
 */
export function bestRun(runs: readonly RunRecord[]): RunRecord | null {
  if (runs.length === 0) return null;

  const finished = runs.filter((run) => run.completed);
  if (finished.length > 0) {
    return finished.reduce((best, run) => (run.seconds < best.seconds ? run : best));
  }
  return runs.reduce((best, run) => {
    if (run.level !== best.level) return run.level > best.level ? run : best;
    return run.seconds < best.seconds ? run : best;
  });
}

/** The highest level ever reached, for the height bar's best-ever marker. */
export function bestLevel(runs: readonly RunRecord[]): number {
  let best = 0;
  for (const run of runs) best = Math.max(best, run.completed ? SUMMIT_LEVEL : run.level);
  return best;
}

/** `h:mm:ss`, dropping the hours until there are some. */
export function formatDuration(totalSeconds: number): string {
  const total = Math.max(0, Math.floor(totalSeconds));
  const seconds = total % 60;
  const minutes = Math.floor(total / 60) % 60;
  const hours = Math.floor(total / 3600);
  const pad = (n: number): string => (n < 10 ? `0${n}` : `${n}`);
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}

/**
 * How high a level is, using the cart's own reckoning: level 0 is 100 m and
 * each room is another 100 m, with the last one named rather than numbered.
 */
export function formatAltitude(level: number, completed = false): string {
  if (completed || level >= SUMMIT_LEVEL) return 'summit';
  return `${(clamp(level, 0, SUMMIT_LEVEL) + 1) * 100} m`;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A rough "when", which is all anyone wants from a run log. */
export function formatWhen(startedAt: number, now: number = Date.now()): string {
  const ago = now - startedAt;
  if (ago < 0) return 'just now';
  if (ago < MINUTE) return 'just now';
  if (ago < HOUR) return `${Math.floor(ago / MINUTE)}m ago`;
  if (ago < DAY) return `${Math.floor(ago / HOUR)}h ago`;
  if (ago < 7 * DAY) return `${Math.floor(ago / DAY)}d ago`;
  return new Date(startedAt).toISOString().slice(0, 10);
}
