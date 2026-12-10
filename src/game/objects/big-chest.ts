/**
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import type { Gfx } from '../../engine/gfx.ts';
import { min } from '../../engine/p8math.ts';
import { GameObject } from '../object.ts';
import { Orb } from './orb.ts';
import { Player } from './player.ts';
import { Smoke } from './smoke.ts';

interface ChestParticle {
  x: number;
  y: number;
  h: number;
  spd: number;
}

// port of: big_chest
export class BigChest extends GameObject {
  static override readonly tile = 96;

  /** Drawn behind the main terrain layer, with platform. */
  override readonly drawsEarly: boolean = true;

  state = 0;
  timer = 0;
  particles: ChestParticle[] = [];
  /** The state draw should render as; a transition still draws the old one. */
  private drawState = 0;

  // port of: big_chest.init
  override init(): void {
    this.state = 0;
    this.hitbox.w = 16;
  }

  // port of: the mutating half of big_chest.draw
  override updateLate(): void {
    const w = this.world;
    this.drawState = this.state;

    if (this.state === 0) {
      const hit = this.collide(Player, 0, 8);
      if (hit !== null && hit.isSolid(0, 1)) {
        w.audio.music(-1, 500, 7);
        w.audio.sfx(37);
        w.pausePlayer = true;
        hit.spd.x = 0;
        hit.spd.y = 0;
        this.state = 1;
        w.initObject(Smoke, this.x, this.y);
        w.initObject(Smoke, this.x + 8, this.y);
        this.timer = 60;
        this.particles = [];
      }
    } else if (this.state === 1) {
      this.timer -= 1;
      w.shake = 5;
      w.flashBg = true;
      if (this.timer <= 45 && this.particles.length < 50) {
        this.particles.push({
          x: 1 + w.rng.rnd(14),
          y: 0,
          h: 32 + w.rng.rnd(32),
          spd: 8 + w.rng.rnd(8),
        });
      }
      if (this.timer < 0) {
        this.state = 2;
        this.particles = [];
        w.flashBg = false;
        w.newBg = true;
        w.initObject(Orb, this.x + 4, this.y + 4);
        w.pausePlayer = false;
      }
      for (const p of this.particles) p.y += p.spd;
    }
  }

  // port of: the drawing half of big_chest.draw
  override draw(g: Gfx): void {
    if (this.drawState === 0) {
      g.spr(96, this.x, this.y);
      g.spr(97, this.x + 8, this.y);
    } else if (this.drawState === 1) {
      for (const p of this.particles) {
        g.line(
          this.x + p.x,
          this.y + 8 - p.y,
          this.x + p.x,
          min(this.y + 8 - p.y + p.h, this.y + 8),
          7,
        );
      }
    }
    g.spr(112, this.x, this.y + 8);
    g.spr(113, this.x + 8, this.y + 8);
  }
}
