/**
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import { GameObject } from '../object.ts';
import { Fruit } from './fruit.ts';

// port of: chest
export class Chest extends GameObject {
  static override readonly tile = 20;
  static override readonly ifNotFruit = true;

  start = 0;
  timer = 0;

  // port of: chest.init
  override init(): void {
    this.x -= 4;
    this.start = this.x;
    this.timer = 20;
  }

  // port of: chest.update
  override update(): void {
    const w = this.world;
    if (w.hasKey) {
      this.timer -= 1;
      this.x = this.start - 1 + w.rng.rnd(3);
      if (this.timer <= 0) {
        w.sfxTimer = 20;
        w.audio.sfx(16);
        w.initObject(Fruit, this.x, this.y - 4);
        w.destroyObject(this);
      }
    }
  }
}
