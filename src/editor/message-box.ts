/** The box a message tile's text is typed in, beside the tile on the room. Our own code (MIT). */

import { MAX_PROP_TEXT } from '../game/course-file.ts';
import { SCREEN_W } from '../engine/gfx.ts';
import { button, el } from '../ui/dom.ts';
import { ROOM_SCALE } from './room-size.ts';

/** The box's width with a margin, in on-screen pixels. */
const BOX_W = 264;

interface MessageBoxOptions {
  /** Where a cell's top left is in the part of the room shown, in room pixels. */
  onScreen: (x: number, y: number) => { x: number; y: number };
  onType: (cell: string, text: string) => void;
  /** The box opened on a tile, or closed. */
  onToggle: () => void;
}

export class MessageBox {
  readonly node = el('div', 'ed-message hidden');
  private readonly label = el('span', 'ed-label');
  private readonly area = el('textarea', 'field');
  private open: string | null = null;

  constructor(private readonly options: MessageBoxOptions) {
    const area = this.area;
    area.rows = 3;
    area.maxLength = MAX_PROP_TEXT;
    area.spellcheck = false;
    area.addEventListener('input', () => {
      // The cart writes a line break as `#`.
      if (this.open !== null) options.onType(this.open, area.value.replaceAll('\n', '#'));
    });
    area.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      this.close();
      e.stopPropagation();
      e.preventDefault();
    });
    const head = el('div', 'ed-message-head');
    head.append(
      this.label,
      button('tiny', 'DONE', () => this.close()),
    );
    this.node.append(head, area);
  }

  /** The tile whose text is open, as `x,y`. */
  get cell(): string | null {
    return this.open;
  }

  show(cell: string, text: string): void {
    this.open = cell;
    this.node.classList.remove('hidden');
    this.place();
    this.label.textContent = `message at ${cell}`;
    this.area.value = text.replaceAll('#', '\n');
    this.area.focus();
    this.options.onToggle();
  }

  /** Puts the box beside its tile, wherever the room is scrolled to. */
  place(): void {
    if (this.open === null) return;
    const [cx, cy] = this.open.split(',').map(Number);
    const { x, y } = this.options.onScreen(cx, cy);
    const { style } = this.node;
    const left = Math.min(SCREEN_W * ROOM_SCALE - BOX_W, x * ROOM_SCALE - 116);
    style.left = `${Math.max(4, left)}px`;
    // Under it, or over it when there is no room below.
    const below = y < SCREEN_W - 32;
    style.top = below ? `${(y + 8) * ROOM_SCALE + 4}px` : '';
    style.bottom = below ? '' : `${(SCREEN_W - y) * ROOM_SCALE + 4}px`;
  }

  close(): void {
    if (this.open === null) return;
    this.open = null;
    this.node.classList.add('hidden');
    this.options.onToggle();
  }
}
