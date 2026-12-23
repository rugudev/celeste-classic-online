/** The editor's small building blocks: fields, buttons and tile pictures. Our own code (MIT). */

import type { Gfx } from '../engine/gfx.ts';
import { MAX_LEVEL_SIDE } from '../game/course-file.ts';
import { SCREEN_TILES } from '../game/course.ts';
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

/** Which side of a room to resize it at. The first side is the one chosen. */
export function sideSelect(name: string, sides: readonly string[]): HTMLSelectElement {
  const select = el('select', 'field');
  select.title = name;
  select.setAttribute('aria-label', name);
  for (const side of sides) {
    const option = el('option', undefined, `at the ${side}`);
    option.value = side;
    select.append(option);
  }
  return select;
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

/** A small canvas showing one tile, for palette buttons. */
export function tileIcon(gfx: Gfx, brush: Brush): HTMLCanvasElement {
  const canvas = el('canvas', 'ed-tile');
  const size = brush.kind === 'tile' ? brush.size : 1;
  canvas.width = 8 * size;
  canvas.height = 8 * size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  gfx.pal();
  gfx.camera(0, 0);
  gfx.rectfill(0, 0, 127, 127, 0);
  if (brush.kind === 'ground') gfx.spr(37, 0, 0);
  else gfx.spr(brush.tile, 0, 0, size, size);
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
