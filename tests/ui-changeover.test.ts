import { describe, expect, it } from 'vitest';
import { SCREEN_H, SCREEN_W } from '../src/engine/gfx.ts';
import {
  CIRCLE_TICKS,
  END_TICKS,
  START_TICKS,
  circleRadius,
  copyCircle,
} from '../src/ui/changeover.ts';

const RACE = 1;
const CLIMB = 2;

/** The screen with the climb in a circle of this radius over the race. */
function screenAt(radius: number): Uint8Array {
  const screen = new Uint8Array(SCREEN_W * SCREEN_H).fill(RACE);
  copyCircle(screen, new Uint8Array(SCREEN_W * SCREEN_H).fill(CLIMB), radius);
  return screen;
}

const climbPixels = (screen: Uint8Array): number => screen.filter((c) => c === CLIMB).length;

describe('the circle between the title race and a climb', () => {
  it('opens from the middle of the foot of the screen', () => {
    const screen = screenAt(circleRadius(0));
    const at = (x: number, y: number): number => screen[y * SCREEN_W + x];
    expect(at(64, 127)).toBe(CLIMB);
    expect(at(0, 127)).toBe(RACE);
    expect(at(127, 127)).toBe(RACE);
    expect(at(64, 100)).toBe(RACE);
  });

  it('grows every tick until the whole screen is the climb', () => {
    let last = 0;
    let tick = 0;
    for (; last < SCREEN_W * SCREEN_H; tick++) {
      const now = climbPixels(screenAt(circleRadius(tick)));
      expect(now).toBeGreaterThan(last);
      last = now;
    }
    expect(tick).toBeLessThanOrEqual(CIRCLE_TICKS + 1);
  });

  it('closes the way it opened', () => {
    const whole = SCREEN_W * SCREEN_H;
    expect(climbPixels(screenAt(circleRadius(0, true)))).toBe(whole);
    expect(circleRadius(END_TICKS, true)).toBe(circleRadius(0));
  });

  it('is open before the climber can be moved, 28 ticks into the first room', () => {
    expect(CIRCLE_TICKS).toBeLessThan(28);
    expect(CIRCLE_TICKS).toBeLessThan(Math.min(START_TICKS, END_TICKS));
  });
});
