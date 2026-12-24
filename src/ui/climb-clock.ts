/** The running time and deaths of a climb, beside the game. Our own code (MIT). */

import { formatTime } from './bests.ts';
import { TICK_HZ } from '../engine/loop.ts';
import { el } from './dom.ts';
import { skullIcon, stopwatchIcon } from './icons.ts';

export class ClimbClock {
  /** Outside the game's top right corner, above the mountain. */
  readonly root = el('div', 'climb-clock');
  /** On its own beside the height in the top bar, where there is no mountain. */
  readonly time = el('span', 'climb-time');
  private readonly timeText = el('span');
  private readonly deaths = el('span', 'climb-deaths');
  private readonly deathsText = el('span');
  /** Last state shown, so a 60 Hz render loop does not touch the DOM. */
  private shown = '';

  constructor() {
    this.root.setAttribute('aria-hidden', 'true');
    this.time.append(stopwatchIcon(2), this.timeText);
    this.deaths.append(skullIcon(2), this.deathsText);
    this.root.append(this.time, this.deaths);
  }

  set(seconds: number, deaths: number): void {
    const key = `${seconds}|${deaths}`;
    if (key === this.shown) return;
    this.shown = key;
    this.timeText.textContent = formatTime({ ticks: seconds * TICK_HZ, whole: true });
    this.deathsText.textContent = String(deaths);
  }

  /** Takes the time back from the top bar, or leaves it to be put there. */
  setBeside(beside: boolean): void {
    this.root.classList.toggle('hidden', !beside);
    if (beside) this.root.prepend(this.time);
  }
}
