import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { decodePng } from '../src/engine/png.ts';
import { decodeSpriteSheet, SHEET_W, SHEET_H } from '../src/assets.ts';
import { encodePng } from '../tools/extract-cart.ts';
import { DEFAULT_BINDINGS } from '../src/engine/input.ts';

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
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

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/** Encodes RGB or RGBA with the given filter on each row (cycling), split over two IDATs. */
function encodeFiltered(
  width: number,
  height: number,
  px: Uint8Array,
  channels: 3 | 4,
  filters: number[],
): Buffer {
  const stride = width * channels;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const f = filters[y % filters.length];
    raw[y * (stride + 1)] = f;
    for (let x = 0; x < stride; x++) {
      const at = y * stride + x;
      const a = x >= channels ? px[at - channels] : 0;
      const b = y > 0 ? px[at - stride] : 0;
      const c = x >= channels && y > 0 ? px[at - stride - channels] : 0;
      const pred = [0, a, b, (a + b) >> 1, paeth(a, b, c)][f];
      raw[y * (stride + 1) + 1 + x] = (px[at] - pred) & 0xff;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = channels === 4 ? 6 : 2;
  const z = deflateSync(raw);
  const half = z.length >> 1;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', z.subarray(0, half)),
    chunk('IDAT', z.subarray(half)),
    chunk('IEND', new Uint8Array(0)),
  ]);
}

function noise(n: number, seed: number): Uint8Array {
  const out = new Uint8Array(n);
  let s = seed;
  for (let i = 0; i < n; i++) {
    s = (s * 1103515245 + 12345) >>> 0;
    out[i] = s >>> 24;
  }
  return out;
}

describe('decodePng', () => {
  it('round-trips the extractor’s own encoder', async () => {
    const rgba = noise(7 * 5 * 4, 1);
    const png = await decodePng(encodePng(7, 5, rgba));
    expect(png.width).toBe(7);
    expect(png.height).toBe(5);
    expect(Array.from(png.rgba)).toEqual(Array.from(rgba));
  });

  it('undoes all five filter types, for RGBA and RGB', async () => {
    for (const channels of [4, 3] as const) {
      const px = noise(9 * 10 * channels, channels);
      const png = await decodePng(encodeFiltered(9, 10, px, channels, [0, 1, 2, 3, 4]));
      const expected = new Uint8Array(9 * 10 * 4);
      for (let i = 0; i < 9 * 10; i++) {
        for (let k = 0; k < 3; k++) expected[i * 4 + k] = px[i * channels + k];
        expected[i * 4 + 3] = channels === 4 ? px[i * 4 + 3] : 0xff;
      }
      expect(Array.from(png.rgba)).toEqual(Array.from(expected));
    }
  });

  it('rejects files that are not PNGs', async () => {
    await expect(decodePng(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).rejects.toThrow(/not a PNG/);
  });
});

describe('decodeSpriteSheet', () => {
  it('reads the shipped sprites.png into palette indices', async () => {
    const bytes = new Uint8Array(readFileSync('public/assets/sprites.png'));
    const sprites = await decodeSpriteSheet(bytes);
    expect(sprites.length).toBe(SHEET_W * SHEET_H);
    expect(sprites.every((i) => i < 16)).toBe(true);
  });
});

describe('key bindings', () => {
  it('leaves M free for the mute toggle', () => {
    expect(DEFAULT_BINDINGS.KeyM).toBeUndefined();
  });
});
