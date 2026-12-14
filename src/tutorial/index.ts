/**
 * The tutorial: a short course of lessons that runs on the cart's own
 * simulation, in a map of its own. Our own code (MIT).
 */

import { Platform, TYPES } from '../game/objects/index.ts';
import { LessonTitle } from './lesson-title.ts';
import { LESSONS } from './rooms.ts';

export { buildTutorialMap } from './map.ts';
export { LESSONS } from './rooms.ts';

/** How many rooms the course has. Leaving the last one finishes it. */
export const LESSON_COUNT = LESSONS.length;

/** What a `World` needs to play the tutorial: the cart's types, our titles. */
export const TUTORIAL_TYPES = {
  types: TYPES,
  roomTitleType: LessonTitle,
  platformType: Platform,
} as const;
