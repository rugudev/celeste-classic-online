/**
 * Where `npm run build-oracle` puts the z8lua oracle, and the commits it is
 * built from. Our own code (MIT).
 */

import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** github.com/samhocevar/z8lua, branch zepto8. */
export const Z8LUA_COMMIT = '4a7089ea55556aef95a82a618d7bf19c1be1b568';
/** github.com/samhocevar/zepto8, for src/pico8/bios.p8. */
export const ZEPTO8_COMMIT = 'b2929a4fe31e5765ef66d7794edd11086b9638b4';

/** Relative to the repo root; gitignored, like the cart. */
export const ZEPTO8_DIR = 'reference/zepto8';
export const BIOS_PATH = `${ZEPTO8_DIR}/bios.p8`;
export const HOST_PATH = `${ZEPTO8_DIR}/z8host`;

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

export function oracleFile(path: string): string {
  return resolve(root, path);
}

export function hasOracle(): boolean {
  return existsSync(oracleFile(HOST_PATH)) && existsSync(oracleFile(BIOS_PATH));
}
