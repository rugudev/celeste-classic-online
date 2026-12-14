/**
 * The tutorial's stand-in for `room_title`: names the lesson when its room
 * opens, and leaves its hint on screen for as long as the room is open. Our
 * own code (MIT).
 *
 * Two objects, because they belong at different depths. The banner is drawn
 * over everything, as `room_title` is, but only for a moment. The hint stays,
 * so it is drawn over the terrain but under every object: it must never hide
 * the climber, or a spring or balloon the lesson is about.
 *
 * Their clocks move in `updateLate`, as `room_title`'s does, so drawing them
 * changes nothing.
 */

import type { Gfx } from '../engine/gfx.ts';
import { GameObject } from '../game/object.ts';
import { LESSONS, type Lesson } from './rooms.ts';

/** Ticks the banner stays up; the cart's room title shows for about a second. */
const BANNER_TICKS = 45;
/** Ticks of nothing first, as `room_title` waits before it draws. */
const BANNER_DELAY = 5;
/** The PICO-8 font is 4px a character, including the gap. */
const CHAR_W = 4;

/** Text centred on the screen, on a black band. */
function printCentred(g: Gfx, text: string, y: number, colour: number): void {
  const w = text.length * CHAR_W;
  const x = Math.floor((128 - w) / 2);
  g.rectfill(x - 2, y - 2, x + w, y + 6, 0);
  g.print(text, x, y, colour);
}

/** The lesson of the room the world is in, if it is one. */
function lessonOf(obj: GameObject): Lesson | undefined {
  return LESSONS[obj.world.levelIndex()];
}

/** The hint: over the terrain, under every object, for the whole room. */
export class LessonHint extends GameObject {
  override init(): void {
    this.collideable = false;
  }

  override draw(g: Gfx): void {
    const lesson = lessonOf(this);
    if (!lesson) return;
    lesson.hint.forEach((line, i) => printCentred(g, line, lesson.hintY + i * 8, 7));
  }
}

/** The banner: the lesson's number and name, briefly, over everything. */
export class LessonTitle extends GameObject {
  shown = 0;

  override init(): void {
    this.collideable = false;
    const hint = this.world.initObject(LessonHint, 0, 0);
    // First in the list, so the first of the objects drawn after the terrain.
    // It neither moves nor collides, so where it sits changes nothing else.
    const { objects } = this.world;
    if (hint && objects.indexOf(hint) > 0) {
      objects.splice(objects.indexOf(hint), 1);
      objects.unshift(hint);
    }
  }

  override updateLate(): void {
    this.shown += 1;
    if (this.shown >= BANNER_TICKS) this.world.destroyObject(this);
  }

  override draw(g: Gfx): void {
    const lesson = lessonOf(this);
    if (!lesson || this.shown <= BANNER_DELAY) return;
    g.rectfill(16, 54, 112, 74, 0);
    printCentred(g, `lesson ${this.world.levelIndex() + 1} of ${LESSONS.length}`, 58, 6);
    printCentred(g, lesson.name, 66, 7);
  }
}
