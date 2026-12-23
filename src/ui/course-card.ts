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
  /** Rooms up to and including the summit. */
  rooms: number;
  /** Whether you have finished it, and your best times. */
  progress: CourseProgress;
  /** Made in this browser's editor, rather than shipped with the game. */
  mine: boolean;
  /** Its first room, as a picture (a data URL), or '' for none. */
  picture: string;
}

/** The categories courses are shown by. */
export type CourseFilter = 'all' | 'builtin' | 'mine';

export function inFilter(course: CourseCard, filter: CourseFilter): boolean {
  return filter === 'all' || course.mine === (filter === 'mine');
}

/** Every category, in the order it is offered, with how many courses it has. */
export function courseFilters(
  courses: readonly CourseCard[],
): { filter: CourseFilter; label: string; count: number }[] {
  const count = (filter: CourseFilter): number => courses.filter((c) => inFilter(c, filter)).length;
  return [
    { filter: 'all', label: 'ALL', count: count('all') },
    { filter: 'builtin', label: 'BUILT-IN', count: count('builtin') },
    { filter: 'mine', label: 'YOURS', count: count('mine') },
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
  const parts = [course.title, rooms, ...state, ...(times ? [times] : [])];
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
