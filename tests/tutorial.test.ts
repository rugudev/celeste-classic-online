import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Gfx } from '../src/engine/gfx.ts';
import { PlayerSpawn } from '../src/game/objects/index.ts';
import type { MapData } from '../src/game/types.ts';
import { World } from '../src/game/world.ts';
import { buildTutorialMap, LESSON_COUNT, LESSONS, TUTORIAL_TYPES } from '../src/tutorial/index.ts';
import { lessonTiles } from '../src/tutorial/map.ts';
import { decodeRoute, type EncodedRoute } from '../src/ui/routes.ts';
import { routeFinishes, TUTORIAL_SEED } from '../tools/check-tutorial.ts';
import { loadCartMap } from './helpers/cart.ts';

const here = dirname(fileURLToPath(import.meta.url));
const recorded = JSON.parse(readFileSync(resolve(here, 'tutorial-routes.json'), 'utf8')) as {
  seed: number;
  routes: Record<string, EncodedRoute>;
};

const map = buildTutorialMap(loadCartMap().flags);

describe('the tutorial', () => {
  it('has at most ten rooms, each with one place to land', () => {
    expect(LESSON_COUNT).toBeGreaterThan(0);
    expect(LESSON_COUNT).toBeLessThanOrEqual(10);
    for (const lesson of LESSONS) {
      const spawns = lessonTiles(lesson).filter((t) => t === 1);
      expect(spawns, lesson.name).toHaveLength(1);
    }
  });

  it('keeps its hints on screen and short enough to fit', () => {
    for (const lesson of LESSONS) {
      expect(lesson.hint.length).toBeLessThanOrEqual(2);
      for (const line of lesson.hint) expect(line.length * 4, line).toBeLessThanOrEqual(124);
      expect(lesson.hintY).toBeGreaterThanOrEqual(2);
      expect(lesson.hintY + lesson.hint.length * 8).toBeLessThanOrEqual(128);
    }
  });

  it('leaves the rest of the map empty, so the last room leads nowhere', () => {
    const world = new World(map, { ...TUTORIAL_TYPES });
    world.loadRoom(LESSON_COUNT % 8, Math.floor(LESSON_COUNT / 8));
    expect(world.objects.some((o) => o instanceof PlayerSpawn)).toBe(false);
  });

  // The routes come from `npm run tutorial`, which also checks the rooms ask
  // for the right skills. Rerun it after changing a room.
  it('was checked with the rooms as they are', () => {
    expect(recorded.seed).toBe(TUTORIAL_SEED);
    expect(Object.keys(recorded.routes)).toHaveLength(LESSON_COUNT);
  });

  for (let level = 0; level < LESSON_COUNT; level++) {
    it(`can be finished: lesson ${level + 1}, ${LESSONS[level].name}`, () => {
      const route = recorded.routes[String(level)];
      expect(route).toBeDefined();
      expect(routeFinishes(map, level, decodeRoute(route))).toBe(true);
    });
  }

  // A screen is made once, with the cart's map; the tutorial's rooms were
  // drawn with the mountain's terrain on top of them until worlds said which
  // map was theirs.
  it('draws its own rooms on a screen made for the cart', () => {
    const cart = loadCartMap();
    // Every sprite pixel lit, so any tile at all shows up on screen.
    const sprites = new Uint8Array(128 * 128).fill(7);
    const screenFor = (tiles: MapData): Gfx =>
      new Gfx({
        sprites,
        flags: cart.flags,
        tiles: tiles.tiles,
        mapWidth: tiles.width,
        mapHeight: tiles.height,
      });
    const shared = screenFor(cart);
    const own = screenFor(map);
    for (let level = 0; level < LESSON_COUNT; level++) {
      const world = new World(map, { ...TUTORIAL_TYPES, seed: 5 });
      world.loadRoom(level % 8, Math.floor(level / 8));
      world.update({ btn: () => false });
      world.draw(shared);
      world.draw(own);
      expect(Array.from(shared.screen), LESSONS[level].name).toEqual(Array.from(own.screen));
    }
  });

  it('draws its lesson without changing the simulation', () => {
    const cart = loadCartMap();
    const gfx = new Gfx({
      sprites: new Uint8Array(128 * 128),
      flags: cart.flags,
      tiles: map.tiles,
      mapWidth: map.width,
      mapHeight: map.height,
    });
    const drawn = new World(map, { ...TUTORIAL_TYPES, seed: 3 });
    const plain = new World(map, { ...TUTORIAL_TYPES, seed: 3 });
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
