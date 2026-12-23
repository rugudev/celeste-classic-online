import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeSpriteSheet } from '../src/assets.ts';
import { PICO8_PALETTE_ABGR } from '../src/engine/palette.ts';
import { DASH_REACH, filmMove, type MovePreview } from '../src/ui/key-previews.ts';
import { KEY_ACTIONS } from '../src/ui/keys.ts';
import { ASSETS_DIR, loadCartMap } from '../tools/cart-assets.ts';

const RED_HAIR = PICO8_PALETTE_ABGR[8];
const SPENT_HAIR = PICO8_PALETTE_ABGR[12];
const SKIN = PICO8_PALETTE_ABGR[15];

const sheet = readFileSync(resolve(ASSETS_DIR, 'sprites.png'));
const assets = {
  sprites: await decodeSpriteSheet(new Uint8Array(sheet)),
  flags: loadCartMap().flags,
};

/** The middle of the climber's face, across the film. */
function faceX({ width }: MovePreview, frame: Uint32Array): number {
  const xs = [...frame.keys()].filter((i) => frame[i] === SKIN).map((i) => i % width);
  return (Math.min(...xs) + Math.max(...xs) + 1) / 2;
}

describe('the films of each control', () => {
  it.each(KEY_ACTIONS)('keeps the climber in view for %s', (action) => {
    const { frames, width, height, still } = filmMove(assets, action);
    expect(frames[still]).toHaveLength(width * height);
    for (const frame of frames) {
      expect(frame.includes(RED_HAIR) || frame.includes(SPENT_HAIR)).toBe(true);
    }
  });

  it('spends the dash only for the dash', () => {
    for (const action of KEY_ACTIONS) {
      const { frames } = filmMove(assets, action);
      expect(frames.some((f) => f.includes(SPENT_HAIR))).toBe(action === 'dash');
    }
  });

  it('dashes from one key to the other and back', () => {
    const film = filmMove(assets, 'dash');
    const { frames, width } = film;
    const middles = [frames[0], frames[36], frames[frames.length - 1]].map((f) => faceX(film, f));
    const [from, to] = [width / 2 - DASH_REACH / 2, width / 2 + DASH_REACH / 2];
    expect(Math.abs(middles[0] - from)).toBeLessThanOrEqual(2);
    expect(Math.abs(middles[1] - to)).toBeLessThanOrEqual(2);
    expect(Math.abs(middles[2] - from)).toBeLessThanOrEqual(2);
  });
});
