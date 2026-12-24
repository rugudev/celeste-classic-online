/**
 * The box beside a solo climb: your bests on the course and, once there is one
 * to compare with, each height's time against your any% best. Our own code
 * (MIT).
 */

import { formatDelta, formatTime, type BestTime, type CourseProgress } from './bests.ts';
import { el } from './dom.ts';
import { formatAltitude } from './runs.ts';

interface SplitRow {
  readonly root: HTMLElement;
  readonly delta: HTMLElement;
  readonly time: HTMLElement;
}

export class ClimbPanel {
  readonly root = el('div', 'console-pane climb-panel');
  private readonly bests = el('div', 'climb-bests');
  private readonly highest = el('div', 'climb-highest');
  private readonly highestValue = el('b');
  private readonly note = el('p', 'climb-note', 'beat it to race your own times here');
  private readonly race = el('div', 'climb-race');
  private readonly list = el('div', 'climb-splits');
  /** The best being raced, as it was when the climb began. */
  private splits: readonly number[] = [];
  /** A row for each room after the first; the summit's stands apart, at the bottom. */
  private rows: SplitRow[] = [];

  constructor() {
    this.highest.append(el('span', '', 'highest climb'), this.highestValue);
    this.root.append(this.bests, this.highest, this.note, this.race);
  }

  /** Whether there is a best to race, which takes the box's full height. */
  get racing(): boolean {
    return this.rows.length > 0;
  }

  /** A new climb, against the times in `splits` if there are any. */
  begin(progress: CourseProgress, splits: readonly number[] | null): void {
    this.splits = splits ?? [];
    this.rows = this.splits.map((ticks, i) => {
      const level = i + 1;
      const root = el('div', level === this.splits.length ? 'climb-split summit' : 'climb-split');
      const delta = el('span', 'climb-delta');
      const time = el('span', '', formatTime({ ticks }));
      root.append(el('span', '', formatAltitude(level, this.splits.length)), delta, time);
      return { root, delta, time };
    });
    const roots = this.rows.map((row) => row.root);
    this.list.replaceChildren(...roots.slice(0, -1));
    this.race.replaceChildren(
      el('div', 'rule', 'against your best'),
      this.list,
      ...roots.slice(-1),
    );
    this.race.classList.toggle('hidden', !this.racing);
    this.setProgress(progress, splits !== null);
    this.list.scrollTop = 0;
  }

  /** Your bests, which a finish may have just changed, and whether the next climb can race one. */
  setProgress({ strawberries, any, full }: CourseProgress, raceable: boolean): void {
    const best = (label: string, time: BestTime | null): HTMLElement => {
      const box = el('div', 'climb-best');
      box.append(
        el('span', 'micro-label', label),
        el(
          'span',
          time ? 'climb-best-time' : 'climb-best-none',
          time ? formatTime(time) : 'none yet',
        ),
      );
      return box;
    };
    this.bests.replaceChildren(
      best(strawberries > 0 ? 'best any%' : 'best', any),
      ...(strawberries > 0 ? [best('best 100%', full)] : []),
    );
    // A time says more than a height, once there is one.
    this.highest.classList.toggle('hidden', any !== null);
    this.note.classList.toggle('hidden', any === null || raceable);
  }

  setHighest(level: number, summit: number): void {
    this.highestValue.textContent = formatAltitude(level, summit);
  }

  /** The climb reached `level`, `ticks` in. */
  arrive(level: number, ticks: number): void {
    const row = this.rows[level - 1];
    if (!row) return;
    const delta = ticks - this.splits[level - 1];
    row.delta.textContent = formatDelta(delta);
    row.delta.classList.toggle('ahead', delta < 0);
    row.delta.classList.toggle('behind', delta > 0);
    row.time.textContent = formatTime({ ticks });
    this.rows[level - 2]?.root.classList.remove('now');
    row.root.classList.add('passed', 'now');
    // Keep the climb in the middle of the list, with what is next in view.
    const { list } = this;
    if (row.root.parentElement === list) {
      const middle = row.root.offsetTop + row.root.offsetHeight / 2;
      list.scrollTop = middle - list.offsetTop - list.clientHeight / 2;
    }
  }
}
