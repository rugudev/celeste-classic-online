/** The editor's small building blocks: fields, buttons and tile pictures. Our own code (MIT). */

import type { Gfx } from '../engine/gfx.ts';
import { MAX_LEVEL_SIDE } from '../game/course-file.ts';
import { SCREEN_TILES } from '../game/course.ts';
import { CLOUD_WIDTH, drawCloud, isCloud } from '../game/own/cloud.ts';
import { drawOwnTile } from '../ui/course-picture.ts';
import { button, el } from '../ui/dom.ts';
import { editorIcon, type EditorIconName } from '../ui/icons.ts';
import type { Brush } from './palette.ts';

export function field(label: string, input: HTMLElement, help?: string): HTMLLabelElement {
  const node = el('label', 'ed-field');
  node.append(el('span', 'ed-label', label), input);
  if (help) node.append(el('span', 'ed-help', help));
  return node;
}

export function textInput(max: number, onInput: (value: string) => void): HTMLInputElement {
  const input = el('input', 'field');
  input.maxLength = max;
  input.spellcheck = false;
  input.addEventListener('input', () => onInput(input.value));
  return input;
}

/** A field for a room's width or height. Its limits are what `allowedSide` can give. */
export function sizeInput(name: string): HTMLInputElement {
  const input = el('input', 'field');
  input.type = 'number';
  input.min = String(SCREEN_TILES);
  input.max = String(MAX_LEVEL_SIDE);
  input.title = name;
  input.setAttribute('aria-label', name);
  return input;
}

/** Shows `value` in a field, unless it is being typed in: that would move the caret. */
export function followField(input: HTMLInputElement | null, value: string): void {
  if (input && input !== document.activeElement) input.value = value;
}

/** Takes the keyboard off whatever has it. */
export function blurFocus(): void {
  (document.activeElement as HTMLElement | null)?.blur();
}

/** A square icon button: the icon, with its name as the tooltip. */
export function iconButton(
  icon: EditorIconName,
  name: string,
  onClick: () => void,
): HTMLButtonElement {
  const b = button('ed-icon', undefined, onClick);
  b.title = name;
  b.setAttribute('aria-label', name);
  b.append(editorIcon(icon));
  return b;
}

/** A toolbar button: the icon over its name. */
export function toolButton(
  icon: EditorIconName,
  name: string,
  onClick: () => void,
): HTMLButtonElement {
  const b = button('ed-tool', undefined, onClick);
  // 6px icons at 3x: as tall as RECORD's and PLAY's.
  b.append(editorIcon(icon, 3), el('span', undefined, name));
  return b;
}

/** The small arrow on what a click turns. */
export function turnMark(): HTMLElement {
  const mark = el('span', 'ed-turn-mark');
  mark.append(editorIcon('turn'));
  return mark;
}

/** The small arrow on the side a cloud moves to. */
export function headingMark(way: 'left' | 'right'): HTMLElement {
  const mark = el('span', `ed-heading-mark ${way}`);
  mark.append(editorIcon(way));
  return mark;
}

/** A small canvas showing one tile, for palette buttons. */
export function tileIcon(gfx: Gfx, brush: Brush): HTMLCanvasElement {
  const canvas = el('canvas', 'ed-tile');
  const cloud = brush.kind === 'tile' && isCloud(brush.tile);
  // A cloud is two tiles wide.
  const size = cloud ? 2 : brush.kind === 'tile' ? brush.size : 1;
  canvas.width = 8 * size;
  canvas.height = 8 * size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  gfx.pal();
  gfx.camera(0, 0);
  gfx.rectfill(0, 0, 127, 127, 0);
  if (brush.kind === 'ground') gfx.spr(37, 0, 0);
  else if (cloud) drawCloud(gfx, 0, 6, CLOUD_WIDTH);
  else gfx.spr(brush.tile, 0, 0, size, size);
  if (brush.kind === 'tile') drawOwnTile(gfx, brush.tile, 0, 0);
  // Copy just the corner the tile was drawn in.
  const full = document.createElement('canvas');
  full.width = 128;
  full.height = 128;
  const fullCtx = full.getContext('2d');
  if (fullCtx) {
    gfx.present(fullCtx);
    ctx.drawImage(full, 0, 0, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
  }
  return canvas;
}
