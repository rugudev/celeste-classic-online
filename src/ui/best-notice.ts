/** A few seconds of "new best!" low on the game, on reaching the summit. Our own code (MIT). */

import { el } from './dom.ts';
import { pixelText, skullIcon, strawberryIcon } from './icons.ts';

const SHOWN_MS = 6000;

export interface BestFinish {
  time: string;
  berries: number;
  /** How many strawberries the course has. */
  strawberries: number;
  deaths: number;
}

export class BestNotice {
  /** Always in the page, so that what is put in it gets read out. */
  readonly root = el('div', 'best-notice');
  private timer = 0;

  constructor() {
    this.root.setAttribute('role', 'status');
  }

  show({ time, berries, strawberries, deaths }: BestFinish): void {
    const count = (icon: SVGSVGElement, value: string, label: string): HTMLSpanElement => {
      const node = el('span', 'best-count');
      node.append(icon, value, el('span', 'sr-only', ` ${label}`));
      return node;
    };
    const counts = el('div', 'best-counts');
    if (strawberries > 0) {
      const text = `${berries} / ${strawberries}`;
      counts.append(count(strawberryIcon(2), text, 'strawberries'));
    }
    counts.append(count(skullIcon(2), String(deaths), 'deaths'));

    const card = el('div', 'best-card');
    card.append(
      el('span', 'sr-only', 'New best!'),
      pixelText('new best!', 2),
      el('div', 'best-time', time),
      counts,
    );
    this.root.replaceChildren(card);
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.hide(), SHOWN_MS);
  }

  hide(): void {
    window.clearTimeout(this.timer);
    this.root.replaceChildren();
  }
}
