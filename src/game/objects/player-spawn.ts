/**
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import type { Gfx } from '../../engine/gfx.ts';
import { min } from '../../engine/p8math.ts';
import { K_DOWN } from '../constants.ts';
import { fitsScreen } from '../course.ts';
import {
  createHair,
  drawHair,
  setHairColor,
  unsetHairColor,
  updateHair,
  type HairNode,
} from '../hair.ts';
import { GameObject } from '../object.ts';
import { Player } from './player.ts';
import { Smoke } from './smoke.ts';

// port of: player_spawn
export class PlayerSpawn extends GameObject {
  static override readonly tile = 1;

  target = { x: 0, y: 0 };
  state = 0;
  delay = 0;
  hair: HairNode[] = [];

  override get cameraFollows(): boolean {
    return true;
  }

  // port of: player_spawn.init
  override init(): void {
    this.world.audio.sfx(4);
    this.spr = 3;
    this.target = { x: this.x, y: this.y };
    // Not from the cart, whose rooms are all one screen: in a larger one the
    // bottom can be far below, so she starts 48px down, as in Evercore, and
    // the camera with her.
    this.y = fitsScreen(this.world.currentLevel) ? 128 : min(this.y + 48, this.world.roomHeight);
    this.world.placeCamera(this);
    this.spd.y = -4;
    this.state = 0;
    this.delay = 0;
    this.solids = false;
    this.hair = createHair(this);
  }

  // port of: player_spawn.update
  override update(): void {
    const w = this.world;

    // jumping up
    if (this.state === 0) {
      if (this.y < this.target.y + 16) {
        this.state = 1;
        this.delay = 3;
      }
    }
    // falling
    else if (this.state === 1) {
      this.spd.y += 0.5;
      // Hang at the apex for three frames.
      if (this.spd.y > 0 && this.delay > 0) {
        this.spd.y = 0;
        this.delay -= 1;
      }
      if (this.spd.y > 0 && this.y > this.target.y) {
        this.y = this.target.y;
        this.spd.x = 0;
        this.spd.y = 0;
        this.state = 2;
        this.delay = 5;
        w.shake = 5;
        w.initObject(Smoke, this.x, this.y + 4);
        w.audio.sfx(5);
      }
    }
    // landing
    else if (this.state === 2) {
      this.delay -= 1;
      this.spr = 6;
      if (this.delay < 0) {
        w.destroyObject(this);
        w.initObject(Player, this.x, this.y);
      }
    }
  }

  // port of: the mutating half of player_spawn.draw
  override updateLate(): void {
    updateHair(this.hair, this, 1, this.world.btn(K_DOWN));
  }

  // port of: player_spawn.draw - always faces right
  override draw(g: Gfx): void {
    setHairColor(g, this.world.maxDjump, this.world.frames);
    drawHair(g, this.hair);
    g.spr(this.spr, this.x, this.y, 1, 1, this.flip.x, this.flip.y);
    unsetHairColor(g);
  }
}
