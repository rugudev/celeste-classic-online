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
  /** A solo climber or a room's host asked for the courses to choose from. */
  onChangeCourse(): void;
  onSettings(): void;
  onLeave(): void;
}

export class PauseMenu {
  readonly panel = el('div', 'screen pause-menu');
  private readonly root = el('div', 'overlay settings-overlay hidden');
  private readonly heading = el('h2', 'modal-heading');
  private readonly status = el('p', 'hint', 'the climb carries on while this is open');
  private readonly resume = this.item('CONTINUE', () => this.callbacks.onResume());
  private readonly restart = this.item('RESTART COURSE', () => this.callbacks.onRestart());
  /** For a solo climber, or a room's host. */
  private readonly changeCourse = this.item('CHANGE COURSE', () => this.callbacks.onChangeCourse());
  private readonly settings = this.item('SETTINGS', () => this.callbacks.onSettings());
  private opened = false;

  constructor(
    host: HTMLElement,
    private readonly callbacks: PauseMenuCallbacks,
  ) {
    this.panel.setAttribute('role', 'dialog');
    this.panel.setAttribute('aria-modal', 'true');
    this.panel.append(
      this.heading,
      this.status,
      this.resume,
      this.restart,
      this.changeCourse,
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

  /** Opens over a solo climb; `others` is whether there is another course to change to. */
  openSolo(others: boolean): void {
    this.open('paused', true, others);
  }

  openRoom(hosting: boolean): void {
    this.open('room menu', false, hosting);
  }

  private open(title: string, solo: boolean, canChange: boolean): void {
    this.heading.replaceChildren(el('span', 'sr-only', title), pixelText(title, 3));
    this.panel.setAttribute('aria-label', title);
    this.status.classList.toggle('hidden', solo);
    this.restart.classList.toggle('hidden', !solo);
    this.changeCourse.classList.toggle('hidden', !canChange);
    this.opened = true;
    this.root.classList.remove('hidden');
    this.resume.focus();
  }

  /** Hosting can pass to someone else, or to us, while this is open. */
  setHosting(hosting: boolean): void {
    const had = document.activeElement === this.changeCourse;
    this.changeCourse.classList.toggle('hidden', !hosting);
    if (had && !hosting) this.resume.focus();
  }

  /** Marks CHANGE COURSE, on the way back from the courses. */
  focusChangeCourse(): void {
    this.changeCourse.focus();
  }

  /** Marks SETTINGS, on the way back from them. */
  focusSettings(): void {
    this.settings.focus();
  }

  close(): void {
    this.opened = false;
    this.root.classList.add('hidden');
  }
}
