import { describe, it, expect } from 'vitest';
import {
  flr,
  abs,
  min,
  max,
  mid,
  mod,
  sgn,
  sin,
  cos,
  atan2,
  Rng,
  rnd,
  srand,
} from '../src/engine/p8math.ts';

describe('flr', () => {
  it('rounds towards negative infinity, not towards zero', () => {
    expect(flr(3.7)).toBe(3);
    expect(flr(-3.2)).toBe(-4); // Math.trunc would give -3
    expect(flr(-0.5)).toBe(-1);
    expect(flr(5)).toBe(5);
  });
});

describe('mod', () => {
  it("is floored like PICO-8's %, so it never goes negative for a positive divisor", () => {
    expect(mod(-2, 8)).toBe(6);
    expect(mod(-8, 8)).toBe(0);
    expect(mod(-0.5, 8)).toBe(7.5);
    expect(mod(13, 8)).toBe(5);
  });
});

describe('sgn', () => {
  it('treats zero as positive, as PICO-8 does', () => {
    expect(sgn(0)).toBe(1);
    expect(sgn(0.1)).toBe(1);
    expect(sgn(-0.1)).toBe(-1);
    expect(sgn(-0)).toBe(1); // -0 >= 0 is true
  });
});

describe('mid', () => {
  it('returns the median of three', () => {
    expect(mid(1, 2, 3)).toBe(2);
    expect(mid(3, 2, 1)).toBe(2);
    expect(mid(2, 3, 1)).toBe(2);
    expect(mid(5, 5, 5)).toBe(5);
    expect(mid(-10, 4, 2)).toBe(2);
  });

  it('works as the clamp the cart uses it as', () => {
    expect(mid(0, -5, 10)).toBe(0);
    expect(mid(0, 15, 10)).toBe(10);
    expect(mid(0, 7, 10)).toBe(7);
  });
});

describe('sin and cos', () => {
  it('take turns, not radians', () => {
    expect(cos(0)).toBeCloseTo(1, 10);
    expect(cos(0.25)).toBeCloseTo(0, 10);
    expect(cos(0.5)).toBeCloseTo(-1, 10);
    expect(cos(1)).toBeCloseTo(1, 10);
  });

  it('inverts sin, because PICO-8 y points down', () => {
    expect(sin(0)).toBeCloseTo(0, 10);
    // A quarter turn is -1, where Math.sin(PI/2) would be +1.
    expect(sin(0.25)).toBeCloseTo(-1, 10);
    expect(sin(0.75)).toBeCloseTo(1, 10);
  });

  it('keeps the unit circle identity', () => {
    for (const a of [0, 0.1, 0.3, 0.6, 0.95]) {
      expect(sin(a) ** 2 + cos(a) ** 2).toBeCloseTo(1, 10);
    }
  });
});

describe('atan2', () => {
  it('returns turns in [0, 1) with a downward y axis', () => {
    expect(atan2(1, 0)).toBeCloseTo(0, 10);
    expect(atan2(0, -1)).toBeCloseTo(0.25, 10); // up
    expect(atan2(-1, 0)).toBeCloseTo(0.5, 10);
    expect(atan2(0, 1)).toBeCloseTo(0.75, 10); // down
  });
});

describe('abs, min, max', () => {
  it('match the built-ins for two arguments', () => {
    expect(abs(-4)).toBe(4);
    expect(min(2, 7)).toBe(2);
    expect(max(2, 7)).toBe(7);
    expect(min(-2, -7)).toBe(-7);
  });
});

describe('Rng', () => {
  it('replays identically from the same seed', () => {
    const a = new Rng(12345);
    const b = new Rng(12345);
    const first = Array.from({ length: 50 }, () => a.rnd(100));
    const second = Array.from({ length: 50 }, () => b.rnd(100));
    expect(first).toEqual(second);
  });

  it('diverges for different seeds', () => {
    const a = Array.from(
      { length: 20 },
      (() => {
        const r = new Rng(1);
        return () => r.rnd();
      })(),
    );
    const b = Array.from(
      { length: 20 },
      (() => {
        const r = new Rng(2);
        return () => r.rnd();
      })(),
    );
    expect(a).not.toEqual(b);
  });

  it('stays within [0, x)', () => {
    const r = new Rng(99);
    for (let i = 0; i < 2000; i++) {
      const v = r.rnd(5);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(5);
    }
  });

  it('defaults to [0, 1)', () => {
    const r = new Rng(7);
    for (let i = 0; i < 200; i++) {
      const v = r.rnd();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('never gets stuck on a zero seed', () => {
    const r = new Rng(0);
    const values = new Set(Array.from({ length: 10 }, () => r.rnd()));
    expect(values.size).toBeGreaterThan(1);
  });

  it('rndInt returns integers below n', () => {
    const r = new Rng(3);
    const seen = new Set<number>();
    for (let i = 0; i < 500; i++) {
      const v = r.rndInt(4);
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(4);
      seen.add(v);
    }
    expect(seen.size).toBe(4);
  });

  it('srand resets the sequence', () => {
    const r = new Rng(1);
    const first = [r.rnd(), r.rnd(), r.rnd()];
    r.srand(1);
    expect([r.rnd(), r.rnd(), r.rnd()]).toEqual(first);
  });

  it('exposes module level helpers backed by a default generator', () => {
    srand(42);
    const first = [rnd(), rnd()];
    srand(42);
    expect([rnd(), rnd()]).toEqual(first);
  });
});
