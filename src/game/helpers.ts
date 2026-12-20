/**
 * The cart's own small helpers.
 *
 * Ported from Celeste Classic by Maddy Thorson and Noel Berry.
 * See LICENSE-ASSETS (CC BY-NC-SA 4.0).
 */

import { max, min } from '../engine/p8math.ts';
import type { Rng } from '../engine/p8math.ts';

// port of: clamp
export function clamp(val: number, a: number, b: number): number {
  return max(a, min(b, val));
}

/**
 * port of: appr
 *
 * Steps `val` towards `target` by at most `amount`. Note the strict `>`: when
 * `val` already equals `target` it takes the `min` branch, which still returns
 * `target`.
 */
export function appr(val: number, target: number, amount: number): number {
  return val > target ? max(val - amount, target) : min(val + amount, target);
}

/**
 * port of: sign
 *
 * IMPORTANT: this is the cart's own `sign`, which returns 0 for 0. PICO-8's
 * built-in `sgn` (and so our `p8math.sgn`) returns 1 for 0. Game code must use
 * this one: `move_x` does `step = sign(amount)`, so a zero amount must produce
 * a zero step.
 */
export function sign(v: number): number {
  return v > 0 ? 1 : v < 0 ? -1 : 0;
}

// port of: maybe
export function maybe(rng: Rng): boolean {
  return rng.rnd(1) < 0.5;
}

/**
 * port of: foreach (PICO-8's built-in, via all())
 *
 * PICO-8 re-reads the table's length on every step, so an object added
 * during the loop is visited in the same pass, and deleting the current
 * item does not skip the next one. A JS `for...of` over a copy does neither.
 */
export function foreachLive<T>(list: readonly T[], f: (item: T) => void): void {
  let i = 0;
  let prev: T | undefined;
  for (;;) {
    if (prev !== undefined && list[i] === prev) i++;
    prev = list[i];
    if (prev === undefined) return;
    f(prev);
  }
}
