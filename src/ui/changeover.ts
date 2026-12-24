/**
 * The change from the landing page into a climb, and back.
 *
 * The chosen cartridge is plugged into the rail; the first room opens over the
 * title race in a circle from its slot; and everything else new comes in to
 * take the place of what was there: the panel over the card, the counters, the
 * buttons, the keys. Leaving goes the other way.
 *
 * It is only ever looked at. The climb begins as the cartridge clicks in, and
 * the whole room is showing before the climber has finished jumping in: what
 * still arrives on the page after that never holds up the game. What moves on
 * the page is in changeover.css, which counts in the same ticks. Our own code
 * (MIT).
 */

import { SCREEN_W } from '../engine/gfx.ts';
import { TICK_MS } from '../engine/loop.ts';
import { el } from './dom.ts';

/** From the press until the cartridge is home, in ticks. */
export const PLUG_TICKS = 19;
/** From then until everything has settled. */
export const START_TICKS = 38;
/** The whole way back. */
export const END_TICKS = 30;
/** How long of either the circle takes. */
export const CIRCLE_TICKS = 20;
/** By when the panel lies over all of the card. */
const COVERED_TICKS = 22;
/** Where the circle opens from: the slot, just under the screen's middle. */
const SLOT = { x: SCREEN_W / 2, y: SCREEN_W + 6 };
/** Its first radius, and the one that takes in the whole screen. */
const SMALLEST = 8;
const WHOLE = 150;
/** Bits of dust the plug raises. */
const DUST = 13;

type Kind = 'plug' | 'start' | 'end';

/** The circle's radius, `tick` ticks after the click; as it closes, for the way back. */
export function circleRadius(tick: number, closing = false): number {
  const along = Math.min(1, Math.max(0, tick / CIRCLE_TICKS));
  return SMALLEST + (WHOLE - SMALLEST) * (closing ? 1 - along : along) ** 1.4;
}

/** Copies the part of `from` inside the circle onto `onto`: both whole screens. */
export function copyCircle(onto: Uint8Array, from: Uint8Array, radius: number): void {
  for (let i = 0; i < onto.length; i++) {
    const dx = (i % SCREEN_W) - SLOT.x;
    const dy = Math.floor(i / SCREEN_W) - SLOT.y;
    if (dx * dx + dy * dy <= radius * radius) onto[i] = from[i];
  }
}

function still(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** A copy of part of the page, only to look at. */
function likeness(node: HTMLElement): HTMLElement {
  const copy = node.cloneNode(true) as HTMLElement;
  copy.inert = true;
  copy.setAttribute('aria-hidden', 'true');
  return copy;
}

export interface ChangeoverParts {
  readonly stage: HTMLElement;
  readonly screen: HTMLElement;
  /** The landing page's card, with the layer it lies in. */
  readonly card: HTMLElement;
  readonly shelf: HTMLElement;
  /** The panel beside a wide climb. */
  readonly panel: HTMLElement;
}

export class Changeover {
  private kind: Kind | null = null;
  private ticks = 0;
  private whenPlugged: (() => void) | null = null;
  /** Copies of what the last screen had, on their way out. */
  private readonly leftovers: Element[] = [];
  private readonly unusable: HTMLElement[] = [];

  constructor(private readonly parts: ChangeoverParts) {}

  /** Whether the cartridge is going in, for a climb about to begin. */
  get plugging(): boolean {
    return this.kind === 'plug';
  }

  /** Whether the landing page's shelf is still to be seen in a climb. */
  get shelfFalling(): boolean {
    return this.kind === 'start';
  }

  /** The circle of the climb to draw over the title race, or null for no circle. */
  get circle(): number | null {
    if (this.kind === null || this.kind === 'plug' || this.ticks >= CIRCLE_TICKS) return null;
    return circleRadius(this.ticks, this.kind === 'end');
  }

  /**
   * Plugs the cartridge in, then goes on as `start`. `show` begins the climb and
   * puts its screen up, laid out.
   */
  plug(show: () => void): void {
    this.cancel();
    if (still()) {
      show();
      return;
    }
    this.begin('plug');
    // Nothing on the page can be used any more: the climb is about to begin.
    this.disable(this.parts.card, this.parts.shelf);
    this.whenPlugged = () => this.start(show, true);
  }

  /** From the landing page into a climb. */
  start(show: () => void, plugged = false): void {
    this.cancel();
    if (still()) {
      show();
      return;
    }
    const { stage, card, shelf, panel } = this.parts;
    const oldCard = this.cardLeft(card);
    this.swap('start', show);
    // Beside the panel it lies in the stage, for the panel to cover. Elsewhere
    // the stage shrinks for the pad and would take the card with it.
    const covered = panel.checkVisibility();
    oldCard.classList.toggle('falling', !covered);
    (covered ? stage : document.body).append(oldCard);
    this.leftovers.push(oldCard);
    this.disable(shelf);
    document.body.classList.toggle('is-plugged', plugged);
    if (plugged) {
      const dust = el('div', 'plug-dust');
      for (let i = 0; i < DUST; i++) {
        const bit = el('i');
        const side = i < DUST / 2 ? -1 : 1;
        bit.style.setProperty('--from', `${side * 48}px`);
        bit.style.setProperty('--to', `${side * (72 + (i % 5) * 22)}px`);
        bit.style.setProperty('--up', `${-18 - (i % 3) * 16}px`);
        dust.append(bit);
      }
      shelf.append(dust);
      this.leftovers.push(dust);
    }
  }

  /** From a climb back to the landing page. */
  end(show: () => void): void {
    this.cancel();
    if (still()) {
      show();
      return;
    }
    const { stage, panel } = this.parts;
    let oldPanel: HTMLElement | null = null;
    if (panel.checkVisibility()) {
      const at = panel.getBoundingClientRect();
      const origin = stage.getBoundingClientRect();
      oldPanel = likeness(panel);
      oldPanel.classList.add('left-panel');
      oldPanel.style.left = `${at.left - origin.left}px`;
      oldPanel.style.top = `${at.top - origin.top}px`;
      oldPanel.style.height = `${at.height}px`;
    }
    this.swap('end', show);
    if (oldPanel) {
      stage.append(oldPanel);
      this.leftovers.push(oldPanel);
    }
  }

  /** Call once a simulation tick, whatever is on screen. */
  tick(): void {
    if (this.kind === null) return;
    this.ticks++;
    if (this.kind === 'plug') {
      if (this.ticks >= PLUG_TICKS) this.whenPlugged?.();
      return;
    }
    if (this.kind === 'start' && this.ticks === COVERED_TICKS) {
      for (const node of this.leftovers) {
        if (node.classList.contains('left-card')) node.remove();
      }
    }
    if (this.ticks >= (this.kind === 'start' ? START_TICKS : END_TICKS)) this.cancel();
  }

  /** Straight to how it ends. */
  cancel(): void {
    this.kind = null;
    this.whenPlugged = null;
    document.body.classList.remove('is-plugging', 'is-plugged', 'is-starting', 'is-ending');
    for (const node of this.leftovers.splice(0)) node.remove();
    // Only what this made unusable: connecting does the same to the shelf.
    for (const node of this.unusable.splice(0)) node.inert = false;
  }

  private disable(...nodes: HTMLElement[]): void {
    for (const node of nodes) node.inert = true;
    this.unusable.push(...nodes);
  }

  /** A copy of the landing page's card, fixed where it is on the page now. */
  private cardLeft(card: HTMLElement): HTMLElement {
    const copy = likeness(card);
    copy.classList.add('left-card');
    const showing = '.screen:not(.hidden)';
    const at = card.querySelector(showing)?.getBoundingClientRect();
    const view = copy.querySelector<HTMLElement>(showing);
    if (!at || !view) return copy;
    Object.assign(view.style, {
      left: `${at.left}px`,
      top: `${at.top}px`,
      width: `${at.width}px`,
      height: `${at.height}px`,
    });
    // With the shelf up the banner is hidden and the course page takes no room;
    // the copy may outlive the shelf, and must not have them back.
    if (!card.querySelector('.course-banner')?.checkVisibility()) {
      for (const part of copy.querySelectorAll('.course-banner, .course-page.step-off')) {
        part.remove();
      }
    }
    return copy;
  }

  private begin(kind: Kind): void {
    this.kind = kind;
    this.ticks = 0;
    const name = { plug: 'is-plugging', start: 'is-starting', end: 'is-ending' }[kind];
    document.body.classList.add(name);
  }

  /**
   * How far left the panel is just off the page. By its place in the layout,
   * which its own movement does not change.
   */
  private measurePanel(): void {
    const { stage, panel } = this.parts;
    const out = panel.offsetLeft + (panel.parentElement?.offsetLeft ?? 0) + panel.offsetWidth;
    // And its shadow.
    stage.style.setProperty('--panel-out', `${-out - 8}px`);
  }

  /** Shows the other screen, with the old backdrop and the screen's old place to come from. */
  private swap(kind: 'start' | 'end', show: () => void): void {
    const { stage, screen } = this.parts;
    const sky = stage.querySelector<HTMLCanvasElement>('#backdrop:not(.hidden)');
    let oldSky: HTMLCanvasElement | null = null;
    if (sky) {
      oldSky = likeness(sky) as HTMLCanvasElement;
      oldSky.id = '';
      oldSky.classList.add('left-backdrop');
      oldSky.getContext('2d')?.drawImage(sky, 0, 0);
    }
    const before = screen.getBoundingClientRect();
    if (kind === 'end') this.measurePanel();
    this.begin(kind);
    show();
    if (kind === 'start') this.measurePanel();
    if (oldSky && sky) {
      sky.after(oldSky);
      this.leftovers.push(oldSky);
    }
    // On a small page the screen is higher up in a climb: it moves there.
    const after = screen.getBoundingClientRect();
    const dy = before.top + before.height / 2 - (after.top + after.height / 2);
    if (Math.abs(dy) > 1) {
      screen.animate([{ translate: `0 ${dy}px` }, { translate: '0 0' }], {
        duration: 9 * TICK_MS,
        easing: 'cubic-bezier(0.33, 1, 0.68, 1)',
      });
    }
  }
}
