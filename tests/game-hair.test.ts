import { describe, expect, it } from 'vitest';
import { hairColour } from '../src/game/hair.ts';

describe('hairColour', () => {
  it('is red with one dash and blue with none', () => {
    expect(hairColour(1, 0)).toBe(8);
    expect(hairColour(0, 0)).toBe(12);
  });

  it('flashes white and green with two dashes, three frames each', () => {
    expect([0, 2, 3, 5, 6].map((f) => hairColour(2, f))).toEqual([7, 7, 11, 11, 7]);
  });
});
