/**
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import type { Gfx } from '../../engine/gfx.ts';
import { SUMMIT_LEVEL } from '../constants.ts';
import { GameObject } from '../object.ts';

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
    g.rectfill(24, 58, 104, 70, 0);
    if (w.room.x === 3 && w.room.y === 1) {
      g.print('old site', 48, 62, 7);
    } else if (w.levelIndex() === SUMMIT_LEVEL) {
      g.print('summit', 52, 62, 7);
    } else {
      const level = (1 + w.levelIndex()) * 100;
      g.print(`${level} m`, 52 + (level < 1000 ? 2 : 0), 62, 7);
    }
    w.drawTime(g, 4, 4);
  }
}
