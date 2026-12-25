/**
 * The menu Escape opens over a climb: on with it, again from the start,
 * another course, the settings or out. In a room nothing pauses, and only its
 * host has a course to change. Our own code (MIT).
 */

import { button, el } from './dom.ts';
import { pixelText } from './icons.ts';

export interface PauseMenuCallbacks {
  onResume(): void;
  /** Solo: the same course from its first room. */
  onRestart(): void;
  /** Solo: a climb of the course with this id. */
  onClimb(id: string): void;
  /** A room's host asked to change its course. */
  onSwitchCourse(): void;
  onSettings(): void;
  onLeave(): void;
}

export interface PauseCourse {
  readonly id: string;
  readonly title: string;
}

/** The course `by` places from the one with id `from`, going round at the ends. */
export function courseAfter<T extends PauseCourse>(
  courses: readonly T[],
  from: string,
  by: number,
): T | undefined {
  const at = courses.findIndex((c) => c.id === from);
  // From a course that is not among them, the first one.
  if (at < 0) return courses[0];
  return courses[(at + by + courses.length) % courses.length];
}

export class PauseMenu {
  readonly panel = el('div', 'screen pause-menu');
  private readonly root = el('div', 'overlay settings-overlay hidden');
  private readonly heading = el('h2', 'modal-heading');
  private readonly status = el('p', 'hint', 'the climb carries on while this is open');
  private readonly resume = this.item('CLIMB ON', () => this.callbacks.onResume());
  private readonly restart = this.item('START OVER', () => this.callbacks.onRestart());
  /** The next course to climb, with the ways to the others either side. */
  private readonly courseRow = el('div', 'pause-course');
  private readonly climb = this.item('', () => this.callbacks.onClimb(this.course));
  private readonly switchCourse = this.item('SWITCH COURSE', () => this.callbacks.onSwitchCourse());
  private readonly settings = this.item('SETTINGS', () => this.callbacks.onSettings());
  private courses: readonly PauseCourse[] = [];
  private playing = '';
  private course = '';
  private opened = false;

  constructor(
    host: HTMLElement,
    private readonly callbacks: PauseMenuCallbacks,
  ) {
    const step = (label: string, name: string, by: number): HTMLButtonElement => {
      const node = button('pause-step', label, () => this.step(by));
      node.setAttribute('aria-label', name);
      // The arrow keys do this from the button between them.
      node.tabIndex = -1;
      return node;
    };
    this.climb.setAttribute('aria-live', 'polite');
    this.courseRow.append(
      step('<', 'Previous course', -1),
      this.climb,
      step('>', 'Next course', 1),
    );
    this.panel.setAttribute('role', 'dialog');
    this.panel.setAttribute('aria-modal', 'true');
    this.panel.append(
      this.heading,
      this.status,
      this.resume,
      this.restart,
      this.courseRow,
      this.switchCourse,
      this.settings,
      this.item('LEAVE', () => this.callbacks.onLeave()),
    );
    this.root.append(this.panel);
    // A click on the dimmed backdrop, outside the panel, goes on with the climb.
    this.root.addEventListener('click', (e) => {
      if (e.target === this.root) this.callbacks.onResume();
    });
    host.append(this.root);
  }

  private item(label: string, onClick: () => void): HTMLButtonElement {
    return button('modal-action', label, onClick);
  }

  get isOpen(): boolean {
    return this.opened;
  }

  /** Opens over a solo climb of the course with id `playing`. */
  openSolo(courses: readonly PauseCourse[], playing: string): void {
    this.courses = courses;
    this.playing = playing;
    this.course = playing;
    this.step(1);
    this.open('paused', true, false);
  }

  openRoom(hosting: boolean): void {
    this.open('room menu', false, hosting);
  }

  private open(title: string, solo: boolean, hosting: boolean): void {
    this.heading.replaceChildren(el('span', 'sr-only', title), pixelText(title, 3));
    this.panel.setAttribute('aria-label', title);
    this.status.classList.toggle('hidden', solo);
    this.restart.classList.toggle('hidden', !solo);
    this.courseRow.classList.toggle('hidden', !solo || this.courses.length < 2);
    this.setHosting(hosting);
    this.opened = true;
    this.root.classList.remove('hidden');
    this.resume.focus();
  }

  /** Hosting can pass to someone else, or to us, while this is open. */
  setHosting(hosting: boolean): void {
    const had = document.activeElement === this.switchCourse;
    this.switchCourse.classList.toggle('hidden', !hosting);
    if (had && !hosting) this.resume.focus();
  }

  /** Marks SETTINGS, on the way back from them. */
  focusSettings(): void {
    this.settings.focus();
  }

  close(): void {
    this.opened = false;
    this.root.classList.add('hidden');
  }

  /** Whether left and right change the course here. */
  stepsCourse(on: HTMLElement | null): boolean {
    return on === this.climb;
  }

  /** Offers another course: any but the one being played, which is START OVER. */
  step(by: number): void {
    let next = courseAfter(this.courses, this.course, by);
    if (next?.id === this.playing) next = courseAfter(this.courses, next.id, by);
    if (!next) return;
    this.course = next.id;
    this.climb.textContent = `CLIMB ${next.title.toUpperCase()}`;
  }
}
