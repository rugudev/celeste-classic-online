import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Motion } from '../src/ui/motion.ts';
import { loadSettings, saveSettings } from '../src/ui/settings.ts';
import { MemoryStorage } from './helpers/storage.ts';

const KEY = 'celeste-classic-online.settings';

/** A page whose system does or does not ask for reduced motion. */
function page(reduced: boolean) {
  const changed: (() => void)[] = [];
  const query = {
    matches: reduced,
    addEventListener: (_: string, listener: () => void) => void changed.push(listener),
  };
  const classes = new Set<string>();
  const classList = {
    toggle: (name: string, on?: boolean) => {
      if (on) classes.add(name);
      else classes.delete(name);
      return !!on;
    },
  };
  return {
    motion: new Motion(query as unknown as MediaQueryList, { classList }),
    still: () => classes.has('still'),
    setReduced(next: boolean) {
      query.matches = next;
      for (const listener of changed) listener();
    },
  };
}

describe('following the system', () => {
  it.each([true, false])('does as it asks, marking the page, with reduced=%s', (reduced) => {
    const { motion, still } = page(reduced);
    expect(motion.on).toBe(!reduced);
    expect(motion.offBySystem).toBe(reduced);
    expect(still()).toBe(reduced);
  });

  it('keeps following it while the page is open', () => {
    const { motion, still, setReduced } = page(false);
    let told = 0;
    motion.onChange(() => told++);

    setReduced(true);
    expect([motion.on, motion.offBySystem, still()]).toEqual([false, true, true]);
    setReduced(false);
    expect([motion.on, motion.offBySystem, still()]).toEqual([true, false, false]);
    expect(told).toBe(2);
  });
});

describe("the player's choice", () => {
  it.each([
    [true, true],
    [true, false],
    [false, true],
    [false, false],
  ])('wins with reduced=%s and choice=%s, whatever the system does next', (reduced, choice) => {
    const { motion, still, setReduced } = page(reduced);
    motion.choose(choice);
    for (const now of [reduced, !reduced]) {
      setReduced(now);
      expect(motion.on).toBe(choice);
      expect(motion.offBySystem).toBe(false);
      expect(still()).toBe(!choice);
    }
  });

  it('tells whoever listens', () => {
    const { motion } = page(true);
    let on: boolean | null = null;
    motion.onChange(() => (on = motion.on));
    motion.choose(true);
    expect(on).toBe(true);
  });
});

describe('the saved choice', () => {
  let store: MemoryStorage;

  beforeEach(() => {
    store = new MemoryStorage();
    (globalThis as { localStorage?: unknown }).localStorage = store;
  });

  afterEach(() => {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  it('follows the system for a first visit and settings saved by older versions', () => {
    expect(loadSettings().animations).toBeNull();
    store.write(KEY, JSON.stringify({ name: 'rugu', muted: true, roomHints: false }));
    expect(loadSettings()).toMatchObject({ name: 'rugu', roomHints: false, animations: null });
  });

  it.each([true, false, null])('comes back after a reload: %s', (animations) => {
    saveSettings({ ...loadSettings(), animations });
    expect(loadSettings().animations).toBe(animations);
  });

  it('follows the system for a stored value that is not one', () => {
    for (const bad of ['off', 0, {}]) {
      store.write(KEY, JSON.stringify({ animations: bad }));
      expect(loadSettings().animations).toBeNull();
    }
  });
});
