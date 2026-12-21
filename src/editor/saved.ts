/**
 * Courses made in the editor, kept in this browser. Our own code (MIT).
 *
 * The editor saves its drafts here as you work, playable or not. The game
 * lists the ones that are playable alongside the courses it ships with.
 */

import type { Course } from '../game/course.ts';
import { readStored, writeStored } from '../ui/storage.ts';
import { draftFromJson, draftToJson, problems, toCourse, type Draft } from './draft.ts';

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

/** Saves `draft`, replacing any with its id, and puts it first. */
export function saveDraft(draft: Draft): void {
  const others = stored().filter((json) => draftFromJson(json)?.id !== draft.id);
  writeStored(KEY, [draftToJson(draft), ...others]);
}

export function deleteDraft(id: string): void {
  writeStored(
    KEY,
    stored().filter((json) => draftFromJson(json)?.id !== id),
  );
}

/** The drafts that can be played, as courses for the game's picker. */
export function loadPlayableCourses(): Course[] {
  return loadDrafts().flatMap((draft) => (problems(draft).length === 0 ? [toCourse(draft)] : []));
}
