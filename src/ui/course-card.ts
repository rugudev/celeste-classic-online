/**
 * What the ways of picking a course share: the shelf, the course page and the
 * sheet over a climb. Our own code (MIT).
 */

import { el } from './dom.ts';

/** What the course picker shows of one course. */
export interface CourseCard {
  id: string;
  title: string;
  /** Rooms up to and including the summit. */
  rooms: number;
  /** Whether it carries recorded clears: the title race plays them when it is picked. */
  raced: boolean;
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
  b.title = `${course.title} · ${rooms}`;
  b.setAttribute('aria-label', `${course.title}, ${rooms}${course.raced ? ', race recorded' : ''}`);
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
