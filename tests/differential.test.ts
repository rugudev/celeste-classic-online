/**
 * Differential tests: the port against the original cart, tick by tick.
 *
 * Both run on the same input from the same seed, and after every tick the
 * whole game state and every sound call must match exactly. The cart runs
 * on zepto8's z8lua, with PICO-8's fixed-point maths, through
 * tests/diff/oracle.ts, so these need reference/celeste.p8 and
 * `npm run build-oracle` (see "Development tools" in CLAUDE.md). Both are
 * gitignored, so this suite skips in CI. Deliberate differences are listed in
 * tests/diff/known-divergences.ts.
 *
 * `DIFF_FUZZ=<n>` runs n fuzz seeds per room instead of the default.
 */

import { describe, expect, it } from 'vitest';
import { K_JUMP } from '../src/game/constants.ts';
import { SUMMIT_LEVEL } from '../src/game/classic-course.ts';
import { ROOM_SEED } from '../src/ui/routes.ts';
import { hasCart } from './diff/cart.ts';
import { hasOracle } from './diff/oracle.ts';
import { hasTas, loadTas, TAS_CATEGORIES, TAS_LEVELS, tasRun } from './diff/tas.ts';
import {
  formatDivergence,
  fullRunInputs,
  fuzzInputs,
  runDiff,
  type DiffCase,
} from './diff/runner.ts';
import { loadCartMap, loadRaceRoutes } from './helpers/cart.ts';

const LEVELS = Array.from({ length: SUMMIT_LEVEL + 1 }, (_, i) => i);
const FUZZ_SEEDS = Number(process.env.DIFF_FUZZ ?? 1);
const FUZZ_TICKS = 600;
const TIMEOUT = 120_000;

const ready = hasCart() && hasOracle();
if (!hasCart()) {
  console.warn(
    'differential tests skipped: reference/celeste.p8 is missing. ' +
      'See "Development tools" in CLAUDE.md for how to prepare it.',
  );
} else if (!hasOracle()) {
  console.warn('differential tests skipped: the oracle is not built. Run `npm run build-oracle`.');
}

describe.skipIf(!ready)('the port against the original cart', () => {
  const map = loadCartMap();

  function expectSame(c: DiffCase, label: string): void {
    const r = runDiff(map, c);
    if (r.divergence) expect.fail(formatDivergence(r.divergence, label));
    expect(r.ticks).toBe(c.inputs.length);
  }

  it('boots to the title screen, idles, and starts the game', () => {
    const inputs = new Uint8Array(300);
    inputs.fill(1 << K_JUMP, 120, 124);
    expectSame({ setup: { kind: 'boot' }, inputs, seed: 1 }, 'title');
  });

  describe('every recorded route', () => {
    const routes = loadRaceRoutes();
    for (const level of LEVELS) {
      const route = routes.get(level)?.[0];
      it.skipIf(!route)(`level ${level}`, () => {
        expectSame(
          { setup: { kind: 'room', level }, inputs: route!, seed: ROOM_SEED },
          `level ${level}`,
        );
      });
    }
  });

  it(
    'a whole run from the title screen, room after room',
    () => {
      const { inputs, reached } = fullRunInputs(map, loadRaceRoutes());
      const r = runDiff(map, { setup: { kind: 'boot' }, inputs, seed: ROOM_SEED });
      if (r.divergence) expect.fail(formatDivergence(r.divergence, 'full run'));
      // How far it gets depends on the routes, not on the port: see fullRunInputs.
      expect(r.world.levelIndex()).toBe(reached);
    },
    TIMEOUT,
  );

  // The community's TAS runs (github.com/CelesteClassic/tasdatabase):
  // frame-perfect play that leans on every quirk of the cart, and in some
  // categories on PICO-8's fixed-point rounding. `npm run fetch-tas`
  // downloads them.
  describe('TAS runs, from 100m to the summit', () => {
    for (const category of TAS_CATEGORIES) {
      it.skipIf(!hasTas(category))(
        category,
        () => {
          const tas = loadTas(category);
          const run = tasRun(map, tas);
          // Every room must clear in the frame count the database lists for
          // it (ours counts the frame that leaves the room, so one more).
          expect(run.cleared).toEqual(tas.frames.map((n) => n + 1));
          expect(run.reached).toBe(TAS_LEVELS);

          const r = runDiff(map, {
            setup: { kind: 'room', level: 0 },
            inputs: run.inputs,
            seed: 1,
            fields: run.fields,
          });
          if (r.divergence) expect.fail(formatDivergence(r.divergence, `${category} TAS`));
          expect(r.world.levelIndex()).toBe(TAS_LEVELS);
        },
        TIMEOUT,
      );
    }
  });

  describe('random input in every room', () => {
    for (const level of LEVELS) {
      it(
        `level ${level}`,
        () => {
          for (let s = 1; s <= FUZZ_SEEDS; s++) {
            const inputs = fuzzInputs(level * 1000 + s, FUZZ_TICKS);
            expectSame(
              { setup: { kind: 'room', level }, inputs, seed: s },
              `level ${level}, fuzz seed ${s} (npm run diff -- --room ${level} --seed ${s})`,
            );
          }
        },
        TIMEOUT,
      );
    }
  });
});
