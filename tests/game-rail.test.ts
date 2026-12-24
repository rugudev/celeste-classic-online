import { describe, expect, it } from 'vitest';
import { Gfx } from '../src/engine/gfx.ts';
import {
  MAX_LEVEL_OBJECTS,
  courseHash,
  parseCourse,
  serializeCourse,
} from '../src/game/course-file.ts';
import { TILE_SAW, TILE_SPRING_LEFT_WALL } from '../src/game/constants.ts';
import type { Course, Rail } from '../src/game/course.ts';
import type { ObjectCtor } from '../src/game/object.ts';
import {
  Balloon,
  CART_TYPES,
  Chest,
  FakeWall,
  FallFloor,
  FlyFruit,
  Fruit,
  Key,
  Player,
  Spring,
  SpringLeftWall,
} from '../src/game/objects/index.ts';
import { Carriage, Saw, placeOf, railCycle } from '../src/game/own/rail.ts';
import { World } from '../src/game/world.ts';
import { drawRoomPicture } from '../src/ui/course-picture.ts';
import { exitDistance } from '../tools/search.ts';
import { ICE_TILE, digest, loadCartMap, SOLID_TILE, TestInput } from './helpers/cart.ts';

const N = 16;
const { flags } = loadCartMap();

/** Four cells across, at 60 px a second: 16 ticks each way, and nothing else. */
const rail = (over: Partial<Rail> = {}): Rail => ({
  points: [
    [4, 8],
    [8, 8],
  ],
  speed: [60],
  wait: [0, 0],
  loops: false,
  eased: false,
  line: 'track',
  start: 0,
  cells: [[0, 0, TILE_SAW]],
  ...over,
});

/** Two cells square, clockwise, at 30 px a second: 16 ticks a side. */
const loop = (over: Partial<Rail> = {}): Rail =>
  rail({
    points: [
      [4, 4],
      [6, 4],
      [6, 6],
      [4, 6],
    ],
    speed: [30, 30, 30, 30],
    wait: [0, 0, 0, 0],
    loops: true,
    ...over,
  });

function course(rails: Rail[], tiles: Uint8Array = new Uint8Array(N * N)): Course {
  const level = { tiles, width: N, height: N, rails };
  return { formatVersion: 4, id: 'test', title: 'test', levels: [level, level], summitLevel: 1 };
}

function play(rails: Rail[], tiles?: Uint8Array): World {
  const world = new World({ course: course(rails, tiles), flags }, CART_TYPES);
  world.beginGame();
  return world;
}

function run(world: World, ticks: number): void {
  for (let i = 0; i < ticks; i++) world.update(new TestInput());
}

function only<T>(world: World, type: new (...args: never[]) => T): T {
  const found = world.objects.filter((o) => o.constructor === type);
  expect(found).toHaveLength(1);
  return found[0] as T;
}

const BLOCK = SOLID_TILE;
const wide = (n: number, tile = BLOCK): Rail['cells'] =>
  Array.from({ length: n }, (_, i) => [i, 0, tile]);

/** Someone with their feet on the top of a carriage, `x` pixels along it. */
function onTop(world: World, x = 4): Player {
  const { x: left, y: top } = only(world, Carriage);
  return world.initObject(Player, left + x, top - 8) as Player;
}

describe('where a piece is', () => {
  it('goes to the end and back', () => {
    const r = rail();
    expect(railCycle(r)).toBe(32);
    const xs = [0, 1, 8, 16, 17, 24, 32].map((t) => placeOf(r, t).x);
    expect(xs).toEqual([32, 34, 48, 64, 62, 48, 32]);
  });

  it('waits at each point, on the way there and on the way back', () => {
    const r = rail({
      points: [
        [4, 8],
        [6, 8],
        [8, 8],
      ],
      speed: [60, 60],
      wait: [3, 5, 7],
    });
    // Two ways of 16 ticks, the ends' waits once and the middle's twice.
    expect(railCycle(r)).toBe(32 + 3 + 5 + 7 + 5);
    const at = (x: number): number =>
      Array.from({ length: 52 }, (_, t) => placeOf(r, t).x).filter((v) => v === x).length;
    expect([at(32), at(48), at(64)]).toEqual([3 + 1, 5 + 1 + 5 + 1, 7 + 1]);
  });

  it('takes each stretch at its own speed', () => {
    const r = rail({
      points: [
        [4, 8],
        [6, 8],
        [8, 8],
      ],
      speed: [30, 120],
      wait: [0, 0, 0],
    });
    expect(placeOf(r, 16).x).toBe(48);
    expect(placeOf(r, 20).x).toBe(64);
  });

  it('eased, slows into the ends but takes as long', () => {
    const r = rail({ eased: true });
    expect(railCycle(r)).toBe(32);
    const x = (t: number): number => placeOf(r, t).x;
    expect(x(1) - x(0)).toBeLessThan(2);
    expect(x(8)).toBe(48);
    expect(x(9) - x(8)).toBeGreaterThan(2);
  });

  it('goes round a loop', () => {
    const r = loop();
    expect(railCycle(r)).toBe(64);
    expect([0, 16, 32, 48, 64].map((t) => placeOf(r, t))).toEqual([
      { x: 32, y: 32 },
      { x: 48, y: 32 },
      { x: 48, y: 48 },
      { x: 32, y: 48 },
      { x: 32, y: 32 },
    ]);
  });

  it('sets off from its place on the rail, whatever the speed', () => {
    for (const speed of [30, 60, 120]) {
      const r = rail({ speed: [speed], start: 16 });
      expect(placeOf(r, 0).x).toBe(48);
      expect(placeOf(r, 2).x).toBeGreaterThan(48);
    }
    // Past the end, as after a point was moved in: from the end.
    expect(placeOf(rail({ start: 999 }), 0).x).toBe(64);
    expect(placeOf(loop({ start: 999 }), 0)).toEqual({ x: 32, y: 32 });
  });

  it('is somewhere at any tick, before the room opened or days after', () => {
    const r = rail();
    const x = (t: number): number => placeOf(r, t).x;
    expect(x(-1)).toBe(x(31));
    expect(x(32 * 10_000_000 + 5)).toBe(x(5));
  });
});

describe('rails in a room', () => {
  it('moves its pieces with the room, and starts them over with it', () => {
    const world = play([rail()]);
    const saw = only(world, Saw);
    expect(saw.x).toBe(32);
    run(world, 5);
    expect(saw.x).toBe(42);
    world.loadLevel(0);
    expect(only(world, Saw).x).toBe(32);
  });

  it('stands still through a freeze, as everything does', () => {
    const world = play([rail()]);
    run(world, 5);
    world.freeze = 2;
    run(world, 2);
    expect(only(world, Saw).x).toBe(42);
  });

  it('puts two worlds on one clock, however far apart they were', () => {
    const [a, b] = [play([rail()]), play([rail()])];
    run(a, 11);
    run(b, 3);
    a.syncRails(100_000);
    b.syncRails(100_000);
    run(a, 1);
    run(b, 1);
    expect(only(a, Saw).x).toBe(only(b, Saw).x);
    expect(only(a, Saw).x).toBe(placeOf(rail(), 100_001).x);
  });

  it('a saw kills', () => {
    const world = play([rail()]);
    world.initObject(Player, 48, 64);
    let ticks = 0;
    while (world.deaths === 0 && ticks++ < 20) {
      world.objects.find((o) => o.isPlayer)!.y = 64;
      run(world, 1);
    }
    expect(world.deaths).toBe(1);
    // As it arrives, not before it is near.
    expect(ticks).toBeGreaterThan(3);
  });

  it('a saw that is a tile kills where it stands', () => {
    const tiles = new Uint8Array(N * N);
    tiles[8 * N + 8] = TILE_SAW;
    const world = play([], tiles);
    run(world, 9);
    expect(only(world, Saw).x).toBe(64);
    world.initObject(Player, 64, 64);
    run(world, 1);
    expect(world.deaths).toBe(1);
  });

  it('spikes kill at their own side only', () => {
    const dies = (tile: number, x: number, y: number): number => {
      const world = play([rail({ cells: [[0, 0, tile]] })]);
      world.initObject(Player, x, y);
      run(world, 1);
      return world.deaths;
    };
    // They are at 34,64 then. A player's box is 6 wide and 5 high, 3 down.
    expect([dies(17, 34, 64), dies(17, 34, 60)]).toEqual([1, 0]);
    expect([dies(27, 34, 60), dies(27, 34, 66)]).toEqual([1, 0]);
    expect([dies(43, 30, 64), dies(43, 38, 64)]).toEqual([1, 0]);
    expect([dies(59, 38, 64), dies(59, 30, 64)]).toEqual([1, 0]);
  });

  it('is drawn without changing anything', () => {
    const world = play([rail(), loop({ line: 'dots' })]);
    run(world, 7);
    const g = new Gfx({ sprites: new Uint8Array(128 * 128), flags });
    const before = digest(world);
    world.draw(g);
    expect(digest(world)).toBe(before);
  });

  it('leaves a room without any as it was', () => {
    const world = play([]);
    const { types, roomTitleType, platformType } = CART_TYPES;
    const without = { types, roomTitleType, platformType };
    const plain = new World({ course: course([]), flags }, without);
    plain.beginGame();
    expect(digest(world)).toBe(digest(plain));
  });
});

describe('ground on a rail', () => {
  const ways = {
    right: { points: [[2, 8], [10, 8]] }, // prettier-ignore
    left: { points: [[10, 8], [2, 8]] }, // prettier-ignore
    up: { points: [[6, 11], [6, 4]] }, // prettier-ignore
    down: { points: [[6, 4], [6, 11]] }, // prettier-ignore
    slanting: { points: [[2, 4], [10, 9]] }, // prettier-ignore
  } as const;

  it.each(
    Object.entries(ways).flatMap(([way, { points }]) =>
      [15, 60, 120].map((speed) => ({ way, points, speed })),
    ),
  )('takes someone on it along, $way at $speed', ({ points, speed }) => {
    for (const cells of [wide(3), wide(3, FallFloor.tile)]) {
      const world = play([rail({ points, speed: [speed], cells })]);
      const player = onTop(world);
      const carriage = only(world, Carriage);
      for (let i = 0; i < 14; i++) {
        run(world, 1);
        expect([player.x - carriage.x, player.y - carriage.y]).toEqual([4, -8]);
      }
      expect(world.deaths).toBe(0);
    }
  });

  it('is there to jump from, and lets go of who does', () => {
    const world = play([rail({ points: ways.right.points, cells: wide(3) })]);
    const player = onTop(world);
    run(world, 3);
    const input = new TestInput();
    input.set(4);
    world.update(input);
    expect(player.spd.y).toBe(-2);
    run(world, 3);
    expect(player.y).toBeLessThan(64 - 8 - 4);
  });

  it('pushes someone in its way, and stops for no one at a wall', () => {
    const tiles = new Uint8Array(N * N);
    for (let x = 0; x < N; x++) tiles[9 * N + x] = SOLID_TILE;
    tiles[8 * N + 9] = SOLID_TILE;
    const world = play([rail({ points: ways.right.points, speed: [60], cells: wide(1) })], tiles);
    const player = world.initObject(Player, 28, 64) as Player;
    run(world, 10);
    expect(world.deaths).toBe(0);
    // Flush with its right side: the player's box starts a pixel in.
    expect(player.x + 1).toBe(only(world, Carriage).x + 8);
    run(world, 20);
    expect(world.deaths).toBe(1);
  });

  it('crushes someone against the ceiling, and against the side of the room', () => {
    const tiles = new Uint8Array(N * N);
    for (let x = 0; x < N; x++) tiles[5 * N + x] = SOLID_TILE;
    const lift = play([rail({ points: ways.up.points, cells: wide(2) })], tiles);
    onTop(lift);
    run(lift, 30);
    expect(lift.deaths).toBe(1);

    const floor = new Uint8Array(N * N).fill(SOLID_TILE, 9 * N, 10 * N);
    const points = [[10, 8], [15, 8]] as const; // prettier-ignore
    const wall = play([rail({ points, cells: wide(1) })], floor);
    wall.initObject(Player, 92, 64);
    run(wall, 25);
    expect(wall.deaths).toBe(1);
  });

  it('sets someone down on the floor, and goes on without them', () => {
    const tiles = new Uint8Array(N * N);
    for (let x = 0; x < 8; x++) tiles[9 * N + x] = SOLID_TILE;
    // Its left half goes down past the floor's edge.
    const points = [[8, 6], [8, 13]] as const; // prettier-ignore
    const world = play([rail({ points, cells: wide(1) })], tiles);
    const player = world.initObject(Player, 60, 40) as Player;
    run(world, 25);
    expect(world.deaths).toBe(0);
    expect(player.y).toBe(64);
    expect(only(world, Carriage).y).toBeGreaterThan(80);
  });

  it('is ice where its tiles are', () => {
    const slide = (tile: number): number => {
      const world = play([rail({ points: ways.right.points, speed: [10], cells: wide(8, tile) })]);
      const player = onTop(world, 8);
      player.spd.x = 1;
      run(world, 8);
      return player.x;
    };
    expect(slide(ICE_TILE)).toBeGreaterThan(slide(BLOCK) + 1);
  });

  it('does not shut the way out, for the search that checks a room', () => {
    const lid = [rail({ points: [[0, 5], [0, 9]], cells: wide(N) })]; // prettier-ignore
    expect(exitDistance(play(lid))(64, 100)).toBe(exitDistance(play([]))(64, 100));
  });

  it('blocks the ghosts it blocks the player', () => {
    const world = play([rail({ cells: wide(1) })]);
    run(world, 8);
    expect(world.blockedAt(48, 64, 6, 6)).toBe(true);
    expect(world.blockedAt(32, 64, 6, 6)).toBe(false);
  });
});

describe('the cart’s own objects on a rail', () => {
  const carrying = (tile: number, over: Partial<Rail> = {}): World =>
    play([rail({ points: [[4, 8], [8, 10]], cells: [[0, 0, tile]], ...over })]); // prettier-ignore

  it.each([Balloon, Fruit, FlyFruit, Key, Spring, SpringLeftWall, FallFloor, FakeWall, Chest])(
    '%o goes where the rail does',
    (type: ObjectCtor) => {
      const still = play([], new Uint8Array(N * N).fill(type.tile, 8 * N + 4, 8 * N + 5));
      const world = carrying(type.tile);
      for (const w of [still, world]) run(w, 13);
      const [at, was] = [placeOf(rail({ points: [[4, 8], [8, 10]] }), 13), only(still, type)]; // prettier-ignore
      const obj = only(world, type);
      // Its own bob or shake, but around where the rail is.
      expect(obj.x - at.x).toBeCloseTo(was.x - 32, 3);
      if (type !== Balloon) expect(obj.y - at.y).toBeCloseTo(was.y - 64, 3);
      else expect(Math.abs(obj.y - at.y)).toBeLessThanOrEqual(2);
    },
  );

  it('do there what they do anywhere', () => {
    const touch = (tile: number): { world: World; player: Player } => {
      const world = carrying(tile);
      run(world, 8);
      const { x, y } = only(world, Carriage);
      const player = world.initObject(Player, x, y) as Player;
      player.djump = 0;
      run(world, 1);
      return { world, player };
    };
    for (const tile of [Balloon.tile, Fruit.tile, Spring.tile, TILE_SPRING_LEFT_WALL]) {
      expect(touch(tile).player.djump).toBe(1);
    }
    expect(touch(Key.tile).world.hasKey).toBe(true);
    expect(touch(Spring.tile).player.spd.y).toBeLessThan(-2);
    expect(touch(TILE_SPRING_LEFT_WALL).player.spd.x).toBeGreaterThan(2);
  });

  it('a crumbling block drops whoever is on it, and comes back where it is by then', () => {
    const world = carrying(FallFloor.tile, { points: [[4, 8], [8, 8]] }); // prettier-ignore
    const player = onTop(world, 0);
    run(world, 30);
    expect(player.y).toBeGreaterThan(64);
    run(world, 60);
    const floor = only(world, FallFloor);
    expect([floor.state, floor.x]).toEqual([0, only(world, Carriage).x]);
  });

  it('a strawberry already taken is not there again', () => {
    const world = carrying(Fruit.tile);
    world.gotFruit[1] = true;
    world.loadLevel(0);
    run(world, 3);
    expect(world.objects.some((o) => o instanceof Fruit)).toBe(false);
  });
});

describe('the line', () => {
  const lit = (line: Rail['line']): number => {
    const g = new Gfx({ sprites: new Uint8Array(128 * 128), flags });
    drawRoomPicture(
      g,
      course([
        rail({
          line,
          points: [
            [4, 8],
            [8, 8],
          ],
        }),
      ]).levels[0],
    );
    let n = 0;
    // Away from the saw at its start.
    for (let y = 60; y < 76; y++) for (let x = 48; x < 128; x++) if (g.pget(x, y)) n++;
    return n;
  };

  it('is a track, dots or nothing', () => {
    expect(lit('track')).toBeGreaterThan(lit('dots'));
    expect(lit('dots')).toBeGreaterThan(0);
    expect(lit('none')).toBe(0);
  });
});

describe('rails in a course file', () => {
  const json = (over: object = {}): unknown => {
    const file = serializeCourse(course([rail()]));
    return {
      ...file,
      levels: file.levels.map((l) => ({ ...l, rails: [{ ...rail(), ...over }] })),
    };
  };

  it('come back as they were, as format 4', () => {
    const made = course([
      rail({ line: 'none' }),
      loop({
        start: 9,
        cells: [
          [-1, 0, BLOCK],
          [0, 0, BLOCK],
          [0, -1, Fruit.tile],
        ],
      }),
    ]);
    const parsed = parseCourse(JSON.parse(JSON.stringify(serializeCourse(made))));
    expect(parsed.levels[0].rails).toEqual(made.levels[0].rails);
    expect(parsed.formatVersion).toBe(4);
    expect(courseHash(parsed)).toBe(courseHash(made));
  });

  it('count for the hash, and leave a course without any its own', () => {
    const none = parseCourse(serializeCourse(course([])));
    expect(none.formatVersion).toBe(1);
    expect(serializeCourse(none).levels[0]).not.toHaveProperty('rails');
    expect(courseHash(parseCourse(json({ speed: [90] })))).not.toBe(
      courseHash(parseCourse(json())),
    );
  });

  it.each([
    ['a point off the level', { points: [[4, 8], [16, 8]] }], // prettier-ignore
    ['a point that is not one', { points: [[4, 8], 'x'] }],
    ['one point', { points: [[4, 8]], speed: [], wait: [0] }],
    ['a stretch that goes nowhere', { points: [[4, 8], [4, 8]] }], // prettier-ignore
    ['a loop of two points', { loops: true, speed: [60, 60] }],
    ['too few speeds', { speed: [] }],
    ['a speed of nothing', { speed: [0] }],
    ['a speed that is not whole', { speed: [30.5] }],
    ['a wait before it began', { wait: [-1, 0] }],
    ['a wait without end', { wait: [0, 1e9] }],
    ['a line of its own', { line: 'gold' }],
    ['no say in looping', { loops: undefined }],
    ['nothing on it', { cells: [] }],
    ['the player on it', { cells: [[0, 0, 1]] }],
    ['a cloud on it', { cells: [[0, 0, 11]] }],
    ['no tile at all', { cells: [[0, 0]] }],
    ['a tile nowhere near', { cells: [[500, 0, BLOCK]] }],
    ['two tiles in one place', { cells: [[1, 0, BLOCK], [1, 0, 17]] }], // prettier-ignore
    ['no start', { start: -1 }],
    ['too many tiles', { cells: Array.from({ length: 257 }, (_, i) => [i % 99, i >> 4, BLOCK]) }],
    ['too many points', { points: Array.from({ length: 17 }, (_, i) => [i % 16, i % 2]) }],
  ])('refuses %s', (_, over) => {
    expect(() => parseCourse(json())).not.toThrow();
    expect(() => parseCourse(json(over))).toThrow(/level 1 rail 1/);
  });

  it('counts what rides among the things in a room, but not its ground', () => {
    const tiles = new Uint8Array(N * N).fill(22);
    expect(tiles.length).toBe(MAX_LEVEL_OBJECTS);
    const parse = (cells: Rail['cells']) => () =>
      parseCourse(serializeCourse(course([rail({ cells })], tiles)));
    tiles[0] = SOLID_TILE;
    expect(parse(wide(3))).not.toThrow();
    expect(parse(wide(1, 17))).toThrow(/objects/);
    tiles[1] = SOLID_TILE;
    expect(parse(wide(1, 17))).not.toThrow();
  });

  it('are what a saw needs too', () => {
    const tiles = new Uint8Array(N * N);
    tiles[5] = TILE_SAW;
    expect(parseCourse(serializeCourse(course([], tiles))).formatVersion).toBe(4);
  });
});
