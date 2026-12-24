import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseCourse } from '../src/game/course-file.ts';
import type { Course } from '../src/game/course.ts';
import { CART_TYPES } from '../src/game/objects/index.ts';
import { strawberryCount } from '../src/game/strawberries.ts';
import { World } from '../src/game/world.ts';
import {
  bestTimes,
  formatDelta,
  formatTime,
  loadProgress,
  loadSplits,
  recordFinish,
} from '../src/ui/bests.ts';
import { clockTicks, loadBestLevel, loadRuns, MAX_RUNS, saveRun, SoloRun } from '../src/ui/runs.ts';
import { flatRoomMap, loadCartGame } from './helpers/cart.ts';
import { MemoryStorage } from './helpers/storage.ts';

let store: MemoryStorage;

beforeEach(() => {
  store = new MemoryStorage();
  (globalThis as { localStorage?: unknown }).localStorage = store;
});

afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

/** A course whose rooms hold only the tiles given; the last is the summit. */
function course(...rooms: number[][]): Course {
  return {
    formatVersion: 1,
    id: 'mine',
    title: 'Mine',
    summitLevel: rooms.length - 1,
    levels: rooms.map((placed) => {
      const tiles = new Uint8Array(256);
      tiles.set(placed);
      return { tiles, width: 16, height: 16 };
    }),
  };
}

const [KEY_TILE, CHEST, FRUIT, FLY_FRUIT, WALL] = [8, 20, 26, 28, 64];
/** Two strawberries. */
const TWO = course([FRUIT], [WALL], []);

function oldRun(seconds: number, berries: number, completed = true) {
  return { startedAt: seconds, seconds, deaths: 0, berries, level: completed ? 2 : 1, completed };
}

describe('strawberryCount', () => {
  it('counts classic and the tutorial', () => {
    expect(strawberryCount(loadCartGame().course)).toBe(18);
    const json: unknown = JSON.parse(readFileSync('public/courses/tutorial.json', 'utf8'));
    expect(strawberryCount(parseCourse(json))).toBe(0);
  });

  it('counts a room once, and not the summit or a chest with no key', () => {
    expect(strawberryCount(course([FRUIT, FLY_FRUIT, WALL], [FLY_FRUIT], [FRUIT]))).toBe(2);
    expect(strawberryCount(course([CHEST], [KEY_TILE], [CHEST, KEY_TILE], []))).toBe(1);
  });
});

describe('bests', () => {
  it('says whether a finish is a new best, any% or 100%', () => {
    expect(recordFinish(TWO, 300, 0)).toBe(true);
    expect(recordFinish(TWO, 300, 0)).toBe(false);
    expect(recordFinish(TWO, 400, 1)).toBe(false);
    expect(recordFinish(TWO, 500, 2)).toBe(true);
    expect(recordFinish(TWO, 600, 2)).toBe(false);
    expect(recordFinish(TWO, 200, 0)).toBe(true);
  });

  it('has nothing before a finish', () => {
    expect(loadProgress(TWO)).toEqual({ finished: false, strawberries: 2, any: null, full: null });
  });

  it('keeps any% and 100% apart, and only the fastest of each', () => {
    recordFinish(TWO, 3000, 2);
    expect(loadProgress(TWO)).toMatchObject({ any: { ticks: 3000 }, full: { ticks: 3000 } });
    recordFinish(TWO, 2000, 1);
    recordFinish(TWO, 2500, 0);
    recordFinish(TWO, 3500, 2);
    expect(loadProgress(TWO)).toMatchObject({
      finished: true,
      any: { ticks: 2000 },
      full: { ticks: 3000 },
    });
  });

  it('outlives the run history', () => {
    saveRun(TWO, oldRun(100, 2));
    loadProgress(TWO);
    for (let i = 0; i < MAX_RUNS; i++) saveRun(TWO, oldRun(200 + i, 0, false));
    expect(loadRuns(TWO).some((r) => r.completed)).toBe(false);
    expect(loadProgress(TWO).full).toEqual({ ticks: 3029, whole: true });
  });

  it('starts from the finished runs in the history', () => {
    for (const run of [oldRun(90, 1), oldRun(100, 2), oldRun(5, 0, false)]) saveRun(TWO, run);
    expect(bestTimes(loadProgress(TWO))).toEqual([
      { label: 'ANY%', time: '1:30' },
      { label: '100%', time: '1:40' },
    ]);
  });

  it('replaces a whole-second time with any run in the same second', () => {
    saveRun(TWO, oldRun(90, 1));
    recordFinish(TWO, 91 * 30, 0);
    expect(loadProgress(TWO).any).toEqual({ ticks: 90 * 30 + 29, whole: true });
    recordFinish(TWO, 90 * 30 + 29, 0);
    expect(loadProgress(TWO).any).toEqual({ ticks: 90 * 30 + 29 });
  });

  it('marks a course finished from its highest room alone', () => {
    store.setItem('celeste-classic-online.course.mine.runs.best', '2');
    expect(loadProgress(TWO)).toMatchObject({ finished: true, any: null, full: null });
  });

  it('has one time for a course with no strawberries', () => {
    const plain = course([], []);
    recordFinish(plain, 1870, 0);
    expect(loadProgress(plain).full).toBeNull();
    expect(bestTimes(loadProgress(plain))).toEqual([{ label: 'BEST', time: '1:02.33' }]);
  });

  it('is unmoved by a new title or summit, but not by changed rooms', () => {
    saveRun(TWO, oldRun(100, 2));
    recordFinish(TWO, 2000, 2);
    const renamed = { ...TWO, title: 'Renamed' };
    expect(loadProgress(renamed).any).toEqual({ ticks: 2000 });
    expect(loadProgress(course([FRUIT], [WALL], [FRUIT])).any).toEqual({ ticks: 2000 });

    const edited = course([FRUIT], [], []);
    expect(loadProgress(edited)).toMatchObject({ finished: true, any: null, full: null });
    // Undoing the edit brings them back; a finish replaces them, slower or not.
    expect(loadProgress(TWO).any).toEqual({ ticks: 2000 });
    recordFinish(edited, 9000, 0);
    expect(loadProgress(edited).any).toEqual({ ticks: 9000 });
    expect(loadProgress(TWO).any).toBeNull();
  });

  it('survives a corrupt or unavailable store', () => {
    const key = 'celeste-classic-online.course.mine.runs.times';
    for (const bad of ['{nope', '7', '{"rooms":1}']) {
      store.write(key, bad);
      expect(loadProgress(TWO).any).toBeNull();
    }
    store.broken = true;
    expect(() => recordFinish(TWO, 100, 2)).not.toThrow();
    expect(loadProgress(TWO).finished).toBe(false);
  });
});

it('formats times', () => {
  expect(formatTime({ ticks: 0 })).toBe('0:00.00');
  expect(formatTime({ ticks: 29 })).toBe('0:00.96');
  expect(formatTime({ ticks: 3600 * 30 + 62 * 30 + 1 })).toBe('1:01:02.03');
});

describe('splits', () => {
  it('are those of the any% best', () => {
    expect(loadSplits(TWO)).toBeNull();
    recordFinish(TWO, 3000, 0, [1000, 3000]);
    expect(loadSplits(TWO)).toEqual([1000, 3000]);
    recordFinish(TWO, 3500, 2, [900, 3500]);
    expect(loadSplits(TWO)).toEqual([1000, 3000]);
    recordFinish(TWO, 2500, 0, [1200, 2500]);
    expect(loadSplits(TWO)).toEqual([1200, 2500]);
  });

  it('are gone with a best that has none, or from other rooms', () => {
    recordFinish(TWO, 3000, 0, [1000, 3000]);
    expect(loadSplits(course([FRUIT], [], []))).toBeNull();
    recordFinish(TWO, 2000, 0);
    expect(loadSplits(TWO)).toBeNull();
    saveRun(TWO, oldRun(10, 0));
    expect(loadSplits(TWO)).toBeNull();
  });

  it('are ignored unless they fit the course and its best', () => {
    for (const bad of [[3000], [1000, 2999], [4000, 3000], ['a', 3000], 'x']) {
      recordFinish(TWO, 3000, 0, [1000, 3000]);
      const key = 'celeste-classic-online.course.mine.runs.times';
      store.write(key, JSON.stringify({ ...JSON.parse(store.getItem(key)!), splits: bad }));
      expect(loadSplits(TWO)).toBeNull();
      expect(loadProgress(TWO).any).toEqual({ ticks: 3000 });
      store.removeItem(key);
    }
  });
});

it('formats how far ahead or behind a time is', () => {
  expect([-60, 24, 0, -1, 30 * 62.5].map(formatDelta)).toEqual([
    '-2.0',
    '+0.8',
    '0.0',
    '-0.0',
    '+1:02.5',
  ]);
});

describe('a solo run', () => {
  function climb(level: number) {
    const world = new World(flatRoomMap(), { ...CART_TYPES, seed: 1 });
    world.beginGame();
    const run = new SoloRun(world.course);
    for (let i = 0; i < 100; i++) world.update({ btn: () => false });
    expect(clockTicks(world)).toBe(100);
    run.advance(level);
    run.finish(world);
    return world.course;
  }

  it("is saved on finishing, in ticks of the game's own clock", () => {
    const { summitLevel } = loadCartGame().course;
    expect(loadRuns(climb(summitLevel))[0]).toMatchObject({
      seconds: 3,
      ticks: 100,
      completed: true,
    });
  });

  it('only counts towards the highest climb if it does not finish', () => {
    const played = climb(4);
    expect(loadRuns(played)).toEqual([]);
    expect(loadBestLevel(played)).toBe(4);
  });
});
