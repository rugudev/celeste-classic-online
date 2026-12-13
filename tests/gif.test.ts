import { describe, it, expect } from 'vitest';
import { encodeGif, scalePixels, type GifColour } from '../tools/gif.ts';

const palette: GifColour[] = Array.from(
  { length: 16 },
  (_, i) => [i * 16, (i * 8) & 0xff, (i * 4) & 0xff] as GifColour,
);

/**
 * A GIF decoder, only as much of one as these tests need.
 *
 * Worth the lines: an LZW stream whose code width grows at the wrong moment
 * still looks like a well-formed GIF - right header, right block structure,
 * plausible length - and decodes to noise. Nothing but decoding it catches
 * that, which is how the bug this guards against got as far as it did.
 */
function decodeGif(bytes: Uint8Array): { width: number; height: number; frames: Uint8Array[] } {
  let p = 6;
  const u16 = (): number => {
    const v = bytes[p] | (bytes[p + 1] << 8);
    p += 2;
    return v;
  };
  const width = u16();
  const height = u16();
  const packed = bytes[p];
  p += 3;
  p += (2 << (packed & 7)) * 3;

  const frames: Uint8Array[] = [];
  for (;;) {
    const block = bytes[p];
    if (block === 0x3b || p >= bytes.length) break;
    if (block === 0x21) {
      p += 2;
      while (bytes[p] !== 0) p += bytes[p] + 1;
      p += 1;
      continue;
    }
    expect(block, 'image block').toBe(0x2c);
    p += 1;
    u16();
    u16();
    const fw = u16();
    const fh = u16();
    const local = bytes[p++];
    if (local & 0x80) p += (2 << (local & 7)) * 3;
    const minCodeSize = bytes[p++];

    const data: number[] = [];
    while (bytes[p] !== 0) {
      const n = bytes[p++];
      for (let i = 0; i < n; i++) data.push(bytes[p + i]);
      p += n;
    }
    p += 1;

    const clear = 1 << minCodeSize;
    const end = clear + 1;
    let codeSize = minCodeSize + 1;
    let table: number[][] = [];
    const reset = (): void => {
      table = Array.from({ length: clear }, (_, i) => [i]);
      table.push([], []);
      codeSize = minCodeSize + 1;
    };
    reset();

    const out: number[] = [];
    let bit = 0;
    let prev: number[] | null = null;
    for (;;) {
      if (bit + codeSize > data.length * 8) break;
      let code = 0;
      for (let i = 0; i < codeSize; i++, bit++) code |= ((data[bit >> 3] >> (bit & 7)) & 1) << i;
      if (code === end) break;
      if (code === clear) {
        reset();
        prev = null;
        continue;
      }
      // Annotated because the two arms refer to the table this also appends to.
      const entry: number[] =
        code < table.length && table[code].length > 0 ? table[code] : [...prev!, prev![0]];
      out.push(...entry);
      if (prev) table.push([...prev, entry[0]]);
      // The decoder's table is one entry behind the encoder's, so it widens
      // one entry earlier in its own counting for the two to widen on the
      // same code. This off-by-one is the whole point of the test.
      if (table.length === 1 << codeSize && codeSize < 12) codeSize++;
      prev = entry;
    }
    expect(out.length, 'decoded pixel count').toBe(fw * fh);
    frames.push(Uint8Array.from(out));
  }
  return { width, height, frames };
}

const W = 64;
const H = 48;

const ramp = new Uint8Array(W * H);
for (let i = 0; i < ramp.length; i++) ramp[i] = i % 16;

const flat = new Uint8Array(W * H).fill(7);

/** A fixed pseudo-random fill: incompressible, so the table fills up. */
function noise(length: number, seed: number): Uint8Array {
  const out = new Uint8Array(length);
  let s = seed;
  for (let i = 0; i < length; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    out[i] = (s >> 11) & 0xf;
  }
  return out;
}

describe('encodeGif', () => {
  it('round-trips every pattern exactly', () => {
    const cases: [string, number, number, Uint8Array][] = [
      ['every colour', W, H, ramp],
      ['one colour', W, H, flat],
      ['noise', W, H, noise(W * H, 12345)],
      ['upscaled', W * 3, H * 3, scalePixels(ramp, W, H, 3)],
      // Big and incompressible: the table passes 4095 and has to start over.
      ['table overflow', 384, 384, noise(384 * 384, 777)],
    ];
    for (const [name, w, h, pixels] of cases) {
      const { width, height, frames } = decodeGif(
        encodeGif(w, h, palette, [{ pixels, delayCs: 6 }]),
      );
      expect(width, name).toBe(w);
      expect(height, name).toBe(h);
      expect(frames.length, name).toBe(1);
      expect([...frames[0]], name).toEqual([...pixels]);
    }
  });

  it('keeps several frames apart, in order', () => {
    const second = noise(W * H, 999);
    const { frames } = decodeGif(
      encodeGif(W, H, palette, [
        { pixels: ramp, delayCs: 6 },
        { pixels: second, delayCs: 6 },
        { pixels: flat, delayCs: 6 },
      ]),
    );
    expect(frames.length).toBe(3);
    expect([...frames[0]]).toEqual([...ramp]);
    expect([...frames[1]]).toEqual([...second]);
    expect([...frames[2]]).toEqual([...flat]);
  });

  it('writes a GIF89a that loops, and ends where it should', () => {
    const gif = encodeGif(W, H, palette, [{ pixels: flat, delayCs: 6 }]);
    expect(String.fromCharCode(...gif.subarray(0, 6))).toBe('GIF89a');
    expect(gif[gif.length - 1]).toBe(0x3b);
    // Past the 13-byte header and the 48-byte colour table.
    const text = String.fromCharCode(...gif.subarray(0, 128));
    expect(text).toContain('NETSCAPE2.0');
  });

  it('refuses a frame that is not the size it was told', () => {
    expect(() => encodeGif(W, H, palette, [{ pixels: new Uint8Array(10), delayCs: 6 }])).toThrow(
      /expected/,
    );
  });
});

describe('scalePixels', () => {
  it('repeats each pixel into a square block', () => {
    const src = Uint8Array.from([1, 2, 3, 4]);
    expect([...scalePixels(src, 2, 2, 2)]).toEqual([
      1, 1, 2, 2, 1, 1, 2, 2, 3, 3, 4, 4, 3, 3, 4, 4,
    ]);
  });

  it('leaves a picture alone at a factor of one', () => {
    expect([...scalePixels(ramp, W, H, 1)]).toEqual([...ramp]);
  });
});
