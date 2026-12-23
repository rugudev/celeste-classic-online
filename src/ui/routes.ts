/**
 * Recorded routes through the cart's rooms, for the title screen to play
 * back. Our own code (MIT). The routes live in `public/assets`: people's
 * play in `routes.json` (recorded with `?record=`, see `recorder.ts`), and
 * the search's in `routes-searched.json` (from `tools/solve-routes.ts`).
 *
 * Replays only work if a room starts the same way every time, so every
 * room is played in a brand-new world built by `roomWorld`: the same seed,
 * the same clouds and snow, the same balloon bob. The search that found a
 * route used this exact function, so the route plays back frame for frame.
 */

import type { Course } from '../game/course.ts';
import { BigChest } from '../game/objects/big-chest.ts';
import { CART_TYPES } from '../game/objects/index.ts';
import type { GameData, InputSource } from '../game/types.ts';
import { World } from '../game/world.ts';

/** Bump when the file format or `roomWorld` changes: old routes go stale. */
export const ROUTES_VERSION = 1;

/** The seed every replayed room is built with. */
export const ROOM_SEED = 0x51de;

/** Where each course's orb is, found once: the first level with a big chest, or -1. */
const orbLevels = new WeakMap<Course, number>();

/**
 * How many dashes a climb of `course` has on reaching `level`: two once it
 * is past the room whose big chest holds the orb (level 21 in the cart).
 * Other courses can put their chest anywhere, or have none.
 */
export function startingDjump(course: Course, level: number): number {
  let orb = orbLevels.get(course);
  if (orb === undefined) {
    orb = course.levels.findIndex((l) => l.tiles.includes(BigChest.tile));
    orbLevels.set(course, orb);
  }
  return orb >= 0 && level > orb ? 2 : 1;
}

/** A fresh world in `level`, exactly as a route through it expects. */
export function roomWorld(game: GameData, level: number): World {
  const world = new World(game, { ...CART_TYPES, seed: ROOM_SEED });
  world.maxDjump = startingDjump(game.course, level);
  world.loadLevel(level);
  return world;
}

/** Holds a button bitmask: bit `n` is the cart's button `n`. */
export class BitsInput implements InputSource {
  bits = 0;
  btn(button: number): boolean {
    return ((this.bits >> button) & 1) === 1;
  }
}

/** One route as stored: [buttons, frames] runs. */
export type EncodedRoute = readonly (readonly [number, number])[];

export interface RouteFile {
  version: number;
  /** Level index (as a string, being JSON) to its routes, fastest first. */
  levels: Readonly<Record<string, readonly EncodedRoute[]>>;
}

/** Run-length encodes per-frame button masks. */
export function encodeRoute(frames: readonly number[]): EncodedRoute {
  const runs: [number, number][] = [];
  for (const bits of frames) {
    const last = runs[runs.length - 1];
    if (last && last[0] === bits) last[1]++;
    else runs.push([bits, 1]);
  }
  return runs;
}

/** Back to one button mask per frame. */
export function decodeRoute(route: EncodedRoute): Uint8Array {
  let length = 0;
  for (const [, n] of route) length += n;
  const out = new Uint8Array(length);
  let i = 0;
  for (const [bits, n] of route) {
    out.fill(bits, i, i + n);
    i += n;
  }
  return out;
}

/** The longest route a course file may carry: five minutes in one room. */
export const MAX_ROUTE_FRAMES = 5 * 60 * 30;
/** How many routes a course file may carry for one room. */
export const MAX_ROUTES_PER_ROOM = 8;

/** One stored route, if `value` is one: [buttons, frames] runs, not too long. */
export function parseEncodedRoute(value: unknown): EncodedRoute | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const runs: [number, number][] = [];
  let total = 0;
  for (const run of value as unknown[]) {
    if (!Array.isArray(run) || run.length !== 2) return null;
    const [bits, n] = run as unknown[];
    if (!Number.isInteger(bits) || !Number.isInteger(n)) return null;
    const b = bits as number;
    const f = n as number;
    if (b < 0 || b > 63 || f < 1) return null;
    total += f;
    if (total > MAX_ROUTE_FRAMES) return null;
    runs.push([b, f]);
  }
  return runs;
}

/** One room's stored routes, as many as a file may carry. Drops what it cannot read. */
export function parseRouteList(value: unknown): EncodedRoute[] {
  if (!Array.isArray(value)) return [];
  return (value as unknown[])
    .slice(0, MAX_ROUTES_PER_ROOM)
    .map(parseEncodedRoute)
    .filter((r): r is EncodedRoute => r !== null);
}

/**
 * The `routes` of a course file: level (as a string) to a few routes through
 * it. Lenient, as routes are optional: anything unreadable is dropped, not an
 * error. `levels` is how many the course has.
 */
export function parseCourseRoutes(file: unknown, levels: number): Map<number, EncodedRoute[]> {
  const out = new Map<number, EncodedRoute[]>();
  if (typeof file !== 'object' || file === null) return out;
  const { routes } = file as { routes?: unknown };
  if (typeof routes !== 'object' || routes === null || Array.isArray(routes)) return out;
  for (const [key, value] of Object.entries(routes)) {
    const level = Number(key);
    if (!/^\d+$/.test(key) || level >= levels) continue;
    const list = parseRouteList(value);
    if (list.length > 0) out.set(level, list);
  }
  return out;
}

/** The other way: levels in order, for writing into a course file. */
export function courseRoutesJson(
  routes: ReadonlyMap<number, readonly EncodedRoute[]>,
): Record<string, EncodedRoute[]> {
  const out: Record<string, EncodedRoute[]> = {};
  for (const level of [...routes.keys()].sort((a, b) => a - b)) {
    const list = routes.get(level) ?? [];
    if (list.length > 0) out[String(level)] = [...list];
  }
  return out;
}

/**
 * The routes that still get out of their rooms, decoded. A route is kept
 * only if replaying it leaves the room, so a course's routes are proof that
 * those rooms can be finished; one that a room edit broke is left out.
 */
export function finishingRoutes(
  game: GameData,
  routes: ReadonlyMap<number, readonly EncodedRoute[]>,
): RouteBook {
  const book = new Map<number, Uint8Array[]>();
  for (const [level, list] of routes) {
    if (level >= game.course.summitLevel) continue;
    const kept = list
      .map(decodeRoute)
      .filter((frames) => routeEnd(game, level, frames).kind === 'exited');
    if (kept.length > 0) book.set(level, kept);
  }
  return book;
}

/** Routes by level, decoded. Levels with no route are simply absent. */
export type RouteBook = ReadonlyMap<number, readonly Uint8Array[]>;

export function parseRoutes(file: unknown): RouteBook {
  const book = new Map<number, Uint8Array[]>();
  if (typeof file !== 'object' || file === null) return book;
  const { version, levels } = file as Partial<RouteFile>;
  if (version !== ROUTES_VERSION || typeof levels !== 'object' || levels === null) return book;
  for (const [key, routes] of Object.entries(levels)) {
    const level = Number(key);
    if (!Number.isInteger(level) || !Array.isArray(routes) || routes.length === 0) continue;
    book.set(level, routes.map(decodeRoute));
  }
  return book;
}

/**
 * How a route ended when it was replayed. Dying and never getting out are
 * told apart on purpose: a racer who dies restarts the room straight away and
 * looks like a person failing, while one who is merely stuck stands around
 * until the stuck timeout, which looks like a bug.
 */
export type RouteEnd =
  | { readonly kind: 'exited'; readonly frame: number }
  | { readonly kind: 'died' }
  | { readonly kind: 'stranded' };

/** Plays a route in a fresh world and says how it ended. */
export function routeEnd(game: GameData, level: number, frames: Uint8Array, slack = 0): RouteEnd {
  const world = roomWorld(game, level);
  const input = new BitsInput();
  for (let i = 0; i < frames.length + slack; i++) {
    input.bits = i < frames.length ? frames[i] : 0;
    world.update(input);
    if (world.deaths > 0) return { kind: 'died' };
    if (world.levelIndex() !== level) return { kind: 'exited', frame: i };
  }
  return { kind: 'stranded' };
}

/**
 * Plays a route in a fresh world and says how it ended: the frame it left
 * the room on, or -1 if it died or never left.
 */
export function playRoute(game: GameData, level: number, frames: Uint8Array, slack = 0): number {
  const end = routeEnd(game, level, frames, slack);
  return end.kind === 'exited' ? end.frame : -1;
}

/**
 * Fetches the routes. They are decoration, so a missing or stale file is not
 * an error: the title screen just goes without its race.
 */
export async function loadRoutes(url: string): Promise<RouteBook> {
  try {
    const res = await fetch(url);
    if (!res.ok) return new Map();
    return parseRoutes(await res.json());
  } catch {
    return new Map();
  }
}

/**
 * Room by room, `preferred` where it has a room and `fallback` where it does
 * not. The race runs on recorded play, and falls back to the search's
 * routes only for rooms nobody has recorded yet.
 */
export function preferRoutes(preferred: RouteBook, fallback: RouteBook): RouteBook {
  const book = new Map(fallback);
  for (const [level, routes] of preferred) book.set(level, routes);
  return book;
}

/**
 * Someone else's take on a recorded run: the same inputs, retimed at the
 * moments nobody was pressing anything. One or two of those pauses are
 * stretched (a hesitation) or cut short (a quicker start), which is all it
 * takes for racers on one route to finish at different times.
 *
 * Nothing is invented, so it still looks like a person playing. And since
 * waiting a few frames can put a moving platform or a balloon somewhere
 * else, every variation is replayed before it is used; if none of a few
 * tries makes it out of the room, the original is returned.
 */
export function varyRoute(
  game: GameData,
  level: number,
  route: Uint8Array,
  random: () => number,
  tries = 6,
): Uint8Array {
  // The pauses: runs of frames with nothing pressed.
  const pauses: { start: number; length: number }[] = [];
  for (let i = 0; i < route.length; i++) {
    if (route[i] !== 0) continue;
    const start = i;
    while (i + 1 < route.length && route[i + 1] === 0) i++;
    pauses.push({ start, length: i - start + 1 });
  }
  if (pauses.length === 0) return route;

  for (let attempt = 0; attempt < tries; attempt++) {
    // One or two pauses, edited from the last so earlier offsets hold.
    const picked = new Set<number>();
    const edits = 1 + Math.floor(random() * 2);
    for (let e = 0; e < edits; e++) picked.add(Math.floor(random() * pauses.length));
    const frames = [...route];
    for (const index of [...picked].sort((a, b) => b - a)) {
      const { start, length } = pauses[index];
      if (length > 2 && random() < 0.5) {
        const cut = 1 + Math.floor(random() * (length - 1));
        frames.splice(start, cut);
      } else {
        const wait = 2 + Math.floor(random() * 17);
        frames.splice(start, 0, ...new Array<number>(wait).fill(0));
      }
    }
    const candidate = Uint8Array.from(frames);
    if (playRoute(game, level, candidate) >= 0) return candidate;
  }
  return route;
}

/**
 * The longest pause a replayed run is allowed to keep, in frames. Someone
 * recording a hard room stands on the start tile and thinks first - room 18
 * opens with 238 such frames, near eight seconds of a climber doing nothing -
 * and pauses mid-room cost another second or two. On the title screen those
 * read as a racer who has frozen.
 */
export const PAUSE_CAP = 20;

/**
 * Shortens the long pauses in a recording so a replayed climber keeps moving.
 *
 * Cutting a pause moves the rest of the run earlier against the room's clock,
 * so the clouds and balloons are somewhere else by the time it gets there -
 * and some pauses are load-bearing, spent waiting for exactly that. So every
 * candidate is replayed before it is used, the same way `varyRoute` checks its
 * retimings, and the cap is loosened until one gets out of the room. The
 * recording is returned untouched if none does. The file on disk is never
 * changed; this is presentation only.
 */
export function trimPauses(
  game: GameData,
  level: number,
  route: Uint8Array,
  cap = PAUSE_CAP,
  tries = 6,
): Uint8Array {
  // The pauses, longest first, so the worst offender is cut even if a later
  // attempt has to give the others their frames back.
  for (let t = 0, limit = cap; t < tries; t++, limit *= 2) {
    const frames: number[] = [];
    let changed = false;
    for (let i = 0; i < route.length; i++) {
      if (route[i] !== 0) {
        frames.push(route[i]);
        continue;
      }
      let run = 0;
      while (i + run < route.length && route[i + run] === 0) run++;
      const keep = Math.min(run, limit);
      for (let k = 0; k < keep; k++) frames.push(0);
      if (keep < run) changed = true;
      i += run - 1;
    }
    if (!changed) return route;
    const candidate = Uint8Array.from(frames);
    if (playRoute(game, level, candidate) >= 0) return candidate;
  }
  return route;
}
