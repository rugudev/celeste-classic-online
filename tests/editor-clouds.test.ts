import { describe, expect, it } from 'vitest';
import {
  cloudAt,
  cloudSettings,
  drawOutCloud,
  moveCloud,
  removeCloud,
  setCloud,
  turnCloud,
} from '../src/editor/clouds.ts';
import {
  blankLevel,
  cloneLevel,
  draftFromJson,
  draftToJson,
  fromCourse,
  newDraft,
  problems,
  syncCells,
  toCourse,
  type DraftLevel,
} from '../src/editor/draft.ts';
import { resizeLevel } from '../src/editor/resize.ts';

const N = 16;
const LEFT = 11;
const RIGHT = 12;
const tile = (level: DraftLevel, x: number, y: number): number => level.tiles[y * level.width + x];
const from = { x: 4, y: 5 };

describe('drawing out a cloud', () => {
  it.each([
    [4, { x: 4, y: 5 }, 2],
    [7, { x: 4, y: 5 }, 5],
    [1, { x: 1, y: 5 }, 5],
  ])('to column %i', (to, home, width) => {
    const level = blankLevel();
    expect(drawOutCloud(level, LEFT, from, to)).toEqual(home);
    expect(cloudSettings(level, home).width).toBe(width);
    expect(level.tiles.filter((t) => t === LEFT)).toHaveLength(1);
  });

  it('makes one object, found by any part of it', () => {
    const level = blankLevel();
    const home = drawOutCloud(level, RIGHT, from, 7);
    for (const x of [28, 40, 60, 67]) expect(cloudAt(level, { x, y: 44 })).toEqual(home);
    for (const x of [27, 68]) expect(cloudAt(level, { x, y: 44 })).toBeNull();
    expect(cloudAt(level, { x: 40, y: 39 })).toBeNull();
    // Unless something else is there.
    level.tiles[5 * N + 6] = 26;
    expect(cloudAt(level, { x: 52, y: 44 })).toBeNull();
  });

  it('can fill the room and still be played', () => {
    const draft = newDraft();
    drawOutCloud(draft.levels[0], LEFT, { x: 0, y: 5 }, N - 1);
    expect(problems(draft)).toEqual([]);
  });
});

describe('a placed cloud', () => {
  const placed = (): DraftLevel => {
    const level = blankLevel();
    setCloud(level, drawOutCloud(level, LEFT, from, 7), { speed: 40 });
    return level;
  };

  it('moves with its settings, no further than the sides', () => {
    const level = placed();
    expect(moveCloud(level, from, { x: 6, y: 8 })).toEqual({ x: 6, y: 8 });
    expect([tile(level, 4, 5), tile(level, 6, 8)]).toEqual([0, LEFT]);
    expect([...level.clouds]).toEqual([['6,8', { width: 5, speed: 40 }]]);
    expect(moveCloud(level, { x: 6, y: 8 }, { x: 40, y: 8 })).toEqual({ x: 12, y: 8 });
    expect(moveCloud(level, { x: 12, y: 8 }, { x: -9, y: 8 })).toEqual({ x: 0, y: 8 });
  });

  it('does not wipe what is in its way', () => {
    const level = placed();
    const before = cloneLevel(level);
    expect(moveCloud(level, from, { x: 4, y: 14 })).toBeNull();
    expect(level).toEqual(before);
  });

  it('turns round, and goes, as one', () => {
    const level = placed();
    turnCloud(level, from);
    expect(tile(level, 4, 5)).toBe(RIGHT);
    expect(cloudSettings(level, from)).toEqual({ width: 5, speed: 40 });
    removeCloud(level, from);
    expect(level).toEqual(blankLevel());
  });

  it('loses its settings when it is painted over', () => {
    const level = placed();
    level.tiles[5 * N + 4] = 26;
    syncCells(level);
    expect(level.clouds.size).toBe(0);
  });

  it('is kept in the browser, in a file and in a copy', () => {
    const draft = newDraft();
    draft.levels = [placed()];
    expect(problems(draft)).toEqual([]);
    expect(draftFromJson(JSON.parse(JSON.stringify(draftToJson(draft))))).toEqual(draft);
    expect(fromCourse(toCourse(draft)).levels).toEqual(draft.levels);
    const copy = cloneLevel(draft.levels[0]);
    copy.clouds.clear();
    expect(draft.levels[0].clouds.size).toBe(1);
  });

  it('is stored nowhere while it is just the cart’s', () => {
    const level = blankLevel();
    drawOutCloud(level, LEFT, from, 4);
    expect(level.clouds.size).toBe(0);
  });

  it('follows its tile when the room is resized, and gets no longer than it', () => {
    const level = placed();
    resizeLevel(level, 24, 20);
    expect([...level.clouds.keys()]).toEqual(['4,9']);
    setCloud(level, { x: 4, y: 9 }, { width: 20 });
    resizeLevel(level, 16, 20);
    expect(cloudSettings(level, { x: 4, y: 9 }).width).toBe(13);
    const draft = newDraft();
    draft.levels = [level];
    expect(problems(draft)).toEqual([]);
  });
});
