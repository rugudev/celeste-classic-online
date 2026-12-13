import { describe, it, expect } from 'vitest';
import { displaySize, limitedDisplaySize } from '../src/engine/gfx.ts';
import { paintBackdrop, paintSky, type BackdropLayout } from '../src/ui/backdrop.ts';

/** The 1280x800 layout the design was drawn at: race at 4x, card beside it. */
const LAPTOP: BackdropLayout = {
  width: 1280,
  height: 705,
  scale: 4,
  race: { left: 692, top: 96, width: 512, height: 512 },
  card: { left: 116, top: 150, width: 460, height: 420 },
};

describe('paintBackdrop', () => {
  it('puts the moon in the gap between the card and the race, clear of both', () => {
    const { moon } = paintBackdrop(LAPTOP);
    expect(moon).not.toBeNull();
    if (!moon) return;
    const s = LAPTOP.scale;
    const cardRight = (LAPTOP.card.left + LAPTOP.card.width) / s;
    const raceLeft = LAPTOP.race.left / s;
    expect(moon.x - moon.r).toBeGreaterThan(cardRight);
    expect(moon.x + moon.r).toBeLessThan(raceLeft);
  });

  it('raises the summit above the race, over its left half', () => {
    const { summit } = paintBackdrop(LAPTOP);
    const s = LAPTOP.scale;
    expect(summit.y).toBeLessThan(LAPTOP.race.top / s);
    expect(summit.x).toBeGreaterThan(LAPTOP.race.left / s);
    expect(summit.x).toBeLessThan((LAPTOP.race.left + LAPTOP.race.width / 2) / s);
  });

  it('leaves the moon out when the gap is too narrow for it', () => {
    const crowded = { ...LAPTOP, card: { ...LAPTOP.card, left: LAPTOP.race.left - 470 } };
    expect(paintBackdrop(crowded).moon).toBeNull();
  });

  it('fills the stage in blocks that stay inside it', () => {
    const { cols, rows, blocks } = paintBackdrop(LAPTOP);
    expect(cols).toBe(Math.ceil(LAPTOP.width / LAPTOP.scale));
    expect(rows).toBe(Math.ceil(LAPTOP.height / LAPTOP.scale));
    expect(blocks.length).toBeGreaterThan(100);
    for (const b of blocks) {
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.x + b.w).toBeLessThanOrEqual(cols);
      expect(b.y + b.h).toBeLessThanOrEqual(rows);
    }
  });

  it('is the same mountain every time', () => {
    expect(paintBackdrop(LAPTOP)).toEqual(paintBackdrop(LAPTOP));
  });
});

describe('limitedDisplaySize', () => {
  it('changes nothing without a limit, or under it', () => {
    expect(limitedDisplaySize(1280, 705, null)).toBe(displaySize(1280, 705));
    expect(limitedDisplaySize(1280, 705, 2000)).toBe(displaySize(1280, 705));
  });

  it('steps down to the largest whole multiple of 128 within the limit', () => {
    expect(displaySize(1280, 705)).toBe(640);
    expect(limitedDisplaySize(1280, 705, 563)).toBe(512);
  });

  it('never goes under 3x', () => {
    expect(limitedDisplaySize(1280, 705, 200)).toBe(384);
  });
});

describe('paintSky', () => {
  it('fills the stage with deterministic pixel blocks inside bounds', () => {
    const sky = paintSky(1440, 840, 5);
    expect(sky.cols).toBe(Math.ceil(1440 / 5));
    expect(sky.rows).toBe(Math.ceil(840 / 5));
    expect(sky.blocks.length).toBeGreaterThan(50);
    for (const b of sky.blocks) {
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.x + b.w).toBeLessThanOrEqual(sky.cols);
      expect(b.y + b.h).toBeLessThanOrEqual(sky.rows);
    }
    expect(paintSky(1440, 840, 5)).toEqual(sky);
  });
});
