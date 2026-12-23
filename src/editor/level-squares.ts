/**
 * The levels as squares: a picture of each room, numbered, to click and drag.
 * The one shown has its title typed under it. Our own code (MIT).
 */

import type { Gfx } from '../engine/gfx.ts';
import { MAX_LEVEL_TITLE } from '../game/course-file.ts';
import { fitsScreen, type Level } from '../game/course.ts';
import { drawRoomPicture } from '../ui/course-picture.ts';
import { button, el } from '../ui/dom.ts';
import { editorIcon, flagIcon } from '../ui/icons.ts';
import { altitude, type DraftLevel } from './draft.ts';
import { followField, textInput } from './widgets.ts';

interface LevelSquaresOptions {
  onChoose: (level: number) => void;
  /** Level `from` was dropped before the level now at `before`: the list's length for the end. */
  onMove: (from: number, before: number) => void;
  onTitle: (title: string) => void;
}

export class LevelSquares {
  readonly node = el('div', 'ed-squares');
  /** The chosen square's title field, typed in as the LEVEL tab's one is. */
  private title: HTMLInputElement | null = null;
  /** The level being dragged to a new place, by index. */
  private dragFrom: number | null = null;

  constructor(
    private readonly gfx: Gfx,
    private readonly options: LevelSquaresOptions,
  ) {}

  /** Builds every square. `rooms` are the same levels as the game draws them. */
  show(levels: readonly DraftLevel[], rooms: readonly Level[], current: number): void {
    this.title = null;
    this.node.replaceChildren(
      ...levels.map((level, i) =>
        this.square(level, rooms[i], i, i === current, i === levels.length - 1),
      ),
    );
    this.node.children[current]?.scrollIntoView({ block: 'nearest' });
  }

  /** The level shown changed by typing: its square stays, so the caret does too. */
  update(level: DraftLevel, room: Level, current: number): void {
    followField(this.title, level.title);
    const pic = this.node.children[current]?.querySelector('canvas');
    if (pic) this.draw(room, pic);
  }

  private draw(room: Level, canvas: HTMLCanvasElement): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    drawRoomPicture(this.gfx, room);
    this.gfx.present(ctx);
  }

  private square(
    level: DraftLevel,
    room: Level,
    i: number,
    chosen: boolean,
    summit: boolean,
  ): HTMLElement {
    const item = el('div', chosen ? 'ed-square active' : 'ed-square');
    const pic = button('ed-square-pic', undefined, () => {
      if (!chosen) this.options.onChoose(i);
    });
    const name = level.title || altitude(i);
    pic.setAttribute('aria-label', `Level ${i + 1}: ${name}${summit ? ', the summit' : ''}`);
    pic.setAttribute('aria-pressed', String(chosen));
    pic.title = 'Click to edit, drag to move (Alt+arrows)';
    pic.draggable = true;
    const canvas = el('canvas');
    canvas.width = 128;
    canvas.height = 128;
    this.draw(room, canvas);
    const handle = el('span', 'ed-square-handle');
    handle.append(editorIcon('drag'));
    const number = el('span', 'ed-square-number');
    if (summit) number.append(flagIcon(1));
    number.append(String(i + 1));
    if (!fitsScreen(level)) {
      const size = el('span', 'ed-square-size', `${level.width}x${level.height}`);
      size.title = 'Larger than the screen: the picture shows where you start';
      number.append(size);
    }
    if (level.music !== null) {
      const music = el('span', 'ed-square-music');
      music.title = `Music on arrival: ${level.music < 0 ? 'stop' : `song ${level.music}`}`;
      music.append(editorIcon('note', 1), level.music < 0 ? 'off' : String(level.music));
      number.append(music);
    }
    pic.append(canvas, handle, number);
    if (level.routes.length > 0) {
      const clear = el('span', 'ed-square-clear');
      clear.title = 'Has a recorded clear';
      clear.append(editorIcon('check', 1));
      pic.append(clear);
    }
    item.append(pic);
    if (chosen) {
      const title = textInput(MAX_LEVEL_TITLE, this.options.onTitle);
      title.classList.add('ed-square-title');
      title.value = level.title;
      title.placeholder = altitude(i);
      title.setAttribute('aria-label', `Title of level ${i + 1} (blank: the altitude)`);
      this.title = title;
      item.append(title);
    } else {
      item.append(el('span', 'ed-square-caption', name));
    }
    this.dragAndDrop(item, pic, i);
    return item;
  }

  /** Dragging a square onto another puts it before or after it, by which half. */
  private dragAndDrop(item: HTMLElement, pic: HTMLElement, i: number): void {
    const clear = (): void => {
      for (const node of this.node.children) node.classList.remove('drop-before', 'drop-after');
    };
    pic.addEventListener('dragstart', (e) => {
      this.dragFrom = i;
      item.classList.add('dragging');
      e.dataTransfer?.setData('text/plain', String(i + 1));
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    });
    pic.addEventListener('dragend', () => {
      this.dragFrom = null;
      item.classList.remove('dragging');
      clear();
    });
    const before = (e: DragEvent): boolean => {
      const r = item.getBoundingClientRect();
      return e.clientX < r.left + r.width / 2;
    };
    item.addEventListener('dragover', (e) => {
      if (this.dragFrom === null) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      clear();
      item.classList.add(before(e) ? 'drop-before' : 'drop-after');
    });
    item.addEventListener('dragleave', (e) => {
      if (!item.contains(e.relatedTarget as Node | null)) {
        item.classList.remove('drop-before', 'drop-after');
      }
    });
    item.addEventListener('drop', (e) => {
      const from = this.dragFrom;
      if (from === null) return;
      e.preventDefault();
      clear();
      this.options.onMove(from, before(e) ? i : i + 1);
    });
  }
}
