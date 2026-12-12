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

import { CART_TYPES } from '../game/objects/index.ts';
import type { InputSource, MapData } from '../game/types.ts';
import { World } from '../game/world.ts';

/** Bump when the file format or `roomWorld` changes: old routes go stale. */
export const ROUTES_VERSION = 1;

/** The level whose big chest holds the orb that gives a second dash. */
export const ORB_LEVEL = 21;

/** The seed every replayed room is built with. */
const ROOM_SEED = 0x51de;

/** How many dashes a run has by the time it reaches a level. */
export function maxDjumpFor(level: number): number {
  return level > ORB_LEVEL ? 2 : 1;
}

/** A fresh world in `level`, exactly as a route through it expects. */
export function roomWorld(map: MapData, level: number): World {
  const world = new World(map, { ...CART_TYPES, seed: ROOM_SEED });
  world.maxDjump = maxDjumpFor(level);
  world.loadRoom(level % 8, Math.floor(level / 8));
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
 * Plays a route in a fresh world and says how it ended: the frame it left
 * the room on, or -1 if it died or never left.
 */
export function playRoute(map: MapData, level: number, frames: Uint8Array, slack = 0): number {
  const world = roomWorld(map, level);
  const input = new BitsInput();
  for (let i = 0; i < frames.length + slack; i++) {
    input.bits = i < frames.length ? frames[i] : 0;
    world.update(input);
    if (world.deaths > 0) return -1;
    if (world.levelIndex() !== level) return i;
  }
  return -1;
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
  map: MapData,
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
    let frames = [...route];
    for (const index of [...picked].sort((a, b) => b - a)) {
      const { start, length } = pauses[index];
      if (length > 2 && random() < 0.5) {
        const cut = 1 + Math.floor(random() * (length - 1));
        frames.splice(start, cut);
      } else {
        const wait = 2 + Math.floor(random() * 17);
        frames = [
          ...frames.slice(0, start),
          ...new Array<number>(wait).fill(0),
          ...frames.slice(start),
        ];
      }
    }
    const candidate = Uint8Array.from(frames);
    if (playRoute(map, level, candidate) >= 0) return candidate;
  }
  return route;
}
