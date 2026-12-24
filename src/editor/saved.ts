/**
 * Courses made in the editor, kept in this browser. Our own code (MIT).
 *
 * The editor saves its drafts here as you work, playable or not. The game
 * lists the ones that are playable alongside the courses it ships with.
 */

import type { Course } from '../game/course.ts';
import type { EncodedRoute } from '../ui/routes.ts';
import { readStored, writeStored } from '../ui/storage.ts';
import {
  draftFromJson,
  draftRoutes,
  draftToJson,
  isBlank,
  problems,
  toCourse,
  type Draft,
} from './draft.ts';

const KEY = 'celeste-classic-online.editor.drafts';

function stored(): unknown[] {
  const value = readStored(KEY);
  return Array.isArray(value) ? value : [];
}

/** Every stored draft that still reads, most recently saved first. */
export function loadDrafts(): Draft[] {
  return stored().flatMap((json) => {
    const draft = draftFromJson(json);
    return draft ? [draft] : [];
  });
}

/**
 * Saves `draft`, replacing any with its id, and puts it first. A blank one,
 * as New course makes it, is not kept: opening the editor or starting a
 * course leaves nothing behind until something is made. False if the browser
 * would not store it.
 */
export function saveDraft(draft: Draft): boolean {
  if (isBlank(draft)) return deleteDraft(draft.id);
  const others = stored().filter((json) => draftFromJson(json)?.id !== draft.id);
  return writeStored(KEY, [draftToJson(draft), ...others]);
}

/** False if it is still stored. One that never was has nothing to write. */
export function deleteDraft(id: string): boolean {
  const all = stored();
  const others = all.filter((json) => draftFromJson(json)?.id !== id);
  return others.length === all.length || writeStored(KEY, others);
}

/** A draft that can be played: its course, and the clears recorded for its rooms. */
export interface PlayableCourse {
  course: Course;
  routes: Map<number, EncodedRoute[]>;
}

/** The drafts that can be played, for the game's picker. */
export function loadPlayableCourses(): PlayableCourse[] {
  return loadDrafts().flatMap((draft) =>
    problems(draft).length === 0 && !isBlank(draft)
      ? [{ course: toCourse(draft), routes: draftRoutes(draft) }]
      : [],
  );
}
