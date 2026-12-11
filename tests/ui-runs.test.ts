import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  bestLevel,
  bestRun,
  clearRuns,
  formatAltitude,
  formatDuration,
  formatWhen,
  loadRuns,
  saveRun,
  MAX_RUNS,
  type RunRecord,
} from '../src/ui/runs.ts';
import { LEVEL_COUNT, SUMMIT_LEVEL } from '../src/game/constants.ts';

/** The smallest thing that behaves like `localStorage`, plus a way to break it. */
class MemoryStorage {
  private items = new Map<string, string>();
  /** When set, every call throws - as it does in private browsing. */
  broken = false;

  getItem(key: string): string | null {
    if (this.broken) throw new Error('storage unavailable');
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.broken) throw new Error('quota exceeded');
    this.items.set(key, value);
  }
  removeItem(key: string): void {
    if (this.broken) throw new Error('storage unavailable');
    this.items.delete(key);
  }
  write(key: string, value: string): void {
    this.items.set(key, value);
  }
}

const KEY = 'celeste-online.runs';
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

describe('formatDuration', () => {
  it('reads as minutes and seconds until there are hours', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(9)).toBe('0:09');
    expect(formatDuration(59)).toBe('0:59');
    expect(formatDuration(60)).toBe('1:00');
    expect(formatDuration(3599)).toBe('59:59');
  });

  it('shows hours once the run is that long', () => {
    expect(formatDuration(3600)).toBe('1:00:00');
    expect(formatDuration(3661)).toBe('1:01:01');
  });

  it('copes with nonsense', () => {
    expect(formatDuration(-5)).toBe('0:00');
    expect(formatDuration(1.7)).toBe('0:01');
  });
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

describe('formatWhen', () => {
  const now = 1_000_000_000;

  it('describes how long ago a run was', () => {
    expect(formatWhen(now, now)).toBe('just now');
    expect(formatWhen(now - 30_000, now)).toBe('just now');
    expect(formatWhen(now - 5 * 60_000, now)).toBe('5m ago');
    expect(formatWhen(now - 3 * 3_600_000, now)).toBe('3h ago');
    expect(formatWhen(now - 2 * 86_400_000, now)).toBe('2d ago');
  });

  it('falls back to a date once it is over a week old', () => {
    expect(formatWhen(now - 30 * 86_400_000, now)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('does not claim a future run was long ago', () => {
    expect(formatWhen(now + 60_000, now)).toBe('just now');
  });
});

describe('bestRun', () => {
  it('is nothing without any runs', () => {
    expect(bestRun([])).toBeNull();
  });

  it('prefers the fastest finish', () => {
    const slow = run({ completed: true, seconds: 900, level: SUMMIT_LEVEL });
    const fast = run({ completed: true, seconds: 700, level: SUMMIT_LEVEL });
    const high = run({ completed: false, level: 29, seconds: 100 });
    expect(bestRun([slow, high, fast])).toBe(fast);
  });

  it('falls back to the highest attempt before the first finish', () => {
    const low = run({ level: 4 });
    const high = run({ level: 21 });
    expect(bestRun([low, high])).toBe(high);
  });

  it('breaks a tie on height by time', () => {
    const slow = run({ level: 10, seconds: 500 });
    const quick = run({ level: 10, seconds: 200 });
    expect(bestRun([slow, quick])).toBe(quick);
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

describe('clearRuns', () => {
  it('forgets everything', () => {
    saveRun(run());
    expect(loadRuns()).toHaveLength(1);
    clearRuns();
    expect(loadRuns()).toEqual([]);
  });

  it('does not throw when the store is unavailable', () => {
    store.broken = true;
    expect(() => clearRuns()).not.toThrow();
  });
});
