import { describe, expect, it } from 'vitest';
import { drawRoomPicture } from '../src/ui/course-picture.ts';
import { Gfx } from '../src/engine/gfx.ts';
import { courseHash, parseCourse, serializeCourse } from '../src/game/course-file.ts';
import type { Course, LevelProp } from '../src/game/course.ts';
import { CART_TYPES, Platform, Player } from '../src/game/objects/index.ts';
import { World } from '../src/game/world.ts';
import { loadCartMap, TestInput } from './helpers/cart.ts';

const N = 16;
const { flags } = loadCartMap();
const LEFT = 11;
const RIGHT = 12;

/** A room with nothing but a cloud at 5,5. */
function course(tile: number, props?: LevelProp[], width = N): Course {
  const tiles = new Uint8Array(width * N);
  tiles[5 * width + 5] = tile;
  const level = { tiles, width, height: N, ...(props ? { props } : {}) };
  return { formatVersion: 5, id: 'test', title: 'test', levels: [level, level], summitLevel: 1 };
}

const at = (over: Omit<LevelProp, 'x' | 'y'>): LevelProp[] => [{ x: 5, y: 5, ...over }];

function open(c: Course): { world: World; cloud: Platform } {
  const world = new World({ course: c, flags }, { ...CART_TYPES, seed: 1 });
  world.loadLevel(0);
  const cloud = world.objects.find((o) => o instanceof Platform);
  if (!cloud) throw new Error('no cloud');
  return { world, cloud };
}

function run(world: World, ticks: number): void {
  const input = new TestInput();
  for (let i = 0; i < ticks; i++) world.update(input);
}

describe('clouds with settings of their own', () => {
  it('are as long as the level says, from where the cart starts one', () => {
    const { cloud } = open(course(RIGHT, at({ width: 5 })));
    expect([cloud.x, cloud.y, cloud.hitbox.w]).toEqual([36, 40, 40]);
    const cart = open(course(RIGHT)).cloud;
    expect([cart.x, cart.y, cart.hitbox.w, cart.own]).toEqual([36, 40, 16, null]);
  });

  it.each([
    [RIGHT, 30, 96],
    [LEFT, 30, -24],
    [RIGHT, 10, 56],
    [RIGHT, 15, 66],
  ])('tile %i goes %i pixels in a second', (tile, speed, x) => {
    const { world, cloud } = open(course(tile, at({ speed, width: 4 })));
    run(world, 60);
    expect(cloud.x).toBe(x);
  });

  it('keep pace with the cart’s when only their length is changed', () => {
    const own = open(course(RIGHT, at({ width: 3 })));
    const cart = open(course(RIGHT));
    for (let i = 0; i < 120; i++) {
      run(own.world, 1);
      run(cart.world, 1);
      expect(Math.abs(own.cloud.x - cart.cloud.x)).toBeLessThanOrEqual(1);
    }
  });

  it.each([LEFT, RIGHT])('leave the room whole before they come back (tile %i)', (tile) => {
    const { world, cloud } = open(course(tile, at({ width: 6, speed: 80 })));
    const seen = new Set<number>();
    let last = cloud.x;
    for (let i = 0; i < 400; i++) {
      run(world, 1);
      if (Math.abs(cloud.x - last) > 8) {
        // One side is out of sight, the other within a tick's move of it.
        const [out, back] = tile === RIGHT ? [last, cloud.x] : [cloud.x, last];
        expect(out).toBeGreaterThanOrEqual(128 - 3);
        expect(back).toBeLessThanOrEqual(-48 + 3);
        seen.add(i);
      }
      last = cloud.x;
    }
    expect(seen.size).toBeGreaterThan(3);
  });

  it('carry whoever stands on any part of them', () => {
    const { world, cloud } = open(course(RIGHT, at({ width: 6, speed: 40 })));
    const player = world.initObject(Player, 60, 32) as Player;
    run(world, 5);
    const offset = player.x - cloud.x;
    run(world, 20);
    expect(player.y).toBe(32);
    expect(player.x - cloud.x).toBe(offset);
    expect(player.x).toBeGreaterThan(75);
  });

  it('do not take along someone at the far side when they go round', () => {
    const { world, cloud } = open(course(RIGHT, at({ width: 2, speed: 120 })));
    const player = world.initObject(Player, -1, 32) as Player;
    let last = cloud.x;
    for (let i = 0; i < 60; i++) {
      Object.assign(player, { x: -1, y: 32 });
      player.spd.y = 0;
      run(world, 1);
      expect(Math.abs(player.x + 1)).toBeLessThanOrEqual(5);
      if (cloud.x < last) return;
      last = cloud.x;
    }
    throw new Error('it never went round');
  });

  it('are where friends have them, by the room’s clock alone', () => {
    const c = course(LEFT, at({ width: 7, speed: 40 }), 40);
    const [early, late] = [open(c), open(c)];
    run(early.world, 500);
    for (const { world } of [early, late]) {
      world.syncPlatforms(123);
      world.syncRails(90_000);
      run(world, 1);
    }
    expect(late.cloud.x).toBe(early.cloud.x);
  });

  it('are drawn in the editor as the game starts them', () => {
    const sprites = Uint8Array.from({ length: 128 * 128 }, (_, i) => ((i >> 3) % 15) + 1);
    const c = course(LEFT, at({ width: 4 }));
    const [picture, game] = [new Gfx({ sprites, flags }), new Gfx({ sprites, flags })];
    drawRoomPicture(picture, c.levels[0], { x: 0, y: 0 });
    game.rectfill(0, 0, 127, 127, 0);
    open(c).cloud.draw(game);
    let lit = 0;
    let off = 0;
    for (let y = 0; y < 128; y++) {
      for (let x = 0; x < 128; x++) {
        if (game.pget(x, y) !== 0) lit++;
        if (game.pget(x, y) !== picture.pget(x, y)) off++;
      }
    }
    expect([lit, off]).toEqual([4 * 64, 0]);
  });
});

describe('a course file with them', () => {
  it('is format 5, and reads back the same', () => {
    const c = course(LEFT, at({ width: 5, speed: 40 }));
    const parsed = parseCourse(serializeCourse(c));
    expect(parsed.formatVersion).toBe(5);
    expect(parsed.levels[0].props).toEqual([{ x: 5, y: 5, width: 5, speed: 40 }]);
    expect(courseHash(parsed)).toBe(courseHash(c));
  });

  it('keeps its old format while every cloud is the cart’s', () => {
    expect(parseCourse(serializeCourse(course(LEFT))).formatVersion).toBe(1);
    expect(parseCourse(serializeCourse(course(LEFT, at({ width: 2 })))).formatVersion).toBe(1);
  });

  it.each([
    ['too short', { width: 1 }],
    ['longer than the room', { width: 18 }],
    ['part of a tile', { width: 2.5 }],
    ['still', { speed: 0 }],
    ['too fast', { speed: 500 }],
  ])('is refused with a cloud that is %s', (_, over) => {
    expect(() => parseCourse(serializeCourse(course(LEFT, at(over))))).toThrow(/cloud/);
  });

  it('is refused with settings where there is no cloud', () => {
    expect(() => parseCourse(serializeCourse(course(0, at({ width: 3 }))))).toThrow(/none/);
  });
});
