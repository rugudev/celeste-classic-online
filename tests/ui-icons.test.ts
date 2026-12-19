import { describe, expect, it } from 'vitest';
import { Gfx, type GfxAssets } from '../src/engine/gfx.ts';
import { createHair, updateHair } from '../src/game/hair.ts';
import { CLIMBER, deviceArt, deviceLabel } from '../src/ui/icons.ts';

/** A blank cart: the only thing under test is `circfill`. */
function blankAssets(): GfxAssets {
  return {
    sprites: new Uint8Array(128 * 128),
    flags: new Uint8Array(256),
    tiles: new Uint8Array(1),
    mapWidth: 1,
    mapHeight: 1,
  };
}

/** Somewhere near the middle of the screen, so nothing clips at an edge. */
const ORIGIN = 40;

/**
 * Where the game would paint her hair after standing still for a while:
 * `hair.ts` run to rest, then drawn with the engine's own circle fill.
 */
function restingHairPixels(): Set<string> {
  const hair = createHair({ x: ORIGIN, y: ORIGIN });
  for (let frame = 0; frame < 24; frame++) {
    updateHair(hair, { x: ORIGIN, y: ORIGIN }, 1, false);
  }

  const g = new Gfx(blankAssets());
  for (const node of hair) g.circfill(node.x, node.y, node.size, 8);

  const painted = new Set<string>();
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      if (g.screen[y * 128 + x] === 8) painted.add(`${x - ORIGIN},${y - ORIGIN}`);
    }
  }
  return painted;
}

describe('the climb gauge marker', () => {
  const hairPixels = restingHairPixels();

  /** Every pixel of the icon, in the cart's own sprite coordinates. */
  const icon = new Map<string, string>();
  CLIMBER.rows.forEach((row, y) => {
    [...row].forEach((cell, x) => {
      if (cell !== '.') icon.set(`${x - CLIMBER.spriteX},${y - CLIMBER.spriteY}`, cell);
    });
  });

  it('puts her hair exactly where the game puts it', () => {
    // Hair the game paints must be hair in the icon, unless her body covers it.
    const wrong = [...hairPixels].filter((at) => {
      const cell = icon.get(at);
      return cell === undefined || cell === 'l';
    });
    expect(wrong).toEqual([]);
  });

  it('invents no hair of its own', () => {
    // Her sprite carries hair pixels too, so only what falls outside its 8x8
    // box can have come from the chain - and all of it must have.
    const invented = [...icon]
      .filter(([at, cell]) => {
        if (cell !== 'h') return false;
        const [x, y] = at.split(',').map(Number);
        const insideSprite = x >= 0 && x < 8 && y >= 0 && y < 8;
        return !insideSprite && !hairPixels.has(at);
      })
      .map(([at]) => at);
    expect(invented).toEqual([]);
  });

  it('stands on the bottom of its own drawing', () => {
    // One row of outline below her feet, and nothing else.
    expect(CLIMBER.anchorBelow).toBe(1);
    expect(CLIMBER.height).toBe(CLIMBER.rows.length + 2);
    expect(CLIMBER.width).toBe(CLIMBER.rows[0].length + 2);
  });
});

describe('the roster device icon', () => {
  it('crowns the host, a pixel clear of the device, centred over it', () => {
    for (const device of ['desktop', 'touch'] as const) {
      const plain = deviceArt(device, false);
      const crowned = deviceArt(device, true);
      expect(plain.join('')).not.toContain('c');
      // The device itself is unchanged, under a crown and a blank row.
      expect(crowned.slice(-plain.length)).toEqual(plain);
      const crown = crowned.slice(0, crowned.length - plain.length - 1);
      expect(crowned[crown.length]).toMatch(/^\.+$/);
      for (const row of [...crown, ...plain]) expect(row).toHaveLength(plain[0].length);
      // Symmetric, with the middle point standing tallest.
      for (const row of crown) expect(row).toBe([...row].reverse().join(''));
      const middle = Math.floor(plain[0].length / 2);
      expect(crown[0][middle]).toBe('c');
      expect(crown[0].replace(/\./g, '')).toBe('c');
    }
  });

  it('says in words what the picture shows', () => {
    expect(deviceLabel('desktop', false, false)).toBe('on a computer');
    expect(deviceLabel('touch', true, false)).toBe('on a phone or tablet, host');
    expect(deviceLabel('desktop', true, true)).toBe('on a computer, host, away');
    expect(deviceLabel('touch', false, true)).toBe('on a phone or tablet, away');
  });
});
