/**
 * extract-cart: turns the original PICO-8 cart into the runtime assets we ship.
 *
 *   reference/celeste.p8  ->  public/assets/sprites.png
 *                             public/assets/map.json
 *                             public/assets/flags.json
 *
 * This tool is our own code (MIT). Its *output* is derived from Celeste Classic
 * and is covered by CC BY-NC-SA 4.0 (see LICENSE-ASSETS).
 *
 * Run with: npm run extract
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';

/** The 16 PICO-8 palette colours, as 0xRRGGBB. */
export const PICO8_PALETTE: readonly number[] = [
  0x000000, 0x1d2b53, 0x7e2553, 0x008751, 0xab5236, 0x5f574f, 0xc2c3c7, 0xfff1e8, 0xff004d,
  0xffa300, 0xffec27, 0x00e436, 0x29adff, 0x83769c, 0xff77a8, 0xffccaa,
];

export const SHEET_W = 128;
export const SHEET_H = 128;
export const MAP_W = 128;
export const MAP_H = 64;

// ---------------------------------------------------------------------------
// .p8 parsing
// ---------------------------------------------------------------------------

/**
 * Splits a .p8 file into its `__name__` sections. Returns section name ->
 * its lines (the `__name__` marker itself is not included).
 */
export function parseSections(src: string): Map<string, string[]> {
  const sections = new Map<string, string[]>();
  let current: string[] | null = null;
  for (const rawLine of src.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    const marker = /^__([a-z0-9]+)__\s*$/.exec(line);
    if (marker) {
      current = [];
      sections.set(marker[1], current);
    } else if (current) {
      current.push(line);
    }
  }
  return sections;
}

function requireSection(sections: Map<string, string[]>, name: string): string[] {
  const lines = sections.get(name);
  if (!lines) throw new Error(`cart is missing its __${name}__ section`);
  // Trailing blank lines are an artifact of the text format.
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
  return lines;
}

function hexDigit(ch: string): number {
  const v = parseInt(ch, 16);
  if (Number.isNaN(v)) throw new Error(`expected a hex digit, got ${JSON.stringify(ch)}`);
  return v;
}

/**
 * `__gfx__` is 128 lines of 128 hex digits: one digit per pixel, one line per
 * pixel row, left to right. Returns palette indices, row-major.
 */
export function parseGfx(lines: string[]): Uint8Array {
  if (lines.length !== SHEET_H) {
    throw new Error(`__gfx__ should have ${SHEET_H} rows, found ${lines.length}`);
  }
  const px = new Uint8Array(SHEET_W * SHEET_H);
  for (let y = 0; y < SHEET_H; y++) {
    const line = lines[y];
    if (line.length !== SHEET_W) {
      throw new Error(`__gfx__ row ${y} should be ${SHEET_W} chars, found ${line.length}`);
    }
    for (let x = 0; x < SHEET_W; x++) {
      px[y * SHEET_W + x] = hexDigit(line[x]);
    }
  }
  return px;
}

/**
 * `__gff__` is hex byte pairs: one flags byte per sprite, 256 sprites. PICO-8
 * drops trailing all-zero lines, so a cart that only flags the low sprites
 * writes fewer than 512 hex chars; the remainder is zero.
 */
export function parseGff(lines: string[]): Uint8Array {
  const hex = lines.join('');
  if (hex.length > 512 || hex.length % 2 !== 0) {
    throw new Error(`__gff__ should hold at most 256 bytes (512 hex chars), found ${hex.length}`);
  }
  const flags = new Uint8Array(256);
  for (let i = 0; i < hex.length / 2; i++) {
    flags[i] = (hexDigit(hex[i * 2]) << 4) | hexDigit(hex[i * 2 + 1]);
  }
  return flags;
}

/**
 * The map is 128x64 tiles, but a .p8 only writes rows 0-31 in `__map__`.
 * Rows 32-63 live at 0x1000-0x1fff, which PICO-8 *shares* with the bottom half
 * of the spritesheet, so they come out of `__gfx__` rows 64-127 instead.
 *
 * Within that shared region a map row is 128 bytes while a pixel row is only
 * 64 bytes (two 4-bit pixels per byte, low nibble = left pixel), so each map
 * row is built from a *pair* of pixel rows.
 */
export function parseMap(mapLines: string[], gfx: Uint8Array): Uint8Array {
  const tiles = new Uint8Array(MAP_W * MAP_H);

  // Rows 0-31: straight from __map__, two hex chars per tile.
  const topRows = MAP_H / 2;
  if (mapLines.length !== topRows) {
    throw new Error(`__map__ should have ${topRows} rows, found ${mapLines.length}`);
  }
  for (let y = 0; y < topRows; y++) {
    const line = mapLines[y];
    if (line.length !== MAP_W * 2) {
      throw new Error(`__map__ row ${y} should be ${MAP_W * 2} chars, found ${line.length}`);
    }
    for (let x = 0; x < MAP_W; x++) {
      tiles[y * MAP_W + x] = (hexDigit(line[x * 2]) << 4) | hexDigit(line[x * 2 + 1]);
    }
  }

  // Rows 32-63: read back out of the shared spritesheet half.
  const bytesPerPixelRow = SHEET_W / 2;
  for (let r = 0; r < topRows; r++) {
    for (let x = 0; x < MAP_W; x++) {
      const byteIndex = r * MAP_W + x;
      const pixelRow = SHEET_H / 2 + Math.floor(byteIndex / bytesPerPixelRow);
      const byteInRow = byteIndex % bytesPerPixelRow;
      const left = gfx[pixelRow * SHEET_W + byteInRow * 2];
      const right = gfx[pixelRow * SHEET_W + byteInRow * 2 + 1];
      tiles[(topRows + r) * MAP_W + x] = (right << 4) | left;
    }
  }

  return tiles;
}

/** Expands palette indices into RGBA bytes. Every pixel is opaque; colour-key
 * transparency (`palt`) is a draw-time concern, not a property of the sheet. */
export function gfxToRgba(px: Uint8Array): Uint8Array {
  const rgba = new Uint8Array(px.length * 4);
  for (let i = 0; i < px.length; i++) {
    const colour = PICO8_PALETTE[px[i] & 0xf];
    rgba[i * 4 + 0] = (colour >> 16) & 0xff;
    rgba[i * 4 + 1] = (colour >> 8) & 0xff;
    rgba[i * 4 + 2] = colour & 0xff;
    rgba[i * 4 + 3] = 0xff;
  }
  return rgba;
}

// ---------------------------------------------------------------------------
// Minimal PNG writer (8-bit RGBA, no interlacing)
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

export function encodePng(width: number, height: number, rgba: Uint8Array): Buffer {
  if (rgba.length !== width * height * 4) {
    throw new Error(`expected ${width * height * 4} RGBA bytes, got ${rgba.length}`);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: truecolour with alpha
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filtering
  ihdr[12] = 0; // no interlace

  // One filter byte (0 = None) in front of each scanline.
  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', new Uint8Array(0)),
  ]);
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

export interface ExtractedCart {
  gfx: Uint8Array;
  flags: Uint8Array;
  tiles: Uint8Array;
}

export function extractCart(src: string): ExtractedCart {
  const sections = parseSections(src);
  const gfx = parseGfx(requireSection(sections, 'gfx'));
  const flags = parseGff(requireSection(sections, 'gff'));
  const tiles = parseMap(requireSection(sections, 'map'), gfx);
  return { gfx, flags, tiles };
}

function main(): void {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const cartPath = resolve(root, 'reference/celeste.p8');
  const outDir = resolve(root, 'public/assets');

  let src: string;
  try {
    src = readFileSync(cartPath, 'utf8');
  } catch {
    console.error(
      `Could not read ${cartPath}.\n\n` +
        'Put the original cart there first:\n' +
        '  1. download the cart PNG from https://www.lexaloffle.com/bbs/?tid=2145\n' +
        '  2. convert it with shrinko8: shrinko8 celeste.p8.png reference/celeste.p8\n',
    );
    process.exit(1);
  }

  const { gfx, flags, tiles } = extractCart(src);

  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, 'sprites.png'), encodePng(SHEET_W, SHEET_H, gfxToRgba(gfx)));
  writeFileSync(
    resolve(outDir, 'map.json'),
    JSON.stringify({ width: MAP_W, height: MAP_H, tiles: Array.from(tiles) }),
  );
  writeFileSync(resolve(outDir, 'flags.json'), JSON.stringify(Array.from(flags)));

  const usedTiles = new Set(tiles).size;
  const usedColours = new Set(gfx).size;
  console.log(`sprites.png  ${SHEET_W}x${SHEET_H}, ${usedColours} palette entries used`);
  console.log(`map.json     ${MAP_W}x${MAP_H} tiles, ${usedTiles} distinct`);
  console.log(`flags.json   256 sprite flag bytes`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
