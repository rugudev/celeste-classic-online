import { describe, it, expect } from 'vitest';
import { K_DOWN, K_JUMP } from '../src/game/constants.ts';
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
  LifeUp,
  Message,
  Platform,
  Player,
  PlayerSpawn,
  Smoke,
  Spring,
  TYPES,
} from '../src/game/objects/index.ts';
import type { ObjectCtor } from '../src/game/object.ts';
import { World } from '../src/game/world.ts';
import { flatRoomMap, TestInput } from './helpers/cart.ts';

/** A world with a floor at y=96, plus a player resting on it at x=40. */
function flatWorld(): { w: World; input: TestInput } {
  const w = new World(flatRoomMap(12));
  w.loadRoom(0, 0);
  return { w, input: new TestInput() };
}

function settle(w: World, input: TestInput, frames = 20): void {
  for (let i = 0; i < frames; i++) w.update(input);
}

describe('type tile numbers', () => {
  /** The cart's tile -> type table. */
  const EXPECTED: ReadonlyArray<readonly [ObjectCtor, number]> = [
    [PlayerSpawn, 1],
    [Key, 8],
    [Spring, 18],
    [Chest, 20],
    [Balloon, 22],
    [FallFloor, 23],
    [Fruit, 26],
    [FlyFruit, 28],
    [FakeWall, 64],
    [Message, 86],
    [BigChest, 96],
    [Flag, 118],
  ];

  it.each(EXPECTED)('%o carries its cart tile number', (ctor, tile) => {
    expect(ctor.tile).toBe(tile);
  });

  it('gates exactly the five fruit-dependent types', () => {
    const gated = TYPES.filter((t) => t.ifNotFruit);
    expect(new Set(gated)).toEqual(new Set([Fruit, FlyFruit, FakeWall, Key, Chest]));
  });

  it('leaves code-spawned types with no tile', () => {
    for (const ctor of [Smoke, LifeUp, Platform, Player]) {
      expect(ctor.tile).toBe(0);
    }
  });

  /**
   * init_object seeds spr from the type's tile. Several types depend on this
   * beyond being drawn - spring and balloon branch on their own sprite
   * number - so a missing seed silently disables them.
   */
  it('seeds spr from the tile when spawned', () => {
    const { w } = flatWorld();
    for (const [ctor, tile] of EXPECTED) {
      if (ctor === PlayerSpawn) continue; // its init overwrites spr with 3
      const obj = w.initObject(ctor, 40, 40);
      expect(obj, `${ctor.name} should spawn`).not.toBeNull();
      expect(obj?.spr, `${ctor.name}.spr`).toBe(tile);
    }
  });

  it('seeds a code-spawned fruit too, as a chest produces', () => {
    const { w } = flatWorld();
    const fruit = w.initObject(Fruit, 40, 40);
    expect(fruit?.spr).toBe(26);
  });
});

describe('spring', () => {
  it('launches the player much higher than a jump, and refills the dash', () => {
    const { w, input } = flatWorld();
    const spring = w.initObject(Spring, 40, 88) as Spring;
    const p = w.initObject(Player, 40, 70) as Player;
    p.djump = 0;

    let highest = p.y;
    let compressed = false;
    for (let i = 0; i < 40; i++) {
      w.update(input);
      highest = Math.min(highest, p.y);
      // The spring shows its compressed sprite for 10 frames, then resets,
      // so catch it during the bounce rather than at the end.
      if (spring.spr === 19) compressed = true;
    }

    expect(compressed).toBe(true);
    expect(spring.spr).toBe(18); // and back to rest afterwards
    expect(p.djump).toBe(w.maxDjump);
    // A normal jump from the floor reaches y=69; a spring must beat that.
    expect(highest).toBeLessThan(60);
  });

  it('does nothing to a player moving upward through it', () => {
    const { w, input } = flatWorld();
    const spring = w.initObject(Spring, 40, 88) as Spring;
    const p = w.initObject(Player, 40, 88) as Player;
    p.spd.y = -2;
    w.update(input);
    expect(spring.spr).toBe(18); // still uncompressed
  });
});

describe('balloon', () => {
  it('refills the dash and vanishes, then comes back', () => {
    const { w, input } = flatWorld();
    const balloon = w.initObject(Balloon, 40, 84) as Balloon;
    const p = w.initObject(Player, 40, 88) as Player;
    p.djump = 0;

    w.update(input);
    expect(p.djump).toBe(w.maxDjump);
    expect(balloon.spr).toBe(0); // popped
    expect(balloon.timer).toBe(60);

    for (let i = 0; i < 62; i++) w.update(input);
    expect(balloon.spr).toBe(22); // regrown
  });

  it('does not pop for a player who still has their dash', () => {
    const { w, input } = flatWorld();
    const balloon = w.initObject(Balloon, 40, 84) as Balloon;
    const p = w.initObject(Player, 40, 88) as Player;
    p.djump = w.maxDjump;
    w.update(input);
    expect(balloon.spr).toBe(22);
  });
});

describe('fruit', () => {
  it('is collected, banks the level, refills the dash and leaves a lifeup', () => {
    const { w, input } = flatWorld();
    const fruit = w.initObject(Fruit, 40, 88) as Fruit;
    const p = w.initObject(Player, 40, 88) as Player;
    p.djump = 0;

    w.update(input);

    expect(w.objects).not.toContain(fruit);
    expect(fruit.destroyed).toBe(true);
    expect(p.djump).toBe(w.maxDjump);
    expect(w.gotFruit[1 + w.levelIndex()]).toBe(true);
    expect(w.objects.some((o) => o.constructor === LifeUp)).toBe(true);
  });

  it('does not respawn in a room whose fruit is already banked', () => {
    const { w } = flatWorld();
    w.gotFruit[1 + w.levelIndex()] = true;
    expect(w.initObject(Fruit, 40, 40)).toBeNull();
  });
});

describe('fall_floor', () => {
  it('crumbles when stood on, then comes back', () => {
    const { w, input } = flatWorld();
    const floor = w.initObject(FallFloor, 40, 88) as FallFloor;
    w.initObject(Player, 40, 80);

    settle(w, input, 2);
    expect(floor.state).toBe(1); // shaking

    for (let i = 0; i < 16; i++) w.update(input);
    expect(floor.state).toBe(2); // gone
    expect(floor.collideable).toBe(false);
  });

  it('is solid to the player while idle', () => {
    const { w } = flatWorld();
    w.initObject(FallFloor, 40, 60);
    const p = w.initObject(Player, 40, 52) as Player;
    expect(p.isSolid(0, 1)).toBe(true);
  });
});

describe('key and chest', () => {
  it('collecting the key makes the chest open into a fruit', () => {
    const { w, input } = flatWorld();
    w.initObject(Chest, 60, 88);
    w.initObject(Key, 40, 88);
    const p = w.initObject(Player, 40, 88) as Player;
    p.djump = 1;

    w.update(input);
    expect(w.hasKey).toBe(true);

    for (let i = 0; i < 25; i++) w.update(input);
    expect(w.objects.some((o) => o.constructor === Chest)).toBe(false);
    expect(w.objects.some((o) => o.constructor === Fruit)).toBe(true);
  });
});

describe('player_spawn', () => {
  it('flies in, lands on its tile and hands over to a player', () => {
    const { w, input } = flatWorld();
    const spawn = w.initObject(PlayerSpawn, 40, 88) as PlayerSpawn;
    expect(spawn.spr).toBe(3);
    expect(spawn.y).toBe(128);

    let handedOver = false;
    for (let i = 0; i < 120 && !handedOver; i++) {
      w.update(input);
      handedOver = w.objects.some((o) => o.constructor === Player);
    }
    expect(handedOver).toBe(true);
    const p = w.objects.find((o) => o.isPlayer);
    expect(p?.y).toBe(88);
  });
});

describe('the player ducks and looks up', () => {
  it('uses the crouch and look-up sprites', () => {
    const { w, input } = flatWorld();
    const p = w.initObject(Player, 40, 88) as Player;
    settle(w, input);

    input.set(K_DOWN);
    w.update(input);
    expect(p.spr).toBe(6);

    input.clear();
    input.set(K_JUMP);
    w.update(input);
    expect(p.spr).not.toBe(6);
  });
});
