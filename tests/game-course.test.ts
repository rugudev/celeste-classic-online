import { describe, expect, it } from 'vitest';
import { classicCourse, MEMORIAL_TEXT } from '../src/game/classic-course.ts';
import { levelTile } from '../src/game/course.ts';
import { CART_TYPES } from '../src/game/objects/index.ts';
import { World } from '../src/game/world.ts';
import { loadCartGame, loadCartMap } from './helpers/cart.ts';

const map = loadCartMap();
const course = classicCourse(map);

describe('the classic course', () => {
  it("cuts the cart's map into its 32 rooms, in level_index order", () => {
    expect(course.levels).toHaveLength(32);
    for (let i = 0; i < 32; i++) {
      const level = course.levels[i];
      expect([level.width, level.height]).toEqual([16, 16]);
      const rx = (i % 8) * 16;
      const ry = Math.floor(i / 8) * 16;
      for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 16; x++) {
          expect(levelTile(level, x, y)).toBe(map.tiles[(ry + y) * map.width + rx + x]);
        }
      }
    }
  });

  it('puts the summit at level 30 and the title screen at room (7,3)', () => {
    expect(course.summitLevel).toBe(30);
    expect(course.titleLevel).toBe(31);
  });

  it('gives the memorial its text, at the tile it stands on', () => {
    const withProps = course.levels.flatMap((l, i) => (l.props ? [i] : []));
    expect(withProps).toEqual([11]);
    const [prop] = course.levels[11].props ?? [];
    expect(prop.text).toBe(MEMORIAL_TEXT);
    expect(levelTile(course.levels[11], prop.x, prop.y)).toBe(86);
  });

  it('reads 0 outside a level, as mget does outside the map', () => {
    const level = course.levels[0];
    expect(levelTile(level, -1, 0)).toBe(0);
    expect(levelTile(level, 0, 16)).toBe(0);
  });
});

describe('room titles', () => {
  it("are the cart's: the altitude, old site and the summit", () => {
    const w = new World(loadCartGame(), CART_TYPES);
    const title = (level: number): string => {
      w.loadLevel(level);
      return w.levelTitle();
    };
    expect(title(0)).toBe('100 m');
    expect(title(8)).toBe('900 m');
    expect(title(9)).toBe('1000 m');
    expect(title(11)).toBe('old site');
    expect(title(29)).toBe('3000 m');
    expect(title(30)).toBe('summit');
  });
});
