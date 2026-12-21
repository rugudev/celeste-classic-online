/**
 * extract-cart: turns the original PICO-8 cart into the runtime assets we ship.
 *
 *   reference/celeste.p8  ->  public/assets/sprites.png
 *                             public/assets/map.json
 *                             public/assets/flags.json
 *                             public/assets/sfx.json
 *                             public/favicon.png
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

function hexByte(str: string, at: number): number {
  return (hexDigit(str[at]) << 4) | hexDigit(str[at + 1]);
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
    flags[i] = hexByte(hex, i * 2);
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
      tiles[y * MAP_W + x] = hexByte(line, x * 2);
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
// Audio: __sfx__ and __music__
// ---------------------------------------------------------------------------

export const SFX_COUNT = 64;
export const NOTES_PER_SFX = 32;
/** pitch, waveform, volume, effect. */
export const FIELDS_PER_NOTE = 4;

/** One sound effect: a 32-step pattern plus its playback speed and loop. */
export interface SfxJson {
  /** Ticks per note. A tick is 183/22050 s, so 1 is fastest and 255 slowest. */
  speed: number;
  loopStart: number;
  loopEnd: number;
  /**
   * `NOTES_PER_SFX * FIELDS_PER_NOTE` values, flat: pitch (0-63), waveform
   * (0-7, or 8-15 meaning "use sfx 0-7 as a custom instrument"), volume (0-7)
   * and effect (0-7) for each step in turn.
   */
  notes: number[];
}

/** One row of the song table: four channels of sfx, plus the loop flags. */
export interface MusicJson {
  /** Bit 0 = loop start, bit 1 = loop end, bit 2 = stop. */
  flags: number;
  /** sfx index per channel, or -1 where the channel is unused. */
  channels: number[];
}

export interface AudioJson {
  sfx: SfxJson[];
  music: MusicJson[];
}

/** `0x40` on a song channel byte means "this channel is silent here". */
const CHANNEL_OFF = 0x40;

/**
 * `__sfx__` is one line per sfx: a 4-byte header (editor mode, speed, loop
 * start, loop end) followed by 32 notes of 5 hex digits each - two for the
 * pitch and one each for waveform, volume and effect.
 *
 * The first header byte is the *editor* mode in carts of this vintage (0 =
 * pitch view, 1 = tracker view), which does not affect playback. Later PICO-8
 * versions reused it for the noiz/buzz/detune/reverb filters, so it is kept in
 * the output only as a comment; this cart predates them and the values it does
 * carry (0 and 1) decode to "no filters" anyway.
 *
 * PICO-8 drops trailing all-zero lines, so a cart that leaves the high sfx
 * slots empty writes fewer than 64 lines; the rest are silent.
 */
export function parseSfx(lines: string[]): SfxJson[] {
  if (lines.length > SFX_COUNT) {
    throw new Error(`__sfx__ should hold at most ${SFX_COUNT} sfx, found ${lines.length}`);
  }
  const expected = 8 + NOTES_PER_SFX * 5;
  const out: SfxJson[] = [];

  for (let i = 0; i < SFX_COUNT; i++) {
    const line = lines[i];
    if (line === undefined) {
      out.push({ speed: 1, loopStart: 0, loopEnd: 0, notes: emptyNotes() });
      continue;
    }
    if (line.length !== expected) {
      throw new Error(`__sfx__ row ${i} should be ${expected} chars, found ${line.length}`);
    }

    const notes: number[] = [];
    for (let n = 0; n < NOTES_PER_SFX; n++) {
      const at = 8 + n * 5;
      notes.push(
        hexByte(line, at),
        hexDigit(line[at + 2]),
        hexDigit(line[at + 3]),
        hexDigit(line[at + 4]),
      );
    }

    out.push({
      speed: hexByte(line, 2),
      loopStart: hexByte(line, 4),
      loopEnd: hexByte(line, 6),
      notes,
    });
  }
  return out;
}

function emptyNotes(): number[] {
  return new Array<number>(NOTES_PER_SFX * FIELDS_PER_NOTE).fill(0);
}

/**
 * `__music__` is one line per song row, as `<flags> <ch0><ch1><ch2><ch3>`:
 * a flags byte, a space, then one byte per channel. A channel byte with
 * `0x40` set is unused in that row (PICO-8 still stores an sfx index behind
 * the flag, which is why it has to be masked off rather than trusted).
 */
export function parseMusic(lines: string[]): MusicJson[] {
  return lines.map((line, i) => {
    const match = /^([0-9a-f]{2}) ([0-9a-f]{8})$/.exec(line);
    if (!match) {
      throw new Error(
        `__music__ row ${i} is not "<flags> <4 channel bytes>": ${JSON.stringify(line)}`,
      );
    }
    const flags = hexByte(match[1], 0);
    const channels: number[] = [];
    for (let c = 0; c < 4; c++) {
      const byte = hexByte(match[2], c * 2) & 0x7f;
      channels.push(byte & CHANNEL_OFF ? -1 : byte);
    }
    return { flags, channels };
  });
}

/** The sprite the page's icon is made from: the strawberry. */
export const ICON_SPRITE = 26;

/**
 * Cuts one 8x8 sprite out of the sheet and scales it up `scale` times with
 * square pixels, as RGBA. Colour 0 is see-through, as it is when the game
 * draws a sprite.
 */
export function spriteRgba(gfx: Uint8Array, sprite: number, scale: number): Uint8Array {
  const size = 8 * scale;
  const rgba = new Uint8Array(size * size * 4);
  const sx = (sprite % 16) * 8;
  const sy = Math.floor(sprite / 16) * 8;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const index = gfx[(sy + Math.floor(y / scale)) * SHEET_W + sx + Math.floor(x / scale)] & 0xf;
      if (index === 0) continue;
      const colour = PICO8_PALETTE[index];
      const i = (y * size + x) * 4;
      rgba[i + 0] = (colour >> 16) & 0xff;
      rgba[i + 1] = (colour >> 8) & 0xff;
      rgba[i + 2] = colour & 0xff;
      rgba[i + 3] = 0xff;
    }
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
  audio: AudioJson;
}

export function extractCart(src: string): ExtractedCart {
  const sections = parseSections(src);
  const gfx = parseGfx(requireSection(sections, 'gfx'));
  const flags = parseGff(requireSection(sections, 'gff'));
  const tiles = parseMap(requireSection(sections, 'map'), gfx);
  const audio = {
    sfx: parseSfx(requireSection(sections, 'sfx')),
    music: parseMusic(requireSection(sections, 'music')),
  };
  return { gfx, flags, tiles, audio };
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

  const { gfx, flags, tiles, audio } = extractCart(src);

  mkdirSync(outDir, { recursive: true });
  writeFileSync(resolve(outDir, 'sprites.png'), encodePng(SHEET_W, SHEET_H, gfxToRgba(gfx)));
  writeFileSync(
    resolve(outDir, 'map.json'),
    JSON.stringify({ width: MAP_W, height: MAP_H, tiles: Array.from(tiles) }),
  );
  writeFileSync(resolve(outDir, 'flags.json'), JSON.stringify(Array.from(flags)));
  writeFileSync(resolve(outDir, 'sfx.json'), JSON.stringify(audio));
  // 64x64, so the icon stays sharp on high-density screens.
  writeFileSync(
    resolve(root, 'public/favicon.png'),
    encodePng(64, 64, spriteRgba(gfx, ICON_SPRITE, 8)),
  );

  const usedTiles = new Set(tiles).size;
  const usedColours = new Set(gfx).size;
  console.log(`sprites.png  ${SHEET_W}x${SHEET_H}, ${usedColours} palette entries used`);
  console.log(`map.json     ${MAP_W}x${MAP_H} tiles, ${usedTiles} distinct`);
  console.log(`flags.json   256 sprite flag bytes`);
  console.log(`favicon.png  sprite ${ICON_SPRITE}, 64x64`);

  const usedSfx = audio.sfx.filter((s) =>
    s.notes.some((_, i) => i % FIELDS_PER_NOTE === 2 && s.notes[i] > 0),
  ).length;
  const songs = audio.music.filter((m) => (m.flags & 1) !== 0).length;
  console.log(
    `sfx.json     ${usedSfx} sfx with sound, ${audio.music.length} song rows, ${songs} songs`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
