import { playerRank, type Climber } from '../src/ui/climbers.ts';
import { describe, expect, it } from 'vitest';
import { SUMMIT_LEVEL, TITLE_LEVEL } from '../src/game/classic-course.ts';

const CLASSIC = { summitLevel: SUMMIT_LEVEL, titleLevel: TITLE_LEVEL };
import {
  chooseGauge,
  climbFraction,
  layoutClimbers,
  peakHalfWidth,
  peakTrailX,
} from '../src/ui/height-bar.ts';

function climber(id: string, level: number, isSelf = false): Climber {
  return { id, label: id, hair: '#fff', level, isSelf };
}

describe('climbFraction', () => {
  it('runs from the foot of the mountain to the summit', () => {
    expect(climbFraction(0, CLASSIC)).toBe(0);
    expect(climbFraction(SUMMIT_LEVEL, CLASSIC)).toBe(1);
    expect(climbFraction(SUMMIT_LEVEL / 2, CLASSIC)).toBeCloseTo(0.5);
  });

  it("treats the cart's title screen as the foot, not as the summit", () => {
    expect(climbFraction(TITLE_LEVEL, CLASSIC)).toBe(0);
  });

  it('clamps anything impossible', () => {
    expect(climbFraction(-5, CLASSIC)).toBe(0);
    expect(climbFraction(999, CLASSIC)).toBe(1);
    expect(climbFraction(Number.NaN, CLASSIC)).toBe(0);
  });
});

describe('the mountain', () => {
  // The widths the gauge actually draws at, in drawn pixels.
  const WIDTHS = [36, 56, 80];

  it('tapers from a wide foot to a peak', () => {
    for (const w of WIDTHS) {
      expect(peakHalfWidth(w, 0)).toBeGreaterThan(peakHalfWidth(w, 0.5));
      expect(peakHalfWidth(w, 0.5)).toBeGreaterThan(peakHalfWidth(w, 1));
      expect(peakHalfWidth(w, 1)).toBeGreaterThan(0);
    }
  });

  it('never draws wider than the space it was given', () => {
    for (const w of WIDTHS) {
      expect(peakHalfWidth(w, 0) * 2).toBeLessThanOrEqual(w);
    }
  });

  it('keeps the trail on the rock all the way up', () => {
    for (const w of WIDTHS) {
      // The trail starts on the centre line, so that is where the centre is.
      const centre = peakTrailX(w, 0);
      for (let i = 0; i <= 100; i++) {
        const t = i / 100;
        // The trail must never wander past the ridge at its own height.
        expect(Math.abs(peakTrailX(w, t) - centre)).toBeLessThanOrEqual(peakHalfWidth(w, t));
      }
    }
  });

  it('doubles back on itself, and converges on the peak', () => {
    const xs = Array.from({ length: 31 }, (_, level) =>
      peakTrailX(80, climbFraction(level, CLASSIC)),
    );
    const turns = xs.filter(
      (x, i) => i > 0 && i < xs.length - 1 && (x - xs[i - 1]) * (xs[i + 1] - x) < 0,
    );
    expect(turns.length).toBeGreaterThan(1);
    expect(peakTrailX(80, 1)).toBeCloseTo(peakTrailX(80, 0));
  });
});

describe('chooseGauge', () => {
  it('spends a wide margin on the mountain, names included', () => {
    const wide = chooseGauge(400);
    expect(wide).toEqual({ kind: 'peak', width: 160, showNames: true });
  });

  it('gives up the names before it gives up the mountain', () => {
    expect(chooseGauge(200)).toEqual({ kind: 'peak', width: 112, showNames: true });
    // Narrow enough that a name would land on the game screen.
    expect(chooseGauge(150)).toEqual({ kind: 'peak', width: 112, showNames: false });
  });

  it('uses the trail below the smallest mountain plus its edge clearance', () => {
    for (const margin of [0, 48, 84, 123]) expect(chooseGauge(margin)).toEqual({ kind: 'trail' });
    expect(chooseGauge(124)).toEqual({ kind: 'peak', width: 112, showNames: false });
  });

  it('never asks for more room than it was given', () => {
    for (let margin = 0; margin <= 500; margin += 1) {
      const spec = chooseGauge(margin);
      if (spec.kind === 'peak') expect(spec.width).toBeLessThanOrEqual(margin);
    }
  });
});

describe('layoutClimbers', () => {
  const TALL = 400;
  /** A straight line down the middle of a 24px gauge. */
  const straight = (): number => 12;

  it('places you first, then everyone else highest-first', () => {
    const marks = layoutClimbers(
      [climber('low', 2), climber('you', 5, true), climber('high', 20)],
      CLASSIC,
      TALL,
      straight,
    );
    expect(marks.map((m) => m.id)).toEqual(['you', 'high', 'low']);
    expect(marks[0].t).toBeCloseTo(climbFraction(5, CLASSIC));
  });

  it('recedes diagonally behind the lead climber and mirrors with the label', () => {
    const marks = layoutClimbers(
      [climber('a', 7), climber('b', 7), climber('c', 7)],
      CLASSIC,
      TALL,
      straight,
    );
    expect(marks.map((m) => m.rise)).toEqual([0, 8, 15]);
    expect(marks.map((m) => m.scale)).toEqual([2.4, 1.8, 1.35]);
    expect(marks[0].x).toBeGreaterThan(marks[1].x);
    expect(marks[1].x).toBeGreaterThan(marks[2].x);
    const mirrored = layoutClimbers(marks, CLASSIC, TALL, straight, false);
    expect(mirrored.map((m) => m.x)).toEqual(marks.map((m) => 2 * straight() - m.x));
  });

  it('writes a name only where there is room for one', () => {
    // Adjacent levels are ~13px apart on a 400px track, which is too close.
    const marks = layoutClimbers(
      [climber('you', 10, true), climber('crowd', 11)],
      CLASSIC,
      TALL,
      straight,
    );
    expect(marks[0].showName).toBe(true);
    expect(marks[1].showName).toBe(false);

    const roomy = layoutClimbers(
      [climber('you', 10, true), climber('far', 20)],
      CLASSIC,
      TALL,
      straight,
    );
    expect(roomy.every((m) => m.showName)).toBe(true);
  });

  it('never drops your own label', () => {
    const crowd = [climber('you', 10, true), ...[1, 2, 3].map((n) => climber(`p${n}`, 10))];
    const marks = layoutClimbers(crowd, CLASSIC, TALL, straight);
    expect(marks[0].id).toBe('you');
    expect(marks[0].showName).toBe(true);
  });

  it('has nothing to write when a climber is nameless', () => {
    const marks = layoutClimbers([{ ...climber('x', 4), label: '' }], CLASSIC, TALL, straight);
    expect(marks[0].showName).toBe(false);
  });
});

describe('crowded mountains', () => {
  it('keeps you visible, limits each room independently, and ranks everyone including hidden peers', () => {
    const list = [
      ...Array.from({ length: 11 }, (_, i) => climber('p' + i, 15)),
      ...Array.from({ length: 6 }, (_, i) => climber('q' + i, 30)),
      climber('you', 15, true),
    ];
    const marks = layoutClimbers(list, CLASSIC, 360, () => 56);
    expect(marks).toHaveLength(6);
    expect(marks[0].isSelf).toBe(true);
    expect(marks.filter((m) => m.extra).map((m) => m.extra)).toEqual([9, 3]);
    expect(playerRank(list)).toBe('7th / 18 players');
  });
  it('keeps every group at its true altitude, including adjacent rooms near the foot', () => {
    const nearFoot = layoutClimbers(
      [climber('you', 1, true), climber('behind', 0)],
      CLASSIC,
      360,
      () => 56,
    );
    expect(nearFoot.map((m) => m.y)).toEqual([12, 0]);

    const mid = layoutClimbers(
      [climber('you', 15, true), climber('ahead', 16), climber('behind', 14)],
      CLASSIC,
      360,
      () => 56,
    );
    expect(mid.map((m) => m.y)).toEqual([180, 192, 168]);
  });

  it('reserves space for the rank and omits it in solo mode', () => {
    const you = climber('you', 10, true);
    expect(playerRank([you])).toBe('');
    const list = [you, climber('near', 11), climber('far', 15)];
    expect(
      layoutClimbers(list, CLASSIC, 480, () => 56)
        .filter((m) => m.showName)
        .map((m) => m.id),
    ).toEqual(['you', 'far']);
  });
});

describe('climbFraction on a course without a title screen', () => {
  it('runs from the first level to its own summit', () => {
    const tiny = { summitLevel: 2 };
    expect(climbFraction(0, tiny)).toBe(0);
    expect(climbFraction(1, tiny)).toBe(0.5);
    expect(climbFraction(2, tiny)).toBe(1);
  });
});
