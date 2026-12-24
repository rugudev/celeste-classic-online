import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Gfx } from '../src/engine/gfx.ts';
import {
  CourseError,
  MAX_COURSE_AREA,
  MAX_LEVEL_OBJECTS,
  courseHash,
  parseCourse,
  serializeCourse,
} from '../src/game/course-file.ts';
import type { Course, Level } from '../src/game/course.ts';
import {
  CART_TYPES,
  Balloon,
  Flag,
  Message,
  Platform,
  Player,
  PlayerSpawn,
  RoomTitle,
} from '../src/game/objects/index.ts';
import { World } from '../src/game/world.ts';
import { spawnView } from '../src/ui/course-picture.ts';
import { decodeRoute } from '../src/ui/routes.ts';
import {
  CHECK_SEED,
  loadCourseGame,
  routeFinishes,
  type CourseRoutes,
} from '../tools/check-course.ts';
import { digest, loadCartGame, SOLID_TILE, TestInput } from './helpers/cart.ts';

const here = import.meta.dirname;
const path = resolve(here, 'fixtures/courses/large-rooms.json');
const game = loadCourseGame(path);
const [WIDE, TALL, SUMMIT] = [0, 1, 2];
const { flags } = loadCartGame();
const routes = JSON.parse(
  readFileSync(resolve(here, 'courses/large-rooms-routes.json'), 'utf8'),
) as CourseRoutes;

/** A room of `width` by `height`, empty but for `tiles`, as a course of its own. */
function roomOf(width: number, height: number, tiles: [number, number, number][] = []): Level {
  const grid = new Uint8Array(width * height);
  for (const [x, y, tile] of tiles) grid[y * width + x] = tile;
  return { tiles: grid, width, height };
}
function courseOf(...levels: Level[]): Course {
  return { formatVersion: 2, id: 'test', title: 'test', levels, summitLevel: levels.length - 1 };
}
function worldIn(level: Level): World {
  const world = new World({ course: courseOf(level, level), flags }, { ...CART_TYPES, seed: 5 });
  world.loadLevel(0);
  return world;
}
/** An empty room with only the player in it, standing nowhere. */
function playerIn(width: number, height: number, x: number, y: number): [World, Player] {
  const world = worldIn(roomOf(width, height));
  return [world, world.initObject(Player, x, y) as Player];
}
const still = new TestInput();

describe('a room larger than the screen', () => {
  it('ends at its own edges: the sides, and the drop below', () => {
    const [world, player] = playerIn(40, 24, 200, 150);
    world.update(still);
    expect(world.deaths).toBe(0);
    player.x = 400;
    player.updateLate();
    expect(player.x).toBe(313);
    player.x = -9;
    player.updateLate();
    expect(player.x).toBe(-1);
    player.y = 193;
    world.update(still);
    expect(world.deaths).toBe(1);
  });

  it('has the player jump in from just below the spawn, as Evercore does', () => {
    const spawnY = (level: Level): number => {
      const spawn = worldIn(level).objects.find((o) => o instanceof PlayerSpawn);
      return spawn?.y ?? NaN;
    };
    expect(spawnY(roomOf(16, 64, [[4, 10, 1]]))).toBe(128);
    expect(spawnY(roomOf(16, 64, [[4, 40, 1]]))).toBe(368);
    // No lower than the bottom of the room.
    expect(spawnY(roomOf(16, 64, [[4, 61, 1]]))).toBe(512);
    // One screen: from its bottom edge, wherever the spawn is, as in the cart.
    expect(spawnY(roomOf(16, 16, [[4, 2, 1]]))).toBe(128);
  });

  it('wraps its platforms at its own width', () => {
    const world = worldIn(roomOf(40, 16, [[38, 5, 12]]));
    const platform = world.objects.find((o) => o instanceof Platform) as Platform;
    let most = 0;
    for (let i = 0; i < 60; i++) {
      world.update(still);
      most = Math.max(most, platform.x);
    }
    expect(most).toBeGreaterThanOrEqual(320);
    expect(platform.x).toBeLessThan(40);
  });

  it.each([WIDE, TALL])('can be finished: room %i of the test course', (level) => {
    expect(routes.seed).toBe(CHECK_SEED);
    expect(routeFinishes(game, level, decodeRoute(routes.routes[String(level)]))).toBe(true);
  });
});

describe('the camera', () => {
  it('goes a quarter of the way to the player each tick', () => {
    const [world, player] = playerIn(64, 64, 200, 200);
    world.placeCamera(player);
    expect([world.camX, world.camY]).toEqual([204, 204]);
    player.x = 240;
    world.update(still);
    expect(world.camX).toBe(214);
    world.freeze = 2;
    world.update(still);
    expect(world.camX).toBe(214);
  });

  it('stops at the edges of the room', () => {
    const [world, player] = playerIn(40, 24, 0, 0);
    for (const [x, y, viewX, viewY] of [
      [0, 0, 0, 0],
      [310, 180, 192, 64],
    ]) {
      player.x = x;
      player.y = y;
      for (let i = 0; i < 60; i++) {
        player.x = x;
        player.y = y;
        player.spd.y = 0;
        world.update(still);
      }
      expect([world.viewX, world.viewY]).toEqual([viewX, viewY]);
    }
  });

  it('starts on the spawn, stays after a death, and cuts back as the room restarts', () => {
    const world = new World(game, { ...CART_TYPES, seed: 1 });
    world.loadLevel(TALL);
    const start = [world.viewX, world.viewY];
    expect(start).toEqual([0, 192]);
    for (let i = 0; i < 60; i++) world.update(still);
    const player = world.objects.find((o) => o instanceof Player) as Player;
    player.y = 20;
    for (let i = 0; i < 30; i++) {
      player.y = 20;
      world.update(still);
    }
    const high = world.viewY;
    expect(high).toBe(0);
    world.killPlayer(player);
    for (let i = 0; i < 14; i++) world.update(still);
    expect(world.viewY).toBe(high);
    world.update(still);
    expect([world.viewX, world.viewY]).toEqual(start);
  });

  it('never moves in a room of one screen', () => {
    const classic = loadCartGame();
    const world = new World(classic, { ...CART_TYPES, seed: 2 });
    const input = new TestInput();
    for (let level = 0; level < classic.course.levels.length; level++) {
      world.loadLevel(level);
      for (let i = 0; i < 90; i++) {
        input.held = (i * 7) % 64;
        world.update(input);
        expect([world.viewX, world.viewY]).toEqual([0, 0]);
      }
    }
  });

  it('changes nothing in the game', () => {
    const plain = new World(game, { ...CART_TYPES, seed: 9 });
    const moved = new World(game, { ...CART_TYPES, seed: 9 });
    const gfx = new Gfx({ sprites: new Uint8Array(128 * 128), flags });
    const input = new TestInput();
    for (const world of [plain, moved]) world.loadLevel(WIDE);
    for (let i = 0; i < 400; i++) {
      input.held = ((i >> 3) * 5) % 64;
      plain.update(input);
      moved.camX = 64 + ((i * 37) % 190);
      moved.update(input);
      moved.draw(gfx);
    }
    expect(digest(moved)).toBe(digest(plain));
    expect(moved.rng.rnd(1)).toBe(plain.rng.rnd(1));
  });
});

describe('drawing a larger room', () => {
  const sprites = new Uint8Array(128 * 128).fill(3);
  const at = (g: Gfx, x: number, y: number): number => g.screen[y * 128 + x];
  /** The room with the camera on a spot, and nothing drifting across it. */
  function draw(world: World, x: number, y: number): Gfx {
    const g = new Gfx({ sprites, flags });
    world.clouds = [];
    world.particles = [];
    world.placeCamera({ x: x - 4, y: y - 4 });
    world.draw(g);
    return g;
  }

  it('shows the part the camera is on', () => {
    const world = worldIn(roomOf(48, 32, [[30, 20, SOLID_TILE]]));
    world.objects = [];
    const g = draw(world, 240, 160);
    // The tile is at 240,160, and that is the middle of the screen.
    expect([at(g, 63, 64), at(g, 64, 64), at(g, 71, 71), at(g, 72, 71)]).toEqual([0, 3, 3, 0]);
  });

  it('keeps titles, messages, hints and the score card where they are on the screen', () => {
    const level: Level = {
      ...roomOf(48, 32),
      title: 'here',
      hint: { lines: ['a hint'], y: 20 },
    };
    const looks = (set: (world: World) => void): void => {
      const screens = [
        [64, 64],
        [250, 130],
      ].map(([x, y]) => {
        const world = worldIn(level);
        world.objects = [];
        set(world);
        return Array.from(draw(world, x, y).screen);
      });
      expect(screens[0]).toEqual(screens[1]);
      expect(new Set(screens[0]).size).toBeGreaterThan(1);
    };
    looks(() => {});
    looks((w) => ((w.initObject(RoomTitle, 0, 0) as RoomTitle).delay = -1));
    looks((w) => {
      const m = w.initObject(Message, 900, 900) as Message;
      Object.assign(m, { text: 'hello', index: 5, showing: true });
    });
    looks((w) => {
      const flag = w.initObject(Flag, 900, 900) as Flag;
      flag.show = true;
      flag.updateLate();
    });
  });

  it('scrolls clouds sideways and snow both ways, always filling the view', () => {
    const world = worldIn(roomOf(64, 64));
    world.objects = [];
    const drawn = (x: number, y: number): Uint8Array => {
      const g = new Gfx({ sprites, flags });
      world.placeCamera({ x, y });
      world.draw(g);
      return g.screen;
    };
    const count = (s: Uint8Array): number => s.filter((c) => c !== 0).length;
    const a = drawn(100, 100);
    const b = drawn(400, 400);
    expect(count(a)).toBeGreaterThan(500);
    expect(count(b)).toBeGreaterThan(500);
    expect(Array.from(a)).not.toEqual(Array.from(b));
  });

  it('has no closing bars at a summit wider than the screen', () => {
    const world = new World(game, { ...CART_TYPES, seed: 1 });
    world.loadLevel(SUMMIT);
    for (let i = 0; i < 40; i++) world.update(still);
    const player = world.objects.find((o) => o instanceof Player) as Player;
    player.x = 92;
    world.flashBg = true;
    world.frames = 15;
    const g = draw(world, 96, 80);
    expect(at(g, 0, 4)).toBe(3);
  });

  it('pictures a room by where you start', () => {
    expect(spawnView(game.course.levels[TALL])).toEqual({ x: 0, y: 192 });
    expect(spawnView(game.course.levels[WIDE])).toEqual({ x: 0, y: 0 });
    expect(spawnView(roomOf(64, 64, [[32, 32, 1]]))).toEqual({ x: 196, y: 196 });
  });
});

describe('larger rooms in a course file', () => {
  const refusal = (levels: Level[]): string => {
    try {
      parseCourse(serializeCourse(courseOf(...levels)));
      return '';
    } catch (err) {
      if (err instanceof CourseError) return err.message;
      throw err;
    }
  };

  it('are format 2, and only they are', () => {
    const large = parseCourse(JSON.parse(readFileSync(path, 'utf8')));
    expect(large.formatVersion).toBe(2);
    const small = courseOf(roomOf(16, 16));
    const read = parseCourse(serializeCourse(small));
    expect(read.formatVersion).toBe(1);
    expect(courseHash(read)).toBe(
      courseHash(parseCourse({ ...serializeCourse(small), formatVersion: 1 })),
    );
  });

  it('have limits, for a room and for the whole course', () => {
    expect(refusal([roomOf(17, 23), roomOf(64, 64), roomOf(128, 32), roomOf(32, 128)])).toBe('');
    expect(refusal([roomOf(15, 16)])).toMatch(/16 to 128/);
    expect(refusal([roomOf(129, 16)])).toMatch(/16 to 128/);
    expect(refusal([roomOf(65, 64)])).toMatch(/more than 4096 tiles/);
    const most = MAX_COURSE_AREA / 4096;
    expect(refusal(Array.from({ length: most }, () => roomOf(64, 64)))).toBe('');
    expect(refusal(Array.from({ length: most + 1 }, () => roomOf(64, 64)))).toMatch(/in all/);
  });

  it('refuse sizes that are not whole numbers, before reading any tiles', () => {
    const json = serializeCourse(courseOf(roomOf(16, 16)));
    for (const width of [16.5, 1e9, -16, NaN, '16', null]) {
      expect(() => parseCourse({ ...json, levels: [{ ...json.levels[0], width }] })).toThrow(
        CourseError,
      );
    }
  });

  it('hold no more things than a room of one screen can', () => {
    const packed = (n: number): Level =>
      roomOf(
        32,
        32,
        Array.from({ length: n }, (_, i) => [i % 32, Math.floor(i / 32), Balloon.tile]),
      );
    expect(refusal([packed(MAX_LEVEL_OBJECTS)])).toBe('');
    expect(refusal([packed(MAX_LEVEL_OBJECTS + 1)])).toMatch(/more than 256 objects/);
  });
});
