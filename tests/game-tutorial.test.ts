import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Gfx } from '../src/engine/gfx.ts';
import { MAX_HINT_LINE } from '../src/game/course-file.ts';
import { CART_TYPES } from '../src/game/objects/index.ts';
import { World } from '../src/game/world.ts';
import { decodeRoute } from '../src/ui/routes.ts';
import {
  CHECK_SEED,
  loadCourseGame,
  routeFinishes,
  type CourseRoutes,
} from '../tools/check-course.ts';

const game = loadCourseGame(resolve(import.meta.dirname, '../public/courses/tutorial.json'));
const { course } = game;
const routes = JSON.parse(
  readFileSync(resolve(import.meta.dirname, 'courses/tutorial-routes.json'), 'utf8'),
) as CourseRoutes;
const SPAWN = 1;
const FLAG = 118;

describe('the tutorial course', () => {
  it('has fourteen lessons and a summit, each with one place to land', () => {
    expect(course.summitLevel).toBe(14);
    expect(course.levels).toHaveLength(15);
    for (const level of course.levels) {
      expect(
        level.tiles.filter((t) => t === SPAWN),
        level.title,
      ).toHaveLength(1);
      expect(level.title).toBeTruthy();
      // Not every lesson has a hint: the later ones leave the room to speak.
      for (const line of level.hint?.lines ?? []) {
        expect(line.length).toBeLessThanOrEqual(MAX_HINT_LINE);
      }
    }
    expect(course.levels[course.summitLevel].tiles).toContain(FLAG);
  });

  it('numbers its lessons in the banner, but not the summit', () => {
    const world = new World(game, { ...CART_TYPES });
    world.loadLevel(2);
    expect(world.levelLabel()).toBe('lesson 3 of 14');
    expect(world.levelTitle()).toBe('wall jump');
    world.loadLevel(course.summitLevel);
    expect(world.levelLabel()).toBeNull();
  });

  // The routes come from `npm run check-course -- public/courses/tutorial.json`,
  // which also checks each room asks for the right skills. Rerun it after
  // changing a room.
  it('was checked with the rooms as they are', () => {
    expect(routes.seed).toBe(CHECK_SEED);
    expect(Object.keys(routes.routes)).toHaveLength(course.summitLevel);
  });

  for (let level = 0; level < course.summitLevel; level++) {
    it(`can be finished: lesson ${level + 1}, ${course.levels[level].title}`, () => {
      const route = routes.routes[String(level)];
      expect(route).toBeDefined();
      expect(routeFinishes(game, level, decodeRoute(route))).toBe(true);
    });
  }

  it('draws its banners and hints without changing the simulation', () => {
    const gfx = new Gfx({
      sprites: new Uint8Array(128 * 128),
      flags: game.flags,
      tiles: new Uint8Array(0),
      mapWidth: 0,
      mapHeight: 0,
    });
    const drawn = new World(game, { ...CART_TYPES, seed: 3 });
    const plain = new World(game, { ...CART_TYPES, seed: 3 });
    drawn.beginGame();
    plain.beginGame();
    const still = { btn: () => false };
    for (let i = 0; i < 90; i++) {
      drawn.update(still);
      plain.update(still);
      drawn.draw(gfx);
    }
    const where = (w: World): string =>
      w.objects.map((o) => `${o.constructor.name}@${o.x},${o.y}`).join(' ');
    expect(where(drawn)).toBe(where(plain));
  });
});
