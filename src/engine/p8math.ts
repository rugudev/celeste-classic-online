/**
 * PICO-8 maths semantics.
 *
 * PICO-8 differs from JavaScript in ways that matter for a faithful port:
 *   - Numbers are 16.16 fixed point: 16 bits of integer, 16 of fraction,
 *     wrapping at ±32768. Here they are JS numbers that always hold an exact
 *     multiple of 1/65536. Adding or subtracting two of them stays exact, but
 *     multiplying or dividing does not, so game code uses `mul` and `div`, and
 *     writes fractional constants through `fx`.
 *   - `sin`/`cos` take *turns* (0..1), not radians, and come from a table.
 *   - `sin` is inverted, because PICO-8's y axis points down.
 *   - `sgn(0)` is 1, not 0.
 *   - `mid` is a three-way median, not a clamp (though it is used as one).
 *   - `rnd` is PICO-8's own generator, so a seed plays out as in PICO-8.
 *
 * The fixed-point rules follow zepto8 (github.com/samhocevar/zepto8, WTFPL),
 * whose z8lua the differential tests run the original cart on.
 */

/** A number's 16.16 bits, as a signed 32-bit integer. */
export function bits(x: number): number {
  return Math.round(x * 0x10000) | 0;
}

/** The number whose 16.16 bits these are (wrapped to 32 bits). */
export function fromBits(b: number): number {
  return (b | 0) / 0x10000;
}

/**
 * A constant as PICO-8 reads it from the source: the nearest 16.16 number
 * towards zero, so `fx(0.6)` is 0x0000.9999. Write every constant that is
 * not a multiple of 1/65536 through this.
 */
export function fx(x: number): number {
  return fromBits(Math.trunc(x * 0x10000));
}

/** PICO-8's `a*b`: the 64-bit product of the bits, shifted down 16 (floored). */
export function mul(a: number, b: number): number {
  const ab = bits(a);
  const bb = bits(b);
  // Split b so every partial product stays exact in a double.
  const hi = bb >> 16;
  const lo = bb & 0xffff;
  return fromBits(ab * hi + Math.floor((ab * lo) / 0x10000));
}

/** PICO-8's `a/b`: the bits' quotient truncated towards zero, saturating. */
export function div(a: number, b: number): number {
  const ab = bits(a);
  const bb = bits(b);
  // This special case ensures 0x8000/0x1 = 0x8000, not 0x8000.0001.
  if (bb === 0x10000) return fromBits(ab);
  if (bb !== 0) {
    const n = ab * 0x10000;
    // The double quotient is within one of the true one; correct it.
    let q = Math.trunc(n / bb);
    const r = n - q * bb;
    const sign = n < 0 !== bb < 0 ? -1 : 1;
    if (r !== 0 && r < 0 !== n < 0) q -= sign;
    else if (Math.abs(r) >= Math.abs(bb)) q += sign;
    if (Math.abs(q) <= 0x7fffffff) return fromBits(q);
  }
  // Division by zero or overflow: 0x7fff.ffff, or 0x8000.0001 for -Inf.
  return fromBits(ab < 0 === bb < 0 ? 0x7fffffff : -0x7fffffff);
}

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
 * PICO-8's `%`: the result is never negative (`-2 % 8` is 6, where
 * JavaScript's `%` gives -2), and `x % 0` is 0.
 */
export function mod(a: number, b: number): number {
  const bb = Math.abs(bits(b));
  if (bb === 0) return 0;
  const r = bits(a) % bb;
  return fromBits(r >= 0 ? r : r + bb);
}

/** The median of three. PICO-8 code uses this as a clamp: `mid(lo, v, hi)`. */
export function mid(a: number, b: number, c: number): number {
  return max(min(a, b), min(max(a, b), c));
}

/** PICO-8's sign: zero counts as positive, so this never returns 0. */
export function sgn(x: number): number {
  return x >= 0 ? 1 : -1;
}

/**
 * PICO-8's sine table for a quarter turn, as bits minus 16 per step. It is
 * exactly round(sin(i/16384 turns) * 65536) - 16i, which zepto8 checked
 * against PICO-8.
 */
const SIN_TABLE = Array.from(
  { length: 4097 },
  (_, i) => Math.round(Math.sin((i / 16384) * Math.PI * 2) * 0x10000) - 16 * i,
);

// port of: zepto8 sin_helper
function sinBits(xb: number): number {
  // Reduce the angle to a quarter turn: sin(x) = -sin(x + 0.5), sin(x)
  // equals sin(~x) rather than sin(-x), and the last two bits are rounded.
  const a = ((xb & 0x4000 ? ~xb : xb) & 0x3fff) + 2;
  const ret = ((a >> 2) << 4) + SIN_TABLE[a >> 2];
  return xb & 0x8000 ? ret : -ret;
}

/** Angle is in turns (0..1), and the result is negated: PICO-8's y axis is down. */
export function sin(a: number): number {
  return fromBits(sinBits(bits(a)));
}

/** Angle is in turns (0..1). */
export function cos(a: number): number {
  return fromBits(sinBits(bits(a) - 0x4000));
}

/**
 * PICO-8's random generator, after zepto8's: the same seed gives the same
 * numbers as in PICO-8, so the cart and the port draw identical clouds,
 * particles and smoke.
 *
 * Game code should use the `Rng` owned by its `World` rather than the module
 * level helpers below, which exist for scratch code and tests.
 */
export class Rng {
  private a = 0;
  private b = 0;

  constructor(seed = 1) {
    this.srand(seed);
  }

  // port of: zepto8 vm::update_prng
  private next(): number {
    this.a = (((this.a >>> 16) | (this.a << 16)) + this.b) >>> 0;
    this.b = (this.b + this.a) >>> 0;
    return this.a;
  }

  // port of: zepto8 vm::api_srand
  srand(seed: number): void {
    // PICO-8 removes the seed's most significant bit.
    const s = bits(seed) & 0x7fffffff;
    this.b = s ? s : 0xdeadbeef;
    this.a = (this.b ^ 0xbead29ba) >>> 0;
    for (let i = 0; i < 32; i++) this.next();
  }

  // port of: zepto8 vm::api_private_rnd
  /** Returns a value in [0, x), like PICO-8's `rnd`. */
  rnd(x = 1): number {
    const range = bits(x) >>> 0;
    if (range === 0) return 0;
    return fromBits(this.next() % range);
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
