/**
 * The climb gauge: how far up the mountain you are. Our own code (MIT).
 *
 * This is deliberately DOM rather than something drawn into the game canvas.
 * The canvas is a faithful 128x128 PICO-8 screen and every pixel of it belongs
 * to the port; a progress bar painted over the top would cover the real thing
 * and would not have existed in the cart.
 *
 * Heights use the cart's own reckoning, the same as its room titles: the first
 * room is 100 m and each one above it is another 100, with the last named
 * rather than numbered.
 */

import { SUMMIT_LEVEL, TITLE_LEVEL } from '../game/constants.ts';
import { formatAltitude } from './runs.ts';

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  return node;
}

export class HeightBar {
  private readonly root = el('div', 'heightbar hidden');
  private readonly track = el('div', 'hb-track');
  private readonly fill = el('div', 'hb-fill');
  private readonly best = el('div', 'hb-best');
  private readonly marker = el('div', 'hb-you');
  private readonly readout = el('div', 'hb-now');

  /** Last values written, so a 60 Hz render loop does not touch the DOM. */
  private shownLevel = -1;
  private shownBest = -1;
  private visible = false;

  constructor(host: HTMLElement) {
    const cap = el('div', 'hb-cap');
    cap.textContent = 'summit';

    this.track.append(this.fill, this.best, this.marker);
    this.root.append(cap, this.track, this.readout);
    this.root.setAttribute('aria-hidden', 'true');
    host.append(this.root);
  }

  setVisible(visible: boolean): void {
    if (visible === this.visible) return;
    this.visible = visible;
    this.root.classList.toggle('hidden', !visible);
  }

  /**
   * `level` is the room you are in and `best` the highest you have ever
   * reached, both as level indices. The cart's title screen is level 31, which
   * is not part of the climb, so it reads as the bottom.
   */
  set(level: number, best: number): void {
    if (level === this.shownLevel && best === this.shownBest) return;
    this.shownLevel = level;
    this.shownBest = best;

    const climbed = level === TITLE_LEVEL ? 0 : clampLevel(level);
    const highest = clampLevel(best);

    this.fill.style.height = `${percent(climbed)}%`;
    this.marker.style.bottom = `${percent(climbed)}%`;
    this.readout.textContent = formatAltitude(climbed);

    // The best-ever line is only worth drawing while it is still ahead of you.
    const showBest = highest > climbed;
    this.best.classList.toggle('hidden', !showBest);
    if (showBest) this.best.style.bottom = `${percent(highest)}%`;
  }
}

function clampLevel(level: number): number {
  if (!Number.isFinite(level)) return 0;
  return Math.min(SUMMIT_LEVEL, Math.max(0, Math.floor(level)));
}

function percent(level: number): number {
  return (level / SUMMIT_LEVEL) * 100;
}
