/**
 * Every course as a square of its first room, the chosen one lit: on the
 * title card for solo play and hosting, and over a room for its host to
 * switch it. Our own code (MIT).
 */

import { button, el } from './dom.ts';
import { flagIcon } from './icons.ts';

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

type CourseTab = 'all' | 'builtin' | 'mine';

/** Squares to a row; up and down move by this many. */
const GRID_COLUMNS = 3;
/** Past this many courses the picker offers a search field. */
const SEARCH_FROM = 9;

export function roomCount(rooms: number): string {
  return `${rooms} ${rooms === 1 ? 'room' : 'rooms'}`;
}

export class CourseGrid {
  /** The tabs, the search and the squares, without the strip under them. */
  readonly tabs = el('div', 'course-tabs');
  readonly search = el('input', 'field course-search');
  /** The squares, in an area of their own that scrolls. */
  readonly scroll = el('div', 'course-scroll');
  private readonly grid = el('div', 'course-grid');
  private readonly none = el('p', 'hint', 'No course matches.');
  private courses: readonly CourseCard[] = [];
  private chosen = '';
  private tab: CourseTab = 'all';

  /** `onPick` is called for a square other than the chosen one. */
  constructor(private readonly onPick: (id: string) => void) {
    this.tabs.setAttribute('role', 'group');
    this.tabs.setAttribute('aria-label', 'Show');
    this.search.type = 'search';
    this.search.placeholder = 'search courses';
    this.search.setAttribute('aria-label', 'Search courses');
    this.search.addEventListener('input', () => this.fillGrid());
    this.grid.setAttribute('role', 'group');
    this.grid.setAttribute('aria-label', 'Courses');
    this.grid.addEventListener('keydown', (e) => this.moveInGrid(e));
    this.scroll.append(this.grid, this.none);
  }

  /** The course chosen, or '' for none of these. */
  get selected(): string {
    return this.chosen;
  }

  get selectedCard(): CourseCard | undefined {
    return this.courses.find((c) => c.id === this.chosen);
  }

  /** The courses to choose between, and which is chosen ('' for none of them). */
  setCourses(courses: readonly CourseCard[], selected: string): void {
    this.courses = courses;
    this.chosen = courses.some((c) => c.id === selected) ? selected : '';
    this.search.classList.toggle('hidden', courses.length < SEARCH_FROM);
    this.fillTabs();
    this.fillGrid();
  }

  /** Lights another square, without calling `onPick`. */
  select(id: string): void {
    this.chosen = id;
    this.markChosen();
  }

  /** Puts the focus on the chosen square, or the first if none is. */
  focusChosen(): void {
    const all = this.squares();
    (all.find((b) => b.getAttribute('aria-pressed') === 'true') ?? all[0])?.focus();
  }

  private squares(): HTMLButtonElement[] {
    return [...this.grid.querySelectorAll<HTMLButtonElement>('button.course-square')];
  }

  /** The arrow keys move between squares, a row at a time for up and down. */
  private moveInGrid(e: KeyboardEvent): void {
    const step: Partial<Record<string, number>> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -GRID_COLUMNS,
      ArrowDown: GRID_COLUMNS,
    };
    const by = step[e.key];
    if (by === undefined) return;
    const all = this.squares();
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = at < 0 ? undefined : all[at + by];
    if (next) {
      next.focus();
      e.preventDefault();
    }
  }

  private pick(id: string): void {
    if (id === this.chosen) return;
    this.select(id);
    this.onPick(id);
  }

  /** The tabs, only once there are courses of your own to tell apart. */
  private fillTabs(): void {
    const mine = this.courses.filter((c) => c.mine).length;
    const tabs: readonly [CourseTab, string, number][] = [
      ['all', 'ALL', this.courses.length],
      ['builtin', 'BUILT-IN', this.courses.length - mine],
      ['mine', 'YOURS', mine],
    ];
    if (mine === 0) this.tab = 'all';
    this.tabs.classList.toggle('hidden', mine === 0);
    this.tabs.replaceChildren(
      ...tabs.map(([tab, label, count]) => {
        const b = button('course-tab', undefined, () => {
          this.tab = tab;
          this.fillTabs();
          this.fillGrid();
        });
        b.setAttribute('aria-pressed', String(tab === this.tab));
        b.append(label, el('span', 'course-tab-count', ` ${count}`));
        return b;
      }),
    );
  }

  /** The squares the tab and the search let through. */
  private fillGrid(): void {
    const query = this.search.value.trim().toLowerCase();
    const shown = this.courses.filter(
      (c) =>
        (this.tab === 'all' || c.mine === (this.tab === 'mine')) &&
        c.title.toLowerCase().includes(query),
    );
    this.grid.replaceChildren(
      ...shown.map((course) => {
        const b = button('course-square', undefined, () => this.pick(course.id));
        b.dataset.id = course.id;
        const rooms = roomCount(course.rooms);
        b.title = `${course.title} · ${rooms}`;
        b.setAttribute(
          'aria-label',
          `${course.title}, ${rooms}${course.raced ? ', race recorded' : ''}`,
        );
        const pic = el('span', 'course-square-pic');
        if (course.picture) {
          const art = el('img', 'course-square-art');
          art.src = course.picture;
          art.alt = '';
          pic.append(art);
        }
        if (course.raced) pic.append(el('span', 'course-raced', '✓'));
        // How long a climb it is: the summit flag and the number of rooms.
        const size = el('span', 'course-rooms');
        size.append(flagIcon(2), String(course.rooms));
        pic.append(size);
        b.append(pic, el('span', 'course-square-name', course.title));
        return b;
      }),
    );
    this.none.classList.toggle('hidden', shown.length > 0);
    this.markChosen();
  }

  private markChosen(): void {
    for (const b of this.squares()) {
      b.setAttribute('aria-pressed', String(b.dataset.id === this.chosen));
    }
  }
}
