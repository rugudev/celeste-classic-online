import { describe, it, expect } from 'vitest';
import { inflateSync } from 'node:zlib';
import {
  PICO8_PALETTE,
  parseSections,
  parseGfx,
  parseGff,
  parseMap,
  parseSfx,
  parseMusic,
  gfxToRgba,
  spriteRgba,
  encodePng,
  SHEET_W,
  SHEET_H,
  MAP_W,
  MAP_H,
  SFX_COUNT,
  NOTES_PER_SFX,
  FIELDS_PER_NOTE,
} from '../tools/extract-cart.ts';

/** Builds a minimal synthetic cart with controllable gfx/map/gff sections. */
function gfxLines(fill: (x: number, y: number) => number): string[] {
  return Array.from({ length: SHEET_H }, (_, y) =>
    Array.from({ length: SHEET_W }, (_, x) => (fill(x, y) & 0xf).toString(16)).join(''),
  );
}

describe('parseSections', () => {
  it('splits sections and drops the markers', () => {
    const sections = parseSections('header\n__lua__\na\nb\n__gfx__\n0123\n');
    expect(sections.get('lua')).toEqual(['a', 'b']);
    expect(sections.get('gfx')).toEqual(['0123', '']);
    expect(sections.has('header')).toBe(false);
  });

  it('tolerates CRLF line endings', () => {
    const sections = parseSections('__gff__\r\nabcd\r\n');
    expect(sections.get('gff')).toEqual(['abcd', '']);
  });
});

describe('parseGfx', () => {
  it('reads one palette index per hex digit, row-major', () => {
    const px = parseGfx(gfxLines((x, y) => x + y));
    expect(px).toHaveLength(SHEET_W * SHEET_H);
    expect(px[0]).toBe(0);
    expect(px[5]).toBe(5);
    expect(px[15]).toBe(15);
    expect(px[SHEET_W + 1]).toBe(2); // row 1, col 1 -> 1 + 1
  });

  it('rejects a sheet with the wrong number of rows', () => {
    expect(() => parseGfx(['0'.repeat(SHEET_W)])).toThrow(/128 rows/);
  });

  it('rejects a short row', () => {
    const lines = gfxLines(() => 0);
    lines[7] = '00';
    expect(() => parseGfx(lines)).toThrow(/row 7/);
  });
});

describe('parseGff', () => {
  it('reads big-endian hex byte pairs', () => {
    const flags = parseGff(['0f10' + '00'.repeat(254)]);
    expect(flags[0]).toBe(0x0f);
    expect(flags[1]).toBe(0x10);
    expect(flags).toHaveLength(256);
  });

  it('zero-fills the trailing bytes PICO-8 omits', () => {
    const flags = parseGff(['ff']);
    expect(flags[0]).toBe(0xff);
    expect(flags[1]).toBe(0);
    expect(flags).toHaveLength(256);
  });

  it('rejects more than 256 bytes', () => {
    expect(() => parseGff(['00'.repeat(257)])).toThrow(/at most 256 bytes/);
  });
});

describe('parseMap', () => {
  const mapLines = Array.from({ length: MAP_H / 2 }, (_, y) =>
    Array.from({ length: MAP_W }, (_, x) => ((x + y) & 0xff).toString(16).padStart(2, '0')).join(
      '',
    ),
  );

  it('reads rows 0-31 from __map__ as byte pairs', () => {
    const tiles = parseMap(mapLines, parseGfx(gfxLines(() => 0)));
    expect(tiles).toHaveLength(MAP_W * MAP_H);
    expect(tiles[0]).toBe(0);
    expect(tiles[10]).toBe(10);
    expect(tiles[MAP_W + 5]).toBe(6); // row 1, col 5
  });

  it('reads rows 32-63 out of the shared spritesheet half, low nibble first', () => {
    // Make gfx row 64 read 1,2,3,4,... so byte 0 = 0x21, byte 1 = 0x43.
    const gfx = parseGfx(gfxLines((x, y) => (y === SHEET_H / 2 ? x + 1 : 0)));
    const tiles = parseMap(mapLines, gfx);
    const row32 = (MAP_H / 2) * MAP_W;
    expect(tiles[row32 + 0]).toBe(0x21);
    expect(tiles[row32 + 1]).toBe(0x43);
  });

  it('builds each bottom map row from a pair of pixel rows', () => {
    // Only gfx row 65 is set; it supplies map row 32 columns 64-127.
    const gfx = parseGfx(gfxLines((_x, y) => (y === SHEET_H / 2 + 1 ? 7 : 0)));
    const tiles = parseMap(mapLines, gfx);
    const row32 = (MAP_H / 2) * MAP_W;
    expect(tiles[row32 + 63]).toBe(0x00);
    expect(tiles[row32 + 64]).toBe(0x77);
    expect(tiles[row32 + 127]).toBe(0x77);
    expect(tiles[row32 + MAP_W]).toBe(0x00); // row 33 is untouched
  });

  it('rejects the wrong number of __map__ rows', () => {
    expect(() => parseMap([], parseGfx(gfxLines(() => 0)))).toThrow(/32 rows/);
  });
});

describe('gfxToRgba', () => {
  it('expands indices to opaque palette colours', () => {
    const rgba = gfxToRgba(new Uint8Array([0, 8, 15]));
    expect(Array.from(rgba.slice(0, 4))).toEqual([0x00, 0x00, 0x00, 0xff]);
    expect(Array.from(rgba.slice(4, 8))).toEqual([0xff, 0x00, 0x4d, 0xff]);
    expect(Array.from(rgba.slice(8, 12))).toEqual([0xff, 0xcc, 0xaa, 0xff]);
  });

  it('covers all 16 palette entries with distinct colours', () => {
    expect(new Set(PICO8_PALETTE).size).toBe(16);
  });
});

describe('spriteRgba', () => {
  it('cuts one sprite out and scales it up, with colour 0 see-through', () => {
    // Sprite 17 (column 1, row 1): colour 8 at its top-left pixel, 0 elsewhere.
    const gfx = new Uint8Array(SHEET_W * SHEET_H);
    gfx[8 * SHEET_W + 8] = 8;
    const rgba = spriteRgba(gfx, 17, 2);
    expect(rgba.length).toBe(16 * 16 * 4);
    const px = (x: number, y: number) =>
      Array.from(rgba.slice((y * 16 + x) * 4, (y * 16 + x) * 4 + 4));
    expect(px(0, 0)).toEqual([0xff, 0x00, 0x4d, 0xff]);
    expect(px(1, 1)).toEqual([0xff, 0x00, 0x4d, 0xff]);
    expect(px(2, 0)).toEqual([0, 0, 0, 0]);
    expect(px(0, 2)).toEqual([0, 0, 0, 0]);
  });
});

describe('encodePng', () => {
  it('writes a decodable 8-bit RGBA PNG that round-trips the pixels', () => {
    const w = 3;
    const h = 2;
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4 + 0] = i * 10;
      rgba[i * 4 + 1] = 255 - i;
      rgba[i * 4 + 2] = i;
      rgba[i * 4 + 3] = 255;
    }
    const png = encodePng(w, h, rgba);

    expect(Array.from(png.subarray(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    expect(png.subarray(12, 16).toString('ascii')).toBe('IHDR');
    expect(png.readUInt32BE(16)).toBe(w);
    expect(png.readUInt32BE(20)).toBe(h);
    expect(png[24]).toBe(8); // bit depth
    expect(png[25]).toBe(6); // RGBA
    expect(png.subarray(png.length - 8, png.length - 4).toString('ascii')).toBe('IEND');

    // Pull the IDAT back out and check the filtered scanlines decode to our pixels.
    const idatStart = png.indexOf(Buffer.from('IDAT', 'ascii'));
    const idatLen = png.readUInt32BE(idatStart - 4);
    const raw = inflateSync(png.subarray(idatStart + 4, idatStart + 4 + idatLen));
    const stride = w * 4;
    expect(raw).toHaveLength(h * (stride + 1));
    for (let y = 0; y < h; y++) {
      expect(raw[y * (stride + 1)]).toBe(0); // filter type None
      expect(Array.from(raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride))).toEqual(
        Array.from(rgba.subarray(y * stride, (y + 1) * stride)),
      );
    }
  });

  it('rejects a buffer that does not match the dimensions', () => {
    expect(() => encodePng(2, 2, new Uint8Array(4))).toThrow(/expected 16 RGBA bytes/);
  });
});

/** Builds one `__sfx__` line: a 4-byte header then 32 five-digit notes. */
function sfxLine(
  header: { speed: number; loopStart?: number; loopEnd?: number },
  notes: Array<{ pitch: number; waveform: number; volume: number; effect: number }> = [],
): string {
  const byte = (v: number): string => v.toString(16).padStart(2, '0');
  const head = '00' + byte(header.speed) + byte(header.loopStart ?? 0) + byte(header.loopEnd ?? 0);
  const body = Array.from({ length: NOTES_PER_SFX }, (_, i) => {
    const note = notes[i] ?? { pitch: 0, waveform: 0, volume: 0, effect: 0 };
    return (
      byte(note.pitch) +
      note.waveform.toString(16) +
      note.volume.toString(16) +
      note.effect.toString(16)
    );
  }).join('');
  return head + body;
}

describe('parseSfx', () => {
  it('reads the header and the notes', () => {
    const line = sfxLine({ speed: 18, loopStart: 4, loopEnd: 20 }, [
      { pitch: 33, waveform: 2, volume: 7, effect: 5 },
      { pitch: 63, waveform: 6, volume: 1, effect: 0 },
    ]);
    const [sfx] = parseSfx([line]);

    expect(sfx.speed).toBe(18);
    expect(sfx.loopStart).toBe(4);
    expect(sfx.loopEnd).toBe(20);
    expect(sfx.notes.slice(0, FIELDS_PER_NOTE)).toEqual([33, 2, 7, 5]);
    expect(sfx.notes.slice(FIELDS_PER_NOTE, FIELDS_PER_NOTE * 2)).toEqual([63, 6, 1, 0]);
    expect(sfx.notes).toHaveLength(NOTES_PER_SFX * FIELDS_PER_NOTE);
  });

  it('pads the bank out to 64 silent sfx', () => {
    const bank = parseSfx([sfxLine({ speed: 1 })]);
    expect(bank).toHaveLength(SFX_COUNT);
    expect(bank[63].notes.every((v) => v === 0)).toBe(true);
    // A padded slot must still be playable rather than dividing by zero.
    expect(bank[63].speed).toBe(1);
  });

  it('rejects a row of the wrong length', () => {
    expect(() => parseSfx(['0002'])).toThrow(/row 0/);
  });

  it('rejects more rows than there are sfx', () => {
    const lines = Array.from({ length: SFX_COUNT + 1 }, () => sfxLine({ speed: 1 }));
    expect(() => parseSfx(lines)).toThrow(/at most 64/);
  });
});

describe('parseMusic', () => {
  it('reads the flags and the four channels', () => {
    const [pattern] = parseMusic(['01 0a141e28']);
    expect(pattern.flags).toBe(1);
    expect(pattern.channels).toEqual([0x0a, 0x14, 0x1e, 0x28]);
  });

  it('marks a channel unused when bit 0x40 is set', () => {
    // PICO-8 keeps an sfx index behind the flag, so it has to be discarded.
    const [pattern] = parseMusic(['00 41420c44']);
    expect(pattern.channels).toEqual([-1, -1, 0x0c, -1]);
  });

  it('keeps the loop and stop flags', () => {
    const song = parseMusic(['01 00010203', '02 00010203', '04 00010203']);
    expect(song.map((p) => p.flags)).toEqual([1, 2, 4]);
  });

  it('rejects a malformed row', () => {
    expect(() => parseMusic(['01 0a14'])).toThrow(/row 0/);
    expect(() => parseMusic(['0a141e28'])).toThrow(/row 0/);
  });
});
