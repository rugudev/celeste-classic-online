/**
 * Runs the cart and the port in lockstep on the same input and reports the
 * first tick where their state or sound differs. Our own code (MIT).
 */

import { Rng } from '../../src/engine/p8math.ts';
import { K_JUMP, SUMMIT_LEVEL } from '../../src/game/constants.ts';
import { CART_TYPES } from '../../src/game/objects/index.ts';
import type { AudioSink, MapData } from '../../src/game/types.ts';
import { World } from '../../src/game/world.ts';
import { BitsInput, maxDjumpFor, ROOM_SEED, type RouteBook } from '../../src/ui/routes.ts';
import { CartOracle } from './oracle.ts';
import { runZ8 } from './z8/oracle.ts';
import {
  compareStates,
  parseCartDump,
  portState,
  type Difference,
  type State,
  type Value,
} from './state.ts';

/** How a run starts. Both sides are built from the same seed. */
export type Setup =
  /** The cart's `_init()`: the title screen. */
  | { readonly kind: 'boot' }
  /** A fresh world dropped straight into `level`, like `roomWorld` in src/ui/routes.ts. */
  | { readonly kind: 'room'; readonly level: number };

/** One field of one object, set on both sides at once. */
export interface ObjectField {
  /** 1-based place in `objects`, as in the cart. */
  readonly object: number;
  /** The cart's name for it; the port's is its camelCase form. */
  readonly field: string;
  readonly value: number;
}

export interface DiffCase {
  readonly setup: Setup;
  /** One button mask per tick; bit n is the cart's button n. */
  readonly inputs: ArrayLike<number>;
  readonly seed: number;
  /**
   * Fields to set on both sides after a given number of ticks (0 is right
   * after setup), before comparing. This is how a TAS's balloon seeds go in.
   */
  readonly fields?: ReadonlyMap<number, readonly ObjectField[]>;
}

export interface Divergence {
  /** 0 is straight after setup, before any tick. */
  readonly tick: number;
  readonly diffs: readonly Difference[];
  readonly cartAudio: readonly string[];
  readonly portAudio: readonly string[];
  readonly cart: State;
  readonly port: State;
  readonly recentInputs: readonly number[];
}

export interface DiffResult {
  readonly ticks: number;
  readonly divergence: Divergence | null;
  /** The port's world at the end, for checks on how far the run got. */
  readonly world: World;
}

class RecordingAudio implements AudioSink {
  log: string[] = [];
  sfx(n: number): void {
    this.log.push(`sfx ${n}`);
  }
  music(n: number, fadeMs?: number, channelMask?: number): void {
    this.log.push(`music ${n} ${fadeMs ?? 0} ${channelMask ?? 0}`);
  }
  take(): string[] {
    const out = this.log;
    this.log = [];
    return out;
  }
}

function sameAudio(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((s, i) => s === b[i]);
}

/** Which cart runs as the reference: `z8` (z8lua, fixed point) or `wasmoon` (Lua 5.4, floats). */
export type OracleKind = 'z8' | 'wasmoon';

export function defaultOracle(): OracleKind {
  return process.env.DIFF_ORACLE === 'z8' ? 'z8' : 'wasmoon';
}

/** The cart's state after setup (index 0) and after every tick. */
interface CartTick {
  readonly dump: string;
  readonly audio: readonly string[];
}

/** Runs the whole case on the cart first; the port is then stepped and compared. */
async function cartTicks(map: MapData, c: DiffCase, oracle: OracleKind): Promise<CartTick[]> {
  const level = c.setup.kind === 'room' ? c.setup.level : undefined;
  if (oracle === 'z8') {
    const fields = new Map(
      [...(c.fields ?? [])].map(([t, fs]) => [
        t,
        fs.map((f) => [f.object, f.field, f.value] as const),
      ]),
    );
    return runZ8(map, {
      ...(level === undefined ? {} : { level, maxDjump: maxDjumpFor(level) }),
      seed: c.seed,
      inputs: c.inputs,
      fields,
    });
  }

  const cart = await CartOracle.create(map, c.seed);
  try {
    cart.run('_init()');
    if (level !== undefined) {
      // The port starts seconds and minutes at 0; the cart only sets them in
      // begin_game, and draw_time would fault on nil.
      cart.run(
        `seconds=0 minutes=0 max_djump=${maxDjumpFor(level)} load_room(${level % 8},${Math.floor(level / 8)})`,
      );
    }
    const setFields = (tick: number): void => {
      for (const f of c.fields?.get(tick) ?? [])
        cart.run(`objects[${f.object}].${f.field}=${f.value}`);
    };
    setFields(0);
    const out: CartTick[] = [{ dump: cart.dump(), audio: cart.takeAudio() }];
    for (let t = 0; t < c.inputs.length; t++) {
      cart.tick(c.inputs[t]);
      setFields(t + 1);
      out.push({ dump: cart.dump(), audio: cart.takeAudio() });
    }
    return out;
  } finally {
    cart.close();
  }
}

export async function runDiff(
  map: MapData,
  c: DiffCase,
  oracle: OracleKind = defaultOracle(),
): Promise<DiffResult> {
  const audio = new RecordingAudio();
  const world = new World(map, { ...CART_TYPES, seed: c.seed, audio });
  if (c.setup.kind === 'room') {
    const { level } = c.setup;
    world.maxDjump = maxDjumpFor(level);
    world.loadRoom(level % 8, Math.floor(level / 8));
  }
  const cart = await cartTicks(map, c, oracle);

  const input = new BitsInput();
  const setFields = (tick: number): void => {
    for (const f of c.fields?.get(tick) ?? []) {
      const obj = world.objects[f.object - 1] as unknown as Record<string, unknown> | undefined;
      const name = f.field.replace(/_([a-z])/g, (_m, ch: string) => ch.toUpperCase());
      if (!obj || typeof obj[name] !== 'number') {
        throw new Error(`tick ${tick}: objects[${f.object}] has no number field ${f.field}`);
      }
      obj[name] = f.value;
    }
  };
  const check = (tick: number): Divergence | null => {
    setFields(tick);
    const cartAudio = cart[tick].audio;
    const portAudio = audio.take();
    const cs = parseCartDump(cart[tick].dump);
    const ps = portState(world);
    const diffs = compareStates(cs, ps);
    if (diffs.length === 0 && sameAudio(cartAudio, portAudio)) return null;
    const from = Math.max(0, tick - 30);
    return {
      tick,
      diffs,
      cartAudio,
      portAudio,
      cart: cs,
      port: ps,
      recentInputs: Array.from(c.inputs).slice(from, tick),
    };
  };

  let divergence = check(0);
  let tick = 0;
  while (!divergence && tick < c.inputs.length) {
    input.bits = c.inputs[tick];
    world.update(input);
    tick++;
    divergence = check(tick);
  }
  return { ticks: tick, divergence, world };
}

function show(v: Value | undefined): string {
  if (v === undefined) return '(absent)';
  if (v === null) return 'nil';
  if (typeof v === 'object') return `objects[${v.ref}]`;
  return JSON.stringify(v);
}

const BUTTONS = ['L', 'R', 'U', 'D', 'Z', 'X'];

/** `L+Z` for a mask, `.` for nothing held. */
export function showButtons(bits: number): string {
  const held = BUTTONS.filter((_, i) => (bits >> i) & 1);
  return held.length ? held.join('+') : '.';
}

/** Type names of the objects in a state, for reading paths like `objects[3]`. */
function objectList(s: State): string {
  const names: string[] = [];
  for (let i = 1; s.has(`objects[${i}].type`); i++)
    names.push(`${i}:${String(s.get(`objects[${i}].type`))}`);
  return names.join(' ');
}

/** A readable account of where and how the two sides split. */
export function formatDivergence(d: Divergence, label = ''): string {
  const lines = [`${label ? label + ': ' : ''}cart and port differ after tick ${d.tick}`];
  for (const diff of d.diffs.slice(0, 25)) {
    lines.push(`  ${diff.path}: cart ${show(diff.cart)}, port ${show(diff.port)}`);
  }
  if (d.diffs.length > 25) lines.push(`  ... and ${d.diffs.length - 25} more`);
  if (!sameAudio(d.cartAudio, d.portAudio)) {
    lines.push(`  audio: cart [${d.cartAudio.join(', ')}], port [${d.portAudio.join(', ')}]`);
  }
  lines.push(`  cart objects: ${objectList(d.cart)}`);
  lines.push(`  port objects: ${objectList(d.port)}`);
  lines.push(`  last inputs: ${d.recentInputs.map(showButtons).join(' ')}`);
  return lines.join('\n');
}

/**
 * Seeded random input that plays like a careless human: buttons are held in
 * runs, and jumps and dashes are common, so deaths, respawns and dash freeze
 * frames all happen often.
 */
export function fuzzInputs(seed: number, ticks: number): Uint8Array {
  const rng = new Rng(seed);
  const out = new Uint8Array(ticks);
  let i = 0;
  while (i < ticks) {
    let bits = 0;
    const dir = rng.rnd(1);
    if (dir < 0.4) bits |= 1 << 0;
    else if (dir < 0.8) bits |= 1 << 1;
    if (rng.rnd(1) < 0.25) bits |= 1 << 2;
    else if (rng.rnd(1) < 0.1) bits |= 1 << 3;
    if (rng.rnd(1) < 0.35) bits |= 1 << 4;
    if (rng.rnd(1) < 0.2) bits |= 1 << 5;
    const run = 1 + rng.rndInt(20);
    for (let k = 0; k < run && i < ticks; k++) out[i++] = bits;
  }
  return out;
}

/**
 * Input for one continuous run from the title screen: start the game, then
 * play each level's recorded route in turn.
 *
 * Routes were recorded in fresh rooms (see `roomWorld`), and a room reached
 * mid-run has different clouds, snow and balloon bobs, so a route can miss.
 * The input is built by playing it on the port, and stops at the first room
 * a route does not get out of. `reached` is the level the run ends in.
 */
export function fullRunInputs(
  map: MapData,
  routes: RouteBook,
): { inputs: Uint8Array; reached: number } {
  const world = new World(map, { ...CART_TYPES, seed: ROOM_SEED });
  const input = new BitsInput();
  const out: number[] = [];
  const step = (bits: number): void => {
    input.bits = bits;
    world.update(input);
    out.push(bits);
  };

  step(1 << K_JUMP);
  while (world.isTitle()) step(0);

  while (world.levelIndex() < SUMMIT_LEVEL) {
    const level = world.levelIndex();
    const route = routes.get(level)?.[0];
    if (!route) break;
    for (const bits of route) {
      if (world.levelIndex() !== level) break;
      step(bits);
    }
    // Recordings end on the frame the room changes; allow a little slack.
    for (let i = 0; i < 5 && world.levelIndex() === level; i++) step(0);
    if (world.levelIndex() === level) break;
  }
  return { inputs: Uint8Array.from(out), reached: world.levelIndex() };
}
