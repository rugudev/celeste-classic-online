/**
 * Replaying TAS runs from the community's Celeste Classic TAS database
 * (github.com/CelesteClassic/tasdatabase) as differential test input.
 * Our own code (MIT).
 *
 * The files are made with UniversalClassicTas
 * (github.com/CelesteClassic/UniversalClassicTas, Zlib). This follows its
 * rules for playing them back, from CelesteTAS/TAS.lua:
 *
 *   - A file is `[seed,seed,...]` then one button mask per frame, with the
 *     same bits as the cart's `btn`.
 *   - Input starts on the tick when the room's player_spawn has finished
 *     its descent (state 2, delay 0). Before that, nothing is held.
 *   - The seeds replace randomness the cart would otherwise roll: one per
 *     balloon or chest, in the order they appear in `objects`. A balloon's
 *     seed is its starting `offset` (its bob). A chest's seed (-1, 0 or 1)
 *     decides where its berry pops out: on the chest's last frame, `rnd`
 *     returns seed+1 plus 1/65536, as in Celia's vanilla_seeds.lua
 *     (github.com/CelesteClassic/Celia, Zlib), since a real `rnd` is almost
 *     never a whole number and a fractional x gives the berry a wider
 *     hitbox.
 *   - A full-game replay (the tool's "N" key) starts with load_room(0,0) and
 *     1 dash, and plays each room's file as the run enters that room, seeds
 *     applied straight after the tick that entered it.
 *
 * `npm run fetch-tas` downloads the files into reference/tas/.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromBits, fx } from '../../src/engine/p8math.ts';
import { Balloon, Chest, PlayerSpawn } from '../../src/game/objects/index.ts';
import { CART_TYPES } from '../../src/game/objects/index.ts';
import type { MapData } from '../../src/game/types.ts';
import { classicGame } from '../../src/game/classic-course.ts';
import { World } from '../../src/game/world.ts';
import { BitsInput } from '../../src/ui/routes.ts';
import type { ObjectField } from './runner.ts';

/** The database commit the tests replay. A newer, faster TAS will not change them. */
export const TAS_COMMIT = 'c9a358eb04267202cbed80600bad9fabe0fc7659';
/** Where `npm run fetch-tas` puts the files, relative to the repo root. */
export const TAS_DIR = 'reference/tas';
/** Rooms with a TAS: every level but the summit, which has nothing to play. */
export const TAS_LEVELS = 30;

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const dir = resolve(root, TAS_DIR);

export interface TasFile {
  readonly seeds: readonly number[];
  readonly frames: readonly number[];
}

export function parseTas(text: string): TasFile {
  const m = /^\s*\[([^\]]*)\]([\s\S]*)$/.exec(text);
  if (!m) throw new Error('not a TAS file: it should start with [seeds]');
  const numbers = (s: string): number[] =>
    s
      .split(',')
      .map((x) => x.trim())
      .filter((x) => x !== '')
      .map(Number);
  return { seeds: numbers(m[1]), frames: numbers(m[2]) };
}

export interface TasCategory {
  /** One file per level, from 0 (100m). */
  readonly files: readonly TasFile[];
  /** Each level's length in frames, as the database lists it. */
  readonly frames: readonly number[];
}

/**
 * The database's full-game categories, which have a file for every room.
 * Several only play through on PICO-8's 16.16 fixed-point maths, so they
 * check the port's rounding as well as its logic.
 */
export const TAS_CATEGORIES = ['any', '100', 'mindashes', 'nodiag', 'minjumps'] as const;
export type TasCategoryName = (typeof TAS_CATEGORIES)[number];

export function hasTas(category: TasCategoryName): boolean {
  return (
    existsSync(resolve(dir, 'database.json')) &&
    existsSync(resolve(dir, `classic/any/TAS${TAS_LEVELS}.tas`)) &&
    existsSync(resolve(dir, `classic/${category}`))
  );
}

type Database = { classic: Record<string, { file?: string; frames?: number | string }[]> };

/**
 * A category's run. The database lists only the rooms where a category's
 * route differs from any%; every other room plays the any% file, as the
 * database's full-run totals assume.
 */
export function loadTas(category: TasCategoryName): TasCategory {
  const db = JSON.parse(readFileSync(resolve(dir, 'database.json'), 'utf8')) as Database;
  const files: TasFile[] = [];
  const frames: number[] = [];
  for (let level = 0; level < TAS_LEVELS; level++) {
    const name = `TAS${level + 1}.tas`;
    const from = db.classic[category].some((e) => e.file === name) ? category : 'any';
    files.push(parseTas(readFileSync(resolve(dir, `classic/${from}`, name), 'utf8')));
    frames.push(Number(db.classic[from].find((e) => e.file === name)?.frames));
  }
  return { files, frames };
}

/** The objects a room's seeds go to, as `objects` indices (1-based) and values. */
function seedFields(world: World, file: TasFile): ObjectField[] {
  const fields: ObjectField[] = [];
  let next = 0;
  world.objects.forEach((o, i) => {
    if (!(o instanceof Balloon || o instanceof Chest)) return;
    // A seed is written as a decimal, which PICO-8 reads as a 16.16 number.
    const seed = fx(file.seeds[next++] ?? 0);
    const field = o instanceof Balloon ? 'offset' : CHEST_SEED;
    fields.push({ object: i + 1, field, value: seed });
  });
  return fields;
}

/** Sets the seeds on this world, as the runner will on both sides. */
function applySeeds(world: World, fields: readonly ObjectField[]): readonly ObjectField[] {
  for (const f of fields) {
    const o = world.objects[f.object - 1];
    if (o instanceof Balloon) o.offset = f.value;
    if (o instanceof Chest) seedChest(world, o, f.value);
  }
  return fields;
}

/**
 * The field that carries a chest's seed. harness.lua treats it the same
 * way, and leaves fields starting with `__` out of the state it compares.
 */
export const CHEST_SEED = '__tas_seed';

/** Makes this chest's last frame use its TAS seed instead of `rnd`. */
export function seedChest(world: World, chest: Chest, seed: number): void {
  const update = chest.update.bind(chest);
  chest.update = (): void => {
    if (chest.timer > 1) return update();
    const rnd = world.rng.rnd;
    world.rng.rnd = (): number => seed + 1 + fromBits(1);
    try {
      update();
    } finally {
      world.rng.rnd = rnd;
    }
  };
}

function spawnDone(world: World): boolean {
  return world.objects.some((o) => o instanceof PlayerSpawn && o.state === 2 && o.delay === 0);
}

export interface TasRun {
  /** One button mask per tick, from straight after load_room(0,0). */
  readonly inputs: Uint8Array;
  /** Seeds to set after each tick count; 0 is before the first tick. */
  readonly fields: ReadonlyMap<number, readonly ObjectField[]>;
  /** How many TAS frames each level took, counting the frame that left it. */
  readonly cleared: readonly number[];
  /** The level the run ends in: 30, the summit, if it played through. */
  readonly reached: number;
}

/**
 * Plays a category's files as one full run, the way the tool's full-game
 * replay does, and records the tick-by-tick input and seeds it used, so the
 * differential runner can give both sides exactly the same.
 */
export function tasRun(map: MapData, tas: TasCategory): TasRun {
  const world = new World(classicGame(map), { ...CART_TYPES, seed: 1 });
  world.maxDjump = 1;
  world.loadLevel(0);

  const input = new BitsInput();
  const inputs: number[] = [];
  const fields = new Map<number, readonly ObjectField[]>();
  const cleared: number[] = [];

  let level = 0;
  let file = tas.files[0];
  fields.set(0, applySeeds(world, seedFields(world, file)));
  let started = false;
  let used = 0;

  while (level < TAS_LEVELS && inputs.length < 100_000) {
    if (!started && spawnDone(world)) started = true;
    const bits = started ? (file.frames[used++] ?? 0) : 0;
    const deaths = world.deaths;
    input.bits = bits;
    world.update(input);
    inputs.push(bits);
    // A TAS never dies; if this one does, the run has gone wrong.
    if (world.deaths !== deaths) break;
    if (world.levelIndex() !== level) {
      cleared.push(used);
      level = world.levelIndex();
      if (level >= TAS_LEVELS) break;
      file = tas.files[level];
      fields.set(inputs.length, applySeeds(world, seedFields(world, file)));
      started = false;
      used = 0;
    }
  }
  return { inputs: Uint8Array.from(inputs), fields, cleared, reached: world.levelIndex() };
}
