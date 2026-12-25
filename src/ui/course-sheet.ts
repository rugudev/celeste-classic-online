/**
 * Switching to another course over the climb: a room's host, or a solo
 * climber. Our own code (MIT).
 *
 * Switching starts the climb again at the first room, so a square only lights
 * up when clicked: SWITCH is what does it, and a stray click costs nothing.
 */

import type { CourseCard } from './course-card.ts';
import { CourseGrid } from './course-grid.ts';
import { button, el } from './dom.ts';
import { pixelText } from './icons.ts';

export interface CourseSheetCallbacks {
  /** `id` was chosen. The sheet has closed. */
  onSwitch(id: string): void;
  onClose(): void;
}

export class CourseSheet {
  private readonly root = el('div', 'overlay settings-overlay hidden');
  readonly panel = el('div', 'screen course-sheet course-page');
  private readonly grid = new CourseGrid(() => this.syncSwitch());
  private readonly status = el('p', 'hint');
  private readonly switchButton = button('primary modal-cta', 'SWITCH', () => this.switch());
  /** The course the room plays, which SWITCH would not change. */
  private playing = '';
  private opened = false;
  /** Focus before opening, so closing hands it back. */
  private returnFocus: HTMLElement | null = null;

  constructor(
    host: HTMLElement,
    private readonly callbacks: CourseSheetCallbacks,
  ) {
    const heading = el('h2', 'modal-heading');
    heading.append(el('span', 'sr-only', 'course'), pixelText('course', 3));
    const status = this.status;
    const cancel = button('modal-action', 'CANCEL', () => this.callbacks.onClose());
    const actions = el('div', 'row actions');
    actions.append(cancel, this.switchButton);

    this.panel.setAttribute('role', 'dialog');
    this.panel.setAttribute('aria-modal', 'true');
    this.panel.setAttribute('aria-label', "the room's course");
    this.panel.append(
      heading,
      status,
      this.grid.tabs,
      this.grid.search,
      this.grid.scroll,
      this.grid.bests,
      actions,
    );
    this.root.append(this.panel);
    // A click on the dimmed backdrop, outside the panel, closes the sheet.
    this.root.addEventListener('click', (e) => {
      if (e.target === this.root) this.callbacks.onClose();
    });
    host.append(this.root);
  }

  get isOpen(): boolean {
    return this.opened;
  }

  /** Opens on the courses to choose from, the one being played lit; `note` says what switching does. */
  open(courses: readonly CourseCard[], playing: string, note: string): void {
    this.status.textContent = note;
    if (!this.opened) {
      const active = document.activeElement;
      this.returnFocus = active instanceof HTMLElement ? active : null;
    }
    this.playing = playing;
    this.grid.setCourses(courses, playing);
    this.syncSwitch();
    this.opened = true;
    this.root.classList.remove('hidden');
    this.grid.focusChosen();
  }

  close(): void {
    if (!this.opened) return;
    this.opened = false;
    this.root.classList.add('hidden');
    const back = this.returnFocus;
    this.returnFocus = null;
    if (back?.isConnected) back.focus();
  }

  /** On to SWITCH, if the square picked is one to switch to. */
  focusSwitch(): void {
    this.switchButton.focus();
  }

  private syncSwitch(): void {
    const chosen = this.grid.selected;
    this.switchButton.disabled = chosen === '' || chosen === this.playing;
  }

  private switch(): void {
    const chosen = this.grid.selected;
    if (chosen === '' || chosen === this.playing) return;
    this.close();
    this.callbacks.onSwitch(chosen);
  }
}
