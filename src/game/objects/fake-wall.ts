/**
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import type { Gfx } from '../../engine/gfx.ts';
import { mul } from '../../engine/p8math.ts';
import { sign } from '../helpers.ts';
import { GameObject } from '../object.ts';
import { Fruit } from './fruit.ts';
import { Player } from './player.ts';
import { Smoke } from './smoke.ts';

// port of: fake_wall
export class FakeWall extends GameObject {
  static override readonly tile = 64;
  static override readonly ifNotFruit = true;
  // White carries over the rock it is set into and over the hole it leaves.
  static override readonly hintOutline = 7;
  static override readonly hintSize = 16;

  // port of: fake_wall.update
  override update(): void {
    const w = this.world;

    // The hitbox is inflated for the dash test, then left at 16x16 for the
    // solidity other objects see. It is still 8x8 for the first frame after
    // spawning, before any update has run.
    this.hitbox = { x: -1, y: -1, w: 18, h: 18 };
    const hit = this.collide(Player, 0, 0);
    if (hit !== null && hit.dashEffectTime > 0) {
      hit.spd.x = mul(-sign(hit.spd.x), 1.5);
      hit.spd.y = -1.5;
      hit.dashTime = -1;
      w.sfxTimer = 20;
      w.audio.sfx(16);
      w.destroyObject(this);
      w.initObject(Smoke, this.x, this.y);
      w.initObject(Smoke, this.x + 8, this.y);
      w.initObject(Smoke, this.x, this.y + 8);
      w.initObject(Smoke, this.x + 8, this.y + 8);
      w.initObject(Fruit, this.x + 4, this.y + 4);
    }
    this.hitbox = { x: 0, y: 0, w: 16, h: 16 };
  }

  // port of: fake_wall.draw
  override draw(g: Gfx): void {
    g.spr(64, this.x, this.y);
    g.spr(65, this.x + 8, this.y);
    g.spr(80, this.x, this.y + 8);
    g.spr(81, this.x + 8, this.y + 8);
  }
}
