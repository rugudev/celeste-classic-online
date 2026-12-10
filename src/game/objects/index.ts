/**
 * The tile -> type table, and the one place the cross-referencing classes are
 * registered so the base class can reach them without an import cycle.
 *
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import { typeRegistry } from '../type-registry.ts';
import type { TypeEntry } from '../world.ts';

import { Balloon } from './balloon.ts';
import { BigChest } from './big-chest.ts';
import { Chest } from './chest.ts';
import { FakeWall } from './fake-wall.ts';
import { FallFloor } from './fall-floor.ts';
import { Flag } from './flag.ts';
import { FlyFruit } from './fly-fruit.ts';
import { Fruit } from './fruit.ts';
import { Key } from './key.ts';
import { LifeUp } from './lifeup.ts';
import { Message } from './message.ts';
import { Orb } from './orb.ts';
import { Platform } from './platform.ts';
import { Player } from './player.ts';
import { PlayerSpawn } from './player-spawn.ts';
import { RoomTitle } from './room-title.ts';
import { Smoke } from './smoke.ts';
import { Spring } from './spring.ts';

export {
  Balloon,
  BigChest,
  Chest,
  FakeWall,
  FallFloor,
  Flag,
  FlyFruit,
  Fruit,
  Key,
  LifeUp,
  Message,
  Orb,
  Platform,
  Player,
  PlayerSpawn,
  RoomTitle,
  Smoke,
  Spring,
};

typeRegistry.platform = Platform;
typeRegistry.fallFloor = FallFloor;
typeRegistry.fakeWall = FakeWall;
typeRegistry.spring = Spring;

/**
 * port of: the `types` table
 *
 * Order matches the cart's `add(types,...)` calls. `load_room` scans every
 * entry per tile without breaking, but no two types share a tile.
 */
export const TYPES: readonly TypeEntry[] = [
  { tile: 1, ctor: PlayerSpawn },
  { tile: 18, ctor: Spring },
  { tile: 22, ctor: Balloon },
  { tile: 23, ctor: FallFloor },
  { tile: 26, ctor: Fruit, ifNotFruit: true },
  { tile: 28, ctor: FlyFruit, ifNotFruit: true },
  { tile: 64, ctor: FakeWall, ifNotFruit: true },
  { tile: 8, ctor: Key, ifNotFruit: true },
  { tile: 20, ctor: Chest, ifNotFruit: true },
  { tile: 86, ctor: Message },
  { tile: 96, ctor: BigChest },
  { tile: 118, ctor: Flag },
];

/** Everything `World` needs to run the real cart. */
export const CART_TYPES = {
  types: TYPES,
  roomTitleType: RoomTitle,
  platformType: Platform,
} as const;
