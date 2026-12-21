/**
 * Routes through the cart's rooms, for the race behind the title screen.
 *
 * Two kinds, kept in two files in public/assets:
 *
 *   routes.json           people's play, recorded with `?record=` in the dev
 *                         server. This is what the race uses.
 *   routes-searched.json  routes this script finds by searching the
 *                         simulation. Frame-perfect, and it shows: the race
 *                         only falls back to them for rooms nobody has
 *                         recorded (or shows them all with `?race=searched`).
 *
 *   npm run routes -- --import routes-recorded.json
 *                               add recordings to routes.json
 *   npm run routes -- --import --replace routes-recorded.json
 *                               the same, but they replace any earlier
 *                               recordings of those rooms
 *   npm run routes              search every room into routes-searched.json
 *   npm run routes -- 3 7 12    just these rooms
 *   npm run routes -- 3 --moves=5
 *                               one quick route rather than three
 *
 * A search only replaces a room's routes when it finds new ones, so a room
 * it cannot solve keeps whatever it had.
 *
 * Rooms are shared out between worker processes, one per spare core; each
 * room takes a minute or two on its own.
 *
 * Our own code (MIT). It plays the real simulation - nothing about the
 * physics is modelled here - and searches breadth first over short "moves":
 * a set of buttons held for a few frames. Each state is a deep copy of the
 * whole world, so a route that comes out of the search is exactly what a
 * fresh world does with those inputs, and it is replayed once more to make
 * sure before it is saved.
 *
 * Each room gets a few routes, searched with different move lengths. They
 * take different lines at different speeds, which is what lets the racers
 * on the title screen pull ahead of one another.
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { K_DASH, K_DOWN, K_JUMP, K_LEFT, K_RIGHT, K_UP } from '../src/game/constants.ts';
import { classicGame } from '../src/game/classic-course.ts';
import type { GameData } from '../src/game/types.ts';
import type { World } from '../src/game/world.ts';
import type { Player } from '../src/game/objects/player.ts';
import {
  BitsInput,
  ROUTES_VERSION,
  decodeRoute,
  encodeRoute,
  playRoute,
  roomWorld,
  type EncodedRoute,
  type RouteFile,
} from '../src/ui/routes.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const assets = resolve(root, 'public/assets');
/** Where the search writes, and where recordings are imported to. */
const searchedOut = resolve(assets, 'routes-searched.json');
const recordedOut = resolve(assets, 'routes.json');

/** The summit has no exit, so there is nothing to find. */
const LAST_LEVEL = 29;
/**
 * Frames per move, one route each. Shorter is finer and usually faster.
 * `--moves=5` searches with just these, for a quick single route; workers
 * inherit the choice through the environment.
 */
const movesArg = process.argv.find((a) => a.startsWith('--moves='));
if (movesArg) process.env.ROUTE_MOVES = movesArg.slice('--moves='.length);
const MOVE_LENGTHS = (process.env.ROUTE_MOVES ?? '3,4,5')
  .split(',')
  .map(Number)
  .filter((n) => Number.isInteger(n) && n > 0);
/** Most states kept per search layer, best first. */
const LAYER_CAP = 4000;
/** Give up on a room after this many moves. */
const MAX_DEPTH = 160;

const L = 1 << K_LEFT;
const R = 1 << K_RIGHT;
const U = 1 << K_UP;
const D = 1 << K_DOWN;
const J = 1 << K_JUMP;
const X = 1 << K_DASH;

/** Walking, jumping (held, so it presses on the first frame), and dashing. */
const MOVES: readonly number[] = [
  0,
  L,
  R,
  J,
  J | L,
  J | R,
  X | L,
  X | R,
  X | U,
  X | D,
  X | U | L,
  X | U | R,
  X | D | L,
  X | D | R,
];

function loadGame(): GameData {
  const map = JSON.parse(readFileSync(resolve(assets, 'map.json'), 'utf8')) as {
    width: number;
    height: number;
    tiles: number[];
  };
  const flags = JSON.parse(readFileSync(resolve(assets, 'flags.json'), 'utf8')) as number[];
  return classicGame({
    tiles: Uint8Array.from(map.tiles),
    flags: Uint8Array.from(flags),
    width: map.width,
    height: map.height,
  });
}

/** Fields shared between copies rather than copied: read-only, or stateless. */
const SHARED = new Set([
  'course',
  'flags',
  'audio',
  'types',
  'input',
  'roomTitleType',
  'platformType',
]);

/** A deep copy that keeps classes and cycles: every object points at its world. */
function cloneWorld(world: World): World {
  const seen = new Map<unknown, unknown>();
  const copy = (value: unknown): unknown => {
    if (value === null || typeof value !== 'object') return value;
    const known = seen.get(value);
    if (known !== undefined) return known;
    if (ArrayBuffer.isView(value)) return value;
    if (Array.isArray(value)) {
      const list: unknown[] = [];
      seen.set(value, list);
      for (const item of value) list.push(copy(item));
      return list;
    }
    const obj = Object.create(Object.getPrototypeOf(value) as object) as Record<string, unknown>;
    seen.set(value, obj);
    for (const [key, field] of Object.entries(value)) {
      obj[key] = SHARED.has(key) ? field : copy(field);
    }
    return obj;
  };
  return copy(world) as World;
}

function playerOf(world: World): Player | undefined {
  return world.objects.find((o) => o.isPlayer) as Player | undefined;
}

/** A state in the search. Inputs are kept as a chain back to the start. */
interface Node {
  world: World;
  parent: Node | null;
  /** The buttons held for this move, and for how many frames. */
  bits: number;
  frames: number;
}

/** The whole input list that reaches a node. */
function framesOf(node: Node | null): number[] {
  const moves: Node[] = [];
  for (let n = node; n; n = n.parent) moves.push(n);
  const out: number[] = [];
  for (let i = moves.length - 1; i >= 0; i--) {
    for (let f = 0; f < moves[i].frames; f++) out.push(moves[i].bits);
  }
  return out;
}

/** States that differ only in ways that cannot matter count as one. */
function stateKey(world: World, p: Player): string {
  return [
    Math.floor(p.x / 2),
    Math.floor(p.y / 2),
    Math.round(p.spd.x * 2),
    Math.round(p.spd.y * 2),
    p.djump,
    p.dashTime > 0 ? 1 : 0,
    p.grace > 0 ? 1 : 0,
    world.hasKey ? 1 : 0,
  ].join(',');
}

/** Searches one room with one move length. Returns per-frame buttons, or null. */
function solve(game: GameData, level: number, moveLength: number): number[] | null {
  const start = roomWorld(game, level);
  const input = new BitsInput();
  let lead = 0;
  // Nothing can be done until the player has landed from the spawn.
  while (!playerOf(start)) {
    start.update(input);
    if (++lead > 120) return null;
  }

  let layer: Node[] = [{ world: start, parent: null, bits: 0, frames: lead }];
  const visited = new Set<string>();

  for (let depth = 0; depth < MAX_DEPTH && layer.length > 0; depth++) {
    const next: Node[] = [];
    for (const node of layer) {
      for (const bits of MOVES) {
        const world = cloneWorld(node.world);
        const step: Node = { world, parent: node, bits, frames: 0 };
        input.bits = bits;
        let left = false;
        let died = false;
        for (let f = 0; f < moveLength; f++) {
          world.update(input);
          step.frames++;
          if (world.levelIndex() !== level) {
            left = true;
            break;
          }
          if (world.deaths > 0) {
            died = true;
            break;
          }
        }
        if (left) return framesOf(step);
        if (died) continue;
        const p = playerOf(world);
        if (!p) continue;
        const key = stateKey(world, p);
        if (visited.has(key)) continue;
        visited.add(key);
        next.push(step);
      }
    }
    // Keep the highest when there are too many: every exit is at the top.
    if (next.length > LAYER_CAP) {
      next.sort((a, b) => (playerOf(a.world)?.y ?? 0) - (playerOf(b.world)?.y ?? 0));
      next.length = LAYER_CAP;
    }
    layer = next;
  }
  return null;
}

/** Solves some rooms; returns their routes, fastest first. */
function solveLevels(levels: readonly number[]): Record<string, EncodedRoute[]> {
  const game = loadGame();
  const found: Record<string, EncodedRoute[]> = {};
  for (const level of levels) {
    const routes: { frames: number[]; exit: number }[] = [];
    for (const moveLength of MOVE_LENGTHS) {
      const started = Date.now();
      const frames = solve(game, level, moveLength);
      const took = ((Date.now() - started) / 1000).toFixed(1);
      if (!frames) {
        console.log(`level ${level}, moves of ${moveLength}: no route (${took}s)`);
        continue;
      }
      // Never trust the search alone: it must play back in a fresh world.
      const exit = playRoute(game, level, Uint8Array.from(frames));
      if (exit < 0) {
        console.log(`level ${level}, moves of ${moveLength}: route did not replay`);
        continue;
      }
      console.log(`level ${level}, moves of ${moveLength}: ${exit + 1} frames (${took}s)`);
      routes.push({ frames: frames.slice(0, exit + 1), exit });
    }
    routes.sort((a, b) => a.exit - b.exit);
    if (routes.length) found[String(level)] = routes.map((r) => encodeRoute(r.frames));
  }
  return found;
}

/** Runs this script again on a share of the rooms, writing to `outFile`. */
function worker(levels: readonly number[], outFile: string): Promise<void> {
  const script = fileURLToPath(import.meta.url);
  const child = spawn(process.execPath, [script, '--worker', outFile, ...levels.map(String)], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  return new Promise((done, fail) => {
    child.on('exit', (code) =>
      code === 0 ? done() : fail(new Error(`worker for ${levels.join(' ')} exited ${code}`)),
    );
  });
}

/** Writes a routes file, levels in order. */
function writeRoutes(out: string, levels: Record<string, EncodedRoute[]>): void {
  const sorted: Record<string, EncodedRoute[]> = {};
  for (const key of Object.keys(levels).sort((a, b) => Number(a) - Number(b))) {
    sorted[key] = levels[key];
  }
  const file: RouteFile = { version: ROUTES_VERSION, levels: sorted };
  writeFileSync(out, `${JSON.stringify(file)}\n`);
}

/**
 * Adds recordings to routes.json. Each is replayed in a fresh world first,
 * and kept only if it still leaves the room alive.
 */
function importRoutes(files: readonly string[], replace: boolean): void {
  const game = loadGame();
  const levels: Record<string, EncodedRoute[]> = {};
  if (existsSync(recordedOut)) {
    const current = JSON.parse(readFileSync(recordedOut, 'utf8')) as RouteFile;
    if (current.version === ROUTES_VERSION) {
      for (const [key, routes] of Object.entries(current.levels)) levels[key] = [...routes];
    }
  }
  const replaced = new Set<string>();
  for (const path of files) {
    const file = JSON.parse(readFileSync(path, 'utf8')) as RouteFile;
    if (file.version !== ROUTES_VERSION) {
      console.log(`${path}: routes version ${file.version}, expected ${ROUTES_VERSION}; skipped`);
      continue;
    }
    for (const [key, routes] of Object.entries(file.levels)) {
      const level = Number(key);
      for (const route of routes) {
        const frames = decodeRoute(route);
        const exit = playRoute(game, level, frames);
        if (exit < 0) {
          console.log(`level ${level}: recorded route does not replay; skipped`);
          continue;
        }
        const kept = encodeRoute([...frames.subarray(0, exit + 1)]);
        // The first good recording of a room clears out what was there, so a
        // recording that fails to replay never leaves a room with nothing.
        if (replace && !replaced.has(key)) {
          replaced.add(key);
          levels[key] = [];
        }
        const list = (levels[key] ??= []);
        if (list.some((r) => JSON.stringify(r) === JSON.stringify(kept))) continue;
        list.push(kept);
        list.sort((a, b) => decodeRoute(a).length - decodeRoute(b).length);
        console.log(`level ${level}: added a recorded route, ${exit + 1} frames`);
      }
    }
  }
  writeRoutes(recordedOut, levels);
  console.log(`wrote ${Object.keys(levels).length} levels to ${recordedOut}`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args[0] === '--import') {
    const rest = args.slice(1);
    importRoutes(
      rest.filter((a) => a !== '--replace'),
      rest.includes('--replace'),
    );
    return;
  }
  if (args[0] === '--worker') {
    const [, outFile, ...rest] = args;
    writeFileSync(outFile, JSON.stringify(solveLevels(rest.map(Number))));
    return;
  }

  const requested = args.map(Number).filter(Number.isInteger);
  const levels = requested.length ? requested : Array.from({ length: LAST_LEVEL + 1 }, (_, i) => i);

  // A room keeps what it had unless the search finds something new for it.
  const merged: Record<string, EncodedRoute[]> = {};
  if (existsSync(searchedOut)) {
    const file = JSON.parse(readFileSync(searchedOut, 'utf8')) as RouteFile;
    if (file.version === ROUTES_VERSION) Object.assign(merged, file.levels);
  }

  // Round robin, so the slow later rooms are spread across the workers.
  const jobs = Math.max(1, Math.min(levels.length, availableParallelism() - 1));
  const shares = Array.from({ length: jobs }, (_, i) => levels.filter((_, j) => j % jobs === i));
  const dir = mkdtempSync(join(tmpdir(), 'routes-'));
  try {
    const files = shares.map((_, i) => join(dir, `${i}.json`));
    await Promise.all(shares.map((share, i) => worker(share, files[i])));
    for (const file of files) {
      Object.assign(
        merged,
        JSON.parse(readFileSync(file, 'utf8')) as Record<string, EncodedRoute[]>,
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  writeRoutes(searchedOut, merged);
  const missing = levels.filter((l) => !(String(l) in merged));
  console.log(`wrote ${Object.keys(merged).length} levels to ${searchedOut}`);
  if (missing.length) console.log(`no route for: ${missing.join(' ')}`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
