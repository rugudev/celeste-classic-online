/**
 * Loads the assets produced by `npm run extract`.
 *
 * `sprites.png` ships as real PICO-8 colours so it stays viewable, but the
 * engine needs palette *indices* so that `pal`/`palt` can be applied per frame.
 * Since the PNG is lossless and the 16 palette colours are distinct, the
 * indices are recovered exactly by reverse lookup.
 */

import { SHEET_H, SHEET_W } from './engine/gfx.ts';
import { PICO8_PALETTE } from './engine/palette.ts';
import { decodePng } from './engine/png.ts';
import type { CartAudio } from './engine/synth.ts';

export { SHEET_H, SHEET_W };

export interface CartAssets {
  /** 128x128 palette indices, row-major. */
  sprites: Uint8Array;
  /** Tile indices, row-major, `mapWidth` x `mapHeight`. */
  tiles: Uint8Array;
  mapWidth: number;
  mapHeight: number;
  /** One flags byte per sprite, 256 entries. */
  flags: Uint8Array;
  /** The cart's 64 sound effects and its song table. */
  audio: CartAudio;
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

/**
 * Turns the bytes of sprites.png into palette indices. The PNG is decoded
 * directly rather than through a canvas, because browsers with fingerprinting
 * protection (e.g. Brave Shields) add noise to canvas readback.
 */
export async function decodeSpriteSheet(bytes: Uint8Array): Promise<Uint8Array> {
  const { width, height, rgba: data } = await decodePng(bytes);
  if (width !== SHEET_W || height !== SHEET_H) {
    throw new Error(`sprites.png should be ${SHEET_W}x${SHEET_H}, got ${width}x${height}`);
  }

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

/** Fetches sprites.png and reads it back into palette indices. */
export async function loadSpriteSheet(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`failed to load ${url} (HTTP ${res.status})`);
  return decodeSpriteSheet(new Uint8Array(await res.arrayBuffer()));
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`failed to load ${url} (HTTP ${res.status})`);
  return (await res.json()) as T;
}

export async function loadCartAssets(
  base = `${import.meta.env.BASE_URL}assets/`,
): Promise<CartAssets> {
  const [sprites, mapJson, flagsJson, audio] = await Promise.all([
    loadSpriteSheet(`${base}sprites.png`),
    fetchJson<MapJson>(`${base}map.json`),
    fetchJson<number[]>(`${base}flags.json`),
    fetchJson<CartAudio>(`${base}sfx.json`),
  ]);

  return {
    sprites,
    tiles: new Uint8Array(mapJson.tiles),
    mapWidth: mapJson.width,
    mapHeight: mapJson.height,
    flags: new Uint8Array(flagsJson),
    audio,
  };
}
