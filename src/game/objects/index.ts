/**
 * The tile -> type table, and the one place the cross-referencing classes are
 * registered so the base class can reach them without an import cycle.
 *
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import type { ObjectCtor } from '../object.ts';
import { typeRegistry } from '../type-registry.ts';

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
import { Saw, spawnRails } from '../own/rail.ts';
import { SpringCeiling, SpringLeftWall, SpringRightWall } from '../own/turned-spring.ts';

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
  Saw,
  Smoke,
  Spring,
  SpringCeiling,
  SpringLeftWall,
  SpringRightWall,
};

typeRegistry.platform = Platform;
typeRegistry.fallFloor = FallFloor;
typeRegistry.fakeWall = FakeWall;
typeRegistry.spring = Spring;

/**
 * port of: the `types` table
 *
 * Order matches the cart's `add(types,...)` calls. Each type carries its own
 * tile number as a static, as the cart keeps it on the type table.
 * `load_room` scans every entry per tile without breaking, but no two types
 * share a tile.
 */
export const TYPES: readonly ObjectCtor[] = [
  PlayerSpawn,
  Spring,
  Balloon,
  FallFloor,
  Fruit,
  FlyFruit,
  FakeWall,
  Key,
  Chest,
  Message,
  BigChest,
  Flag,
];

/** Our own types, which only our own courses have. */
export const OWN_TYPES: readonly ObjectCtor[] = [
  SpringLeftWall,
  SpringCeiling,
  SpringRightWall,
  Saw,
];

/** Everything `World` needs to run the real cart, and courses with our own objects. */
export const CART_TYPES = {
  types: [...TYPES, ...OWN_TYPES],
  roomTitleType: RoomTitle,
  platformType: Platform,
  spawnRails,
} as const;
