import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeSpriteSheet } from '../src/assets.ts';
import { Gfx } from '../src/engine/gfx.ts';
import { Rng } from '../src/engine/p8math.ts';
import { CART_TYPES } from '../src/game/objects/index.ts';
import { World } from '../src/game/world.ts';
import { loadCartGame, TestInput } from './helpers/cart.ts';

const here = import.meta.dirname;
const game = loadCartGame();
const sprites = await decodeSpriteSheet(
  new Uint8Array(readFileSync(resolve(here, '../public/assets/sprites.png'))),
);
/**
 * A fingerprint of the frames each classic room drew before rooms could be
 * larger than the screen and had a camera (issue #34). They must never change.
 */
const FRAMES = JSON.parse(
  readFileSync(resolve(here, 'fixtures/classic-frames.json'), 'utf8'),
) as string[];

/** Every pixel of 400 ticks in a room, with random but repeatable input. */
function playFrames(level: number): string {
  const world = new World(game, { ...CART_TYPES, seed: 0x34 + level });
  const gfx = new Gfx({ sprites, flags: game.flags });
  const rng = new Rng(level + 1);
  const input = new TestInput();
  const hash = createHash('sha256');
  world.loadLevel(level);
  for (let i = 0; i < 400; i++) {
    if (i % 6 === 0) input.held = Math.floor(rng.rnd(64));
    world.update(input);
    world.draw(gfx);
    hash.update(gfx.screen);
  }
  return hash.digest('hex').slice(0, 16);
}

describe('classic frames', () => {
  it.each(game.course.levels.map((_, i) => i))('level %i draws exactly as it always has', (i) => {
    expect(playFrames(i)).toBe(FRAMES[i]);
  });
});
