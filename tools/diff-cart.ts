/**
 * Runs one differential case, port against original cart, and shrinks a
 * failing input to the shortest one that still fails. Our own code (MIT).
 *
 *   npm run diff -- --room 4 --seed 7 [--ticks 2000]   fuzz input in a room
 *   npm run diff -- --room 4 --route                    the room's recorded route
 *   npm run diff -- --room 4 --input '[[2,10],[18,4]]'  your own input, as route runs
 *   npm run diff -- --boot --input '[[0,120],[16,4]]'   from the title screen
 *   npm run diff -- --dump-lua [file]                   write the translated cart, to compare
 *
 * Needs reference/celeste.p8 (see "Development tools" in CLAUDE.md).
 */

import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { decodeRoute, encodeRoute, ROOM_SEED } from '../src/ui/routes.ts';
import { hasCart, readCartLua, translateCart } from '../tests/diff/cart-lua.ts';
import {
  formatDivergence,
  fuzzInputs,
  runDiff,
  type DiffCase,
  type Setup,
} from '../tests/diff/runner.ts';
import { loadCartMap, loadRaceRoutes } from '../tests/helpers/cart.ts';
import type { EncodedRoute } from '../src/ui/routes.ts';

const { values } = parseArgs({
  options: {
    room: { type: 'string' },
    boot: { type: 'boolean', default: false },
    seed: { type: 'string', default: '1' },
    ticks: { type: 'string', default: '600' },
    route: { type: 'boolean', default: false },
    input: { type: 'string' },
    'no-shrink': { type: 'boolean', default: false },
    'dump-lua': { type: 'boolean', default: false },
  },
  allowPositionals: true,
});

if (!hasCart()) {
  console.error('reference/celeste.p8 is missing: see "Development tools" in CLAUDE.md.');
  process.exit(1);
}

if (values['dump-lua']) {
  const out = join(tmpdir(), 'celeste-translated.lua');
  writeFileSync(out, translateCart(readCartLua()) + '\n');
  console.log(`wrote ${out}`);
  process.exit(0);
}

if (values.room === undefined && !values.boot) {
  console.error('give --room <level> or --boot');
  process.exit(1);
}

const map = loadCartMap();
const level = Number(values.room ?? 0);
const setup: Setup = values.boot ? { kind: 'boot' } : { kind: 'room', level };
let seed = Number(values.seed);
let inputs: Uint8Array;
if (values.input) {
  inputs = decodeRoute(JSON.parse(values.input) as EncodedRoute);
} else if (values.route) {
  const route = loadRaceRoutes().get(level)?.[0];
  if (!route) {
    console.error(`no recorded route for level ${level}`);
    process.exit(1);
  }
  inputs = route;
  seed = ROOM_SEED;
} else {
  // The same input the test suite's fuzz case for this room and seed uses.
  inputs = fuzzInputs(level * 1000 + seed, Number(values.ticks));
}

const fails = async (frames: Uint8Array): Promise<number | null> => {
  const r = await runDiff(map, { setup, inputs: frames, seed });
  return r.divergence ? r.divergence.tick : null;
};

const first = await runDiff(map, { setup, inputs, seed } satisfies DiffCase);
if (!first.divergence) {
  console.log(`no divergence in ${first.ticks} ticks`);
  process.exit(0);
}
console.log(formatDivergence(first.divergence));
if (values['no-shrink']) process.exit(1);

/**
 * Greedy shrinking over runs of held buttons: cut after the failing tick,
 * then repeatedly try dropping a run, halving it, or letting go of one of
 * its buttons, keeping any change that still fails.
 */
async function shrink(start: Uint8Array, failTick: number): Promise<Uint8Array> {
  let runs: [number, number][] = encodeRoute(Array.from(start.slice(0, failTick))).map(([b, n]) => [
    b,
    n,
  ]);
  const flat = (rs: readonly (readonly [number, number])[]): Uint8Array => decodeRoute(rs);
  const tryRuns = async (rs: [number, number][]): Promise<boolean> => {
    const t = await fails(flat(rs));
    if (t === null) return false;
    runs = encodeRoute(Array.from(flat(rs).slice(0, t))).map(([b, n]) => [b, n]);
    return true;
  };

  let progress = true;
  while (progress) {
    progress = false;
    for (let i = runs.length - 1; i >= 0; i--) {
      if (i >= runs.length) continue;
      if (await tryRuns([...runs.slice(0, i), ...runs.slice(i + 1)])) {
        progress = true;
        continue;
      }
      const [bits, n] = runs[i];
      if (
        n > 1 &&
        (await tryRuns(runs.map((r, j): [number, number] => (j === i ? [bits, n >> 1] : r))))
      ) {
        progress = true;
        continue;
      }
      for (let b = 0; b < 6; b++) {
        if (!((bits >> b) & 1)) continue;
        if (
          await tryRuns(runs.map((r, j): [number, number] => (j === i ? [bits & ~(1 << b), n] : r)))
        ) {
          progress = true;
          break;
        }
      }
    }
  }
  return flat(runs);
}

const small = await shrink(inputs, first.divergence.tick);
const end = await runDiff(map, { setup, inputs: small, seed });
console.log(`\nshrunk from ${first.divergence.tick} ticks to ${small.length}:`);
if (end.divergence) console.log(formatDivergence(end.divergence));
const where = values.boot ? '--boot' : `--room ${level}`;
console.log(
  `\nreplay: npm run diff -- ${where} --seed ${seed} --input '${JSON.stringify(encodeRoute(Array.from(small)))}'`,
);
process.exit(1);
