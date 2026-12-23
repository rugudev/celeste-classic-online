/** The box a message tile's text is typed in, beside the tile on the room. Our own code (MIT). */

import { MAX_PROP_TEXT } from '../game/course-file.ts';
import { SCREEN_TILES } from '../game/course.ts';
import { button, el } from '../ui/dom.ts';
import { ROOM_SCALE } from './room-size.ts';

const N = SCREEN_TILES;
/** The box's width with a margin, in on-screen pixels. */
const BOX_W = 264;

interface MessageBoxOptions {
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
    const [x, y] = cell.split(',').map(Number);
    const tile = 8 * ROOM_SCALE;
    const { style } = this.node;
    this.node.classList.remove('hidden');
    style.left = `${Math.max(4, Math.min(128 * ROOM_SCALE - BOX_W, x * tile - 116))}px`;
    const below = y < N - 4;
    style.top = below ? `${(y + 1) * tile + 4}px` : '';
    style.bottom = below ? '' : `${(N - y) * tile + 4}px`;
    this.label.textContent = `message at ${cell}`;
    this.area.value = text.replaceAll('#', '\n');
    this.area.focus();
    this.options.onToggle();
  }

  close(): void {
    if (this.open === null) return;
    this.open = null;
    this.node.classList.add('hidden');
    this.options.onToggle();
  }
}
