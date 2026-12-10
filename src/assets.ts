/**
 * Loads the assets produced by `npm run extract`.
 *
 * `sprites.png` ships as real PICO-8 colours so it stays viewable, but the
 * engine needs palette *indices* so that `pal`/`palt` can be applied per frame.
 * Since the PNG is lossless and the 16 palette colours are distinct, the
 * indices are recovered exactly by reverse lookup.
 */

/** The 16 PICO-8 palette colours, as 0xRRGGBB. */
export const PICO8_PALETTE: readonly number[] = [
  0x000000, 0x1d2b53, 0x7e2553, 0x008751, 0xab5236, 0x5f574f, 0xc2c3c7, 0xfff1e8, 0xff004d,
  0xffa300, 0xffec27, 0x00e436, 0x29adff, 0x83769c, 0xff77a8, 0xffccaa,
];

export const SHEET_W = 128;
export const SHEET_H = 128;

export interface CartAssets {
  /** 128x128 palette indices, row-major. */
  sprites: Uint8Array;
  /** Tile indices, row-major, `mapWidth` x `mapHeight`. */
  tiles: Uint8Array;
  mapWidth: number;
  mapHeight: number;
  /** One flags byte per sprite, 256 entries. */
  flags: Uint8Array;
}

interface MapJson {
  width: number;
  height: number;
  tiles: number[];
}

function reversePalette(): Map<number, number> {
  const rev = new Map<number, number>();
  PICO8_PALETTE.forEach((colour, index) => rev.set(colour, index));
  return rev;
}

async function loadImage(url: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}

/** Reads sprites.png back into palette indices. */
export async function loadSpriteSheet(url: string): Promise<Uint8Array> {
  const img = await loadImage(url);
  if (img.naturalWidth !== SHEET_W || img.naturalHeight !== SHEET_H) {
    throw new Error(
      `sprites.png should be ${SHEET_W}x${SHEET_H}, got ${img.naturalWidth}x${img.naturalHeight}`,
    );
  }

  const canvas = document.createElement('canvas');
  canvas.width = SHEET_W;
  canvas.height = SHEET_H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('could not get a 2D context to read the spritesheet');
  ctx.drawImage(img, 0, 0);
  const { data } = ctx.getImageData(0, 0, SHEET_W, SHEET_H);

  const rev = reversePalette();
  const sprites = new Uint8Array(SHEET_W * SHEET_H);
  for (let i = 0; i < sprites.length; i++) {
    const colour = (data[i * 4] << 16) | (data[i * 4 + 1] << 8) | data[i * 4 + 2];
    const index = rev.get(colour);
    if (index === undefined) {
      throw new Error(
        `sprites.png pixel ${i} is #${colour.toString(16).padStart(6, '0')}, ` +
          'which is not a PICO-8 palette colour — re-run `npm run extract`',
      );
    }
    sprites[i] = index;
  }
  return sprites;
}

export async function loadCartAssets(
  base = `${import.meta.env.BASE_URL}assets/`,
): Promise<CartAssets> {
  const [sprites, mapJson, flagsJson] = await Promise.all([
    loadSpriteSheet(`${base}sprites.png`),
    fetch(`${base}map.json`).then((r) => r.json() as Promise<MapJson>),
    fetch(`${base}flags.json`).then((r) => r.json() as Promise<number[]>),
  ]);

  return {
    sprites,
    tiles: new Uint8Array(mapJson.tiles),
    mapWidth: mapJson.width,
    mapHeight: mapJson.height,
    flags: new Uint8Array(flagsJson),
  };
}
