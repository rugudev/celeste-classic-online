/**
 * Finds a way out of a room by playing it. Our own code (MIT). Used by
 * tools/solve-routes.ts for the cart's rooms and tools/check-course.ts for a
 * course's.
 *
 * It drives the real simulation - nothing about the physics is modelled here -
 * and searches breadth first over short "moves": a set of buttons held for a
 * few frames. Each state is a deep copy of the whole world, so a route that
 * comes out is exactly what a fresh world does with those inputs.
 */

import {
  FLAG_SOLID,
  K_DASH,
  K_DOWN,
  K_JUMP,
  K_LEFT,
  K_RIGHT,
  K_UP,
} from '../src/game/constants.ts';
import { fitsScreen } from '../src/game/course.ts';
import type { Player } from '../src/game/objects/player.ts';
import type { World } from '../src/game/world.ts';
import { BitsInput } from '../src/ui/routes.ts';

const L = 1 << K_LEFT;
const R = 1 << K_RIGHT;
const U = 1 << K_UP;
const D = 1 << K_DOWN;
const J = 1 << K_JUMP;
const X = 1 << K_DASH;

/** Walking and jumping (held, so it presses on the first frame). */
export const WALK_AND_JUMP: readonly number[] = [0, L, R, J, J | L, J | R];
/** Those, and every dash. */
export const ALL_MOVES: readonly number[] = [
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

/** Most states kept per search layer, best first. */
const LAYER_CAP = 4000;
/** The same in a room larger than the screen, where `exitDistance` knows better which are best. */
const LARGE_LAYER_CAP = 500;
/** Ticks to wait for the player to land from the spawn. */
const MAX_LEAD = 120;

/** Fields shared between copies rather than copied: read-only, or stateless. */
const SHARED = new Set([
  'course',
  'flags',
  'audio',
  'types',
  'input',
  'roomTitleType',
  'platformType',
  'rail',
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
function framesOf(node: Node): number[] {
  const moves: Node[] = [];
  for (let n: Node | null = node; n; n = n.parent) moves.push(n);
  const out: number[] = [];
  for (let i = moves.length - 1; i >= 0; i--) {
    for (let f = 0; f < moves[i].frames; f++) out.push(moves[i].bits);
  }
  return out;
}

/** The player's part of a state key: near enough the same place, speed and dashes. */
export function playerKey(p: Player): string {
  return [
    Math.floor(p.x / 2),
    Math.floor(p.y / 2),
    Math.round(p.spd.x * 2),
    Math.round(p.spd.y * 2),
    p.djump,
    p.dashTime > 0 ? 1 : 0,
    p.grace > 0 ? 1 : 0,
  ].join(',');
}

/**
 * How far each spot of a room is from its way out, in tiles walked through
 * open cells: a guide for the search, which knows nothing of jumping. Blocks
 * that break, crumble or move count as open. A cell with no way out is infinitely far.
 */
export function exitDistance(world: World): (x: number, y: number) => number {
  const { width, height } = world.currentLevel;
  const dist = new Array<number>(width * height).fill(Infinity);
  const queue: number[] = [];
  const reach = (x: number, y: number, d: number): void => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = y * width + x;
    if (dist[i] !== Infinity || world.fget(world.tileAt(x, y), FLAG_SOLID)) return;
    dist[i] = d;
    queue.push(i);
  };
  for (let x = 0; x < width; x++) reach(x, 0, 0);
  for (let at = 0; at < queue.length; at++) {
    const i = queue[at];
    const x = i % width;
    const y = Math.floor(i / width);
    for (const [dx, dy] of [
      [0, 1],
      [0, -1],
      [1, 0],
      [-1, 0],
    ]) {
      reach(x + dx, y + dy, dist[i] + 1);
    }
  }
  return (x, y) => {
    const cx = Math.max(0, Math.min(width - 1, Math.floor((x + 4) / 8)));
    const cy = Math.max(0, Math.min(height - 1, Math.floor((y + 4) / 8)));
    return dist[cy * width + cx];
  };
}

export interface SearchOptions {
  readonly moves: readonly number[];
  /** Frames each move is held. */
  readonly moveLength: number;
  /** Give up on the room after this many moves. */
  readonly maxDepth: number;
  /** States with the same key count as one: they differ only in ways that cannot matter. */
  readonly stateKey: (world: World, player: Player) => string;
}

/**
 * Searches the room `start` has just loaded; `start` is advanced until the
 * player lands. Returns per-frame buttons that leave the room alive, or null.
 */
export function searchRoom(start: World, options: SearchOptions): number[] | null {
  const { moves, moveLength, maxDepth, stateKey } = options;
  const level = start.levelIndex();
  const input = new BitsInput();
  let lead = 0;
  // Nothing can be done until the player has landed from the spawn.
  while (!playerOf(start)) {
    start.update(input);
    if (++lead > MAX_LEAD) return null;
  }

  // Keep the highest when there are too many: every exit is at the top. In a
  // room larger than the screen the way there can lead sideways, or down.
  const large = !fitsScreen(start.currentLevel);
  const cap = large ? LARGE_LAYER_CAP : LAYER_CAP;
  const distance = large ? exitDistance(start) : null;
  const rank = ({ world }: Node): number => {
    const p = playerOf(world);
    if (!p) return 0;
    return distance ? distance(p.x, p.y) * 8 + (p.y % 8) : p.y;
  };

  let layer: Node[] = [{ world: start, parent: null, bits: 0, frames: lead }];
  const visited = new Set<string>();

  for (let depth = 0; depth < maxDepth && layer.length > 0; depth++) {
    const next: Node[] = [];
    for (const node of layer) {
      for (const bits of moves) {
        const world = cloneWorld(node.world);
        const step: Node = { world, parent: node, bits, frames: 0 };
        input.bits = bits;
        while (step.frames < moveLength && world.deaths === 0) {
          world.update(input);
          step.frames++;
          if (world.levelIndex() !== level) return framesOf(step);
        }
        if (world.deaths > 0) continue;
        const p = playerOf(world);
        if (!p) continue;
        const key = stateKey(world, p);
        if (visited.has(key)) continue;
        visited.add(key);
        next.push(step);
      }
    }
    if (next.length > cap) {
      next.sort((a, b) => rank(a) - rank(b));
      next.length = cap;
    }
    layer = next;
  }
  return null;
}
