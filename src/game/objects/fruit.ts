/**
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import { sin } from '../../engine/p8math.ts';
import { GameObject } from '../object.ts';
import { LifeUp } from './lifeup.ts';
import { Player } from './player.ts';

// port of: fruit
export class Fruit extends GameObject {
  static override readonly tile = 26;
  static override readonly ifNotFruit = true;

  start = 0;
  off = 0;

  // port of: fruit.init
  override init(): void {
    this.start = this.y;
    this.off = 0;
  }

  // port of: fruit.update
  override update(): void {
    const w = this.world;
    const hit = this.collide(Player, 0, 0);
    if (hit !== null) {
      hit.djump = w.maxDjump;
      w.sfxTimer = 20;
      w.audio.sfx(13);
      w.gotFruit[1 + w.levelIndex()] = true;
      w.initObject(LifeUp, this.x, this.y);
      w.destroyObject(this);
    }
    // The cart keeps bobbing after destroying itself. Harmless, and kept.
    this.off += 1;
    this.y = this.start + sin(this.off / 40) * 2.5;
  }
}
