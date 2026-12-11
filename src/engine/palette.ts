/**
 * The 16 PICO-8 palette colours, as 0xRRGGBB.
 *
 * `tools/extract-cart.ts` deliberately keeps its own copy: it is a standalone
 * build tool and must not depend on application code.
 */
export const PICO8_PALETTE: readonly number[] = [
  0x000000, 0x1d2b53, 0x7e2553, 0x008751, 0xab5236, 0x5f574f, 0xc2c3c7, 0xfff1e8, 0xff004d,
  0xffa300, 0xffec27, 0x00e436, 0x29adff, 0x83769c, 0xff77a8, 0xffccaa,
];

/** The same palette as little-endian 0xAABBGGRR words, ready for ImageData. */
export const PICO8_PALETTE_ABGR: Uint32Array = new Uint32Array(
  PICO8_PALETTE.map(
    (c) => (0xff << 24) | ((c & 0xff) << 16) | (((c >> 8) & 0xff) << 8) | ((c >> 16) & 0xff),
  ),
);

/** One palette entry as a CSS colour, for the DOM parts of the HUD. */
export function cssColour(index: number): string {
  const rgb = PICO8_PALETTE[((index % 16) + 16) % 16];
  return `#${rgb.toString(16).padStart(6, '0')}`;
}
