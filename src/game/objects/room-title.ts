/**
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import type { Gfx } from '../../engine/gfx.ts';
import { GameObject } from '../object.ts';
import { printCentred } from '../text.ts';

// port of: room_title
export class RoomTitle extends GameObject {
  delay = 5;

  // port of: room_title.init
  override init(): void {
    this.delay = 5;
  }

  // port of: the mutating half of room_title.draw
  override updateLate(): void {
    this.delay -= 1;
    if (this.delay < -30) this.world.destroyObject(this);
  }

  // port of: the drawing half of room_title.draw
  override draw(g: Gfx): void {
    if (this.delay >= 0) return;
    const w = this.world;
    w.screenCamera(g);
    g.rectfill(24, 58, 104, 70, 0);
    // The cart places each of its three kinds of title by hand: "old site"
    // at 48, "summit" at 52, and the altitude at 52, or 54 below 1000 m.
    // All of them are the title centred on the screen's middle, 4px a letter.
    const label = w.levelLabel();
    if (label === null) {
      const title = w.levelTitle();
      g.print(title, 64 - title.length * 2, 62, 7);
    } else {
      // Not from the cart: a numbered level's banner, two lines on a taller band.
      g.rectfill(16, 54, 112, 74, 0);
      printCentred(g, label, 58, 6);
      printCentred(g, w.levelTitle(), 66, 7);
    }
    w.drawTime(g, 4, 4);
    w.roomCamera(g);
  }
}
