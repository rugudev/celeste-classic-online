/**
 * Your records, over the title screen: every course with its mark and best
 * times, and behind each one the finished climbs still in its history. Our own code
 * (MIT).
 */

import { formatTime, runTime, type BestTime } from './bests.ts';
import { courseFrame, describeCourse, finishedMark, roomCount } from './course-card.ts';
import type { CourseCard } from './course-card.ts';
import { button, el } from './dom.ts';
import { pixelText, skullIcon, strawberryIcon } from './icons.ts';
import { loadRuns, type RunRecord } from './runs.ts';

/** `Today`, `Yesterday` or `21 Dec`, with the year if it is not this one. */
export function formatDay(at: number, now = Date.now()): string {
  const date = new Date(at);
  const today = new Date(now);
  const yesterday = new Date(now);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }),
  });
}

/** A best time, or what to say without one. */
function timeText(time: BestTime | null, without = 'none yet'): HTMLSpanElement {
  return el('span', time ? 'records-time' : 'records-none', time ? formatTime(time) : without);
}

/** A picture standing for a word, which is there for screen readers. */
function iconLabel(icon: SVGSVGElement, label: string): HTMLSpanElement {
  const node = el('span', 'records-icon');
  node.append(icon, el('span', 'sr-only', label));
  return node;
}

export class RecordsSheet {
  private readonly root = el('div', 'overlay settings-overlay records-overlay hidden');
  readonly panel = el('div', 'screen records-sheet');
  private courses: readonly CourseCard[] = [];
  private opened = false;
  /** Focus before opening, so closing hands it back. */
  private returnFocus: HTMLElement | null = null;

  constructor(
    host: HTMLElement,
    private readonly onClose: () => void,
  ) {
    this.panel.setAttribute('role', 'dialog');
    this.panel.setAttribute('aria-modal', 'true');
    this.panel.setAttribute('aria-label', 'Your records');
    this.root.append(this.panel);
    // A click on the dimmed backdrop, outside the panel, closes it.
    this.root.addEventListener('click', (e) => {
      if (e.target === this.root) this.onClose();
    });
    host.append(this.root);
  }

  get isOpen(): boolean {
    return this.opened;
  }

  /** Opens on every course, or straight on the one with id `course`. */
  open(courses: readonly CourseCard[], course?: string): void {
    if (!this.opened) {
      const active = document.activeElement;
      this.returnFocus = active instanceof HTMLElement ? active : null;
    }
    this.courses = courses;
    this.opened = true;
    this.root.classList.remove('hidden');
    const chosen = courses.find((c) => c.id === course);
    if (chosen) this.showCourse(chosen);
    else this.showAll();
  }

  close(): void {
    if (!this.opened) return;
    this.opened = false;
    this.root.classList.add('hidden');
    const back = this.returnFocus;
    this.returnFocus = null;
    if (back?.isConnected) back.focus();
  }

  /** Every course, a row each. `from` is the course just looked at, which takes the focus. */
  private showAll(from?: string): void {
    const heading = el('h2', 'records-heading');
    heading.append(el('span', 'sr-only', 'your records'), pixelText('your records', 3));
    const finished = this.courses.filter((c) => c.progress.finished).length;
    const head = el('div', 'records-head');
    head.append(
      heading,
      el('span', 'records-note', `${finished} of ${this.courses.length} finished`),
    );

    const labels = el('div', 'records-row records-labels');
    // Each row's button says all of this itself.
    labels.setAttribute('aria-hidden', 'true');
    labels.append(
      el('span', '', 'course'),
      el('span'),
      el('span', '', 'any%'),
      el('span', '', '100%'),
    );
    const rows = this.courses.map((course) => this.courseRow(course));
    const list = el('div', 'records-scroll');
    list.append(...rows);

    this.panel.replaceChildren(head, labels, list, this.actions());
    (rows.find((row) => row.dataset.id === from) ?? rows[0])?.focus();
  }

  private courseRow(course: CourseCard): HTMLButtonElement {
    const row = button('records-row', undefined, () => this.showCourse(course));
    describeCourse(row, course);
    const name = el('span', 'records-name');
    const words = el('span', 'records-words');
    words.append(
      el('span', 'records-title', course.title),
      el(
        'span',
        'records-note',
        `${roomCount(course.rooms)}${course.author ? `, by ${course.author}` : ''}`,
      ),
    );
    name.append(courseFrame(course, 'records-pic', 'course-square-art'), words);
    const mark = el('span', 'records-mark');
    mark.append(finishedMark(course.progress) ?? '');
    const { any, full, strawberries } = course.progress;
    row.append(
      name,
      mark,
      timeText(any),
      timeText(full, strawberries > 0 ? 'none yet' : 'no berries'),
    );
    return row;
  }

  /** One course: its bests, and the finished solo climbs still in its history. */
  private showCourse(course: CourseCard): void {
    const { any, full, strawberries } = course.progress;
    const heading = el('h2', 'records-title', course.title);
    const title = el('div', 'records-head');
    title.append(heading, finishedMark(course.progress) ?? '');
    const bests = el('div', 'records-bests');
    const best = (label: string, time: BestTime | null): void => {
      const box = el('div', 'records-best');
      box.append(timeText(time), el('span', 'records-note', label));
      bests.append(box);
    };
    best(strawberries > 0 ? 'any%' : 'best', any);
    if (strawberries > 0) best('100%', full);
    const words = el('div', 'records-words');
    words.append(title, bests);
    const head = el('div', 'records-course');
    head.append(courseFrame(course, 'records-pic', 'course-square-art'), words);

    const runs = loadRuns({ id: course.id, summitLevel: course.rooms - 1 }).filter(
      (run) => run.completed,
    );
    const list = el('div', 'records-scroll');
    list.append(
      runs.length > 0
        ? this.climbs(runs, course)
        : el('p', 'hint', 'No finished solo climbs of this course yet.'),
    );
    const back = button('modal-action', '< ALL RECORDS', () => this.showAll(course.id));
    this.panel.replaceChildren(
      head,
      el('h3', 'records-note', 'finished solo climbs'),
      list,
      this.actions(back),
    );
    // Too many to see at once: the keyboard has to be able to reach them to scroll.
    if (list.scrollHeight > list.clientHeight) {
      list.tabIndex = 0;
      list.setAttribute('role', 'region');
      list.setAttribute('aria-label', 'finished solo climbs');
    }
    back.focus();
  }

  private climbs(runs: readonly RunRecord[], course: CourseCard): HTMLTableElement {
    const berries = course.progress.strawberries > 0;
    const row = (kind: 'td' | 'th', cells: readonly (string | Node)[]): HTMLTableRowElement => {
      const tr = el('tr');
      tr.append(
        ...cells.map((cell) => {
          const node = el(kind);
          if (kind === 'th') (node as HTMLTableCellElement).scope = 'col';
          node.append(cell);
          return node;
        }),
      );
      return tr;
    };
    const table = el('table', 'records-climbs');
    const head = el('thead');
    head.append(
      row('th', [
        'when',
        'time',
        ...(berries ? [iconLabel(strawberryIcon(2), 'strawberries')] : []),
        iconLabel(skullIcon(2), 'deaths'),
      ]),
    );
    const body = el('tbody');
    body.append(
      ...runs.map((run) =>
        row('td', [
          formatDay(run.startedAt),
          formatTime(runTime(run)),
          ...(berries ? [String(run.berries)] : []),
          String(run.deaths),
        ]),
      ),
    );
    table.append(head, body);
    return table;
  }

  private actions(...before: HTMLButtonElement[]): HTMLDivElement {
    const actions = el('div', 'row actions');
    actions.append(
      ...before,
      button('modal-action', 'CLOSE', () => this.onClose()),
    );
    return actions;
  }
}
