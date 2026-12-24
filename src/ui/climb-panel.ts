/**
 * The box beside a solo climb: your bests on the course, and each height's time
 * against the climb you are racing (splits.ts). Our own code (MIT).
 */

import { formatDelta, formatTime, type BestTime, type CourseProgress } from './bests.ts';
import { el } from './dom.ts';
import { formatAltitude } from './runs.ts';

/** Stands for a time there is not yet. */
const UNKNOWN = '??';

interface SplitRow {
  readonly root: HTMLElement;
  readonly delta: HTMLElement;
  readonly time: HTMLElement;
}

/** What the times are of: your best, unless that one was not timed at each height. */
function raced(splits: readonly number[], summit: number, any: BestTime | null): string {
  if (splits.length === 0) return 'against your best';
  if (splits.length < summit) {
    return any ? 'against your furthest timed climb' : 'against your furthest climb';
  }
  const ticks = splits[summit - 1];
  return any && ticks > any.ticks
    ? `against your ${formatTime({ ticks })} climb`
    : 'against your best';
}

export class ClimbPanel {
  readonly root = el('div', 'console-pane climb-panel');
  private readonly bests = el('div', 'climb-bests');
  private readonly highest = el('div', 'climb-highest');
  private readonly highestValue = el('b');
  private readonly race = el('div', 'climb-race');
  private readonly heading = el('div', 'rule');
  private readonly list = el('div', 'climb-splits');
  /** The time to beat at each height, as it was when the climb began. */
  private targets: (number | undefined)[] = [];
  /** A row for each room after the first; the summit's stands apart, at the bottom. */
  private rows: SplitRow[] = [];

  constructor() {
    this.highest.append(el('span', '', 'highest climb'), this.highestValue);
    this.root.append(this.bests, this.highest, this.race);
  }

  /** A new climb of a course with its top at `summit`, against the times in `splits`. */
  begin(summit: number, progress: CourseProgress, splits: readonly number[]): void {
    const { any } = progress;
    this.targets = Array.from({ length: summit }, (_, i) => splits[i]);
    // A best from before heights were timed still says when to be at the top.
    if (summit > 0) this.targets[summit - 1] ??= any?.ticks;

    this.rows = this.targets.map((ticks, i) => {
      const root = el('div', i + 1 === summit ? 'climb-split summit' : 'climb-split');
      const delta = el('span', 'climb-delta');
      const time = el('span', '', ticks === undefined ? UNKNOWN : formatTime({ ticks }));
      root.append(el('span', '', formatAltitude(i + 1, summit)), delta, time);
      return { root, delta, time };
    });
    const roots = this.rows.map((row) => row.root);
    this.heading.textContent = raced(splits, summit, any);
    this.list.replaceChildren(...roots.slice(0, -1));
    this.race.replaceChildren(this.heading, this.list, ...roots.slice(-1));
    this.race.classList.toggle('hidden', summit === 0);
    this.setProgress(progress);
    this.list.scrollTop = 0;
  }

  /** Your bests, which a finish may have just changed. */
  setProgress({ strawberries, any, full }: CourseProgress): void {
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
  }

  setHighest(level: number, summit: number): void {
    this.highestValue.textContent = formatAltitude(level, summit);
  }

  /** The climb reached `level`, `ticks` in. */
  arrive(level: number, ticks: number): void {
    const row = this.rows[level - 1];
    if (!row) return;
    const target = this.targets[level - 1];
    if (target !== undefined) {
      const delta = ticks - target;
      row.delta.textContent = formatDelta(delta);
      row.delta.classList.toggle('ahead', delta < 0);
      row.delta.classList.toggle('behind', delta > 0);
    }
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
