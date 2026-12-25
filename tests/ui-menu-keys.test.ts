import { describe, expect, it } from 'vitest';
import { DEFAULT_KEYS } from '../src/ui/keys.ts';
import { confirms, directionOf, nearestIn, rowsOf, type Box } from '../src/ui/menu-keys.ts';
import { courseAfter } from '../src/ui/pause-menu.ts';

function box(left: number, top: number, width: number, height: number, scroller?: unknown): Box {
  return { left, top, right: left + width, bottom: top + height, scroller };
}

describe('rowsOf', () => {
  it('puts buttons side by side on one row, and the rest on their own', () => {
    const solo = box(0, 0, 300, 50);
    const together = box(0, 60, 300, 50);
    const records = box(0, 130, 120, 40);
    const mute = box(130, 130, 40, 40);
    const gear = box(180, 130, 40, 40);
    expect(rowsOf([solo, together, records, mute, gear])).toEqual([
      [solo],
      [together],
      [records, mute, gear],
    ]);
  });

  it('starts another row where a grid wraps', () => {
    const grid = [0, 1, 2, 3, 4].map((i) => box((i % 3) * 100, Math.floor(i / 3) * 100, 90, 90));
    expect(rowsOf(grid).map((row) => row.length)).toEqual([3, 2]);
  });

  it('keeps a smaller button level with a taller one on its row', () => {
    expect(rowsOf([box(0, 0, 100, 40), box(110, 12, 100, 16)])).toHaveLength(1);
  });

  it('does not join what is scrolled out of view to a button that happens to be level', () => {
    const list = {};
    const hidden = box(0, 300, 100, 40, list);
    const close = box(110, 300, 100, 40);
    expect(rowsOf([hidden, close])).toEqual([[hidden], [close]]);
  });
});

describe('nearestIn', () => {
  const row = [box(0, 0, 100, 10), box(110, 0, 40, 10), box(160, 0, 40, 10)];

  it('takes the one straight above or below, or else the closest', () => {
    expect(nearestIn(row, 130)).toBe(row[1]);
    expect(nearestIn(row, 157)).toBe(row[2]);
    expect(nearestIn(row, 900)).toBe(row[2]);
  });
});

describe('the keys in the menus', () => {
  const keys = {
    ...DEFAULT_KEYS,
    left: ['KeyA'],
    up: ['ShiftLeft'],
    jump: ['ArrowUp', 'KeyK', 'ShiftRight'],
  };

  it('moves with the arrows and with the keys the player moves with', () => {
    expect(directionOf('ArrowLeft', keys)).toBe('left');
    expect(directionOf('KeyA', keys)).toBe('left');
    expect(directionOf('KeyK', keys)).toBeNull();
  });

  it('presses with Enter, Space and jump, but never with an arrow', () => {
    for (const code of ['Enter', 'NumpadEnter', 'Space', 'KeyK'])
      expect(confirms(code, keys)).toBe(true);
    expect(confirms('KeyZ', keys)).toBe(false);
    expect(confirms('KeyX', DEFAULT_KEYS)).toBe(false);
    expect(confirms('ArrowUp', keys)).toBe(false);
  });

  it('leaves Shift alone, for Shift+Tab', () => {
    expect(directionOf('ShiftLeft', keys)).toBeNull();
    expect(confirms('ShiftRight', keys)).toBe(false);
  });
});

describe('courseAfter', () => {
  const courses = ['a', 'b', 'c'].map((id) => ({ id, title: id }));

  it('goes round at both ends', () => {
    expect(courseAfter(courses, 'c', 1)?.id).toBe('a');
    expect(courseAfter(courses, 'a', -1)?.id).toBe('c');
  });

  it('starts at the first from a course that is not there', () => {
    expect(courseAfter(courses, 'sent by a host', 1)?.id).toBe('a');
    expect(courseAfter([], 'a', 1)).toBeUndefined();
  });
});
