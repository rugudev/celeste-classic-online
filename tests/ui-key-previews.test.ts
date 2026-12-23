import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeSpriteSheet } from '../src/assets.ts';
import { PICO8_PALETTE_ABGR } from '../src/engine/palette.ts';
import { MOVE_H, MOVE_W, filmMove } from '../src/ui/key-previews.ts';
import { KEY_ACTIONS } from '../src/ui/keys.ts';
import { ASSETS_DIR, loadCartMap } from '../tools/cart-assets.ts';

const RED_HAIR = PICO8_PALETTE_ABGR[8];
const SPENT_HAIR = PICO8_PALETTE_ABGR[12];

const sheet = readFileSync(resolve(ASSETS_DIR, 'sprites.png'));
const assets = {
  sprites: await decodeSpriteSheet(new Uint8Array(sheet)),
  flags: loadCartMap().flags,
};

describe('the films of each control', () => {
  it.each(KEY_ACTIONS)('keeps the climber in view for %s', (action) => {
    const { frames, still } = filmMove(assets, action);
    expect(frames[still]).toHaveLength(MOVE_W * MOVE_H);
    for (const frame of frames) {
      const hair = frame.filter((c) => c === RED_HAIR || c === SPENT_HAIR).length;
      // Dashing, white smoke can cover most of it for a moment.
      expect(hair).toBeGreaterThan(0);
    }
  });

  it('spends the dash only for the dash and its aim', () => {
    for (const action of KEY_ACTIONS) {
      const { frames, still } = filmMove(assets, action);
      const dashes = action === 'dash' || action === 'up' || action === 'down';
      expect(frames.some((f) => f.includes(SPENT_HAIR))).toBe(dashes);
      expect(frames[still].includes(SPENT_HAIR)).toBe(dashes);
    }
  });
});
