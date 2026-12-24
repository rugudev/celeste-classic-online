/**
 * What the ways of picking a course share: the shelf, the course page and the
 * sheet over a climb. Our own code (MIT).
 */

import { bestTimes, type CourseProgress } from './bests.ts';
import { el } from './dom.ts';
import { strawberryIcon } from './icons.ts';

/** What the course picker shows of one course. */
export interface CourseCard {
  id: string;
  title: string;
  /** Who made it, or '' if it does not say. */
  author: string;
  /** Rooms up to and including the summit. */
  rooms: number;
  /** Whether you have finished it, and your best times. */
  progress: CourseProgress;
  /** Made in the editor, by you or by a friend, rather than shipped with the game. */
  custom: boolean;
  /** Its first room, as a picture (a data URL), or '' for none. */
  picture: string;
}

/** The categories courses are shown by. */
export type CourseFilter = 'all' | 'builtin' | 'custom';

export function inFilter(course: CourseCard, filter: CourseFilter): boolean {
  return filter === 'all' || course.custom === (filter === 'custom');
}

/** Every category, in the order it is offered, with how many courses it has. */
export function courseFilters(
  courses: readonly CourseCard[],
): { filter: CourseFilter; label: string; count: number }[] {
  const count = (filter: CourseFilter): number => courses.filter((c) => inFilter(c, filter)).length;
  return [
    { filter: 'all', label: 'ALL', count: count('all') },
    { filter: 'builtin', label: 'BUILT-IN', count: count('builtin') },
    { filter: 'custom', label: 'CUSTOM', count: count('custom') },
  ];
}

export function roomCount(rooms: number): string {
  return `${rooms} ${rooms === 1 ? 'room' : 'rooms'}`;
}

/** Marks `b` as the button that picks `course`, and says what it is. */
export function describeCourse(b: HTMLButtonElement, course: CourseCard): void {
  const rooms = roomCount(course.rooms);
  b.dataset.id = course.id;
  const { finished, full } = course.progress;
  const state = full ? ['finished with every strawberry'] : finished ? ['finished'] : [];
  const times = bestsText(course);
  const by = course.author ? [`by ${course.author}`] : [];
  const parts = [course.title, ...by, rooms, ...state, ...(times ? [times] : [])];
  b.title = parts.join(' · ');
  b.setAttribute('aria-label', parts.join(', '));
}

/**
 * The mark of a finished course: a tick, or with every strawberry collected a
 * strawberry instead, as that is a finish too. Null if it is not finished.
 */
export function finishedMark(progress: CourseProgress): HTMLSpanElement | null {
  if (progress.full) {
    const mark = el('span', 'course-done course-done-full');
    mark.append(strawberryIcon(2));
    return mark;
  }
  return progress.finished ? el('span', 'course-done', '✓') : null;
}

/** Your best times on `course` in words, or '' without any. */
export function bestsText({ progress }: CourseCard): string {
  return bestTimes(progress)
    .map(({ label, time }) => `${label.toLowerCase()} ${time}`)
    .join(', ');
}

/** Fills `line` with your best times on `course`, or leaves it empty if there are none. */
export function showBests(line: HTMLElement, course: CourseCard | undefined): void {
  const times = course ? bestTimes(course.progress) : [];
  line.replaceChildren(
    ...times.map(({ label, time }) => {
      const best = el('span', 'course-best');
      best.append(el('span', 'course-best-label', label), ` ${time}`);
      return best;
    }),
  );
}

/** What a course's tag says: who made it, or without a name only which kind it is. */
export function authorText({ author, custom }: CourseCard): string {
  return (author || (custom ? 'custom' : 'built-in')).toUpperCase();
}

/** Fills `tag` with who made `course`, in the colour of a built-in or a custom one. */
export function showAuthor(tag: HTMLElement, course: CourseCard, ...text: (Node | string)[]): void {
  tag.classList.add('course-author');
  tag.classList.toggle('course-author-custom', course.custom);
  tag.replaceChildren(...(text.length > 0 ? text : [authorText(course)]));
}

/** A frame around the course's first room, empty if it has no picture. */
export function courseFrame(
  course: CourseCard,
  frameClass: string,
  artClass: string,
): HTMLSpanElement {
  const frame = el('span', frameClass);
  if (course.picture) {
    const art = el('img', artClass);
    art.src = course.picture;
    art.alt = '';
    frame.append(art);
  }
  return frame;
}

/** A way to the course editor. In its own tab, so the game (and any room it is in) stays open. */
export function editorLink(className: string): HTMLAnchorElement {
  const link = el('a', className);
  link.href = './editor.html';
  link.target = '_blank';
  link.rel = 'noopener';
  return link;
}
