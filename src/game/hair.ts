/**
 * The player's trailing hair.
 *
 * The cart advances the hair chain as a side effect of drawing it, which
 * would tie it to the display's refresh rate here, so the mutating half
 * (`updateHair`) is called from `updateLate` and the drawing half stays pure.
 *
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import type { Gfx } from '../engine/gfx.ts';
import { div, flr, max, min, mod } from '../engine/p8math.ts';

export interface HairNode {
  x: number;
  y: number;
  size: number;
}

// port of: create_hair
export function createHair(obj: { x: number; y: number }): HairNode[] {
  const hair: HairNode[] = [];
  for (let i = 0; i <= 4; i++) {
    hair.push({ x: obj.x, y: obj.y, size: max(1, min(2, 3 - i)) });
  }
  return hair;
}

/**
 * port of: set_hair_color
 *
 * Colour 8 carries the hair in the trailing blobs AND in the player sprite's
 * own pixels, so this one swap recolours both: red with a dash available,
 * blue once it is spent, flashing white/green with two.
 */
export function setHairColor(g: Gfx, djump: number, frames: number): void {
  g.pal(8, hairColour(djump, frames));
}

/**
 * Not from the cart: the palette index `set_hair_color` swaps in, so the touch
 * dash button can wear the same colour as the hair.
 */
export function hairColour(djump: number, frames: number): number {
  return djump === 1 ? 8 : djump === 2 ? 7 + flr(mod(div(frames, 3), 2)) * 4 : 12;
}

/** port of: the mutating half of draw_hair */
export function updateHair(
  hair: HairNode[],
  obj: { x: number; y: number },
  facing: number,
  downHeld: boolean,
): void {
  let lastX = obj.x + 4 - facing * 2;
  let lastY = obj.y + (downHeld ? 4 : 3);
  for (const h of hair) {
    h.x += div(lastX - h.x, 1.5);
    h.y += div(lastY + 0.5 - h.y, 1.5);
    lastX = h.x;
    lastY = h.y;
  }
}

/** port of: the drawing half of draw_hair */
export function drawHair(g: Gfx, hair: HairNode[]): void {
  for (const h of hair) {
    g.circfill(h.x, h.y, h.size, 8);
  }
}

// port of: unset_hair_color
export function unsetHairColor(g: Gfx): void {
  g.pal(8, 8);
}
