/**
 * How many strawberries a course has. Our own code, over Celeste Classic's
 * tiles by Maddy Thorson and Noel Berry. See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import type { Course, Level } from './course.ts';
import { Chest, FakeWall, FlyFruit, Fruit, Key } from './objects/index.ts';

/** Whether a room can give a strawberry. A chest only opens with a key from its own room. */
function hasStrawberry({ tiles }: Level): boolean {
  return (
    tiles.includes(Fruit.tile) ||
    tiles.includes(FlyFruit.tile) ||
    tiles.includes(FakeWall.tile) ||
    (tiles.includes(Chest.tile) && tiles.includes(Key.tile))
  );
}

/**
 * The most strawberries a climb can collect: the game counts at most one a
 * room, and the climb is over at the summit.
 */
export function strawberryCount(course: Course): number {
  return course.levels.slice(0, course.summitLevel).filter(hasStrawberry).length;
}
