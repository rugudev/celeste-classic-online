import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeSpriteSheet } from '../src/assets.ts';
import type { GfxAssets } from '../src/engine/gfx.ts';
import { PICO8_PALETTE_ABGR } from '../src/engine/palette.ts';
import {
  PREVIEW_H,
  PREVIEW_W,
  SettingsPreviewBank,
  type SettingPreviewKey,
} from '../src/ui/settings-preview.ts';

async function loadRealAssets(): Promise<GfxAssets> {
  const dir = resolve(process.cwd(), 'public/assets');
  const sprites = await decodeSpriteSheet(
    new Uint8Array(readFileSync(resolve(dir, 'sprites.png'))),
  );
  const map = JSON.parse(readFileSync(resolve(dir, 'map.json'), 'utf8')) as {
    width: number;
    height: number;
    tiles: number[];
  };
  const flags = Uint8Array.from(
    JSON.parse(readFileSync(resolve(dir, 'flags.json'), 'utf8')) as number[],
  );
  return {
    sprites,
    flags,
    tiles: Uint8Array.from(map.tiles),
    mapWidth: map.width,
    mapHeight: map.height,
  };
}

function countColour(pixels: Uint32Array, paletteIndex: number): number {
  const target = PICO8_PALETTE_ABGR[paletteIndex];
  let count = 0;
  for (let i = 0; i < pixels.length; i++) {
    if (pixels[i] === target) count++;
  }
  return count;
}

function differs(a: Uint32Array, b: Uint32Array): boolean {
  if (a.length !== b.length) return true;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return true;
  }
  return false;
}

describe('settings visual previews', () => {
  it('renders distinct on/off frames for every other-players setting', async () => {
    const bank = new SettingsPreviewBank(await loadRealAssets());
    const keys: SettingPreviewKey[] = ['players', 'names', 'dashes', 'hints'];

    for (const key of keys) {
      const spec = bank.get(key);
      expect(spec.onFrames.length).toBeGreaterThan(0);
      expect(spec.offFrames.length).toBeGreaterThan(0);
      expect(spec.onFrames[0]).toHaveLength(PREVIEW_W * PREVIEW_H);
      expect(spec.offFrames[0]).toHaveLength(PREVIEW_W * PREVIEW_H);
      // At least one frame must visibly differ between on and off.
      const anyDiff = spec.onFrames.some((frame, i) =>
        differs(frame, spec.offFrames[i % spec.offFrames.length]),
      );
      expect(anyDiff).toBe(true);
    }
  });

  it('keeps your own red-haired Madeline visible in both show and hide states for players', async () => {
    const bank = new SettingsPreviewBank(await loadRealAssets());
    const players = bank.get('players');
    const show = players.onFrames[0];
    const hide = players.offFrames[0];

    // Red hair (index 8) is present in both show and hide frames.
    expect(countColour(show, 8)).toBeGreaterThan(10);
    expect(countColour(hide, 8)).toBeGreaterThan(10);

    // Yellow (10) and orange (9) friend ghosts appear in show, not in hide.
    expect(countColour(show, 10)).toBeGreaterThan(10);
    expect(countColour(show, 9)).toBeGreaterThan(10);
    expect(countColour(hide, 10)).toBe(0);
    expect(countColour(hide, 9)).toBe(0);
  });

  it('animates the dashes preview across multiple frames', async () => {
    const bank = new SettingsPreviewBank(await loadRealAssets());
    const dashes = bank.get('dashes');
    expect(dashes.onFrames.length).toBeGreaterThan(1);
    expect(differs(dashes.onFrames[0], dashes.onFrames[dashes.onFrames.length - 1])).toBe(true);
  });
});
