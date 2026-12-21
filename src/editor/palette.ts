/**
 * What the editor can paint, grouped the way a room is thought about.
 * Our own code (MIT).
 */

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

export const PALETTE: readonly { readonly name: string; readonly brushes: readonly Brush[] }[] = [
  { name: 'terrain', brushes: [GROUND, tile('crumbling block', FallFloor.tile)] },
  {
    name: 'hazards',
    brushes: [
      tile('spikes, floor', 17),
      tile('spikes, ceiling', 27),
      tile('spikes, left wall', 43),
      tile('spikes, right wall', 59),
    ],
  },
  {
    name: 'objects',
    brushes: [
      tile('player', PlayerSpawn.tile),
      tile('spring', Spring.tile),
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
