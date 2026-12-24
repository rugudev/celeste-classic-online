import { describe, expect, it } from 'vitest';
import {
  blankLevel,
  cloneLevel,
  draftFromJson,
  draftToJson,
  fromCourse,
  newDraft,
  problems,
  toCourse,
} from '../src/editor/draft.ts';
import { GROUND, PALETTE, SPIKES } from '../src/editor/palette.ts';
import {
  brushRides,
  clearArea,
  extended,
  fitArea,
  lift,
  lineAt,
  paintPiece,
  pieceAt,
  placeAlong,
  putDown,
  routeOf,
  shifted,
  splitStretch,
  withLoop,
  withRoute,
  withoutPoint,
} from '../src/editor/pieces.ts';
import { resizeLevel } from '../src/editor/resize.ts';
import { jsonText } from '../src/editor/json-text.ts';
import { parseCourse, serializeCourse } from '../src/game/course-file.ts';
import { TILE_SAW } from '../src/game/constants.ts';
import type { Rail, RailPoint } from '../src/game/course.ts';
import { placeOf } from '../src/game/own/rail.ts';
import * as prettier from 'prettier';

const LINE: RailPoint[] = [
  [2, 4],
  [6, 4],
  [6, 8],
];

/** A saw on a path through `points`. */
function newRail(points: readonly RailPoint[], loops: boolean): Rail {
  return {
    points,
    speed: Array<number>(points.length - (loops ? 0 : 1)).fill(30),
    wait: points.map(() => 15),
    loops,
    eased: false,
    line: 'track',
    start: 0,
    cells: [[0, 0, TILE_SAW]],
  };
}

/** Whether a course file can carry it. */
function fits(rail: Rail): boolean {
  const draft = newDraft();
  draft.levels[0].rails = [rail];
  return problems(draft).length === 0;
}

describe('changing a path', () => {
  const line = newRail(LINE, false);
  const loop = newRail(LINE, true);

  it('splits a stretch in two at its speed, a loop’s last included', () => {
    const fast = { ...loop, speed: [30, 60, 90] };
    const split = splitStretch(fast, 2)!;
    expect(split.points).toEqual([...LINE, [4, 6]]);
    expect(split.speed).toEqual([30, 60, 90, 90]);
    expect(fits(split)).toBe(true);
    // One cell to the next: nowhere between.
    expect(splitStretch(newRail([[1, 1], [2, 1]], false), 0)).toBeNull(); // prettier-ignore
  });

  it('loses any point, until one is left', () => {
    for (const at of [0, 1, 2]) {
      for (const from of [line, loop]) {
        const less = withoutPoint(from, at)!;
        expect(less.points).toEqual(LINE.filter((_, i) => i !== at));
        expect(less.loops).toBe(false);
        expect(fits(less)).toBe(true);
        expect(withoutPoint(less, 0)).toBeNull();
        expect(withoutPoint(less, 1)).toBeNull();
      }
    }
    const square = newRail([...LINE, [2, 8]], true);
    expect(withoutPoint(square, 3)).toMatchObject({ loops: true, points: LINE });
  });

  it('loses a point it only went to and came back from', () => {
    const spur = newRail([[2, 4], [6, 4], [6, 8], [6, 4]], false); // prettier-ignore
    const less = withoutPoint(spur, 2)!;
    expect(less.points).toEqual([[2, 4], [6, 4]]); // prettier-ignore
    expect(fits(less)).toBe(true);
    expect(withoutPoint(newRail([[2, 4], [6, 4], [2, 4]], false), 1)).toBeNull(); // prettier-ignore
  });

  it('becomes a loop and back', () => {
    const looped = withLoop(line, true)!;
    expect(fits(looped)).toBe(true);
    expect(withLoop(looped, false)).toEqual(line);
    expect(withLoop(newRail(LINE.slice(0, 2), false), true)).toBeNull();
  });

  it('goes round the other way, from the same place', () => {
    const start = 40;
    const speed = [30, 60, 90];
    const round = { ...loop, speed, wait: [1, 2, 3], start };
    expect(routeOf(round)).toBe('clockwise');
    const other = withRoute(round, 'anticlockwise')!;
    expect(routeOf(other)).toBe('anticlockwise');
    expect(fits(other)).toBe(true);
    expect(other.points).toEqual([LINE[0], LINE[2], LINE[1]]);
    expect([other.speed, other.wait]).toEqual([[90, 60, 30], [1, 3, 2]]); // prettier-ignore
    const [a, b] = [placeOf(round, 0), placeOf(other, 0)];
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThanOrEqual(2);
    expect(withRoute(other, 'clockwise')!.points).toEqual(round.points);
    expect(withRoute(line, 'anticlockwise')).toMatchObject({ loops: true });
    expect(withRoute(loop, 'back')).toEqual(line);
  });

  it('goes on from either end, and stays where it was', () => {
    const on = { ...line, wait: [15, 0, 15], start: 16 };
    const longer = extended(on, false, [9, 8])!;
    expect(longer.points).toEqual([...LINE, [9, 8]]);
    expect(longer.wait).toEqual([15, 0, 0, 15]);
    const before = extended(on, true, [2, 7])!;
    expect(before.points).toEqual([[2, 7], ...LINE]);
    expect(before.wait).toEqual([15, 0, 0, 15]);
    for (const next of [longer, before]) {
      expect(fits(next)).toBe(true);
      expect(placeOf(next, 0)).toEqual(placeOf(on, 0));
    }
    expect(extended(on, false, LINE[2])).toBeNull();
  });

  it('closes where its other end is, if it has a middle', () => {
    expect(extended(line, false, LINE[0])!.loops).toBe(true);
    expect(extended(line, true, LINE[2])!.loops).toBe(true);
    expect(extended(newRail(LINE.slice(0, 2), false), false, LINE[0])).toBeNull();
  });

  it('moves over in one piece, but not out of the room', () => {
    const level = blankLevel();
    expect(shifted(line, 1, -2, level)!.points[0]).toEqual([3, 2]);
    expect(shifted(line, -3, 0, level)).toBeNull();
  });

  it('finds the spot on a path nearest the pointer', () => {
    expect(placeAlong(line, 20, 36)).toBe(0);
    expect(placeAlong(line, 36, 30)).toBe(16);
    expect(placeAlong(line, 60, 52)).toBe(32 + 16);
  });

  it('finds what is under the pointer', () => {
    expect(pieceAt([line, loop], 20, 36)).toBe(1);
    expect(pieceAt([line], 28, 36)).toBe(-1);
    expect(lineAt([line], 0, 20, 36)).toEqual({ rail: 0, kind: 'point', at: 0 });
    expect(lineAt([line], 0, 36, 36)).toEqual({ rail: 0, kind: 'stretch', at: 0 });
    expect(lineAt([line], 0, 100, 100)).toBeNull();
  });
});

describe('a piece of the room', () => {
  const N = 16;
  /** Two blocks of ground with spikes under one and a spring on the other, at 5,5. */
  const room = () => {
    const level = blankLevel();
    level.tiles[5 * N + 5] = 52;
    level.tiles[5 * N + 6] = 54;
    level.tiles[6 * N + 5] = 27;
    level.tiles[4 * N + 6] = 18;
    return level;
  };
  const ALL = { x0: 3, y0: 2, x1: 9, y1: 9 };

  it('is lifted onto a path, and leaves nothing behind', () => {
    const level = room();
    const area = fitArea(level, ALL)!;
    expect(area).toEqual({ x0: 5, y0: 4, x1: 6, y1: 6 });
    const rail = lift(level, area, [9, 5])!;
    expect(rail.points).toEqual([[5, 5], [9, 5]]); // prettier-ignore
    expect([...rail.cells].sort()).toEqual([[0, 0, 52], [0, 1, 27], [1, -1, 18], [1, 0, 54]]); // prettier-ignore
    expect(level.tiles).toEqual(blankLevel().tiles);
    expect(fits(rail)).toBe(true);
    putDown(level, rail);
    expect(level.tiles).toEqual(room().tiles);
  });

  it('shows its line if it can hurt, and not if it is only ground', () => {
    const level = room();
    expect(lift(level, { x0: 5, y0: 5, x1: 5, y1: 6 }, [9, 5])!.line).toBe('track');
    expect(lift(level, { x0: 6, y0: 5, x1: 6, y1: 5 }, [9, 5])!.line).toBe('none');
  });

  it('takes ground out of the floor, which closes over the gap', () => {
    const level = blankLevel();
    const rail = lift(level, { x0: 5, y0: 14, x1: 6, y1: 14 }, [5, 9])!;
    expect(rail.cells.map(([, , tile]) => tile)).toEqual([52, 54]);
    expect([4, 7].map((x) => level.tiles[14 * N + x])).toEqual([35, 33]);
  });

  it('leaves the player, clouds and messages where they are', () => {
    const level = blankLevel();
    level.tiles.set([1, 11, 12, 86, 118], 3 * N + 3);
    expect(fitArea(level, { x0: 0, y0: 0, x1: 15, y1: 5 })).toBeNull();
    level.tiles[3 * N + 9] = 22;
    expect(fitArea(level, { x0: 0, y0: 0, x1: 15, y1: 5 })).toMatchObject({ x0: 9, x1: 9 });
  });

  it('is never half a breakable wall', () => {
    const level = blankLevel();
    level.tiles.set([64, 65], 4 * N + 4);
    level.tiles.set([80, 81], 5 * N + 4);
    const area = fitArea(level, { x0: 5, y0: 5, x1: 5, y1: 5 })!;
    expect(area).toEqual({ x0: 4, y0: 4, x1: 5, y1: 5 });
    clearArea(level, area);
    expect(level.tiles).toEqual(blankLevel().tiles);
  });

  it('is painted on as the room is, with the ground’s edges', () => {
    const level = room();
    const rail = lift(level, fitArea(level, ALL)!, [9, 5])!;
    // At 7,5: to the right of it.
    const wider = paintPiece(rail, GROUND, 7 * 8 + 3, 5 * 8 + 3, false)!;
    expect(wider.cells.filter(([, y]) => y === 0).map(([x, , t]) => [x, t]).sort()).toEqual([[0, 52], [1, 53], [2, 54]]); // prettier-ignore
    expect(paintPiece(wider, GROUND, 7 * 8 + 3, 5 * 8 + 3, false)).toBe(wider);
    const spiked = paintPiece(wider, SPIKES[0], 5 * 8, 4 * 8, false)!;
    expect(spiked.cells).toContainEqual([0, -1, 17]);
    expect(fits(spiked)).toBe(true);
    const bare = paintPiece(newRail(LINE, false), GROUND, 2 * 8, 4 * 8, true);
    expect(bare).toBeNull();
  });

  it('can carry most of what there is to paint', () => {
    const stay = PALETTE.flatMap((g) => g.brushes).filter((b) => !brushRides(b));
    expect(stay.map((b) => b.name)).toEqual([
      'player',
      'cloud, moving left',
      'cloud, moving right',
      'message',
      'big chest',
      'summit flag',
    ]);
  });
});

describe('rails in a draft', () => {
  const railed = () => {
    const draft = newDraft();
    draft.levels[0].rails = [newRail(LINE, true), { ...newRail(LINE, false), line: 'none' }];
    return draft;
  };

  it('are kept in the browser, in a file and in a copy', () => {
    const draft = railed();
    const { rails } = draft.levels[0];
    const stored: unknown = JSON.parse(JSON.stringify(draftToJson(draft)));
    expect(draftFromJson(stored)!.levels[0].rails).toEqual(rails);
    const file = parseCourse(serializeCourse(toCourse(draft)));
    expect(fromCourse(file).levels[0].rails).toEqual(rails);
    const copy = cloneLevel(draft.levels[0]);
    copy.rails.pop();
    expect(draft.levels[0].rails).toHaveLength(2);
  });

  it('are none in a draft from before them, or when they make no sense', () => {
    const stored = draftToJson(railed());
    delete stored.levels[0].rails;
    expect(draftFromJson(stored)!.levels[0].rails).toEqual([]);
    const bad = { ...stored, levels: [{ ...stored.levels[0], rails: 'none' }] };
    expect(draftFromJson(bad)!.levels[0].rails).toEqual([]);
  });

  it('are saved as Prettier lays them out', async () => {
    const text = jsonText(serializeCourse(toCourse(railed())));
    expect(await prettier.format(text, { parser: 'json', printWidth: 100 })).toBe(text);
  });

  it('move with the room, and go when they no longer fit', () => {
    const level = blankLevel();
    level.rails = [newRail(LINE, false), newRail([[2, 1], [9, 9]], false)]; // prettier-ignore
    resizeLevel(level, 20, 20);
    expect(level.rails[0].points).toEqual(LINE.map(([x, y]) => [x, y + 4]));
    resizeLevel(level, 20, 16);
    expect(level.rails.map((r) => r.points[0])).toEqual([[2, 4], [2, 1]]); // prettier-ignore
    resizeLevel(level, 20, 17);
    level.rails = [newRail([[2, 0], [9, 9]], false), newRail(LINE, false)]; // prettier-ignore
    resizeLevel(level, 20, 16);
    expect(level.rails).toHaveLength(1);
    expect(level.rails[0].points[0]).toEqual([2, 3]);
  });
});
