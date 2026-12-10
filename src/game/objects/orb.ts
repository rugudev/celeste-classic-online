/**
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import type { Gfx } from '../../engine/gfx.ts';
import { cos, sin } from '../../engine/p8math.ts';
import { appr } from '../helpers.ts';
import { GameObject } from '../object.ts';
import { Player } from './player.ts';

// port of: orb
export class Orb extends GameObject {
  private collected = false;

  // port of: orb.init
  override init(): void {
    this.spd.y = -4;
    this.solids = false;
  }

  // port of: the mutating half of orb.draw
  override updateLate(): void {
    const w = this.world;

    // The cart destroys the orb inside _draw and still draws it on that same
    // frame, and the 10-frame freeze it sets holds that image on screen.
    // Destroying one phase later reproduces that exactly: nothing runs while
    // frozen, so this fires on the first frame after the freeze expires.
    if (this.collected) {
      w.destroyObject(this);
      return;
    }

    this.spd.y = appr(this.spd.y, 0, 0.5);
    const hit = this.collide(Player, 0, 0);
    if (this.spd.y === 0 && hit !== null) {
      w.musicTimer = 45;
      w.audio.sfx(51);
      w.freeze = 10;
      w.shake = 10;
      this.collected = true;
      this.collideable = false;
      w.maxDjump = 2;
      hit.djump = 2;
    }
  }

  // port of: the drawing half of orb.draw
  override draw(g: Gfx): void {
    g.spr(102, this.x, this.y);
    const off = this.world.frames / 30;
    for (let i = 0; i <= 7; i++) {
      g.circfill(this.x + 4 + cos(off + i / 8) * 8, this.y + 4 + sin(off + i / 8) * 8, 1, 7);
    }
  }
}
