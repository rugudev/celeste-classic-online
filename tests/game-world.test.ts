import { describe, it, expect } from 'vitest';
import { Gfx } from '../src/engine/gfx.ts';
import { Rng } from '../src/engine/p8math.ts';
import { K_DASH, K_JUMP, SUMMIT_LEVEL, TITLE_LEVEL } from '../src/game/constants.ts';
import {
  Balloon,
  CART_TYPES,
  FakeWall,
  FallFloor,
  Fruit,
  Platform,
  Spring,
  PlayerSpawn,
  RoomTitle,
} from '../src/game/objects/index.ts';
import { World } from '../src/game/world.ts';
import type { MapData } from '../src/game/types.ts';
import { digest, loadCartMap, TestInput } from './helpers/cart.ts';

const cartMap: MapData = loadCartMap();

function newWorld(seed = 1): World {
  return new World(cartMap, { ...CART_TYPES, seed });
}

/** Starts the game and runs past the title flash into level 0. */
function startGame(w: World, input: TestInput): void {
  input.set(K_JUMP);
  for (let i = 0; i < 90; i++) w.update(input);
  input.clear();
}

describe('boot', () => {
  it('starts on the cart title screen, which has no objects', () => {
    const w = newWorld();
    expect(w.levelIndex()).toBe(TITLE_LEVEL);
    expect(w.isTitle()).toBe(true);
    expect(w.objects).toHaveLength(0);
  });

  it('enters level 0 after the start flash', () => {
    const w = newWorld();
    const input = new TestInput();
    startGame(w, input);
    expect(w.levelIndex()).toBe(0);
    expect(w.startGame).toBe(false);
  });

  it('builds 17 clouds and 25 particles up front', () => {
    const w = newWorld();
    expect(w.clouds).toHaveLength(17);
    expect(w.particles).toHaveLength(25);
  });
});

describe('load_room', () => {
  it('spawns from tiles in column-major order, then the room title', () => {
    const w = newWorld();
    w.loadRoom(0, 0);
    // Level 0 holds a fake wall at tile (1,4) and the spawn at (1,12), so a
    // column-major scan must produce them in that order.
    expect(w.objects.map((o) => o.constructor)).toEqual([FakeWall, PlayerSpawn, RoomTitle]);
  });

  it('does not spawn a room title on the title screen', () => {
    const w = newWorld();
    w.loadRoom(7, 3);
    expect(w.objects.some((o) => o.constructor === RoomTitle)).toBe(false);
  });

  it('clears the previous room first', () => {
    const w = newWorld();
    w.loadRoom(0, 0);
    const before = w.objects.length;
    w.loadRoom(0, 0);
    expect(w.objects).toHaveLength(before);
  });

  it('resets the per-room flags', () => {
    const w = newWorld();
    w.hasDashed = true;
    w.hasKey = true;
    w.loadRoom(0, 0);
    expect(w.hasDashed).toBe(false);
    expect(w.hasKey).toBe(false);
  });

  it('skips fruit that has already been collected', () => {
    const w = newWorld();
    // Level 2 holds a fruit at tile (1,6).
    w.loadRoom(2, 0);
    const withFruit = w.objects.length;
    w.gotFruit[1 + 2] = true;
    w.loadRoom(2, 0);
    expect(w.objects.length).toBe(withFruit - 1);
  });
});

describe('next_room', () => {
  it('advances along the row and wraps to the next row', () => {
    const w = newWorld();
    w.loadRoom(6, 0);
    w.nextRoom();
    expect([w.room.x, w.room.y]).toEqual([7, 0]);
    w.nextRoom();
    expect([w.room.x, w.room.y]).toEqual([0, 1]);
  });
});

describe('every room runs without throwing', () => {
  it('loads all 32 rooms and simulates each for 300 frames', () => {
    const rng = new Rng(99);
    const input = new TestInput();
    for (let level = 0; level < 32; level++) {
      const w = newWorld(level + 1);
      w.loadRoom(level % 8, Math.floor(level / 8));
      expect(() => {
        for (let i = 0; i < 300; i++) {
          if (i % 5 === 0) input.held = rng.rndInt(64);
          w.update(input);
        }
      }, `level ${level}`).not.toThrow();
    }
  });
});

describe('determinism', () => {
  /** Runs a world through a fixed pseudo-random input script. */
  function run(seed: number, frames: number): string[] {
    const w = new World(cartMap, { ...CART_TYPES, seed });
    const rng = new Rng(4242);
    const input = new TestInput();
    const out: string[] = [];
    for (let i = 0; i < frames; i++) {
      if (i % 3 === 0) input.held = rng.rndInt(64);
      w.update(input);
      out.push(digest(w));
    }
    return out;
  }

  it('replays identically into a fresh world', () => {
    const first = run(1, 600);
    const second = run(1, 600);
    expect(second).toEqual(first);
  });

  it('actually exercises the game rather than idling', () => {
    const trace = run(1, 600);
    expect(new Set(trace).size).toBeGreaterThan(500);
    expect(trace[trace.length - 1]).not.toEqual(trace[0]);
  });

  it('diverges for a different world seed', () => {
    expect(run(2, 300)).not.toEqual(run(1, 300));
  });
});

describe('drawing never changes simulation state', () => {
  function gfxFor(map: MapData): Gfx {
    return new Gfx({
      sprites: new Uint8Array(128 * 128),
      flags: map.flags,
      tiles: map.tiles,
      mapWidth: map.width,
      mapHeight: map.height,
    });
  }

  it('leaves the digest untouched no matter how often it renders', () => {
    const w = newWorld();
    const g = gfxFor(cartMap);
    const input = new TestInput();
    startGame(w, input);

    const rng = new Rng(7);
    for (let i = 0; i < 300; i++) {
      if (i % 3 === 0) input.held = rng.rndInt(64);
      w.update(input);
      const before = digest(w);
      // A 120 Hz display would render four times per 30 Hz tick; none of
      // them may advance the hair, the message typewriter or the ending.
      for (let frame = 0; frame < 4; frame++) w.draw(g);
      expect(digest(w)).toBe(before);
    }
  });

  it('produces the same run whether or not anything is drawn', () => {
    const rng = new Rng(11);
    const script: number[] = [];
    for (let i = 0; i < 300; i++) script.push(i % 3 === 0 ? rng.rndInt(64) : -1);

    const play = (g: Gfx | null): string => {
      const w = newWorld(5);
      const inp = new TestInput();
      for (const held of script) {
        if (held >= 0) inp.held = held;
        w.update(inp);
        if (g) w.draw(g);
      }
      return digest(w);
    };

    expect(play(gfxFor(cartMap))).toBe(play(null));
  });
});

describe('the summit', () => {
  it('stops the clock and refuses to advance past level 30', () => {
    const w = newWorld();
    w.loadRoom(6, 3); // level 30
    expect(w.levelIndex()).toBe(SUMMIT_LEVEL);
    const input = new TestInput();
    const before = { s: w.seconds, m: w.minutes };
    for (let i = 0; i < 120; i++) w.update(input);
    expect({ s: w.seconds, m: w.minutes }).toEqual(before);
  });
});

describe('the title screen', () => {
  it('starts on either jump or dash', () => {
    for (const button of [K_JUMP, K_DASH]) {
      const w = newWorld();
      const input = new TestInput();
      input.set(button);
      w.update(input);
      expect(w.startGame).toBe(true);
      expect(w.startGameFlash).toBe(49);
    }
  });

  it('takes 80 frames from the press to level 0', () => {
    const w = newWorld();
    const input = new TestInput();
    input.set(K_JUMP);
    let frames = 0;
    while (w.isTitle() && frames < 200) {
      w.update(input);
      frames++;
    }
    expect(frames).toBe(80);
    expect(w.levelIndex()).toBe(0);
  });
});

describe('blockedAt', () => {
  /** Room 0 is the only early room with a fake wall: tile (1,4), so 8,32. */
  function roomWithFakeWall(): World {
    const w = newWorld();
    w.loadRoom(0, 0);
    return w;
  }

  it('says nothing is in the way where a climber can actually stand', () => {
    const w = roomWithFakeWall();
    // Mid-air, well clear of the fake wall and of the ground.
    expect(w.blockedAt(65, 19, 6, 5)).toBe(false);
  });

  it('catches a box and single pixels inside a fake wall', () => {
    const w = roomWithFakeWall();
    // One tick sets FakeWall's hitbox from the initial 8x8 to its real 16x16.
    w.update(new TestInput());
    const wall = w.objects.find((o) => o instanceof FakeWall);
    expect(wall).toBeDefined();
    expect(w.blockedAt(13, 39, 6, 5)).toBe(true);
    // Exact 1x1 pixel edge of the 16x16 fake wall at (8, 32)..(23, 47).
    expect(w.blockedAt(23, 38, 1, 1)).toBe(true);
    expect(w.blockedAt(24, 38, 1, 1)).toBe(false);
  });

  it('stops catching them once the wall is gone from this world too', () => {
    const w = roomWithFakeWall();
    const wall = w.objects.find((o) => o instanceof FakeWall);
    if (wall) w.destroyObject(wall);
    expect(w.blockedAt(13, 39, 6, 5)).toBe(false);
    expect(w.blockedAt(23, 38, 1, 1)).toBe(false);
  });

  it('catches a crumbling floor that is still there, and not one that has gone', () => {
    const w = newWorld();
    w.loadRoom(3, 0);
    const floor = w.objects.find((o) => o instanceof FallFloor);
    expect(floor).toBeDefined();
    if (!floor) return;

    expect(w.blockedAt(floor.x, floor.y, 6, 5)).toBe(true);

    // State 2 is the stretch where it has dropped and is waiting to come
    // back; `collideable` going false is what takes it out of `is_solid`.
    (floor as FallFloor).state = 2;
    floor.collideable = false;
    expect(w.blockedAt(floor.x, floor.y, 6, 5)).toBe(false);
  });

  it('does not count a moving platform, which is one-way and stood on', () => {
    const w = newWorld();
    w.loadRoom(2, 1);
    const platform = w.objects.find((o) => o instanceof Platform);
    expect(platform).toBeDefined();
    if (!platform) return;

    // Somewhere the room itself is clear, so the only thing that could block
    // a climber there is the platform.
    let clear: { x: number; y: number } | null = null;
    for (let y = 8; y < 112 && !clear; y += 8) {
      for (let x = 8; x < 112; x += 8) {
        if (!w.blockedAt(x + 1, y + 3, 6, 5)) {
          clear = { x, y };
          break;
        }
      }
    }
    expect(clear).not.toBeNull();
    if (!clear) return;

    platform.x = clear.x;
    platform.y = clear.y + 8;
    expect(w.blockedAt(clear.x + 1, clear.y + 3, 6, 5)).toBe(false);
  });
});

describe('hiddenAt', () => {
  it('finds nothing in a room where everything is still showing', () => {
    const w = newWorld();
    w.loadRoom(3, 0);
    expect(w.hiddenAt(0, 0, 128, 128)).toEqual([]);
  });

  it('finds a crumbling floor that has dropped, and only while it is gone', () => {
    const w = newWorld();
    w.loadRoom(3, 0);
    const floor = w.objects.find((o) => o instanceof FallFloor);
    expect(floor).toBeDefined();
    if (!floor) return;

    floor.state = 2;
    expect(w.hiddenAt(floor.x, floor.y, 8, 8)).toEqual([
      { x: floor.x, y: floor.y, w: 8, h: 8, spr: FallFloor.tile, sw: 1, sh: 1 },
    ]);

    // State 1 is still shaking, and still drawn.
    floor.state = 1;
    expect(w.hiddenAt(floor.x, floor.y, 8, 8)).toEqual([]);
  });

  it('only reports what the box actually touches', () => {
    const w = newWorld();
    w.loadRoom(3, 0);
    for (const o of w.objects) if (o instanceof FallFloor) o.state = 2;
    const all = w.hiddenAt(0, 0, 128, 128);
    expect(all.length).toBeGreaterThan(1);

    const one = w.hiddenAt(all[0].x, all[0].y, 8, 8);
    expect(one).toEqual([all[0]]);
  });

  it('names the sprite each hidden thing would be drawn with', () => {
    const w = newWorld();
    w.loadRoom(7, 0);
    for (const o of w.objects) {
      if (o instanceof FallFloor) o.state = 2;
      if (o instanceof Spring || o instanceof Balloon) o.spr = 0;
    }
    const sprites = new Set(w.hiddenAt(0, 0, 128, 128).map((t) => t.spr));
    // The type's tile, not the object's `spr` - hiding is what zeroes that.
    expect(sprites).toEqual(new Set([FallFloor.tile, Spring.tile, Balloon.tile]));
    expect(sprites.has(0)).toBe(false);
  });

  it('finds a popped balloon', () => {
    const w = newWorld();
    // Room 2 of the cart is the first with a balloon in it.
    let balloon: Balloon | undefined;
    for (let level = 0; level < 12 && !balloon; level++) {
      w.loadRoom(level % 8, Math.floor(level / 8));
      balloon = w.objects.find((o): o is Balloon => o instanceof Balloon);
    }
    expect(balloon).toBeDefined();
    if (!balloon) return;

    expect(w.hiddenAt(balloon.x, balloon.y, 8, 8)).toEqual([]);
    balloon.spr = 0;
    expect(w.hiddenAt(balloon.x, balloon.y, 8, 8)).toHaveLength(1);
  });

  it('remembers a berry the map still has but this world never spawned', () => {
    const w = newWorld();
    // Room 2 is the first with a strawberry in it.
    w.loadRoom(2, 0);
    const fruit = w.objects.find((o) => o instanceof Fruit);
    expect(fruit).toBeDefined();
    if (!fruit) return;
    const { x, y } = fruit;

    // Take it, then come back: `ifNotFruit` stops it spawning at all, so only
    // the map knows where it was.
    w.gotFruit[1 + w.levelIndex()] = true;
    w.loadRoom(2, 0);
    expect(w.objects.some((o) => o instanceof Fruit)).toBe(false);
    expect(w.hiddenAt(x, y, 8, 8)).toEqual([{ x, y, w: 8, h: 8, spr: Fruit.tile, sw: 1, sh: 1 }]);
  });

  it('gives a fake wall its full 16x16, not a single tile', () => {
    const w = newWorld();
    w.loadRoom(0, 0);
    const wall = w.objects.find((o) => o instanceof FakeWall);
    expect(wall).toBeDefined();
    if (!wall) return;

    w.gotFruit[1 + w.levelIndex()] = true;
    w.loadRoom(0, 0);
    const found = w.hiddenAt(wall.x, wall.y, 8, 8);
    // Two cells by two, so it is drawn as one sprite rather than four.
    expect(found).toContainEqual({
      x: wall.x,
      y: wall.y,
      w: 16,
      h: 16,
      spr: FakeWall.tile,
      sw: 2,
      sh: 2,
    });
  });
});
