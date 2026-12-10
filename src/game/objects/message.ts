/**
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import type { Gfx } from '../../engine/gfx.ts';
import { GameObject } from '../object.ts';
import { Player } from './player.ts';

// port of: message
export class Message extends GameObject {
  static override readonly tile = 86;

  /** `#` is the cart's own newline marker. */
  static readonly TEXT = '-- celeste mountain --#this memorial to those# perished on the climb';

  index = 0;
  last = 0;
  /** Whether draw should render the text this frame. */
  showing = false;

  // port of: the mutating half of message.draw
  override updateLate(): void {
    if (this.check(Player, 4, 0)) {
      this.showing = true;
      if (this.index < Message.TEXT.length) {
        this.index += 0.5;
        if (this.index >= this.last + 1) {
          this.last += 1;
          this.world.audio.sfx(35);
        }
      }
    } else {
      this.showing = false;
      this.index = 0;
      this.last = 0;
    }
  }

  // port of: the drawing half of message.draw
  override draw(g: Gfx): void {
    if (!this.showing) return;
    let offX = 8;
    let offY = 96;
    for (let i = 1; i <= this.index; i++) {
      const ch = Message.TEXT[i - 1];
      if (ch !== '#') {
        g.rectfill(offX - 2, offY - 2, offX + 7, offY + 6, 7);
        g.print(ch, offX, offY, 0);
        offX += 5;
      } else {
        offX = 8;
        offY += 7;
      }
    }
  }
}
