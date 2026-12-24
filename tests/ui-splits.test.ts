import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Course } from '../src/game/course.ts';
import { loadProgress, recordFinish } from '../src/ui/bests.ts';
import { loadSplits, recordSplits } from '../src/ui/splits.ts';
import { MemoryStorage } from './helpers/storage.ts';

const KEY = 'celeste-classic-online.course.mine.runs.splits';
let store: MemoryStorage;

beforeEach(() => {
  store = new MemoryStorage();
  (globalThis as { localStorage?: unknown }).localStorage = store;
});

afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

/** Three rooms and a summit, the first room holding `tile`. */
function course(tile = 0): Course {
  const levels = [tile, 0, 0, 0].map((first) => {
    const tiles = new Uint8Array(256);
    tiles[0] = first;
    return { tiles, width: 16, height: 16 };
  });
  return { formatVersion: 1, id: 'mine', title: 'Mine', summitLevel: 3, levels };
}

it('races the climb that got furthest, then the fastest of those', () => {
  const mine = course();
  expect(loadSplits(mine)).toEqual([]);
  recordSplits(mine, []);
  expect(loadSplits(mine)).toEqual([]);
  // In order: each climb, and the one to race after it.
  for (const [climb, raced] of [
    [[100], [100]],
    [[90], [90]],
    [
      [150, 300],
      [150, 300],
    ],
    [[50], [150, 300]],
    [
      [80, 310],
      [150, 300],
    ],
    [
      [160, 290],
      [160, 290],
    ],
    [
      [200, 400, 900],
      [200, 400, 900],
    ],
    [
      [10, 20],
      [200, 400, 900],
    ],
    [
      [300, 500, 800],
      [300, 500, 800],
    ],
  ]) {
    recordSplits(mine, climb);
    expect(loadSplits(mine)).toEqual(raced);
  }
});

it('leaves the bests alone when an edited course is climbed', () => {
  recordFinish(course(), 900, 0);
  recordSplits(course(), [200, 400, 900]);
  const edited = course(64);
  expect(loadSplits(edited)).toEqual([]);
  recordSplits(edited, [100]);
  expect(loadSplits(edited)).toEqual([100]);
  expect(loadProgress(course()).any).toEqual({ ticks: 900 });
});

it('survives a corrupt or unavailable store', () => {
  recordSplits(course(), [100]);
  const good = JSON.parse(store.getItem(KEY)!) as object;
  for (const times of [[200, 100], ['a'], [1, 2, 3, 4], [-5], 'x', null]) {
    store.write(KEY, JSON.stringify({ ...good, times }));
    expect(loadSplits(course())).toEqual([]);
  }
  store.write(KEY, '{nope');
  expect(loadSplits(course())).toEqual([]);
  store.broken = true;
  expect(() => recordSplits(course(), [100])).not.toThrow();
});
