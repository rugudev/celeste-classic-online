import { describe, expect, it } from 'vitest';
import { drawRoomPicture } from '../src/ui/course-picture.ts';
import { Gfx } from '../src/engine/gfx.ts';
import { K_DASH, K_RIGHT } from '../src/game/constants.ts';
import { courseHash, parseCourse, serializeCourse } from '../src/game/course-file.ts';
import type { Course } from '../src/game/course.ts';
import {
  CART_TYPES,
  FallFloor,
  Player,
  SpringCeiling,
  SpringLeftWall,
  SpringRightWall,
} from '../src/game/objects/index.ts';
import { World } from '../src/game/world.ts';
import { loadCartGame, loadCartMap, SOLID_TILE, TestInput } from './helpers/cart.ts';

const N = 16;
const { flags } = loadCartMap();

/** A room of one screen, its cells set by `paint`. */
function course(paint: (set: (x: number, y: number, tile: number) => void) => void): Course {
  const tiles = new Uint8Array(N * N);
  paint((x, y, tile) => (tiles[y * N + x] = tile));
  const level = { tiles, width: N, height: N };
  return { formatVersion: 1, id: 'test', title: 'test', levels: [level, level], summitLevel: 1 };
}

function play(paint: Parameters<typeof course>[0]): World {
  const world = new World({ course: course(paint), flags }, CART_TYPES);
  world.beginGame();
  return world;
}

/** A player at `x`,`y`, out of dashes and moving at `spd`. */
function put(world: World, x: number, y: number, spd: { x: number; y: number }): Player {
  const player = world.initObject(Player, x, y) as Player;
  player.spd = spd;
  player.djump = 0;
  return player;
}

const find = <T>(world: World, type: new (...args: never[]) => T): T =>
  world.objects.find((o) => o.constructor === type) as T;

describe('springs on walls and ceilings', () => {
  it.each([
    { name: 'left wall', type: SpringLeftWall, wall: 4, from: 42, way: 1 },
    { name: 'right wall', type: SpringRightWall, wall: 6, from: 38, way: -1 },
  ])('a $name throws you off it and up, with your dash back', ({ type, wall, from, way }) => {
    const world = play((set) => {
      set(wall, 8, SOLID_TILE);
      set(5, 8, type.tile);
    });
    const player = put(world, from, 64, { x: -way, y: 0 });
    world.update(new TestInput());
    // 4px off the wall, then the launch's first step: 3px, and the one `move_x` adds.
    expect(player.x).toBe(40 + way * 8);
    expect(player.djump).toBe(world.maxDjump);
    // The player updates after the spring, which slows it a little already.
    expect(player.spd.x * way).toBeGreaterThan(2.8);
    expect(player.spd.y).toBeLessThan(-1.2);
    const x = player.x;
    for (let i = 0; i < 10; i++) world.update(new TestInput());
    expect((player.x - x) * way).toBeGreaterThan(16);
    expect(player.y).toBeLessThan(64);
  });

  it('a ceiling throws you down', () => {
    const world = play((set) => {
      set(5, 4, SOLID_TILE);
      set(5, 5, SpringCeiling.tile);
    });
    const player = put(world, 40, 42, { x: 0, y: -2 });
    world.update(new TestInput());
    // 1px down from the spring's cell, then a first step as above.
    expect(player.y).toBe(45);
    expect(player.spd.y).toBeGreaterThan(2.5);
    expect(player.djump).toBe(world.maxDjump);
  });

  it('ends a dash into it', () => {
    const world = play((set) => {
      set(9, 8, SOLID_TILE);
      set(8, 8, SpringRightWall.tile);
    });
    const player = put(world, 44, 64, { x: 0, y: 0 });
    player.djump = 1;
    const input = new TestInput();
    input.set(K_RIGHT, K_DASH);
    let thrown = false;
    for (let i = 0; i < 20 && !thrown; i++) {
      world.update(input);
      thrown = player.spd.x < -2;
    }
    expect(thrown).toBe(true);
    expect(player.dashTime).toBe(0);
  });

  it('leaves you alone when you are moving off it', () => {
    const world = play((set) => set(5, 8, SpringLeftWall.tile));
    const player = put(world, 40, 64, { x: 1, y: 0 });
    world.update(new TestInput());
    expect(player.djump).toBe(0);
    expect(find(world, SpringLeftWall).delay).toBe(0);
  });

  it('never puts you in a wall', () => {
    // A shaft one cell wide: there is no room to stand off the spring.
    const world = play((set) => {
      for (const x of [4, 6]) for (let y = 6; y < 11; y++) set(x, y, SOLID_TILE);
      set(5, 8, SpringLeftWall.tile);
    });
    const player = put(world, 40, 64, { x: 0, y: 0 });
    for (let i = 0; i < 15; i++) {
      world.update(new TestInput());
      expect(player.isSolid(0, 0)).toBe(false);
    }
  });

  it('breaks the crumbling block it is on, and goes and comes back with it', () => {
    const world = play((set) => {
      set(4, 8, FallFloor.tile);
      set(5, 8, SpringLeftWall.tile);
    });
    const player = put(world, 42, 64, { x: -1, y: 0 });
    const spring = find(world, SpringLeftWall);
    world.update(new TestInput());
    expect(find(world, FallFloor).state).toBe(1);
    world.destroyObject(player);
    for (let i = 0; i < 20; i++) world.update(new TestInput());
    expect(spring.isHiddenFromRoom).toBe(true);
    expect(world.hiddenAt(40, 64, 8, 8)).toHaveLength(1);
    for (let i = 0; i < 70; i++) world.update(new TestInput());
    expect(spring.isHiddenFromRoom).toBe(false);
  });
});

describe('courses with springs on walls', () => {
  const sprung = course((set) => set(5, 8, SpringLeftWall.tile));

  it('are format 3, which builds before it refuse', () => {
    const parsed = parseCourse(serializeCourse(sprung));
    expect(parsed.formatVersion).toBe(3);
    // Whatever the file claims.
    expect(courseHash(parseCourse(serializeCourse(parsed)))).toBe(courseHash(parsed));
    expect(() => parseCourse({ ...serializeCourse(parsed), formatVersion: 99 })).toThrow(/newer/);
  });

  it('leave every other course its format', () => {
    const floor = course((set) => set(5, 8, 18));
    expect(parseCourse(serializeCourse(floor)).formatVersion).toBe(1);
  });

  it('are not the classic one, which has none of their tiles', () => {
    const own = [SpringLeftWall.tile, SpringCeiling.tile, SpringRightWall.tile];
    for (const level of loadCartGame().course.levels) {
      expect(level.tiles.some((t) => own.includes(t))).toBe(false);
    }
  });

  it('show them turned, not what the sheet holds under their numbers', () => {
    // A sheet that is colour 8 but for the spring: one pixel, on its top edge.
    const sprites = new Uint8Array(128 * 128).fill(8);
    for (let y = 0; y < 8; y++) sprites.fill(0, (8 + y) * 128 + 16, (8 + y) * 128 + 24);
    sprites[8 * 128 + 16 + 2] = 9;
    const g = new Gfx({ sprites, flags });
    const lit = (tile: number): number[][] => {
      drawRoomPicture(g, course((set) => set(5, 5, tile)).levels[0]);
      const out: number[][] = [];
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++)
          if (g.pget(40 + x, 40 + y)) out.push([x, y, g.pget(40 + x, 40 + y)]);
      }
      return out;
    };
    expect(lit(18)).toEqual([[2, 0, 9]]);
    expect(lit(SpringLeftWall.tile)).toEqual([[7, 2, 9]]);
    expect(lit(SpringCeiling.tile)).toEqual([[5, 7, 9]]);
    expect(lit(SpringRightWall.tile)).toEqual([[0, 5, 9]]);
  });
});
