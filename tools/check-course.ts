/**
 * Checks a course's rooms by playing them, and records a route through each
 * for the tests to replay.
 *
 *   npm run check-course -- public/courses/tutorial.json          every room
 *   npm run check-course -- public/courses/tutorial.json 3 7      just these
 *   ... --out <file>    write the routes there instead, to check rooms in
 *                       parallel and merge the files after
 *
 * Our own code (MIT). Like tools/solve-routes.ts, it searches the real
 * simulation breadth first over short moves, so nothing about the physics is
 * modelled here. For each room before the summit it asks three things:
 *
 *   - can it be finished at all? Its route is saved.
 *   - can it be finished with clumsy, eight-frame inputs? A room that only
 *     gives way to precise play is too hard for a lesson.
 *   - can it be finished without dashing? The routes file lists the rooms
 *     that are meant to need a dash (`needsDash`); every other room must do
 *     without one.
 *
 * Routes go to tests/courses/<id>-routes.json. Any answer that is not what
 * the room wants is reported, and the exit code says so. Each room takes from
 * a few seconds to a couple of minutes.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format, resolveConfig } from 'prettier';
import { K_DASH, K_DOWN, K_JUMP, K_LEFT, K_RIGHT, K_UP } from '../src/game/constants.ts';
import { parseCourse } from '../src/game/course-file.ts';
import { CART_TYPES } from '../src/game/objects/index.ts';
import type { Player } from '../src/game/objects/player.ts';
import type { GameData } from '../src/game/types.ts';
import { World } from '../src/game/world.ts';
import { BitsInput, encodeRoute, type EncodedRoute } from '../src/ui/routes.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** What tests/courses/<id>-routes.json holds. */
export interface CourseRoutes {
  seed: number;
  /** The rooms meant to be impossible without a dash. */
  needsDash: number[];
  routes: Record<string, EncodedRoute>;
}

const L = 1 << K_LEFT;
const R = 1 << K_RIGHT;
const U = 1 << K_UP;
const D = 1 << K_DOWN;
const J = 1 << K_JUMP;
const X = 1 << K_DASH;

const WALK_AND_JUMP: readonly number[] = [0, L, R, J, J | L, J | R];
const EVERYTHING: readonly number[] = [
  ...WALK_AND_JUMP,
  X | L,
  X | R,
  X | U,
  X | D,
  X | U | L,
  X | U | R,
  X | D | L,
  X | D | R,
];

const LAYER_CAP = 4000;
const MAX_DEPTH = 200;

/** The seed every checked room is built with, so a route replays exactly. */
export const CHECK_SEED = 0x7e5;

/** A course file, played with the cart's sprite flags. */
export function loadCourseGame(path: string): GameData {
  const flags = JSON.parse(
    readFileSync(resolve(root, 'public/assets/flags.json'), 'utf8'),
  ) as number[];
  const course = parseCourse(JSON.parse(readFileSync(path, 'utf8')));
  return { course, flags: Uint8Array.from(flags) };
}

function levelWorld(game: GameData, level: number): World {
  const world = new World(game, { ...CART_TYPES, seed: CHECK_SEED });
  world.loadLevel(level);
  return world;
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

/** A deep copy that keeps classes and cycles, as in tools/solve-routes.ts. */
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

interface Node {
  world: World;
  parent: Node | null;
  bits: number;
  frames: number;
}

function framesOf(node: Node): number[] {
  const moves: Node[] = [];
  for (let n: Node | null = node; n; n = n.parent) moves.push(n);
  const out: number[] = [];
  for (let i = moves.length - 1; i >= 0; i--) {
    for (let f = 0; f < moves[i].frames; f++) out.push(moves[i].bits);
  }
  return out;
}

/**
 * States that differ only in ways that cannot matter count as one. Unlike
 * the mountain's search, which things in the room are gone or going is part
 * of the state: a crumbling block that has started to shake, or a balloon
 * that has been used, is not the same room as before.
 */
function stateKey(world: World, p: Player): string {
  const things = world.objects
    .filter((o) => o.isHiddenFromRoom || (o as { state?: number }).state)
    .map((o) => `${o.x},${o.y},${(o as { state?: number }).state ?? ''}`)
    .join(';');
  return [
    Math.floor(p.x / 2),
    Math.floor(p.y / 2),
    Math.round(p.spd.x * 2),
    Math.round(p.spd.y * 2),
    p.djump,
    p.dashTime > 0 ? 1 : 0,
    p.grace > 0 ? 1 : 0,
    things,
  ].join(',');
}

/** Searches one room. Returns per-frame buttons that leave it alive, or null. */
function solve(
  game: GameData,
  level: number,
  moves: readonly number[],
  moveLength: number,
): number[] | null {
  const start = levelWorld(game, level);
  const input = new BitsInput();
  let lead = 0;
  while (!playerOf(start)) {
    start.update(input);
    if (++lead > 120) return null;
  }

  let layer: Node[] = [{ world: start, parent: null, bits: 0, frames: lead }];
  const visited = new Set<string>();
  for (let depth = 0; depth < MAX_DEPTH && layer.length > 0; depth++) {
    const next: Node[] = [];
    for (const node of layer) {
      for (const bits of moves) {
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

/** Plays a route in a fresh room: whether it leaves through the top alive. */
export function routeFinishes(game: GameData, level: number, frames: ArrayLike<number>): boolean {
  const world = levelWorld(game, level);
  const input = new BitsInput();
  for (let i = 0; i < frames.length; i++) {
    input.bits = frames[i];
    world.update(input);
    if (world.deaths > 0) return false;
    if (world.levelIndex() !== level) return world.levelIndex() === level + 1;
  }
  return false;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const outAt = args.indexOf('--out');
  const out = outAt >= 0 ? args.splice(outAt, 2)[1] : undefined;
  const [path, ...asked] = args;
  if (!path) {
    throw new Error('usage: npm run check-course -- <course.json> [level...] [--out <file>]');
  }
  const game = loadCourseGame(path);
  const { course } = game;
  const routesFile = resolve(root, `tests/courses/${course.id}-routes.json`);
  const routesOut = out ? resolve(out) : routesFile;
  const climb = Array.from({ length: course.summitLevel }, (_, i) => i);
  const levels = asked.length > 0 ? asked.map(Number) : climb;

  let file: CourseRoutes = { seed: CHECK_SEED, needsDash: [], routes: {} };
  try {
    file = JSON.parse(readFileSync(routesFile, 'utf8')) as CourseRoutes;
  } catch {
    // No routes yet: this run makes the file.
  }
  const needsDash = new Set(file.needsDash);

  let problems = 0;
  for (const level of levels) {
    if (!climb.includes(level)) throw new Error(`level ${level} is not part of the climb`);
    const started = Date.now();
    const route = solve(game, level, EVERYTHING, 4);
    const clumsy = solve(game, level, EVERYTHING, 8) !== null;
    const withoutDash = solve(game, level, WALK_AND_JUMP, 3) !== null;
    const took = ((Date.now() - started) / 1000).toFixed(1);

    const wrong: string[] = [];
    if (!route || !routeFinishes(game, level, route)) wrong.push('cannot be finished');
    if (!clumsy) wrong.push('needs precise inputs');
    if (needsDash.has(level) && withoutDash) wrong.push('can be finished without a dash');
    if (!needsDash.has(level) && !withoutDash) wrong.push('needs a dash, but is not listed');

    const title = course.levels[level].title ?? `level ${level + 1}`;
    console.log(`${level + 1} (${title}): ${wrong.length ? wrong.join('; ') : 'ok'} (${took}s)`);
    problems += wrong.length;
    if (route) file.routes[String(level)] = encodeRoute(route);
  }

  file.seed = CHECK_SEED;
  // Formatted as `npm run lint` wants it, so a fresh run passes the check.
  const options = await resolveConfig(routesOut);
  writeFileSync(routesOut, await format(JSON.stringify(file), { ...options, parser: 'json' }));
  console.log(`wrote ${routesOut}`);
  if (problems > 0) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
