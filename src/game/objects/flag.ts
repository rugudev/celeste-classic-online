/**
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import type { Gfx } from '../../engine/gfx.ts';
import { div, mod } from '../../engine/p8math.ts';
import { GameObject } from '../object.ts';
import { Player } from './player.ts';

// port of: flag
export class Flag extends GameObject {
  static override readonly tile = 118;

  score = 0;
  show = false;
  /** The cart's elseif means the panel is not drawn on the frame it opens. */
  private drawPanel = false;

  // port of: flag.init
  override init(): void {
    this.x += 5;
    this.score = this.world.fruitCount();
    this.show = false;
  }

  // port of: the mutating half of flag.draw
  override updateLate(): void {
    const w = this.world;
    this.spr = 118 + mod(div(w.frames, 5), 3);
    this.drawPanel = this.show;
    if (!this.show && this.check(Player, 0, 0)) {
      w.audio.sfx(55);
      w.sfxTimer = 30;
      this.show = true;
    }
  }

  // port of: the drawing half of flag.draw
  override draw(g: Gfx): void {
    g.spr(this.spr, this.x, this.y);
    if (this.drawPanel) {
      this.world.screenCamera(g);
      g.rectfill(32, 2, 96, 31, 0);
      g.spr(26, 55, 6);
      g.print(`x${this.score}`, 64, 9, 7);
      this.world.drawTime(g, 49, 16);
      g.print(`deaths:${this.world.deaths}`, 48, 24, 7);
      this.world.roomCamera(g);
    }
  }
}
