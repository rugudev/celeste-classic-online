import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { courseEntry, courseEntryFromJson } from '../src/courses.ts';
import { ClearRecorder } from '../src/editor/clears.ts';
import {
  draftFileJson,
  draftFromJson,
  draftToJson,
  fromCourse,
  newDraft,
} from '../src/editor/draft.ts';
import { serializeCourse } from '../src/game/course-file.ts';
import { CART_TYPES } from '../src/game/objects/index.ts';
import { World } from '../src/game/world.ts';
import {
  BitsInput,
  MAX_ROUTE_FRAMES,
  courseRoutesJson,
  decodeRoute,
  encodeRoute,
  finishingRoutes,
  maxDjumpFor,
  parseCourseRoutes,
  parseEncodedRoute,
  routeEnd,
  startingDjump,
  type EncodedRoute,
} from '../src/ui/routes.ts';
import { loadCartGame, loadRaceRoutes } from './helpers/cart.ts';

const classic = loadCartGame();
const race = loadRaceRoutes();
/** A recorded way through each of the cart's first rooms. */
const route = (level: number): EncodedRoute => {
  const frames = race.get(level)?.[0];
  if (!frames) throw new Error(`no route for level ${level}`);
  return encodeRoute([...frames]);
};

describe('starting dashes', () => {
  it('match the cart: two past the orb room', () => {
    for (let level = 0; level < classic.course.levels.length; level++) {
      expect(startingDjump(classic.course, level)).toBe(maxDjumpFor(level));
    }
  });

  it('stay at one in a course without a big chest', () => {
    const course = { ...classic.course, levels: classic.course.levels.slice(0, 3) };
    expect([0, 1, 2].map((level) => startingDjump(course, level))).toEqual([1, 1, 1]);
  });
});

describe('routes in a course file', () => {
  it('reads runs of [buttons, frames] and nothing else', () => {
    expect(
      parseEncodedRoute([
        [0, 3],
        [2, 4],
      ]),
    ).toEqual([
      [0, 3],
      [2, 4],
    ]);
    expect(parseEncodedRoute([])).toBeNull();
    expect(parseEncodedRoute([[64, 1]])).toBeNull();
    expect(parseEncodedRoute([[0, 0]])).toBeNull();
    expect(parseEncodedRoute([[0, 1.5]])).toBeNull();
    expect(parseEncodedRoute([[0, MAX_ROUTE_FRAMES + 1]])).toBeNull();
    expect(parseEncodedRoute('[[0,1]]')).toBeNull();
  });

  it('drops what it cannot read, and levels the course does not have', () => {
    const read = parseCourseRoutes(
      { '0': [[[0, 3]], 'junk'], '1': 'junk', '9': [[[0, 1]]], x: [] },
      5,
    );
    expect([...read]).toEqual([[0, [[[0, 3]]]]]);
    expect(parseCourseRoutes(undefined, 5).size).toBe(0);
    expect(parseCourseRoutes([[[0, 1]]], 5).size).toBe(0);
  });

  it('writes levels in order, leaving out empty ones', () => {
    const json = courseRoutesJson(
      new Map([
        [3, [route(3)]],
        [0, [route(0)]],
        [1, []],
      ]),
    );
    expect(Object.keys(json)).toEqual(['0', '3']);
  });

  it('keeps only routes that still finish their room', () => {
    const standStill: EncodedRoute = [[0, 60]];
    const book = finishingRoutes(
      classic,
      new Map([
        [0, [route(0), standStill]],
        [1, [standStill]],
      ]),
    );
    expect([...book.keys()]).toEqual([0]);
    expect(book.get(0)).toHaveLength(1);
  });

  it('leave the hash alone, so a room playing the course still matches', () => {
    const json = { ...serializeCourse(classic.course), routes: { '0': [route(0)] } };
    const entry = courseEntryFromJson(json, classic.flags);
    expect(entry.hash).toBe(courseEntry(classic.course, classic.flags).hash);
    expect(entry.routes.get(0)).toHaveLength(1);
  });
});

describe('drafts', () => {
  it('carry their routes through storage and into a file', () => {
    const draft = fromCourse(classic.course, () => 0.5, new Map([[2, [route(2)]]]));
    expect(draft.levels[2].routes).toEqual([route(2)]);
    const again = draftFromJson(JSON.parse(JSON.stringify(draftToJson(draft))));
    expect(again?.levels[2].routes).toEqual([route(2)]);
    const file = draftFileJson(draft) as { routes?: unknown };
    expect(file.routes).toEqual({ '2': [route(2)] });
    expect(draftFileJson(newDraft())).not.toHaveProperty('routes');
  });
});

describe('recording clears in a playtest', () => {
  /** A playtest of the cart from `level`, as the editor runs one. */
  const playtest = (level: number) => {
    const world = new World(classic, { ...CART_TYPES, seed: 12345 });
    world.beginGame();
    if (level > 0) {
      world.maxDjump = startingDjump(classic.course, level);
      world.loadLevel(level);
    }
    return world;
  };
  const play = (world: World, recorder: ClearRecorder, frames: Uint8Array) => {
    const input = new BitsInput();
    for (const bits of frames) {
      input.bits = bits;
      world.update(input);
      const clear = recorder.after(world, bits);
      if (clear) return clear;
    }
    return null;
  };

  it('keeps a clear that replays from a fresh start', () => {
    const world = playtest(0);
    const recorder = new ClearRecorder(classic, world);
    const clear = play(world, recorder, decodeRoute(route(0)));
    expect(clear?.level).toBe(0);
    expect(world.levelIndex()).toBe(1);
    expect(routeEnd(classic, 0, decodeRoute(clear?.route ?? [])).kind).toBe('exited');
  });

  it('starts the room over after a death', () => {
    const world = playtest(1);
    const recorder = new ClearRecorder(classic, world);
    const input = new BitsInput();
    // Wait for the climber, then lose her, and wait for the room to come back.
    for (let i = 0; i < 200 && !world.objects.some((o) => o.isPlayer); i++) {
      world.update(input);
      recorder.after(world, 0);
    }
    const player = world.objects.find((o) => o.isPlayer);
    if (!player) throw new Error('no player');
    world.killPlayer(player);
    for (let i = 0; i < 40; i++) {
      world.update(input);
      recorder.after(world, 0);
    }
    expect(world.deaths).toBe(1);
    const clear = play(world, recorder, decodeRoute(route(1)));
    expect(clear?.level).toBe(1);
  });

  it('keeps nothing for a room left without a clean run', () => {
    const world = playtest(0);
    const recorder = new ClearRecorder(classic, world);
    world.loadLevel(1);
    expect(recorder.after(world, 0)).toBeNull();
  });
});

describe('shipped courses', () => {
  const dir = resolve(import.meta.dirname, '../public/courses');
  const ids = JSON.parse(readFileSync(resolve(dir, 'index.json'), 'utf8')) as string[];
  it.each(ids)('%s: every route it carries finishes its room', (id) => {
    const json = JSON.parse(readFileSync(resolve(dir, `${id}.json`), 'utf8')) as {
      levels: unknown[];
      routes?: unknown;
    };
    const carried = parseCourseRoutes(json.routes, json.levels.length);
    const kept = courseEntryFromJson(json, classic.flags).routes;
    for (const [level, routes] of carried) expect(kept.get(level)?.length ?? 0).toBe(routes.length);
  });
});
