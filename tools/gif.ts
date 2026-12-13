/**
 * A small animated-GIF encoder, for the debug captures in `capture-race.ts`.
 * Our own code (MIT).
 *
 * Nothing in the game needs this, so it stays in tools: the race is 16
 * colours, which is exactly what a GIF's smallest colour table holds, and a
 * dependency for one debug script isn't worth it.
 */

/** Grows a byte buffer without spreading large arrays into `push`. */
class Sink {
  private buf = new Uint8Array(1 << 16);
  private len = 0;

  private room(n: number): void {
    if (this.len + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.len + n) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }

  byte(...values: readonly number[]): void {
    this.room(values.length);
    for (const v of values) this.buf[this.len++] = v & 0xff;
  }

  u16(n: number): void {
    this.byte(n & 0xff, (n >> 8) & 0xff);
  }

  ascii(text: string): void {
    this.room(text.length);
    for (let i = 0; i < text.length; i++) this.buf[this.len++] = text.charCodeAt(i);
  }

  bytes(src: Uint8Array): void {
    this.room(src.length);
    this.buf.set(src, this.len);
    this.len += src.length;
  }

  done(): Uint8Array {
    return this.buf.slice(0, this.len);
  }
}

/** 16 colours is 4 bits a pixel. */
const MIN_CODE_SIZE = 4;

/**
 * LZW as GIF wants it, least significant bit of each byte first.
 *
 * The code width grows one entry *later* than it looks like it should. A
 * decoder adds its table entry one code behind the encoder, so widening at
 * `1 << codeSize` puts the two out of step and the whole stream decodes as
 * noise - which it does silently, since the bytes stay well formed. Hence the
 * `+ 1`, and the round-trip test in tests/gif.test.ts.
 */
function lzw(pixels: Uint8Array, minCodeSize: number): Uint8Array {
  const clear = 1 << minCodeSize;
  const end = clear + 1;
  const out = new Sink();
  let cur = 0;
  let bits = 0;
  let codeSize = minCodeSize + 1;
  let next = end + 1;
  let dict = new Map<number, number>();

  const emit = (code: number): void => {
    cur |= code << bits;
    bits += codeSize;
    while (bits >= 8) {
      out.byte(cur & 0xff);
      cur >>= 8;
      bits -= 8;
    }
  };

  emit(clear);
  let prefix = pixels[0];
  for (let i = 1; i < pixels.length; i++) {
    const k = pixels[i];
    const key = (prefix << 8) | k;
    const found = dict.get(key);
    if (found !== undefined) {
      prefix = found;
      continue;
    }
    emit(prefix);
    if (next > 4095) {
      // The table is full: start it over, as the decoder will.
      emit(clear);
      dict = new Map();
      codeSize = minCodeSize + 1;
      next = end + 1;
    } else {
      dict.set(key, next++);
      if (next === (1 << codeSize) + 1 && codeSize < 12) codeSize++;
    }
    prefix = k;
  }
  emit(prefix);
  emit(end);
  if (bits > 0) out.byte(cur & 0xff);
  return out.done();
}

/** One palette entry, as 8-bit red, green and blue. */
export type GifColour = readonly [number, number, number];

export interface GifFrame {
  /** Palette indices, row major, `width` x `height`. */
  readonly pixels: Uint8Array;
  /** How long this frame is shown, in hundredths of a second. */
  readonly delayCs: number;
}

/**
 * Encodes frames of palette indices as one looping GIF. `palette` holds the
 * 16 colours the indices refer to.
 */
export function encodeGif(
  width: number,
  height: number,
  palette: readonly GifColour[],
  frames: readonly GifFrame[],
): Uint8Array {
  const out = new Sink();
  out.ascii('GIF89a');
  out.u16(width);
  out.u16(height);
  // A global table of 16 entries (size field 3), 8-bit colour resolution.
  out.byte(0x80 | 0x70 | 0x03, 0, 0);
  for (let i = 0; i < 16; i++) {
    const [r, g, b] = palette[i] ?? [0, 0, 0];
    out.byte(r, g, b);
  }

  // Loop for ever.
  out.byte(0x21, 0xff, 0x0b);
  out.ascii('NETSCAPE2.0');
  out.byte(0x03, 0x01);
  out.u16(0);
  out.byte(0);

  for (const frame of frames) {
    if (frame.pixels.length !== width * height) {
      throw new Error(`a frame is ${frame.pixels.length} px, expected ${width * height}`);
    }
    // Leave the frame before underneath, and no transparent index.
    out.byte(0x21, 0xf9, 0x04, 0x04);
    out.u16(frame.delayCs);
    out.byte(0, 0);
    out.byte(0x2c);
    out.u16(0);
    out.u16(0);
    out.u16(width);
    out.u16(height);
    out.byte(0x00);
    out.byte(MIN_CODE_SIZE);
    const data = lzw(frame.pixels, MIN_CODE_SIZE);
    for (let i = 0; i < data.length; i += 255) {
      const chunk = data.subarray(i, i + 255);
      out.byte(chunk.length);
      out.bytes(chunk);
    }
    out.byte(0);
  }

  out.byte(0x3b);
  return out.done();
}

/** Nearest-neighbour upscale, so the game's pixels stay square and hard. */
export function scalePixels(
  pixels: Uint8Array,
  width: number,
  height: number,
  factor: number,
): Uint8Array {
  const w = width * factor;
  const out = new Uint8Array(w * height * factor);
  for (let y = 0; y < height * factor; y++) {
    const src = Math.floor(y / factor) * width;
    for (let x = 0; x < w; x++) out[y * w + x] = pixels[src + Math.floor(x / factor)];
  }
  return out;
}
