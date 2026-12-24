/**
 * What the editor can paint, grouped the way a room is thought about.
 * Our own code (MIT).
 */

import {
  TILE_PLATFORM_LEFT,
  TILE_PLATFORM_RIGHT,
  TILE_SAW,
  TILE_SPIKE_CEILING,
  TILE_SPIKE_FLOOR,
  TILE_SPIKE_LEFT_WALL,
  TILE_SPIKE_RIGHT_WALL,
  TILE_SPRING_CEILING,
  TILE_SPRING_LEFT_WALL,
  TILE_SPRING_RIGHT_WALL,
} from '../game/constants.ts';
import {
  Balloon,
  BigChest,
  Chest,
  FakeWall,
  FallFloor,
  Flag,
  FlyFruit,
  Fruit,
  Key,
  Message,
  PlayerSpawn,
  Spring,
} from '../game/objects/index.ts';

export type Brush =
  /** Snow ground that picks its own edges. */
  | { readonly kind: 'ground'; readonly name: string }
  | {
      readonly kind: 'tile';
      readonly name: string;
      /** The top-left tile. A 2x2 brush paints `tile`, `+1`, `+16` and `+17`. */
      readonly tile: number;
      readonly size: 1 | 2;
    };

export const GROUND: Brush = { kind: 'ground', name: 'snow (auto edges)' };

const tile = (name: string, n: number, size: 1 | 2 = 1): Brush => ({
  kind: 'tile',
  name,
  tile: n,
  size,
});

type FourWays = readonly [Brush, Brush, Brush, Brush];

/** The spikes, one brush facing four ways, clockwise by where they point. */
export const SPIKES: FourWays = [
  tile('spikes, pointing up', TILE_SPIKE_FLOOR),
  tile('spikes, pointing right', TILE_SPIKE_LEFT_WALL),
  tile('spikes, pointing down', TILE_SPIKE_CEILING),
  tile('spikes, pointing left', TILE_SPIKE_RIGHT_WALL),
];

/** The springs, the same way: the cart's on the floor, and ours. */
export const SPRINGS: FourWays = [
  tile('spring, throwing up', Spring.tile),
  tile('spring, throwing right', TILE_SPRING_LEFT_WALL),
  tile('spring, throwing down', TILE_SPRING_CEILING),
  tile('spring, throwing left', TILE_SPRING_RIGHT_WALL),
];

/** The clouds: one brush too, but it has a direction to move in, not a way to face. */
export const CLOUDS: readonly [Brush, Brush] = [
  tile('cloud, moving left', TILE_PLATFORM_LEFT),
  tile('cloud, moving right', TILE_PLATFORM_RIGHT),
];

const waysOf = (brush: Brush): readonly Brush[] | undefined =>
  [SPIKES, SPRINGS, CLOUDS].find((ways) => ways.includes(brush));

/** The brush turned a quarter clockwise, or the other way, or a cloud sent back; null if it has only one way. */
export function turned(brush: Brush, back = false): Brush | null {
  const ways = waysOf(brush);
  return ways ? ways[(ways.indexOf(brush) + (back ? ways.length - 1 : 1)) % ways.length] : null;
}

/** Which way a brush faces, in quarters clockwise from up; null if it does not turn. */
export function facing(brush: Brush): number | null {
  return [SPIKES, SPRINGS].find((ways) => ways.includes(brush))?.indexOf(brush) ?? null;
}

/** Which way a cloud's brush sends it; null for any other. */
export function heading(brush: Brush): 'left' | 'right' | null {
  const at = CLOUDS.indexOf(brush);
  return at < 0 ? null : at === 0 ? 'left' : 'right';
}

/** The brush that paints the same object as `brush`, facing as `tile` does; null if `tile` is another. */
export function facingAs(brush: Brush, tile: number): Brush | null {
  return waysOf(brush)?.find((way) => way.kind === 'tile' && way.tile === tile) ?? null;
}

/** The brush `PALETTE` lists for this one: itself, or the way it first faces. */
export function listed(brush: Brush): Brush {
  return waysOf(brush)?.[0] ?? brush;
}

export const PALETTE: readonly { readonly name: string; readonly brushes: readonly Brush[] }[] = [
  { name: 'terrain', brushes: [GROUND, tile('crumbling block', FallFloor.tile)] },
  // One button each for the spikes, the springs and the clouds: it shows which way they go.
  { name: 'hazards', brushes: [SPIKES[0], tile('saw', TILE_SAW)] },
  {
    name: 'objects',
    brushes: [
      tile('player', PlayerSpawn.tile),
      SPRINGS[0],
      tile('balloon', Balloon.tile),
      tile('strawberry', Fruit.tile),
      tile('flying strawberry', FlyFruit.tile),
      tile('key', Key.tile),
      tile('chest (opens with the key)', Chest.tile),
      tile('breakable wall', FakeWall.tile, 2),
      CLOUDS[0],
      tile('message', Message.tile),
      tile('big chest', BigChest.tile, 2),
      tile('summit flag', Flag.tile),
    ],
  },
];
