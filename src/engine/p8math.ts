/**
 * PICO-8 maths semantics.
 *
 * PICO-8 differs from JavaScript in ways that matter for a faithful port:
 *   - `sin`/`cos` take *turns* (0..1), not radians.
 *   - `sin` is inverted, because PICO-8's y axis points down.
 *   - `sgn(0)` is 1, not 0.
 *   - `mid` is a three-way median, not a clamp (though it is used as one).
 *
 * Numbers here are JS doubles, where PICO-8 uses 16.16 fixed point. That is a
 * deliberate choice. Ghosts do not need identical arithmetic on each peer
 * because each client simulates only its own player.
 */

const TAU = Math.PI * 2;

/** Rounds towards negative infinity, like PICO-8's `flr`. */
export function flr(x: number): number {
  return Math.floor(x);
}

export function abs(x: number): number {
  return Math.abs(x);
}

export function min(a: number, b: number): number {
  return a < b ? a : b;
}

export function max(a: number, b: number): number {
  return a > b ? a : b;
}

/**
 * PICO-8's `%`: floored, so the result has the sign of the divisor
 * (`-2 % 8` is 6). JavaScript's `%` truncates and would give -2.
 */
export function mod(a: number, b: number): number {
  return a - flr(a / b) * b;
}

/** The median of three. PICO-8 code uses this as a clamp: `mid(lo, v, hi)`. */
export function mid(a: number, b: number, c: number): number {
  return max(min(a, b), min(max(a, b), c));
}

/** PICO-8's sign: zero counts as positive, so this never returns 0. */
export function sgn(x: number): number {
  return x >= 0 ? 1 : -1;
}

/** Angle is in turns (0..1), and the result is negated: PICO-8's y axis is down. */
export function sin(a: number): number {
  return -Math.sin(a * TAU);
}

/** Angle is in turns (0..1). */
export function cos(a: number): number {
  return Math.cos(a * TAU);
}

/** Returns the angle in turns, matching PICO-8's downward y axis. */
export function atan2(dx: number, dy: number): number {
  const turns = Math.atan2(-dy, dx) / TAU;
  return turns < 0 ? turns + 1 : turns;
}

/**
 * A seedable xorshift32 random source.
 *
 * This is *not* bit-identical to PICO-8's own generator, and it does not need
 * to be: the cart only uses `rnd` for clouds, particles and smoke, none of
 * which feed back into physics. What matters is that a given seed always
 * replays the same way, so a recorded ghost looks the same on every machine.
 *
 * Game code should use the `Rng` owned by its `World` rather than the module
 * level helpers below, which exist for scratch code and tests.
 */
export class Rng {
  private state: number;

  constructor(seed = 1) {
    this.state = Rng.normalise(seed);
  }

  private static normalise(seed: number): number {
    const s = flr(seed) >>> 0;
    return s === 0 ? 0x9e3779b9 : s;
  }

  srand(seed: number): void {
    this.state = Rng.normalise(seed);
  }

  /** Returns a value in [0, x), like PICO-8's `rnd`. */
  rnd(x = 1): number {
    let s = this.state;
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    this.state = s;
    return (s / 0x100000000) * x;
  }

  /** An integer in [0, n), i.e. PICO-8's `flr(rnd(n))`. */
  rndInt(n: number): number {
    return flr(this.rnd(n));
  }
}

const defaultRng = new Rng();

export function srand(seed: number): void {
  defaultRng.srand(seed);
}

export function rnd(x = 1): number {
  return defaultRng.rnd(x);
}
