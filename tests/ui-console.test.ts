import { describe, expect, it } from 'vitest';
import { PICO8_PALETTE } from '../src/engine/palette.ts';
import { GHOST_COLOURS } from '../src/ghosts/render.ts';
import { readableNameColour } from '../src/ui/console.ts';

/** WCAG contrast, worked out independently of the code under test. */
function contrast(a: string, b: string): number {
  const lum = (hex: string): number => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const CHIP = '#1d2030';
const hex = (rgb: number): string => `#${rgb.toString(16).padStart(6, '0')}`;

describe('readableNameColour', () => {
  it('makes every ghost colour, and your own red, readable on a roster chip', () => {
    for (const index of [...GHOST_COLOURS, 8]) {
      expect(contrast(readableNameColour(PICO8_PALETTE[index]), CHIP)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('leaves colours that already read well exactly as they are', () => {
    for (const index of [10, 9, 15]) {
      expect(readableNameColour(PICO8_PALETTE[index])).toBe(hex(PICO8_PALETTE[index]));
    }
  });
});
