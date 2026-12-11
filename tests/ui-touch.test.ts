import { describe, expect, it } from 'vitest';
import { BTN_DASH, BTN_DOWN, BTN_JUMP, BTN_LEFT, BTN_RIGHT, BTN_UP } from '../src/engine/input.ts';
import { dpadButtons, hitActionButton, type ButtonZone } from '../src/ui/touch.ts';

const L = 1 << BTN_LEFT;
const R = 1 << BTN_RIGHT;
const U = 1 << BTN_UP;
const D = 1 << BTN_DOWN;
const JUMP = 1 << BTN_JUMP;
const DASH = 1 << BTN_DASH;

describe('dpadButtons', () => {
  const RADIUS = 60;

  it('returns nothing inside the deadzone or for invalid inputs', () => {
    expect(dpadButtons(0, 0, RADIUS)).toBe(0);
    expect(dpadButtons(5, -5, RADIUS)).toBe(0);
    expect(dpadButtons(50, 0, 0)).toBe(0);
    expect(dpadButtons(Number.NaN, 0, RADIUS)).toBe(0);
  });

  it('maps the four cardinal directions cleanly', () => {
    expect(dpadButtons(40, 0, RADIUS)).toBe(R);
    expect(dpadButtons(-40, 0, RADIUS)).toBe(L);
    expect(dpadButtons(0, -40, RADIUS)).toBe(U);
    expect(dpadButtons(0, 40, RADIUS)).toBe(D);
  });

  it('maps all four diagonals for eight-way dashes', () => {
    expect(dpadButtons(30, -30, RADIUS)).toBe(R | U);
    expect(dpadButtons(-30, -30, RADIUS)).toBe(L | U);
    expect(dpadButtons(30, 30, RADIUS)).toBe(R | D);
    expect(dpadButtons(-30, 30, RADIUS)).toBe(L | D);
  });

  it('keeps working when the thumb slides past the pad rim', () => {
    expect(dpadButtons(200, -180, RADIUS)).toBe(R | U);
    expect(dpadButtons(-150, 10, RADIUS)).toBe(L);
  });
});

describe('hitActionButton', () => {
  const zones: ButtonZone[] = [
    { button: BTN_JUMP, cx: 100, cy: 100, radius: 34 },
    { button: BTN_DASH, cx: 180, cy: 78, radius: 34 },
  ];

  it('hits a button directly and slightly beyond its visual edge', () => {
    expect(hitActionButton(100, 100, zones)).toBe(JUMP);
    expect(hitActionButton(180, 78, zones)).toBe(DASH);
    // Slightly outside the 34px circle (distance 40 <= 34 * 1.35 = 45.9).
    expect(hitActionButton(60, 100, zones)).toBe(JUMP);
  });

  it('transitions cleanly at the midpoint when rolling from jump to dash', () => {
    expect(hitActionButton(135, 90, zones)).toBe(JUMP);
    expect(hitActionButton(145, 87, zones)).toBe(DASH);
  });

  it('returns 0 well outside both buttons', () => {
    expect(hitActionButton(0, 0, zones)).toBe(0);
    expect(hitActionButton(300, 300, zones)).toBe(0);
  });
});
