/**
 * Reads the original cart. Our own code (MIT).
 *
 * `reference/celeste.p8` is only ever read, and the oracle runs its Lua
 * exactly as written: z8lua understands PICO-8's syntax itself.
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
