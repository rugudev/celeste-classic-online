/**
 * What the editor can paint, grouped the way a room is thought about.
 * Our own code (MIT).
 */

import {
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
  tile('spikes, floor', TILE_SPIKE_FLOOR),
  tile('spikes, left wall', TILE_SPIKE_LEFT_WALL),
  tile('spikes, ceiling', TILE_SPIKE_CEILING),
  tile('spikes, right wall', TILE_SPIKE_RIGHT_WALL),
];

/** The springs, the same way: the cart's on the floor, and ours. */
export const SPRINGS: FourWays = [
  tile('spring, floor', Spring.tile),
  tile('spring, left wall', TILE_SPRING_LEFT_WALL),
  tile('spring, ceiling', TILE_SPRING_CEILING),
  tile('spring, right wall', TILE_SPRING_RIGHT_WALL),
];

const waysOf = (brush: Brush): FourWays | undefined =>
  [SPIKES, SPRINGS].find((ways) => ways.includes(brush));

/** The brush turned a quarter clockwise, or the other way; null if it faces only one way. */
export function turned(brush: Brush, back = false): Brush | null {
  const ways = waysOf(brush);
  return ways ? ways[(ways.indexOf(brush) + (back ? 3 : 1)) % 4] : null;
}

/** The brush `PALETTE` lists for this one: itself, or the way it first faces. */
export function listed(brush: Brush): Brush {
  return waysOf(brush)?.[0] ?? brush;
}

export const PALETTE: readonly { readonly name: string; readonly brushes: readonly Brush[] }[] = [
  { name: 'terrain', brushes: [GROUND, tile('crumbling block', FallFloor.tile)] },
  // One button for the spikes, and one for the springs: it shows the way they face.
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
      tile('cloud, moving left', 11),
      tile('cloud, moving right', 12),
      tile('message', Message.tile),
      tile('big chest', BigChest.tile, 2),
      tile('summit flag', Flag.tile),
    ],
  },
];
