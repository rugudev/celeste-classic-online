import { describe, it, expect } from 'vitest';
import { CART_TYPES, Platform } from '../src/game/objects/index.ts';
import { PLATFORM_CYCLE } from '../src/game/objects/platform.ts';
import { World } from '../src/game/world.ts';
import type { MapData } from '../src/game/types.ts';
import { loadCartMap, TestInput } from './helpers/cart.ts';

const cartMap: MapData = loadCartMap();

/** Room 10 is the one with a single moving platform, which keeps this clear. */
const PLATFORM_ROOM = { x: 2, y: 1 };

function roomWithPlatforms(): World {
  const w = new World(cartMap, { ...CART_TYPES, seed: 1 });
  w.loadRoom(PLATFORM_ROOM.x, PLATFORM_ROOM.y);
  return w;
}

function platformsOf(w: World): Platform[] {
  return w.objects.filter((o): o is Platform => o instanceof Platform);
}

function xs(w: World): number[] {
  return platformsOf(w).map((p) => p.x);
}

describe('PLATFORM_CYCLE', () => {
  it('is how long the settled cycle takes to come back round, exactly', () => {
    // Measured from well past the first wrap, which is the shorter leg the
    // cycle does not include.
    const settled = 999;
    const a = roomWithPlatforms();
    const b = roomWithPlatforms();
    a.syncPlatforms(settled);
    b.syncPlatforms(settled + PLATFORM_CYCLE);
    expect(platformsOf(a).length).toBeGreaterThan(0);
    expect(xs(b)).toEqual(xs(a));
  });

  it('comes back round to the same run of positions, not just the same one', () => {
    const run = (from: number): number[] => {
      const w = roomWithPlatforms();
      w.syncPlatforms(from);
      const out: number[] = [];
      for (let i = 0; i < 60; i++) {
        w.syncPlatforms(from + i + 1);
        out.push(...xs(w));
      }
      return out;
    };
    expect(run(999 + PLATFORM_CYCLE)).toEqual(run(999));
  });

  it('is the first such moment: nothing shorter brings the run back', () => {
    const run = (from: number): string => {
      const w = roomWithPlatforms();
      w.syncPlatforms(from);
      const out: number[] = [];
      for (let i = 0; i < 40; i++) {
        w.syncPlatforms(from + i + 1);
        out.push(...xs(w));
      }
      return out.join(',');
    };
    const ref = run(999);
    // Walking all 2899 shorter offsets is slow, so this checks the ones a
    // careless guess would land on: the 145 px crossing and its multiples.
    for (const d of [20, 145, 223, 224, 446, 669, 892, 1450, 2175]) {
      expect(run(999 + d)).not.toBe(ref);
    }
  });
});

describe('syncPlatforms', () => {
  it('catches a world up to a clock it has fallen behind', () => {
    const ahead = roomWithPlatforms();
    const behind = roomWithPlatforms();

    const input = new TestInput();
    for (let i = 0; i < 50; i++) ahead.update(input);
    // `behind` has not run at all, so it is 50 steps down on the same room.
    expect(xs(behind)).not.toEqual(xs(ahead));

    behind.syncPlatforms(ahead.platformTicks);
    expect(xs(behind)).toEqual(xs(ahead));
  });

  it('brings a world that is ahead back, which running forwards cannot do', () => {
    const w = roomWithPlatforms();
    const reference = roomWithPlatforms();
    reference.syncPlatforms(30);

    w.syncPlatforms(200);
    expect(xs(w)).not.toEqual(xs(reference));

    w.syncPlatforms(30);
    expect(xs(w)).toEqual(xs(reference));
    expect(w.platformTicks).toBe(30);
  });

  it('undoes the drift a dash freeze causes, which is the whole point', () => {
    const frozen = roomWithPlatforms();
    const free = roomWithPlatforms();
    const input = new TestInput();

    let age = 0;
    for (let i = 0; i < 120; i++) {
      // A dash sets `freeze = 2`, which skips `step` and so stops this world's
      // platforms while the other world's keep going.
      if (i % 20 === 0) frozen.freeze = 2;
      frozen.update(input);
      free.update(input);
      age++;
    }

    expect(frozen.platformTicks).toBeLessThan(free.platformTicks);
    expect(xs(frozen)).not.toEqual(xs(free));

    frozen.syncPlatforms(age);
    free.syncPlatforms(age);
    expect(xs(frozen)).toEqual(xs(free));
  });

  it('leaves a room with no platforms alone', () => {
    const w = new World(cartMap, { ...CART_TYPES, seed: 1 });
    w.loadRoom(0, 0);
    expect(platformsOf(w)).toHaveLength(0);
    const before = w.objects.map((o) => `${o.x},${o.y}`);

    w.syncPlatforms(500);
    expect(w.objects.map((o) => `${o.x},${o.y}`)).toEqual(before);
    expect(w.platformTicks).toBe(500);
  });

  it('starts a room over at zero, so a death does not inherit a phase', () => {
    const w = roomWithPlatforms();
    w.syncPlatforms(300);
    expect(w.platformTicks).toBe(300);

    w.loadRoom(PLATFORM_ROOM.x, PLATFORM_ROOM.y);
    expect(w.platformTicks).toBe(0);
    expect(xs(w)).toEqual(xs(roomWithPlatforms()));
  });
});
