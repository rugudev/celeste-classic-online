/**
 * Checks a course's rooms by playing them, and records a route through each
 * for the tests to replay.
 *
 *   npm run check-course -- public/courses/tutorial.json          every room
 *   npm run check-course -- public/courses/tutorial.json 3 7      just these
 *   ... --out <file>    write the routes there instead, to check rooms in
 *                       parallel and merge the files after
 *
 * Our own code (MIT). It searches the real simulation: see tools/search.ts. For each room before the summit it asks three things:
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
import { parseCourse } from '../src/game/course-file.ts';
import { TILE_SAW } from '../src/game/constants.ts';
import { SCREEN_TILES } from '../src/game/course.ts';
import { CART_TYPES } from '../src/game/objects/index.ts';
import { isSpikes, railCycle } from '../src/game/own/rail.ts';
import type { Player } from '../src/game/objects/player.ts';
import type { GameData } from '../src/game/types.ts';
import { World } from '../src/game/world.ts';
import { BitsInput, encodeRoute, type EncodedRoute } from '../src/ui/routes.ts';
import { loadCartMap } from './cart-assets.ts';
import { ALL_MOVES, playerKey, searchRoom, WALK_AND_JUMP } from './search.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** What tests/courses/<id>-routes.json holds. */
export interface CourseRoutes {
  seed: number;
  /** The rooms meant to be impossible without a dash. */
  needsDash: number[];
  routes: Record<string, EncodedRoute>;
}

/** Give up on a room of one screen after this many moves; a larger one gets more, by its size. */
const MAX_DEPTH = 200;

/** The seed every checked room is built with, so a route replays exactly. */
export const CHECK_SEED = 0x7e5;

/** A course file, played with the cart's sprite flags. */
export function loadCourseGame(path: string): GameData {
  const course = parseCourse(JSON.parse(readFileSync(path, 'utf8')));
  return { course, flags: loadCartMap().flags };
}

function levelWorld(game: GameData, level: number): World {
  const world = new World(game, { ...CART_TYPES, seed: CHECK_SEED });
  world.loadLevel(level);
  return world;
}

/**
 * Unlike the mountain's search, which things in the room are gone or going is
 * part of the state: a crumbling block that has started to shake, or a balloon
 * that has been used, is not the same room as before. Nor is one whose saws are
 * somewhere else.
 */
function stateKey(world: World, p: Player): string {
  const things = world.objects
    .filter((o) => o.isHiddenFromRoom || (o as { state?: number }).state)
    .map((o) => `${o.x},${o.y},${(o as { state?: number }).state ?? ''}`)
    .join(';');
  // Where each rail is in its cycle, to a quarter of a second.
  const rails = (world.currentLevel.rails ?? []).map((rail) =>
    Math.floor((world.railTicks % railCycle(rail)) / 8),
  );
  return `${playerKey(p)},${things},${rails.join()}`;
}

/** Searches one room. Returns per-frame buttons that leave it alive, or null. */
function solve(
  game: GameData,
  level: number,
  moves: readonly number[],
  moveLength: number,
): number[] | null {
  const { width, height } = game.course.levels[level];
  const maxDepth = Math.ceil((MAX_DEPTH * (width * height)) / (SCREEN_TILES * SCREEN_TILES));
  return searchRoom(levelWorld(game, level), { moves, moveLength, maxDepth, stateKey });
}

/**
 * Whether a room can be finished without a dash. Rails with nothing but saws and spikes only
 * make that harder, so a room that needs one without them is not searched with
 * them: every moment of theirs is another state, and with no way out the search
 * goes through them all.
 */
function solvesWithoutDash(game: GameData, level: number): boolean {
  const { course } = game;
  const { rails, ...room } = course.levels[level];
  if (
    rails &&
    rails.every(({ cells }) => cells.every(([, , t]) => t === TILE_SAW || isSpikes(t)))
  ) {
    const levels = course.levels.map((l, i) => (i === level ? room : l));
    const bare = { ...game, course: { ...course, levels } };
    if (solve(bare, level, WALK_AND_JUMP, 3) === null) return false;
  }
  return solve(game, level, WALK_AND_JUMP, 3) !== null;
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
    const route = solve(game, level, ALL_MOVES, 4);
    const clumsy = solve(game, level, ALL_MOVES, 8) !== null;
    const withoutDash = solvesWithoutDash(game, level);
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
