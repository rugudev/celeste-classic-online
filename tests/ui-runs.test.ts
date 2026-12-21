import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  bestLevel,
  formatAltitude,
  loadRuns,
  loadBestLevel,
  saveRun,
  MAX_RUNS,
  type RunRecord,
} from '../src/ui/runs.ts';
import { LEVEL_COUNT, SUMMIT_LEVEL } from '../src/game/classic-course.ts';
import { MemoryStorage } from './helpers/storage.ts';

const KEY = 'celeste-classic-online.runs';
let store: MemoryStorage;

function run(overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    startedAt: 1_000_000,
    seconds: 600,
    deaths: 10,
    berries: 5,
    level: 12,
    completed: false,
    ...overrides,
  };
}

beforeEach(() => {
  store = new MemoryStorage();
  (globalThis as { localStorage?: unknown }).localStorage = store;
});

afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe('formatAltitude', () => {
  it('counts 100 m per room, as the cart does', () => {
    expect(formatAltitude(0)).toBe('100 m');
    expect(formatAltitude(9)).toBe('1000 m');
    expect(formatAltitude(LEVEL_COUNT - 1)).toBe('3000 m');
  });

  it('names the top instead of numbering it', () => {
    expect(formatAltitude(SUMMIT_LEVEL)).toBe('summit');
    expect(formatAltitude(4, true)).toBe('summit');
  });
});

describe('bestLevel', () => {
  it('is the bottom with no history', () => {
    expect(bestLevel([])).toBe(0);
  });

  it('is the highest level any run reached', () => {
    expect(bestLevel([run({ level: 4 }), run({ level: 17 }), run({ level: 9 })])).toBe(17);
  });

  it('counts a finished run as the summit', () => {
    expect(bestLevel([run({ level: 2, completed: true })])).toBe(SUMMIT_LEVEL);
  });
});

describe('loadRuns', () => {
  it('is empty when nothing has been saved', () => {
    expect(loadRuns()).toEqual([]);
  });

  it('is empty rather than broken when the store is unavailable', () => {
    store.broken = true;
    expect(loadRuns()).toEqual([]);
  });

  it('is empty rather than broken on a corrupt blob', () => {
    store.write(KEY, '{not json');
    expect(loadRuns()).toEqual([]);
    store.write(KEY, '{"runs":[]}');
    expect(loadRuns()).toEqual([]);
  });

  it('drops entries that are not plausible runs', () => {
    store.write(
      KEY,
      JSON.stringify([run(), null, 'nope', { startedAt: 1 }, { ...run(), seconds: 'ages' }]),
    );
    expect(loadRuns()).toHaveLength(1);
  });

  it('clamps values that are out of range', () => {
    store.write(KEY, JSON.stringify([run({ berries: 999, level: 999, deaths: -3, seconds: -1 })]));
    const [loaded] = loadRuns();
    expect(loaded.berries).toBe(LEVEL_COUNT);
    expect(loaded.level).toBe(SUMMIT_LEVEL);
    expect(loaded.deaths).toBe(0);
    expect(loaded.seconds).toBe(0);
  });

  it('returns the most recent run first', () => {
    store.write(
      KEY,
      JSON.stringify([run({ startedAt: 10 }), run({ startedAt: 30 }), run({ startedAt: 20 })]),
    );
    expect(loadRuns().map((r) => r.startedAt)).toEqual([30, 20, 10]);
  });
});

describe('saveRun', () => {
  it('puts the newest run at the front', () => {
    saveRun(run({ startedAt: 100 }));
    const runs = saveRun(run({ startedAt: 200 }));
    expect(runs.map((r) => r.startedAt)).toEqual([200, 100]);
    expect(loadRuns()).toHaveLength(2);
  });

  it('keeps the history from growing without bound', () => {
    for (let i = 0; i < MAX_RUNS + 7; i++) saveRun(run({ startedAt: 1000 + i }));
    const runs = loadRuns();
    expect(runs).toHaveLength(MAX_RUNS);
    // The oldest are the ones dropped.
    expect(runs[0].startedAt).toBe(1000 + MAX_RUNS + 6);
  });

  it('does not throw when the store refuses the write', () => {
    store.broken = true;
    expect(() => saveRun(run())).not.toThrow();
  });
});

it('preserves an existing best even when the next save evicts it', () => {
  store.setItem(
    KEY,
    JSON.stringify(
      Array.from({ length: MAX_RUNS }, (_, i) => run({ startedAt: i, level: i === 0 ? 17 : 1 })),
    ),
  );
  expect(loadBestLevel()).toBe(17);
  saveRun(run({ level: 1 }));
  expect(bestLevel(loadRuns())).toBe(1);
  expect(loadBestLevel()).toBe(17);
  saveRun(run({ completed: true }));
  expect(loadBestLevel()).toBe(SUMMIT_LEVEL);
});
