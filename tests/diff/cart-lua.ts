/**
 * Reads the original cart's Lua and makes it runnable on stock Lua 5.4.
 *
 * `reference/celeste.p8` is only ever read. The text is rewritten in memory,
 * and only its syntax changes: PICO-8 accepts three shorthands that stock Lua
 * does not, and each is replaced by the stock Lua spelling of the same thing.
 * Nothing is added, removed or reordered, and every line stays on its own
 * line number, so a Lua error points at the same line in the original.
 *
 *   a+=b              ->  a=a+(b)            (also -=, *=, /=, %=)
 *   a!=b              ->  a~=b
 *   if (cond) stmt    ->  if cond then stmt end   (one-line if without `then`)
 *
 * `untranslateLine` undoes each rule independently, which is how the tests
 * prove that every changed line differs from the original by these rules and
 * nothing else.
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSections } from '../../tools/extract-cart.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export const CART_PATH = resolve(root, 'reference/celeste.p8');

export function hasCart(): boolean {
  return existsSync(CART_PATH);
}

/** The cart's `__lua__` section, exactly as written. */
export function readCartLua(path = CART_PATH): string {
  const lua = parseSections(readFileSync(path, 'utf8')).get('lua');
  if (!lua) throw new Error(`${path} has no __lua__ section`);
  return lua.join('\n');
}

// A variable or field being assigned to: `a`, `this.spd.x`, `t[i]`.
const LHS = String.raw`[A-Za-z_][\w.]*(?:\[[^\]]*\])?`;

/**
 * `lhs op= rhs`. The right-hand side runs to the end of the statement: the
 * end of the line, a trailing comment, or a keyword that starts the next
 * statement on the same line (`if freeze>0 then freeze-=1 return end`).
 */
const COMPOUND = new RegExp(
  String.raw`(${LHS})\s*([-+*/%])=(?!=)\s*(.*?)(?=\s+(?:return|end|else|elseif)\b|\s*--|\s*$)`,
  'g',
);

/** The undo of COMPOUND: `lhs=lhs op (rhs)` with the same lhs on both sides. */
const UNCOMPOUND = new RegExp(
  String.raw`(${LHS})=\1([-+*/%])\((.*?)\)(?=\s+(?:return|end|else|elseif)\b|\s*--|\s*$)`,
  'g',
);

/** Splits `if (...) rest` at the parenthesis that closes the condition. */
function splitShortIf(line: string): { indent: string; cond: string; body: string } | null {
  const m = /^(\s*)if\s*\(/.exec(line);
  if (!m) return null;
  let depth = 1;
  let i = m[0].length;
  for (; i < line.length && depth > 0; i++) {
    if (line[i] === '(') depth++;
    else if (line[i] === ')') depth--;
  }
  if (depth !== 0) return null;
  const cond = line.slice(m[0].length, i - 1);
  const body = line.slice(i).trim();
  // A normal `if (a) and b then` is ordinary Lua: leave it alone.
  if (body === '' || /\bthen\b/.test(body) || /^(and|or)\b/.test(body)) return null;
  return { indent: m[1], cond, body };
}

/** Rewrites one line of PICO-8 Lua into stock Lua. */
export function translateLine(line: string): string {
  let out = line.replace(COMPOUND, (_all, lhs: string, op: string, rhs: string) => {
    return `${lhs}=${lhs}${op}(${rhs})`;
  });
  out = out.replace(/!=/g, '~=');
  const shortIf = splitShortIf(out);
  if (shortIf) out = `${shortIf.indent}if ${shortIf.cond} then ${shortIf.body} end`;
  return out;
}

/**
 * The inverse of `translateLine`, written separately: every line the
 * original could have been. A line like `if a then b+=1 end` was already
 * stock Lua apart from the `+=`, so whether its `if` was a one-line PICO-8
 * if cannot be told from the output; both readings are returned. `!=` is not
 * restored (the original may also use `~=`), so compare with `normaliseNe`
 * applied to the original.
 */
export function untranslateLine(line: string): string[] {
  const uncompound = (s: string): string =>
    s.replace(UNCOMPOUND, (_all, lhs: string, op: string, rhs: string) => `${lhs}${op}=${rhs}`);
  const readings = [uncompound(line)];
  const m = /^(\s*)if (.*) then (.*) end$/.exec(line);
  if (m && !/\bthen\b/.test(m[3])) readings.push(uncompound(`${m[1]}if (${m[2]}) ${m[3]}`));
  return readings;
}

/** `!=` and `~=` mean the same thing; compare lines with this applied. */
export function normaliseNe(line: string): string {
  return line.replace(/!=/g, '~=');
}

/** The whole cart in stock Lua, line for line. */
export function translateCart(lua: string): string {
  return lua.split('\n').map(translateLine).join('\n');
}
