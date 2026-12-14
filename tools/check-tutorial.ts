/**
 * Checks the tutorial's rooms by playing them, and records a route through
 * each for tests/tutorial.test.ts to replay.
 *
 *   npm run tutorial          every room
 *   npm run tutorial -- 3 7   just these rooms (the others keep their routes)
 *
 * Our own code (MIT). Like tools/solve-routes.ts, it searches the real
 * simulation breadth first over short moves, so nothing about the physics is
 * modelled here. For each room it asks three things:
 *
 *   - can it be finished at all? Its route is saved.
 *   - can it be finished with clumsy, eight-frame inputs? A room that only
 *     gives way to precise play is too hard for a lesson.
 *   - can it be finished without dashing? It must not, if the room is there
 *     to teach the dash, and must, if it comes before the dash is taught.
 *
 * Any answer that is not what the room wants is reported, and the exit code
 * says so. Each room takes from a few seconds to a couple of minutes.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { K_DASH, K_DOWN, K_JUMP, K_LEFT, K_RIGHT, K_UP } from '../src/game/constants.ts';
import type { Player } from '../src/game/objects/player.ts';
import type { MapData } from '../src/game/types.ts';
import { World } from '../src/game/world.ts';
import { buildTutorialMap, LESSONS, TUTORIAL_TYPES } from '../src/tutorial/index.ts';
import { BitsInput, encodeRoute, type EncodedRoute } from '../src/ui/routes.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const routesOut = resolve(root, 'tests/tutorial-routes.json');

/** The first lesson that teaches the dash: every room before it must do without. */
const FIRST_DASH_LESSON = LESSONS.findIndex((l) => l.needsDash);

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
export const TUTORIAL_SEED = 0x7e5;

function loadMap(): MapData {
  const flags = JSON.parse(
    readFileSync(resolve(root, 'public/assets/flags.json'), 'utf8'),
  ) as number[];
  return buildTutorialMap(Uint8Array.from(flags));
}

function lessonWorld(map: MapData, level: number): World {
  const world = new World(map, { ...TUTORIAL_TYPES, seed: TUTORIAL_SEED });
  world.loadRoom(level % 8, Math.floor(level / 8));
  return world;
}

/** Fields shared between copies rather than copied: read-only, or stateless. */
const SHARED = new Set(['map', 'audio', 'types', 'input', 'roomTitleType', 'platformType']);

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
  map: MapData,
  level: number,
  moves: readonly number[],
  moveLength: number,
): number[] | null {
  const start = lessonWorld(map, level);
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
export function routeFinishes(map: MapData, level: number, frames: ArrayLike<number>): boolean {
  const world = lessonWorld(map, level);
  const input = new BitsInput();
  for (let i = 0; i < frames.length; i++) {
    input.bits = frames[i];
    world.update(input);
    if (world.deaths > 0) return false;
    if (world.levelIndex() !== level) return world.levelIndex() === level + 1;
  }
  return false;
}

function main(): void {
  const map = loadMap();
  const asked = process.argv.slice(2).map(Number);
  const levels = asked.length > 0 ? asked : LESSONS.map((_, i) => i);

  let routes: Record<string, EncodedRoute> = {};
  try {
    routes = (JSON.parse(readFileSync(routesOut, 'utf8')) as { routes: typeof routes }).routes;
  } catch {
    // No routes yet: this run makes the file.
  }

  let problems = 0;
  for (const level of levels) {
    const lesson = LESSONS[level];
    if (!lesson) throw new Error(`there is no lesson ${level}`);
    const started = Date.now();
    const route = solve(map, level, EVERYTHING, 4);
    const clumsy = solve(map, level, EVERYTHING, 8) !== null;
    const withoutDash = solve(map, level, WALK_AND_JUMP, 3) !== null;
    const took = ((Date.now() - started) / 1000).toFixed(1);

    const wrong: string[] = [];
    if (!route || !routeFinishes(map, level, route)) wrong.push('cannot be finished');
    if (!clumsy) wrong.push('needs precise inputs');
    if (lesson.needsDash && withoutDash) wrong.push('can be finished without a dash');
    if (level < FIRST_DASH_LESSON && !withoutDash) wrong.push('needs a dash before it is taught');
    if (!lesson.needsDash && level >= FIRST_DASH_LESSON && !withoutDash) {
      wrong.push('needs a dash, but does not say so');
    }

    console.log(
      `lesson ${level + 1} (${lesson.name}): ${wrong.length ? wrong.join('; ') : 'ok'} (${took}s)`,
    );
    problems += wrong.length;
    if (route) routes[String(level)] = encodeRoute(route);
  }

  writeFileSync(routesOut, `${JSON.stringify({ seed: TUTORIAL_SEED, routes })}\n`);
  console.log(`wrote ${routesOut}`);
  if (problems > 0) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
