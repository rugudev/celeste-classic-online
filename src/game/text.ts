/**
 * Text our courses add to the cart's screen: level hints and numbered level
 * banners. Not from the cart. Part of src/game, so CC BY-NC-SA 4.0 with the
 * rest of it (see LICENSE-ASSETS).
 */

import type { Gfx } from '../engine/gfx.ts';
import { flr } from '../engine/p8math.ts';
import type { LevelHint } from './course.ts';

/** The PICO-8 font is 4px a character, including the gap. */
const CHAR_W = 4;

/** `text` centred across the screen at `y`, on a black band. */
export function printCentred(g: Gfx, text: string, y: number, colour: number): void {
  const w = text.length * CHAR_W;
  const x = flr((128 - w) / 2);
  g.rectfill(x - 2, y - 2, x + w, y + 6, 0);
  g.print(text, x, y, colour);
}

/** A level's hint, one line every 8px. */
export function drawHint(g: Gfx, hint: LevelHint): void {
  hint.lines.forEach((line, i) => printCentred(g, line, hint.y + i * 8, 7));
}
