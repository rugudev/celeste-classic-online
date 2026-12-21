import { describe, it, expect } from 'vitest';
import { Gfx } from '../src/engine/gfx.ts';
import { Rng } from '../src/engine/p8math.ts';
import { K_DASH, K_JUMP } from '../src/game/constants.ts';
import { SUMMIT_LEVEL, TITLE_LEVEL } from '../src/game/classic-course.ts';
import {
  Balloon,
  CART_TYPES,
  Chest,
  FakeWall,
  FallFloor,
  FlyFruit,
  Fruit,
  Key,
  Platform,
  Spring,
  PlayerSpawn,
  RoomTitle,
} from '../src/game/objects/index.ts';
import { World } from '../src/game/world.ts';
import type { GameData } from '../src/game/types.ts';
import { digest, loadCartGame, TestInput } from './helpers/cart.ts';

const cartMap: GameData = loadCartGame();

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
    w.loadLevel(0);
    // Level 0 holds a fake wall at tile (1,4) and the spawn at (1,12), so a
    // column-major scan must produce them in that order.
    expect(w.objects.map((o) => o.constructor)).toEqual([FakeWall, PlayerSpawn, RoomTitle]);
  });

  it('does not spawn a room title on the title screen', () => {
    const w = newWorld();
    w.loadLevel(31);
    expect(w.objects.some((o) => o.constructor === RoomTitle)).toBe(false);
  });

  it('clears the previous room first', () => {
    const w = newWorld();
    w.loadLevel(0);
    const before = w.objects.length;
    w.loadLevel(0);
    expect(w.objects).toHaveLength(before);
  });

  it('resets the per-room flags', () => {
    const w = newWorld();
    w.hasDashed = true;
    w.hasKey = true;
    w.loadLevel(0);
    expect(w.hasDashed).toBe(false);
    expect(w.hasKey).toBe(false);
  });

  it('skips fruit that has already been collected', () => {
    const w = newWorld();
    // Level 2 holds a fruit at tile (1,6).
    w.loadLevel(2);
    const withFruit = w.objects.length;
    w.gotFruit[1 + 2] = true;
    w.loadLevel(2);
    expect(w.objects.length).toBe(withFruit - 1);
  });
});

describe('next_room', () => {
  it('advances one level, across the end of a row of the cart map', () => {
    const w = newWorld();
    w.loadLevel(6);
    w.nextLevel();
    expect(w.levelIndex()).toBe(7);
    w.nextLevel();
    expect(w.levelIndex()).toBe(8);
  });

  it("starts the cart's songs on arriving in the levels that change them", () => {
    const songs: string[] = [];
    const w = new World(cartMap, {
      ...CART_TYPES,
      audio: { sfx: () => {}, music: (n, fade) => songs.push(`${n} ${fade}`) },
    });
    const heard = [9, 10, 11, 19, 20, 29].map((from) => {
      w.loadLevel(from);
      songs.length = 0;
      w.nextLevel();
      return songs.join(',');
    });
    // Leaving rooms (2,1), (3,1), (4,2) and (5,3): levels 10, 11, 20 and 29.
    expect(heard).toEqual(['', '30 500', '20 500', '', '30 500', '30 500']);
  });
});

describe('every room runs without throwing', () => {
  it('loads all 32 rooms and simulates each for 300 frames', () => {
    const rng = new Rng(99);
    const input = new TestInput();
    for (let level = 0; level < 32; level++) {
      const w = newWorld(level + 1);
      w.loadLevel(level);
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
  // The world draws its level's own tiles, so Gfx needs no map of its own.
  function gfxFor(game: GameData): Gfx {
    return new Gfx({
      sprites: new Uint8Array(128 * 128),
      flags: game.flags,
      tiles: new Uint8Array(0),
      mapWidth: 0,
      mapHeight: 0,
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

describe('other players drawn into the room', () => {
  it('go after the terrain and before every object, so you are drawn over them', () => {
    const w = newWorld();
    const input = new TestInput();
    startGame(w, input);
    for (let i = 0; i < 40; i++) w.update(input);
    const player = w.objects.find((o) => o.isPlayer);
    expect(player).toBeDefined();

    const g = new Gfx({
      sprites: new Uint8Array(128 * 128),
      flags: cartMap.flags,
      tiles: new Uint8Array(0),
      mapWidth: 0,
      mapHeight: 0,
    });
    const calls: string[] = [];
    const mapFrom = g.mapFrom.bind(g);
    g.mapFrom = (...args: Parameters<Gfx['mapFrom']>): void => {
      calls.push(`map ${args[7] ?? 0}`);
      mapFrom(...args);
    };
    const draw = player!.draw.bind(player);
    player!.draw = (gfx: Gfx): void => {
      calls.push('player');
      draw(gfx);
    };

    w.draw(g, () => calls.push('ghosts'));
    const at = (name: string): number => calls.indexOf(name);
    const layers = calls.filter((c) => c.startsWith('map '));
    // Background, main terrain, then the foreground over everything.
    expect(layers).toHaveLength(3);
    const [, main, fg] = layers;
    expect(at(main)).toBeLessThan(at('ghosts'));
    expect(at('ghosts')).toBeLessThan(at('player'));
    expect(at('player')).toBeLessThan(calls.lastIndexOf(fg));
  });
});

describe('the summit', () => {
  it('stops the clock and refuses to advance past level 30', () => {
    const w = newWorld();
    w.loadLevel(30);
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
    w.loadLevel(0);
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
    w.loadLevel(3);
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
    w.loadLevel(10);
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
    w.loadLevel(3);
    expect(w.hiddenAt(0, 0, 128, 128)).toEqual([]);
  });

  it('finds a crumbling floor that has dropped, and only while it is gone', () => {
    const w = newWorld();
    w.loadLevel(3);
    const floor = w.objects.find((o) => o instanceof FallFloor);
    expect(floor).toBeDefined();
    if (!floor) return;

    floor.state = 2;
    // A floor is still in the room, so it carries its own drawing with it.
    expect(w.hiddenAt(floor.x, floor.y, 8, 8)).toEqual([
      {
        x: floor.x,
        y: floor.y,
        w: 8,
        h: 8,
        spr: FallFloor.tile,
        sw: 1,
        sh: 1,
        outline: FallFloor.hintOutline,
        draw: expect.any(Function),
      },
    ]);

    // State 1 is still shaking, and still drawn.
    floor.state = 1;
    expect(w.hiddenAt(floor.x, floor.y, 8, 8)).toEqual([]);
  });

  it('only reports what the box actually touches', () => {
    const w = newWorld();
    w.loadLevel(3);
    for (const o of w.objects) if (o instanceof FallFloor) o.state = 2;
    const all = w.hiddenAt(0, 0, 128, 128);
    expect(all.length).toBeGreaterThan(1);

    const one = w.hiddenAt(all[0].x, all[0].y, 8, 8);
    expect(one).toHaveLength(1);
    expect({ ...one[0], draw: null }).toEqual({ ...all[0], draw: null });
  });

  it('names the sprite each hidden thing would be drawn with', () => {
    const w = newWorld();
    w.loadLevel(7);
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
      w.loadLevel(level);
      balloon = w.objects.find((o): o is Balloon => o instanceof Balloon);
    }
    expect(balloon).toBeDefined();
    if (!balloon) return;

    expect(w.hiddenAt(balloon.x, balloon.y, 8, 8)).toEqual([]);
    balloon.spr = 0;
    expect(w.hiddenAt(balloon.x, balloon.y, 8, 8)).toHaveLength(1);
  });

  it('bobs a taken fly fruit exactly as a world that still has one would', () => {
    const w = newWorld();
    w.loadLevel(3);
    const fly = w.objects.find((o): o is FlyFruit => o instanceof FlyFruit);
    expect(fly).toBeDefined();
    if (!fly) return;

    // Where the real one gets to over a cycle, stepped the way `step` does.
    const spawn = { x: fly.x, y: fly.y };
    const real: number[] = [];
    for (let tick = 0; tick < 20; tick++) {
      real.push(fly.y - spawn.y);
      fly.move(fly.spd.x, fly.spd.y);
      fly.update();
    }

    // And where the hint draws one, with no object left to ask.
    const taken = newWorld();
    taken.loadLevel(3);
    const other = taken.objects.find((o): o is FlyFruit => o instanceof FlyFruit);
    expect(other).toBeDefined();
    if (!other) return;
    taken.destroyObject(other);

    const sprites = new Uint8Array(128 * 128).fill(7);
    const assets = {
      sprites,
      flags: new Uint8Array(256),
      tiles: new Uint8Array(16),
      mapWidth: 4,
      mapHeight: 4,
    };
    const drawn: number[] = [];
    for (let tick = 0; tick < 20; tick++) {
      taken.roomTicks = tick;
      const gfx = new Gfx(assets);
      gfx.cls(0);
      taken.hiddenAt(spawn.x, spawn.y, 8, 8)[0].draw?.(gfx);
      // Down the middle of the body: the wings sit either side of it.
      let top = 0;
      for (let row = 127; row >= 0; row--) {
        if (gfx.screen[row * 128 + Math.floor(spawn.x) + 4]) top = row;
      }
      drawn.push(top - Math.floor(spawn.y));
    }

    expect(drawn).toEqual(real);
    // And it does move: three pixels down and back, per the cart.
    expect(new Set(real).size).toBeGreaterThan(1);
  });

  it('keeps a taken berry bobbing and a taken key turning', () => {
    // Every sprite solid, in a colour that says which sprite it is, so a
    // drawing can be read back as both a position and a sprite number.
    const sprites = new Uint8Array(128 * 128);
    for (let i = 0; i < sprites.length; i++) {
      const n = ((i % 128) >> 3) + ((i / 128) >> 3) * 16;
      sprites[i] = 1 + (n % 15);
    }
    const assets = {
      sprites,
      flags: new Uint8Array(256),
      tiles: new Uint8Array(16),
      mapWidth: 4,
      mapHeight: 4,
    };
    /** Which rows the hint covers in the column through its middle. */
    const rows = (w: World, x: number, y: number): string => {
      const gfx = new Gfx(assets);
      gfx.cls(0);
      w.hiddenAt(x, y, 8, 8)[0].draw?.(gfx);
      let out = '';
      for (let row = 0; row < 128; row++) out += gfx.screen[row * 128 + Math.floor(x) + 4];
      return out;
    };

    const w = newWorld();
    w.loadLevel(2);
    const fruit = w.objects.find((o) => o instanceof Fruit);
    expect(fruit).toBeDefined();
    if (!fruit) return;
    const berry = { x: fruit.x, y: fruit.y };
    w.destroyObject(fruit);

    w.roomTicks = 0;
    const level = rows(w, berry.x, berry.y);
    expect(level).toContain('1');
    // The bob is a 40-tick turn, so ten ticks in it is at the top of it.
    w.roomTicks = 10;
    expect(rows(w, berry.x, berry.y)).not.toBe(level);

    const k = newWorld();
    k.loadLevel(4);
    const key = k.objects.find((o) => o instanceof Key);
    expect(key).toBeDefined();
    if (!key) return;
    k.destroyObject(key);

    // The key's turn is a function of `frames`, which the cart wraps at 30.
    const seen = new Set<string>();
    for (let f = 0; f < 30; f++) {
      k.frames = f;
      seen.add(rows(k, key.x, key.y));
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  it('lets a popped balloon draw its own hint, string and all', () => {
    const w = newWorld();
    let balloon: Balloon | undefined;
    for (let level = 0; level < 12 && !balloon; level++) {
      w.loadLevel(level);
      balloon = w.objects.find((o): o is Balloon => o instanceof Balloon);
    }
    expect(balloon).toBeDefined();
    if (!balloon) return;

    balloon.spr = 0;
    balloon.timer = 60;
    const [hint] = w.hiddenAt(balloon.x, balloon.y, 8, 8);
    expect(hint.draw).toBeTypeOf('function');

    const gfx = new Gfx({
      sprites: new Uint8Array(128 * 128).fill(7),
      flags: new Uint8Array(256),
      tiles: new Uint8Array(16),
      mapWidth: 4,
      mapHeight: 4,
    });
    gfx.cls(0);
    hint.draw?.(gfx);
    // The body is 8x8; the string hangs below it, which the tile alone never
    // reaches.
    const below = gfx.screen[(Math.floor(balloon.y) + 10) * 128 + Math.floor(balloon.x) + 2];
    expect(below).not.toBe(0);
  });

  it('keeps a popped balloon bobbing, without moving the balloon itself', () => {
    const w = newWorld();
    let balloon: Balloon | undefined;
    for (let level = 0; level < 12 && !balloon; level++) {
      w.loadLevel(level);
      balloon = w.objects.find((o): o is Balloon => o instanceof Balloon);
    }
    expect(balloon).toBeDefined();
    if (!balloon) return;

    balloon.spr = 0;
    const assets = {
      sprites: new Uint8Array(128 * 128).fill(7),
      flags: new Uint8Array(256),
      tiles: new Uint8Array(16),
      mapWidth: 4,
      mapHeight: 4,
    };
    const rowsDrawn = (timer: number): string => {
      balloon.timer = timer;
      const gfx = new Gfx(assets);
      gfx.cls(0);
      w.hiddenAt(balloon.x, balloon.y, 8, 8)[0].draw?.(gfx);
      let rows = '';
      for (let y = 0; y < 128; y++)
        rows += gfx.screen[y * 128 + Math.floor(balloon.x) + 2] ? '1' : '0';
      return rows;
    };

    const { y, offset } = balloon;
    // 60 ticks apart is a whole hide, and more than a pixel of bob.
    expect(rowsDrawn(60)).not.toBe(rowsDrawn(1));
    // And drawing it moved nothing: the simulation is untouched.
    expect(balloon.y).toBe(y);
    expect(balloon.offset).toBe(offset);
  });

  it('remembers a berry the map still has but this world never spawned', () => {
    const w = newWorld();
    // Room 2 is the first with a strawberry in it.
    w.loadLevel(2);
    const fruit = w.objects.find((o) => o instanceof Fruit);
    expect(fruit).toBeDefined();
    if (!fruit) return;
    const { x, y } = fruit;

    // Take it, then come back: `ifNotFruit` stops it spawning at all, so only
    // the map knows where it was.
    w.gotFruit[1 + w.levelIndex()] = true;
    w.loadLevel(2);
    expect(w.objects.some((o) => o instanceof Fruit)).toBe(false);
    expect(w.hiddenAt(x, y, 8, 8)).toEqual([
      {
        x,
        y,
        w: 8,
        h: 8,
        spr: Fruit.tile,
        sw: 1,
        sh: 1,
        outline: null,
        draw: expect.any(Function),
      },
    ]);
  });

  it('gives a fake wall its full 16x16, not a single tile', () => {
    const w = newWorld();
    w.loadLevel(0);
    const wall = w.objects.find((o) => o instanceof FakeWall);
    expect(wall).toBeDefined();
    if (!wall) return;

    w.gotFruit[1 + w.levelIndex()] = true;
    w.loadLevel(0);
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
      outline: FakeWall.hintOutline,
      draw: expect.any(Function),
    });
  });

  it('marks a fake wall the moment it is opened, not when its berry is taken', () => {
    const w = newWorld();
    w.loadLevel(0);
    const wall = w.objects.find((o) => o instanceof FakeWall);
    expect(wall).toBeDefined();
    if (!wall) return;

    expect(w.hiddenAt(wall.x, wall.y, 16, 16)).toEqual([]);

    // What dashing through one does: the wall goes, the berry inside appears.
    w.destroyObject(wall);
    expect(w.gotFruit[1 + w.levelIndex()]).toBeFalsy();
    expect(w.hiddenAt(wall.x, wall.y, 16, 16)).toHaveLength(1);
  });

  it('marks a key the moment it is picked up, with the level fruit still out', () => {
    const w = newWorld();
    // Room 5 of the cart is the first with a key in it.
    w.loadLevel(4);
    const key = w.objects.find((o) => o instanceof Key);
    expect(key).toBeDefined();
    if (!key) return;

    expect(w.hiddenAt(key.x, key.y, 8, 8)).toEqual([]);
    w.destroyObject(key);
    expect(w.gotFruit[1 + w.levelIndex()]).toBeFalsy();
    expect(w.hiddenAt(key.x, key.y, 8, 8)).toEqual([
      {
        x: key.x,
        y: key.y,
        w: 8,
        h: 8,
        spr: Key.tile,
        sw: 1,
        sh: 1,
        outline: null,
        draw: expect.any(Function),
      },
    ]);
  });

  it('marks a chest where it stood, which is not where its tile is', () => {
    const w = newWorld();
    w.loadLevel(4);
    const chest = w.objects.find((o) => o instanceof Chest);
    expect(chest).toBeDefined();
    if (!chest) return;

    const { x, y } = chest;
    w.destroyObject(chest);
    expect(w.hiddenAt(x, y, 8, 8)).toEqual([
      {
        x,
        y,
        w: 8,
        h: 8,
        spr: Chest.tile,
        sw: 1,
        sh: 1,
        outline: null,
        draw: expect.any(Function),
      },
    ]);
  });

  it("forgets a room's sites when another room is loaded", () => {
    const w = newWorld();
    w.loadLevel(0);
    const wall = w.objects.find((o) => o instanceof FakeWall);
    expect(wall).toBeDefined();
    if (!wall) return;
    w.destroyObject(wall);
    expect(w.hiddenAt(0, 0, 128, 128)).toHaveLength(1);

    w.loadLevel(1);
    expect(w.hiddenAt(0, 0, 128, 128)).toEqual([]);
  });

  it('marks the berry a fake wall was hiding, which never came from a tile', () => {
    const w = newWorld();
    w.loadLevel(0);
    const wall = w.objects.find((o) => o instanceof FakeWall);
    expect(wall).toBeDefined();
    if (!wall) return;

    // What dashing through one does: the wall goes, a berry appears inside it.
    w.destroyObject(wall);
    const berry = w.initObject(Fruit, wall.x + 4, wall.y + 4);
    expect(berry).not.toBeNull();
    if (!berry) return;
    // The wall's own outline is there; the berry, still uncollected, is not.
    expect(w.hiddenAt(berry.x, berry.y, 8, 8).map((t) => t.spr)).toEqual([FakeWall.tile]);

    // And what taking it does. The map has no berry tile here, so only the
    // spawn itself can remember the spot.
    w.gotFruit[1 + w.levelIndex()] = true;
    w.destroyObject(berry);
    expect(w.hiddenAt(berry.x, berry.y, 8, 8)).toContainEqual({
      x: berry.x,
      y: berry.y,
      w: 8,
      h: 8,
      spr: Fruit.tile,
      sw: 1,
      sh: 1,
      outline: null,
      draw: expect.any(Function),
    });
  });

  it('marks the berry a chest dropped too', () => {
    const w = newWorld();
    w.loadLevel(4);
    const chest = w.objects.find((o) => o instanceof Chest);
    expect(chest).toBeDefined();
    if (!chest) return;

    w.destroyObject(chest);
    const berry = w.initObject(Fruit, chest.x, chest.y - 4);
    expect(berry).not.toBeNull();
    if (!berry) return;
    w.gotFruit[1 + w.levelIndex()] = true;
    w.destroyObject(berry);

    const sprites = w.hiddenAt(0, 0, 128, 128).map((t) => t.spr);
    expect(sprites).toContain(Fruit.tile);
    expect(sprites).toContain(Chest.tile);
  });

  it('outlines the volumes and draws the objects as themselves', () => {
    expect(FakeWall.hintOutline).not.toBeNull();
    expect(FallFloor.hintOutline).not.toBeNull();
    for (const ctor of [Fruit, Key, Chest, Spring, Balloon]) {
      expect(ctor.hintOutline).toBeNull();
    }
  });
});
