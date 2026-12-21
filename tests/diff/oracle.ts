/**
 * The original cart, running as on PICO-8. Our own code (MIT).
 *
 * The cart runs on z8lua (github.com/samhocevar/z8lua), the Lua fork inside
 * the zepto8 PICO-8 emulator: PICO-8 syntax and 16.16 fixed-point maths,
 * with zepto8's own PICO-8 functions. One run is one z8host process. It
 * plays the whole input and writes the cart's state after setup and after
 * every tick; the runner then compares that with the port, tick by tick.
 * `npm run build-oracle` builds z8host.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MapData } from '../../src/game/types.ts';
import { parseSections } from '../../tools/extract-cart.ts';
import { readCartLua } from './cart.ts';

/** github.com/samhocevar/z8lua, branch zepto8. */
export const Z8LUA_COMMIT = '4a7089ea55556aef95a82a618d7bf19c1be1b568';
/** github.com/samhocevar/zepto8, for src/pico8/bios.p8. */
export const ZEPTO8_COMMIT = 'b2929a4fe31e5765ef66d7794edd11086b9638b4';

/** Where `npm run build-oracle` puts it, relative to the repo root; gitignored, like the cart. */
export const ZEPTO8_DIR = 'reference/zepto8';
export const BIOS_PATH = `${ZEPTO8_DIR}/bios.p8`;
export const HOST_PATH = `${ZEPTO8_DIR}/z8host`;

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');

function oracleFile(path: string): string {
  return resolve(root, path);
}

export function hasOracle(): boolean {
  return existsSync(oracleFile(HOST_PATH)) && existsSync(oracleFile(BIOS_PATH));
}

let harness: string | null = null;

/** The functions the cart needs from zepto8's bios.p8, taken as written. */
const BIOS_FUNCTIONS = ['count', 'add', 'del', 'all', 'foreach', 'rnd_one_arg', 'rnd'];

/** Pulls `function name(...) ... end` blocks (both at column 0) out of bios.p8. */
export function biosFunctions(bios: string, names: readonly string[]): string {
  const lines = parseSections(bios).get('lua') ?? [];
  const out: string[] = [];
  for (const name of names) {
    const start = lines.findIndex((l) => l.startsWith(`function ${name}(`));
    if (start < 0) throw new Error(`bios.p8 has no function ${name}`);
    const end = lines.findIndex((l, i) => i > start && l === 'end');
    out.push(...lines.slice(start, end + 1));
  }
  // bios.p8 makes `sub` an alias at its top level; the message room uses it.
  out.push('sub = string.sub');
  return out.join('\n');
}

let prelude: string | null = null;
function preludeLua(): string {
  prelude ??= biosFunctions(readFileSync(oracleFile(BIOS_PATH), 'utf8'), BIOS_FUNCTIONS);
  return prelude;
}

export interface Z8Case {
  /** Straight into this level with this many dashes; omitted, the title screen. */
  readonly level?: number;
  readonly maxDjump?: number;
  readonly seed: number;
  readonly inputs: ArrayLike<number>;
  /** After so many ticks: [object index, field, value]. */
  readonly fields?: ReadonlyMap<number, readonly (readonly [number, string, number])[]>;
}

export interface Z8Tick {
  /** `path\tkind\tvalue` lines, as parseCartDump reads them. */
  readonly dump: string;
  readonly audio: readonly string[];
}

function luaCase(map: MapData, c: Z8Case): string {
  const fields: string[] = [];
  for (const [tick, list] of c.fields ?? []) {
    const items = list.map(([o, f, v]) => `{${o},"${f}",${v}}`).join(',');
    fields.push(`[${tick}]={${items}}`);
  }
  return [
    `__map_w,__map_h=${map.width},${map.height}`,
    `__map_tiles={${Array.from(map.tiles).join(',')}}`,
    `__map_flags={${Array.from(map.flags).join(',')}}`,
    '__case={',
    c.level === undefined ? '' : ` level=${c.level},max_djump=${c.maxDjump ?? 1},`,
    ` inputs={${Array.from(c.inputs).join(',')}},`,
    ` fields={${fields.join(',')}},`,
    '}',
  ].join('\n');
}

/** Runs one case and returns the cart's state after setup and after every tick. */
export function runZ8(map: MapData, c: Z8Case): Z8Tick[] {
  const program = [
    preludeLua(),
    // Seeded before the cart's top level, which rolls the clouds and snow.
    `srand(${c.seed})`,
    luaCase(map, c),
    (harness ??= readFileSync(resolve(here, 'harness.lua'), 'utf8')),
    readCartLua(),
    '__run()',
  ].join('\n');

  const dir = mkdtempSync(join(tmpdir(), 'celeste-z8-'));
  try {
    const file = join(dir, 'run.lua');
    writeFileSync(file, program);
    const out = execFileSync(oracleFile(HOST_PATH), [file], {
      encoding: 'utf8',
      maxBuffer: 1 << 30,
    });
    return splitTicks(out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function splitTicks(out: string): Z8Tick[] {
  const ticks: Z8Tick[] = [];
  let lines: string[] = [];
  let audio: string[] = [];
  const flush = (): void => {
    ticks.push({ dump: lines.join('\n'), audio });
  };
  let started = false;
  for (const line of out.split('\n')) {
    if (line.startsWith('@tick\t')) {
      if (started) flush();
      started = true;
      lines = [];
      audio = [];
    } else if (line.startsWith('@audio\t')) {
      audio.push(line.slice('@audio\t'.length));
    } else if (line !== '') {
      lines.push(line);
    }
  }
  if (started) flush();
  return ticks;
}
