/**
 * Differential tests: the port against the original cart, tick by tick.
 *
 * Both run on the same input from the same seed, and after every tick the
 * whole game state and every sound call must match exactly. The cart runs
 * on Lua 5.4 through tests/diff/oracle.ts, so these need reference/celeste.p8
 * (see "Development tools" in CLAUDE.md). It is gitignored, so this suite
 * skips in CI. Deliberate differences are listed in
 * tests/diff/known-divergences.ts.
 *
 * `DIFF_FUZZ=<n>` runs n fuzz seeds per room instead of the default.
 */

import { describe, expect, it } from 'vitest';
import { K_JUMP, SUMMIT_LEVEL } from '../src/game/constants.ts';
import { ROOM_SEED } from '../src/ui/routes.ts';
import { hasCart } from './diff/cart-lua.ts';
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

if (!hasCart()) {
  console.warn(
    'differential tests skipped: reference/celeste.p8 is missing. ' +
      'See "Development tools" in CLAUDE.md for how to prepare it.',
  );
}

describe.skipIf(!hasCart())('the port against the original cart', () => {
  const map = loadCartMap();

  async function expectSame(c: DiffCase, label: string): Promise<void> {
    const r = await runDiff(map, c);
    if (r.divergence) expect.fail(formatDivergence(r.divergence, label));
    expect(r.ticks).toBe(c.inputs.length);
  }

  it('boots to the title screen, idles, and starts the game', async () => {
    const inputs = new Uint8Array(300);
    inputs.fill(1 << K_JUMP, 120, 124);
    await expectSame({ setup: { kind: 'boot' }, inputs, seed: 1 }, 'title');
  });

  describe('every recorded route', () => {
    const routes = loadRaceRoutes();
    for (const level of LEVELS) {
      const route = routes.get(level)?.[0];
      it.skipIf(!route)(`level ${level}`, async () => {
        await expectSame(
          { setup: { kind: 'room', level }, inputs: route!, seed: ROOM_SEED },
          `level ${level}`,
        );
      });
    }
  });

  it(
    'a whole run from the title screen, room after room',
    async () => {
      const { inputs, reached } = fullRunInputs(map, loadRaceRoutes());
      const r = await runDiff(map, { setup: { kind: 'boot' }, inputs, seed: ROOM_SEED });
      if (r.divergence) expect.fail(formatDivergence(r.divergence, 'full run'));
      // How far it gets depends on the routes, not on the port: see fullRunInputs.
      expect(r.world.levelIndex()).toBe(reached);
    },
    TIMEOUT,
  );

  describe('random input in every room', () => {
    for (const level of LEVELS) {
      it(
        `level ${level}`,
        async () => {
          for (let s = 1; s <= FUZZ_SEEDS; s++) {
            const inputs = fuzzInputs(level * 1000 + s, FUZZ_TICKS);
            await expectSame(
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
