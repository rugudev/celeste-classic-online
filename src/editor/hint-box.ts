/**
 * The room's hint, typed over the room itself: the letters the room draws
 * show through the box. Its handle drags it up and down. Our own code (MIT).
 */

import { MAX_HINT_LINE, MAX_HINT_LINES } from '../game/course-file.ts';
import { button, el } from '../ui/dom.ts';
import { editorIcon } from '../ui/icons.ts';
import type { DraftLevel } from './draft.ts';
import { LETTER_W, LINE_H, ROOM_SCALE } from './room-size.ts';

/** The lowest a hint can start, in PICO-8 pixels from the top. */
const MAX_HINT_Y = 120;

interface HintBoxOptions {
  /** The level on screen. */
  level: () => DraftLevel;
  /** The top of the room on screen, in client pixels. */
  roomTop: () => number;
  /** Called before the level changes, and once it has. A drag is one edit. */
  beginEdit: () => void;
  endEdit: () => void;
  /** Redraws the room in the middle of a drag. */
  redraw: () => void;
}

/**
 * The size of a monospace font whose letters are `advance` pixels apart, so
 * text typed over the room lines up with the PICO-8 letters drawn under it.
 */
function monospaceSize(advance: number): number {
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return advance / 0.6;
  ctx.font = getComputedStyle(document.body).font;
  ctx.font = ctx.font.replace(/\d+(\.\d+)?px/, '100px');
  const width = ctx.measureText('0').width;
  return width > 0 ? (100 * advance) / width : advance / 0.6;
}

function clampY(y: number): number {
  return Math.max(0, Math.min(MAX_HINT_Y, y));
}

export class HintBox {
  readonly node = el('div', 'ed-hint-box');
  private readonly tag = el('span', 'ed-hint-tag');
  private readonly area = el('textarea', 'ed-hint-area');
  private readonly handle = button('ed-handle', undefined, () => this.focus());

  constructor(private readonly options: HintBoxOptions) {
    const { area, handle } = this;
    area.spellcheck = false;
    area.wrap = 'off';
    area.placeholder = 'type a hint';
    area.setAttribute('aria-label', `Hint: up to ${MAX_HINT_LINES} lines of ${MAX_HINT_LINE}`);
    area.style.fontSize = `${monospaceSize(LETTER_W * ROOM_SCALE)}px`;
    area.addEventListener('input', () => this.type());
    area.addEventListener('keydown', (e) => {
      if (e.altKey) this.nudge(e);
    });
    handle.title = 'Drag to move the hint up or down (or Alt+arrows while typing)';
    handle.setAttribute('aria-label', 'Move the hint: arrow keys');
    handle.append(editorIcon('drag'));
    handle.addEventListener('keydown', (e) => this.nudge(e));
    this.makeDraggable();
    this.node.append(this.tag, handle, area);
  }

  focus(): void {
    this.area.focus();
  }

  /** Fills the box from the level. Not while typing: that would move the caret. */
  fill(): void {
    this.area.value = this.options.level().hintLines.join('\n');
  }

  /** Puts the box over the hint the room draws. */
  place(): void {
    const { hintY, hintLines } = this.options.level();
    const top = (hintY - 2) * ROOM_SCALE;
    this.node.style.top = `${top}px`;
    this.node.style.height = `${Math.max(1, hintLines.length) * LINE_H * ROOM_SCALE}px`;
    this.area.style.lineHeight = `${LINE_H * ROOM_SCALE}px`;
    this.node.classList.toggle('tag-below', top < 24);
    const used = hintLines.filter((l) => l.length > 0).length;
    const longest = Math.max(0, ...hintLines.map((l) => l.length));
    this.tag.textContent = `HINT · ${used} OF ${MAX_HINT_LINES} LINES · ${longest} OF ${MAX_HINT_LINE} LETTERS`;
  }

  private edit(edit: (level: DraftLevel) => void): void {
    this.options.beginEdit();
    edit(this.options.level());
    this.options.endEdit();
  }

  /** Takes what was typed, kept to the hint's lines and letters. */
  private type(): void {
    const area = this.area;
    const lines = area.value
      .split('\n')
      .slice(0, MAX_HINT_LINES)
      .map((l) => l.slice(0, MAX_HINT_LINE));
    const value = lines.join('\n');
    if (value !== area.value) {
      const caret = Math.min(area.selectionStart, value.length);
      area.value = value;
      area.setSelectionRange(caret, caret);
    }
    this.edit((level) => (level.hintLines = value === '' ? [] : lines));
  }

  /** Up and down arrows move the hint a pixel, or with Shift a line. */
  private nudge(e: KeyboardEvent): void {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    const by = (e.key === 'ArrowUp' ? -1 : 1) * (e.shiftKey ? LINE_H : 1);
    const before = this.options.level().hintY;
    const hintY = clampY(before + by);
    if (hintY !== before) this.edit((level) => (level.hintY = hintY));
    e.preventDefault();
  }

  private makeDraggable(): void {
    const { handle, options } = this;
    /** How far below the hint's top the pointer took hold of it, while dragging. */
    let grip: number | null = null;
    const roomY = (e: PointerEvent): number => (e.clientY - options.roomTop()) / ROOM_SCALE;
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      grip = roomY(e) - options.level().hintY;
      options.beginEdit();
      handle.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    handle.addEventListener('pointermove', (e) => {
      if (grip === null) return;
      const level = options.level();
      const hintY = clampY(Math.round(roomY(e) - grip));
      if (hintY === level.hintY) return;
      level.hintY = hintY;
      options.redraw();
    });
    const drop = (): void => {
      if (grip === null) return;
      grip = null;
      options.endEdit();
    };
    handle.addEventListener('pointerup', drop);
    handle.addEventListener('pointercancel', drop);
  }
}
