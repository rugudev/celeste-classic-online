import { describe, it, expect, beforeEach } from 'vitest';
import { Gfx, SCREEN_W, displaySize, type GfxAssets } from '../src/engine/gfx.ts';

/**
 * A synthetic cart: sprite 0 is blank, sprite 1 has a recognisable asymmetric
 * pattern, sprite 2 is solid colour 3. Flags mark sprite 1 as layer 2 and
 * sprite 2 as layer 4.
 */
function makeAssets(): GfxAssets {
  const sprites = new Uint8Array(128 * 128);
  // Sprite 1 occupies sheet x 8..15, y 0..7.
  // Top-left pixel = 5, top-right = 6, bottom-left = 7; everything else 0.
  sprites[0 * 128 + 8] = 5;
  sprites[0 * 128 + 15] = 6;
  sprites[7 * 128 + 8] = 7;
  // Sprite 2 (sheet x 16..23, y 0..7) is solid 3.
  for (let y = 0; y < 8; y++) for (let x = 16; x < 24; x++) sprites[y * 128 + x] = 3;

  const flags = new Uint8Array(256);
  flags[1] = 2;
  flags[2] = 4;

  const mapWidth = 8;
  const mapHeight = 4;
  const tiles = new Uint8Array(mapWidth * mapHeight);
  tiles[0] = 1; // (0,0)
  tiles[1] = 2; // (1,0)
  tiles[2] = 0; // (2,0) empty

  return { sprites, flags, tiles, mapWidth, mapHeight };
}

let gfx: Gfx;
beforeEach(() => {
  gfx = new Gfx(makeAssets());
  gfx.cls(0);
});

const at = (x: number, y: number): number => gfx.screen[y * SCREEN_W + x];

describe('cls and pset', () => {
  it('fills the screen and resets the camera', () => {
    gfx.camera(10, 10);
    gfx.cls(4);
    expect(at(0, 0)).toBe(4);
    expect(at(127, 127)).toBe(4);
    gfx.pset(0, 0, 9);
    expect(at(0, 0)).toBe(9); // camera was reset, so no offset
  });

  it('clips writes outside the screen instead of wrapping', () => {
    gfx.pset(-1, 0, 8);
    gfx.pset(0, -1, 8);
    gfx.pset(128, 0, 8);
    gfx.pset(0, 128, 8);
    expect(gfx.screen.every((v) => v === 0)).toBe(true);
  });

  it('pget reads back what pset wrote', () => {
    gfx.pset(5, 6, 11);
    expect(gfx.pget(5, 6)).toBe(11);
    expect(gfx.pget(999, 999)).toBe(0);
  });
});

describe('camera', () => {
  it('offsets later drawing by the negated position', () => {
    gfx.camera(10, 20);
    gfx.pset(12, 23, 8);
    expect(at(2, 3)).toBe(8);
  });

  it('camera() with no arguments recentres', () => {
    gfx.camera(10, 20);
    gfx.camera();
    gfx.pset(12, 23, 8);
    expect(at(12, 23)).toBe(8);
  });

  it('shifts drawing right for a negative camera, as screen shake does', () => {
    gfx.camera(-2, -2);
    gfx.pset(0, 0, 8);
    expect(at(2, 2)).toBe(8);
  });
});

describe('pal', () => {
  it('remaps colours as they are drawn', () => {
    gfx.pal(8, 12);
    gfx.pset(0, 0, 8);
    expect(at(0, 0)).toBe(12);
  });

  it('applies to primitives, not just sprites', () => {
    gfx.pal(3, 9);
    gfx.rectfill(0, 0, 2, 2, 3);
    gfx.circfill(10, 10, 1, 3);
    gfx.line(20, 0, 22, 0, 3);
    expect(at(1, 1)).toBe(9);
    expect(at(10, 10)).toBe(9);
    expect(at(21, 0)).toBe(9);
  });

  it('recolours sprite pixels too, which is how hair works', () => {
    gfx.pal(5, 12);
    gfx.spr(1, 0, 0);
    expect(at(0, 0)).toBe(12); // sprite 1's top-left pixel is colour 5
    expect(at(7, 0)).toBe(6); // unmapped colour is untouched
  });

  it('pal() resets the draw palette and transparency together', () => {
    gfx.pal(5, 12);
    gfx.palt(0, false);
    gfx.pal();
    gfx.spr(1, 0, 0);
    expect(at(0, 0)).toBe(5); // mapping gone
    expect(at(1, 1)).toBe(0); // colour 0 transparent again, background shows
  });

  it('the display palette does not affect the index buffer', () => {
    gfx.pal(8, 12, 1);
    gfx.pset(0, 0, 8);
    expect(at(0, 0)).toBe(8);
  });
});

describe('palt', () => {
  it('makes colour 0 transparent by default', () => {
    gfx.cls(4);
    gfx.spr(1, 0, 0);
    expect(at(1, 1)).toBe(4); // sprite pixel is 0, background survives
    expect(at(0, 0)).toBe(5);
  });

  it('palt(0,false) draws colour 0 opaquely', () => {
    gfx.cls(4);
    gfx.palt(0, false);
    gfx.spr(1, 0, 0);
    expect(at(1, 1)).toBe(0);
  });

  it('keys on the source colour, before pal remaps it', () => {
    gfx.cls(4);
    gfx.palt(5, true); // sprite 1's top-left is 5
    gfx.pal(5, 9);
    gfx.spr(1, 0, 0);
    expect(at(0, 0)).toBe(4); // skipped, not drawn as 9
  });

  it('palt() restores the default', () => {
    gfx.palt(5, true);
    gfx.palt();
    gfx.cls(4);
    gfx.spr(1, 0, 0);
    expect(at(0, 0)).toBe(5);
  });
});

describe('spr', () => {
  it('places the sprite at the given position', () => {
    gfx.spr(1, 10, 20);
    expect(at(10, 20)).toBe(5);
    expect(at(17, 20)).toBe(6);
    expect(at(10, 27)).toBe(7);
  });

  it('flips horizontally', () => {
    gfx.spr(1, 0, 0, 1, 1, true, false);
    expect(at(7, 0)).toBe(5);
    expect(at(0, 0)).toBe(6);
    expect(at(7, 7)).toBe(7);
  });

  it('flips vertically', () => {
    gfx.spr(1, 0, 0, 1, 1, false, true);
    expect(at(0, 7)).toBe(5);
    expect(at(7, 7)).toBe(6);
    expect(at(0, 0)).toBe(7);
  });

  it('flips both axes', () => {
    gfx.spr(1, 0, 0, 1, 1, true, true);
    expect(at(7, 7)).toBe(5);
    expect(at(0, 7)).toBe(6);
    expect(at(7, 0)).toBe(7);
  });

  it('indexes the sheet 16 sprites per row', () => {
    gfx.spr(2, 0, 0);
    expect(at(0, 0)).toBe(3);
    expect(at(7, 7)).toBe(3);
  });

  it('honours the camera', () => {
    gfx.camera(5, 5);
    gfx.spr(1, 5, 5);
    expect(at(0, 0)).toBe(5);
  });

  it('floors a fractional index, as PICO-8 does when carts animate', () => {
    // The cart animates by advancing spr fractionally: the run cycle is
    // `1 + spr_off % 4`, and smoke does `spr += 0.2`. Every fraction of
    // sprite 1 must draw sprite 1, not read halfway into the next cell.
    for (const n of [1, 1.25, 1.5, 1.75, 1.999]) {
      gfx.cls(0);
      gfx.spr(n, 0, 0);
      expect(at(0, 0)).toBe(5);
      expect(at(7, 0)).toBe(6);
      expect(at(0, 7)).toBe(7);
    }
  });

  it('keeps a fractional index on the second sheet row on that row', () => {
    gfx.cls(0);
    gfx.spr(2.9, 0, 0); // must draw sprite 2 (solid colour 3), not bleed
    expect(at(0, 0)).toBe(3);
    expect(at(7, 7)).toBe(3);
  });

  it('skips pixels outside the spritesheet instead of drawing garbage', () => {
    gfx.cls(4);
    gfx.spr(-1, 0, 0);
    gfx.spr(300, 0, 0);
    expect(gfx.screen.every((v) => v === 4)).toBe(true);
  });
});

describe('map', () => {
  it('draws tiles and skips tile 0', () => {
    gfx.map(0, 0, 0, 0, 3, 1, 0);
    expect(at(0, 0)).toBe(5); // tile 1 at cell (0,0)
    expect(at(8, 0)).toBe(3); // tile 2 at cell (1,0)
    expect(at(16, 0)).toBe(0); // cell (2,0) is tile 0, left blank
  });

  it('filters by layer mask', () => {
    gfx.map(0, 0, 0, 0, 3, 1, 2); // only sprite 1 has flag bit 2
    expect(at(0, 0)).toBe(5);
    expect(at(8, 0)).toBe(0);

    gfx.cls(0);
    gfx.map(0, 0, 0, 0, 3, 1, 4); // only sprite 2 has flag bit 4
    expect(at(0, 0)).toBe(0);
    expect(at(8, 0)).toBe(3);
  });

  it('offsets by the destination position', () => {
    gfx.map(0, 0, 16, 24, 1, 1, 0);
    expect(at(16, 24)).toBe(5);
  });

  it('reads out of range cells as empty', () => {
    gfx.map(100, 100, 0, 0, 4, 4, 0);
    expect(gfx.screen.every((v) => v === 0)).toBe(true);
  });
});

describe('fget / mget / mset', () => {
  it('returns the whole flags byte, or one bit', () => {
    expect(gfx.fget(1)).toBe(2);
    expect(gfx.fget(1, 1)).toBe(true);
    expect(gfx.fget(1, 2)).toBe(false);
    expect(gfx.fget(2, 2)).toBe(true);
  });

  it('reads and writes map cells, clamping out of range reads to 0', () => {
    expect(gfx.mget(0, 0)).toBe(1);
    expect(gfx.mget(-1, 0)).toBe(0);
    expect(gfx.mget(999, 999)).toBe(0);
    gfx.mset(5, 2, 42);
    expect(gfx.mget(5, 2)).toBe(42);
  });
});

describe('circfill', () => {
  /** Returns the drawn shape around (cx, cy) as rows of '#' and '.'. */
  function shape(cx: number, cy: number, r: number): string[] {
    const rows: string[] = [];
    for (let y = cy - r; y <= cy + r; y++) {
      let row = '';
      for (let x = cx - r; x <= cx + r; x++) row += at(x, y) === 8 ? '#' : '.';
      rows.push(row);
    }
    return rows;
  }

  it('draws a single pixel at r=0', () => {
    gfx.circfill(20, 20, 0, 8);
    expect(shape(20, 20, 0)).toEqual(['#']);
  });

  it('draws a 5 pixel plus at r=1, as PICO-8 does', () => {
    gfx.circfill(20, 20, 1, 8);
    expect(shape(20, 20, 1)).toEqual(['.#.', '###', '.#.']);
  });

  it('draws a 21 pixel blob at r=2, the size of the cart hair', () => {
    gfx.circfill(20, 20, 2, 8);
    expect(shape(20, 20, 2)).toEqual(['.###.', '#####', '#####', '#####', '.###.']);
  });

  it('draws a symmetric disc at r=3', () => {
    gfx.circfill(20, 20, 3, 8);
    expect(shape(20, 20, 3)).toEqual([
      '..###..',
      '.#####.',
      '#######',
      '#######',
      '#######',
      '.#####.',
      '..###..',
    ]);
  });

  it('clips at the screen edge without wrapping', () => {
    gfx.circfill(0, 20, 2, 8);
    expect(at(0, 20)).toBe(8);
    expect(at(127, 20)).toBe(0);
  });
});

describe('rectfill, rect and line', () => {
  it('fills inclusive of both corners, in any order', () => {
    gfx.rectfill(2, 2, 4, 3, 9);
    expect(at(2, 2)).toBe(9);
    expect(at(4, 3)).toBe(9);
    expect(at(5, 3)).toBe(0);
    gfx.cls(0);
    gfx.rectfill(4, 3, 2, 2, 9); // reversed
    expect(at(2, 2)).toBe(9);
    expect(at(4, 3)).toBe(9);
  });

  it('rect draws only the outline', () => {
    gfx.rect(2, 2, 6, 6, 9);
    expect(at(2, 2)).toBe(9);
    expect(at(6, 6)).toBe(9);
    expect(at(4, 2)).toBe(9);
    expect(at(4, 4)).toBe(0); // hollow
  });

  it('line covers both endpoints', () => {
    gfx.line(0, 0, 5, 0, 9);
    expect(at(0, 0)).toBe(9);
    expect(at(5, 0)).toBe(9);
    gfx.cls(0);
    gfx.line(0, 0, 3, 3, 9);
    expect(at(0, 0)).toBe(9);
    expect(at(3, 3)).toBe(9);
    expect(at(1, 1)).toBe(9);
  });

  it('draws a single pixel for a zero length line', () => {
    gfx.line(9, 9, 9, 9, 9);
    expect(at(9, 9)).toBe(9);
  });
});

describe('print', () => {
  it('draws glyphs in the requested colour', () => {
    gfx.print('i', 0, 0, 7);
    // 'i' is ### / .#. / .#. / .#. / ###
    expect(at(0, 0)).toBe(7);
    expect(at(1, 0)).toBe(7);
    expect(at(2, 0)).toBe(7);
    expect(at(0, 1)).toBe(0);
    expect(at(1, 1)).toBe(7);
    expect(at(0, 4)).toBe(7);
  });

  it('advances 4px per character', () => {
    gfx.print('ii', 0, 0, 7);
    expect(at(4, 0)).toBe(7);
    expect(at(3, 0)).toBe(0); // the 1px gap
  });

  it('advances 6px per line on newline and returns to the start column', () => {
    gfx.print('i\ni', 10, 0, 7);
    expect(at(10, 0)).toBe(7);
    expect(at(10, 6)).toBe(7);
  });

  it('prints uppercase with the same letterforms', () => {
    gfx.print('i', 0, 0, 7);
    const lower = Array.from(gfx.screen);
    gfx.cls(0);
    gfx.print('I', 0, 0, 7);
    expect(Array.from(gfx.screen)).toEqual(lower);
  });

  it('leaves blanks for spaces', () => {
    gfx.print(' i', 0, 0, 7);
    expect(at(0, 0)).toBe(0);
    expect(at(4, 0)).toBe(7);
  });

  it('is clipped at the screen edge', () => {
    gfx.print('iiii', 126, 0, 7);
    expect(at(126, 0)).toBe(7);
    expect(gfx.screen.length).toBe(SCREEN_W * 128);
  });
});

describe('sspr', () => {
  it('copies a region unscaled by default', () => {
    gfx.sspr(8, 0, 8, 8, 0, 0);
    expect(at(0, 0)).toBe(5);
    expect(at(7, 0)).toBe(6);
  });

  it('scales up with nearest neighbour', () => {
    gfx.sspr(8, 0, 8, 8, 0, 0, 16, 16);
    expect(at(0, 0)).toBe(5);
    expect(at(1, 1)).toBe(5); // the top-left pixel now covers 2x2
    expect(at(14, 0)).toBe(6);
  });

  it('ignores a degenerate destination', () => {
    gfx.sspr(8, 0, 8, 8, 0, 0, 0, 0);
    expect(gfx.screen.every((v) => v === 0)).toBe(true);
  });

  it('skips source pixels outside the spritesheet', () => {
    gfx.cls(4);
    gfx.sspr(200, 200, 8, 8, 0, 0);
    expect(gfx.screen.every((v) => v === 4)).toBe(true);
  });
});

describe('blend', () => {
  it('draws the colour as it is at full alpha, and after a bare pal()', () => {
    gfx.blend(1);
    gfx.pset(4, 4, 7);
    expect(at(4, 4)).toBe(7);

    gfx.blend(0.5);
    gfx.pal();
    gfx.pset(5, 5, 7);
    expect(at(5, 5)).toBe(7);
  });

  it('leaves the screen as it was at zero alpha', () => {
    gfx.rectfill(0, 0, 7, 7, 3);
    gfx.blend(0);
    gfx.rectfill(0, 0, 7, 7, 7);
    gfx.blend();
    expect(at(4, 4)).toBe(3);
  });

  it('lands between the two colours, on a palette entry that is neither', () => {
    gfx.rectfill(0, 0, 7, 7, 0);
    gfx.blend(0.5);
    gfx.pset(4, 4, 7); // white over black
    gfx.blend();
    // The palette has no true mid grey, so the mix lands on one of the three
    // entries that sit at half brightness: the greys, or lavender.
    expect([5, 6, 13]).toContain(at(4, 4));
  });

  it('mixes with whatever is underneath, not with a fixed background', () => {
    gfx.pset(1, 1, 0);
    gfx.pset(2, 1, 12);
    gfx.blend(0.5);
    gfx.pset(1, 1, 7);
    gfx.pset(2, 1, 7);
    gfx.blend();
    expect(at(1, 1)).not.toBe(at(2, 1));
  });

  it('applies the draw palette before mixing', () => {
    gfx.cls(0);
    gfx.blend(0.5);
    gfx.pset(1, 1, 7);
    gfx.pal(7, 0);
    gfx.pset(2, 1, 7);
    gfx.pal();
    expect(at(1, 1)).not.toBe(0);
    expect(at(2, 1)).toBe(0);
  });

  it('skips pixels the stencil skips rather than mixing them', () => {
    gfx.cls(3);
    gfx.dither(0x5a5a);
    gfx.blend(0.5);
    gfx.rectfill(0, 0, 7, 7, 7);
    gfx.dither();
    gfx.blend();
    let untouched = 0;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if (at(x, y) === 3) untouched++;
    expect(untouched).toBe(32);
  });
});

describe('present', () => {
  /** A stand-in for CanvasRenderingContext2D with only what present() uses. */
  function makeCtx(): {
    ctx: CanvasRenderingContext2D;
    last: () => Uint32Array | null;
    putCount: () => number;
  } {
    let put: ImageData | null = null;
    let putCount = 0;
    const ctx = {
      createImageData(w: number, h: number): ImageData {
        return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) } as ImageData;
      },
      putImageData(image: ImageData): void {
        put = image;
        putCount++;
      },
    };
    return {
      // Cast: a structural stub, so the engine can be tested without a DOM.
      ctx: ctx as unknown as CanvasRenderingContext2D,
      last: () => (put ? new Uint32Array(put.data.buffer) : null),
      putCount: () => putCount,
    };
  }

  it('expands palette indices to ABGR pixels', () => {
    const { ctx, last } = makeCtx();
    gfx.cls(0);
    gfx.pset(0, 0, 8); // 0xff004d
    gfx.present(ctx);
    const pixels = last();
    expect(pixels).not.toBeNull();
    // Little-endian 0xAABBGGRR: alpha ff, blue 4d, green 00, red ff.
    expect(pixels?.[0]).toBe(0xff4d00ff);
    expect(pixels?.[1]).toBe(0xff000000); // colour 0 is opaque black
  });

  it('applies the display palette without touching the index buffer', () => {
    const { ctx, last } = makeCtx();
    gfx.cls(0);
    gfx.pset(0, 0, 8);
    gfx.pal(8, 12, 1); // display-only remap to 0x29adff
    gfx.present(ctx);
    expect(last()?.[0]).toBe(0xffffad29);
    expect(gfx.screen[0]).toBe(8); // buffer still holds the original index
  });

  it('reuses one ImageData across frames', () => {
    const { ctx, putCount } = makeCtx();
    gfx.present(ctx);
    gfx.present(ctx);
    expect(putCount()).toBe(2);
  });
});

describe('displaySize', () => {
  it('keeps integer multiples of 128 on roomy desktop viewports', () => {
    expect(displaySize(1440, 780)).toBe(640);
    expect(displaySize(1280, 620)).toBe(512);
    expect(displaySize(520, 520)).toBe(384);
  });

  it('uses 3x cleanly on 390-412px phones without padding it down to 2x', () => {
    expect(displaySize(390, 500)).toBe(384);
    expect(displaySize(412, 520)).toBe(384);
  });

  it('fills narrow portrait and short landscape phone screens instead of dropping to 256px', () => {
    expect(displaySize(375, 480)).toBe(375);
    expect(displaySize(360, 440)).toBe(360);
    expect(displaySize(844, 340)).toBe(340);
  });

  it('never shrinks below native 128px', () => {
    expect(displaySize(0, 0)).toBe(128);
    expect(displaySize(80, 80)).toBe(128);
  });
});
