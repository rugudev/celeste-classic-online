/**
 * WATCH, RECORD and PLAY, each with a count on its corner, and the checks that
 * drop down under the last two. Our own code (MIT).
 */

import { button, el } from '../ui/dom.ts';
import { editorIcon } from '../ui/icons.ts';
import { problems, type Draft } from './draft.ts';
import type { RunMode } from './playtest.ts';

function slot(...children: HTMLElement[]): HTMLElement {
  const node = el('span', 'ed-run-slot');
  node.append(...children);
  return node;
}

/** The box of checks under a button. */
function checksUnder(title: string, list: HTMLElement): HTMLElement {
  const pop = el('div', 'ed-checks-pop');
  const box = el('div', 'ed-checks-box');
  box.append(el('span', 'ed-label', title), list);
  pop.append(box);
  return pop;
}

function check(kind: 'good' | 'bad' | 'bad stops', text: string): HTMLLIElement {
  const li = el('li', kind);
  const mark = el('span', 'ed-check-mark');
  mark.append(editorIcon(kind === 'good' ? 'check' : 'warn'));
  li.append(mark, text);
  return li;
}

/** A count on a button's corner, gone at zero. */
function showBadge(badge: HTMLElement, count: number, title: string): void {
  badge.textContent = String(count);
  badge.classList.toggle('hidden', count === 0);
  badge.title = title;
}

export class RunBar {
  readonly node = el('div', 'ed-start');
  private readonly buttons: Readonly<Record<RunMode, HTMLButtonElement>>;
  /** On WATCH: how many clears the room shown has. */
  private readonly watchBadge = el('span', 'ed-badge quiet hidden');
  /** On RECORD: the rooms without a recorded clear. */
  private readonly clearsBadge = el('span', 'ed-badge hidden');
  /** On PLAY: what stops the course running. */
  private readonly problemsBadge = el('span', 'ed-badge blocking hidden');
  /** The checks: all of them under RECORD; under PLAY, only what stops it. */
  private readonly checks = el('ul', 'ed-checks-list');
  private readonly stops = el('ul', 'ed-checks-list');
  private readonly recordSlot: HTMLElement;
  private readonly playSlot: HTMLElement;

  constructor(onRun: (mode: RunMode) => void) {
    const run = (mode: RunMode): HTMLButtonElement =>
      button(`ed-tool ed-run ed-${mode}`, undefined, () => onRun(mode));
    this.buttons = { watch: run('watch'), record: run('record'), play: run('play') };
    const { watch, record, play } = this.buttons;
    this.recordSlot = slot(record, this.clearsBadge, checksUnder('checks', this.checks));
    this.playSlot = slot(play, this.problemsBadge, checksUnder('stops it running', this.stops));
    this.node.append(slot(watch, this.watchBadge), this.recordSlot, this.playSlot);
    // Checks pinned open close at a click anywhere else.
    window.addEventListener('pointerdown', (e) => {
      for (const node of [this.recordSlot, this.playSlot]) {
        if (!node.contains(e.target as Node)) node.classList.remove('open');
      }
    });
  }

  /** Pins open the checks that say why a run cannot start. */
  openChecks(mode: RunMode): void {
    (mode === 'play' ? this.playSlot : this.recordSlot).classList.add('open');
  }

  /**
   * Each button turns into STOP while it runs, and the others wait. `clears`
   * is how many the room shown has. The summit has no way out, so it has
   * nothing to record.
   */
  showRun(running: RunMode | null, clears: number, summit: boolean): void {
    for (const mode of ['watch', 'record', 'play'] as const) {
      const b = this.buttons[mode];
      const on = running === mode;
      b.replaceChildren(
        editorIcon(on ? 'stop' : mode),
        el('span', undefined, on ? 'STOP' : mode.toUpperCase()),
      );
      b.classList.toggle('running', on);
      const nothing = (mode === 'record' && summit) || (mode === 'watch' && clears === 0);
      b.disabled = !on && (running !== null || nothing);
    }
    const { watch, record, play } = this.buttons;
    showBadge(
      this.watchBadge,
      clears,
      `${clears} recorded ${clears === 1 ? 'clear' : 'clears'} of this room`,
    );
    watch.title =
      running === 'watch'
        ? 'Stop watching (F7 or Esc)'
        : clears === 0
          ? 'No recorded clear of this room to watch: RECORD one'
          : "Watch this room's recorded clears, as the title race plays them (F7)";
    play.title =
      running === 'play' ? 'Stop (F5 or Esc)' : 'Play from this room; nothing is recorded (F5)';
    record.title =
      running === 'record'
        ? 'Stop recording (F6 or Esc)'
        : summit
          ? 'The summit has no way out, so nothing to record'
          : `${clears > 0 ? 'Record this room again, replacing its clear' : 'Record a clear of this room'}: play it alone, and get out (F6)`;
  }

  /** The checks, and a count on each button: rooms without a clear, and what stops it. */
  showChecks(draft: Draft): void {
    const found = problems(draft);
    const rooms = draft.levels.length - 1;
    const cleared = draft.levels.slice(0, rooms).filter((l) => l.routes.length > 0).length;
    const missing = rooms - cleared;
    const stops = (): HTMLLIElement[] => found.map((p) => check('bad stops', p));

    const all = found.length === 0 ? [check('good', 'In the course picker')] : stops();
    if (rooms > 0) {
      all.push(
        missing === 0
          ? check('good', `All ${rooms} rooms have a recorded clear`)
          : check(
              'bad',
              `${cleared} of ${rooms} rooms have a recorded clear (optional: RECORD a room to keep one; the title race plays them)`,
            ),
      );
    }
    this.checks.replaceChildren(...all);
    // PLAY's box is not there when nothing stops it.
    this.stops.replaceChildren(...stops());
    this.playSlot.classList.toggle('no-checks', found.length === 0);
    showBadge(
      this.clearsBadge,
      missing,
      `${missing} ${missing === 1 ? 'room has' : 'rooms have'} no recorded clear`,
    );
    showBadge(
      this.problemsBadge,
      found.length,
      `${found.length} ${found.length === 1 ? 'thing stops' : 'things stop'} the course from running`,
    );
  }
}
