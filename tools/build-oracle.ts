/**
 * Builds the differential tests' oracle into reference/zepto8/. Our own code
 * (MIT).
 *
 *   npm run build-oracle
 *
 * The oracle runs the original cart on z8lua (github.com/samhocevar/z8lua),
 * the Lua fork inside the zepto8 PICO-8 emulator: PICO-8 syntax and 16.16
 * fixed-point maths, with PICO-8's own maths library. This script:
 *
 *   1. clones z8lua at a pinned commit and builds its library;
 *   2. downloads zepto8's bios.p8 at a pinned commit, for the PICO-8
 *      functions zepto8 writes in Lua (all, foreach, add, del, rnd...);
 *   3. compiles tests/diff/z8/host.cpp against them, which adds the ones
 *      zepto8 writes in C++ (__rnd, srand).
 *
 * Needs git and a C++17 compiler. Like the cart, the result lives in the
 * gitignored reference/ folder and is never shipped.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BIOS_PATH,
  HOST_PATH,
  Z8LUA_COMMIT,
  ZEPTO8_COMMIT,
  ZEPTO8_DIR,
} from '../tests/diff/z8/paths.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dir = resolve(root, ZEPTO8_DIR);
const src = resolve(dir, 'z8lua');
const cxx = process.env.CXX ?? 'c++';

const run = (cmd: string, args: string[], cwd = root): void => {
  execFileSync(cmd, args, { cwd, stdio: 'inherit' });
};

mkdirSync(dir, { recursive: true });

// 1. z8lua at the pinned commit.
if (existsSync(src)) rmSync(src, { recursive: true });
run('git', ['init', '-q', src]);
run(
  'git',
  ['fetch', '-q', '--depth', '1', 'https://github.com/samhocevar/z8lua.git', Z8LUA_COMMIT],
  src,
);
run('git', ['checkout', '-q', 'FETCH_HEAD'], src);
// Only the library: the interactive interpreter needs readline, which we do not.
run('make', ['-s', 'liblua.a', `CC=${cxx}`, 'MYLDFLAGS=', 'MYLIBS='], src);

// 2. zepto8's bios.p8 at the pinned commit.
const res = await fetch(
  `https://raw.githubusercontent.com/samhocevar/zepto8/${ZEPTO8_COMMIT}/src/pico8/bios.p8`,
);
if (!res.ok) throw new Error(`bios.p8: HTTP ${res.status}`);
writeFileSync(resolve(root, BIOS_PATH), await res.text());

// 3. The host.
run(cxx, [
  '-std=c++17',
  '-O2',
  `-I${src}`,
  resolve(root, 'tests/diff/z8/host.cpp'),
  resolve(src, 'liblua.a'),
  '-o',
  resolve(root, HOST_PATH),
]);
console.log(`built the oracle into ${ZEPTO8_DIR}/`);
