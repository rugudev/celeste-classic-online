/** The running time, deaths and strawberries of a climb, beside the game. Our own code (MIT). */

import { formatTime } from './bests.ts';
import { TICK_HZ } from '../engine/loop.ts';
import type { Course } from '../game/course.ts';
import { strawberryCount } from '../game/strawberries.ts';
import type { World } from '../game/world.ts';
import { el } from './dom.ts';
import { skullIcon, stopwatchIcon, strawberryIcon } from './icons.ts';

export class ClimbClock {
  /** Outside the game's top right corner, above the mountain. */
  readonly root = el('div', 'climb-clock');
  /** On its own beside the height in the top bar, where there is no mountain. */
  readonly time = el('span', 'climb-time');
  private readonly timeText = el('span');
  private readonly deaths = el('span', 'climb-deaths');
  private readonly deathsText = el('span');
  private readonly berries = el('span', 'climb-berries');
  private readonly berriesText = el('span');
  private course: Course | null = null;
  /** Last state shown, so a 60 Hz render loop does not touch the DOM. */
  private shown = '';

  constructor() {
    this.root.setAttribute('aria-hidden', 'true');
    this.time.append(stopwatchIcon(2), this.timeText);
    this.deaths.append(skullIcon(2), this.deathsText);
    this.berries.append(strawberryIcon(2), this.berriesText);
    this.root.append(this.time, this.deaths, this.berries);
  }

  set(world: World): void {
    if (world.course !== this.course) {
      this.course = world.course;
      this.berries.classList.toggle('hidden', strawberryCount(world.course) === 0);
    }
    const seconds = world.minutes * 60 + world.seconds;
    const { deaths } = world;
    const berries = world.fruitCount();
    const key = `${seconds}|${deaths}|${berries}`;
    if (key === this.shown) return;
    this.shown = key;
    this.timeText.textContent = formatTime({ ticks: seconds * TICK_HZ, whole: true });
    this.deathsText.textContent = String(deaths);
    this.berriesText.textContent = String(berries);
  }

  /** Takes the time back from the top bar, or leaves it to be put there. */
  setBeside(beside: boolean): void {
    this.root.classList.toggle('hidden', !beside);
    if (beside) this.root.prepend(this.time);
  }
}
