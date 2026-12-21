/**
 * A PICO-8-like drawing surface.
 *
 * Everything draws into a 128x128 buffer of *palette indices*, never RGBA.
 * That is what makes `pal` cheap: a colour swap is a lookup change, so the
 * cart's hair recolouring and flash effects cost nothing per pixel.
 * `present()` is the only part that touches the DOM, so the rest is unit
 * testable in plain Node.
 *
 * Conventions kept from PICO-8:
 *   - `pal` affects *everything* drawn afterwards, including rectfill/circfill.
 *   - `palt` is keyed on the colour read out of the sprite, before `pal` maps it,
 *     and only applies to sprite drawing (spr/sspr/map).
 *   - `map` always skips tile 0; with a layer mask it also skips tiles whose
 *     flags do not intersect the mask.
 *   - `camera(cx, cy)` offsets later drawing by -cx, -cy.
 */

import { flr } from './p8math.ts';
import { PICO8_PALETTE, PICO8_PALETTE_ABGR } from './palette.ts';
import { CHAR_W, CHAR_H, GLYPH_W, GLYPH_H, glyph } from './font.ts';

/**
 * A 4x4 stencil that draws every other pixel, giving roughly half opacity on
 * a palette surface with no alpha channel.
 */
export const DITHER_HALF = 0x5a5a;

/**
 * The rest of a short opacity ramp: three quarters of the pixels, then one in
 * four. With `DITHER_HALF` between them they give an effect four steps to
 * dissolve through, which is as close to a fade as a palette surface gets.
 * Each row of the 4x4 skips a different column, so neither reads as stripes.
 */
export const DITHER_THREE_QUARTERS = 0x8241;
/** Six in sixteen (37.5%): isolated pixels with no stripes, between half and a quarter. */
export const DITHER_THREE_EIGHTHS = 0x5bda;
export const DITHER_QUARTER = 0x7dbe;

/**
 * For every (background, foreground) pair of palette entries, the entry
 * closest to mixing the two at a given alpha. Built once per alpha used.
 *
 * Sixteen colours is not many to land on, so the mix is compared with green
 * weighted heaviest and red lightest, roughly as the eye weighs them: a
 * nearest-colour picked on raw RGB distance tends to jump hue, which on a
 * sprite this small reads as a different object rather than a fainter one.
 */
const blendTables = new Map<number, Uint8Array>();

function blendTable(alpha: number): Uint8Array {
  const cached = blendTables.get(alpha);
  if (cached) return cached;

  const channels = PICO8_PALETTE.map((c) => [(c >> 16) & 0xff, (c >> 8) & 0xff, c & 0xff]);
  const table = new Uint8Array(256);
  for (let dst = 0; dst < 16; dst++) {
    for (let src = 0; src < 16; src++) {
      const mix = channels[src].map((c, i) => c * alpha + channels[dst][i] * (1 - alpha));
      let best = 0;
      let bestDistance = Infinity;
      for (let c = 0; c < 16; c++) {
        const [r, g, b] = channels[c];
        const distance = 2 * (r - mix[0]) ** 2 + 4 * (g - mix[1]) ** 2 + 3 * (b - mix[2]) ** 2;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = c;
        }
      }
      table[dst * 16 + src] = best;
    }
  }
  blendTables.set(alpha, table);
  return table;
}

export const SCREEN_W = 128;
export const SCREEN_H = 128;
export const SHEET_W = 128;
export const SHEET_H = 128;
const SPRITES_PER_ROW = 16;

/** A grid of tile numbers, row-major, for `mapFrom`. */
export interface TileSource {
  readonly tiles: Uint8Array;
  readonly width: number;
  readonly height: number;
}

/** The cart data `Gfx` draws from. */
export interface GfxAssets {
  /** 128x128 palette indices, row-major. */
  sprites: Uint8Array;
  /** One flags byte per sprite, 256 entries. */
  flags: Uint8Array;
  /** Tile indices, row-major. */
  tiles: Uint8Array;
  mapWidth: number;
  mapHeight: number;
}

export class Gfx {
  /** The screen, as palette indices. */
  readonly screen = new Uint8Array(SCREEN_W * SCREEN_H);

  private readonly assets: GfxAssets;
  /** Draw palette: applied to every pixel as it is written. */
  private readonly drawPal = new Uint8Array(16);
  /** Display palette: applied once per frame in `present`. */
  private readonly dispPal = new Uint8Array(16);
  /** Per-colour sprite transparency; colour 0 is transparent by default. */
  private readonly transparent = new Uint8Array(16);
  private camX = 0;
  private camY = 0;
  /** 4x4 screen-space stencil; a set bit skips that pixel. 0 draws all. */
  private ditherMask = 0;
  /** Optional per-pixel write filter in world coordinates; null draws all. */
  private pixelMask: ((x: number, y: number) => boolean) | null = null;
  /** Mix table for `blend`; null writes the colour as it is. */
  private blendTable: Uint8Array | null = null;

  private surface: { imageData: ImageData; pixels: Uint32Array } | null = null;

  constructor(assets: GfxAssets) {
    this.assets = assets;
    this.resetPalette();
  }

  // -- palette ------------------------------------------------------------

  private resetPalette(): void {
    for (let i = 0; i < 16; i++) {
      this.drawPal[i] = i;
      this.dispPal[i] = i;
    }
    this.palt();
    this.ditherMask = 0;
    this.pixelMask = null;
    this.blendTable = null;
  }

  /**
   * Sets a 4x4 screen-space stencil applied to every pixel write: a set bit
   * skips that pixel, so `DITHER_HALF` draws at roughly half opacity.
   *
   * This is our own extension, not PICO-8 behaviour - PICO-8's `fillp`
   * applies to primitives but not to sprites. We need it on sprites too,
   * because the surface holds palette indices and has no alpha to fade.
   * Like `fillp`, it is cleared by a bare `pal()`.
   */
  dither(mask = 0): void {
    this.ditherMask = mask & 0xffff;
  }

  /**
   * Draws at a fraction of full opacity by mixing each pixel with what is
   * already on the screen, and snapping the mix back onto the palette.
   *
   * Our own extension, and the other half of `dither`. A stencil fades a
   * *shape* by dropping pixels, which is right for a body-sized sprite and
   * wrong for an 8x8 tile - a berry at half a stencil is a scatter of red
   * dots, not a faint berry. This fades the *colour* instead, so the shape
   * survives intact. Alpha 1, or a bare `pal()`, turns it off.
   *
   * Reads the screen, so it depends on what has been drawn underneath: a
   * blended draw belongs after the room and before anything that should sit
   * on top of it.
   */
  blend(alpha = 1): void {
    const a = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
    this.blendTable = a >= 1 ? null : blendTable(a);
  }

  /**
   * Restricts pixel writes to coordinates where `predicate(x, y)` returns true.
   * Call with no argument (or `pal()`) to clear. Used to split a sprite across
   * a terrain edge without duplicating sprite or circle rasterisation.
   */
  mask(predicate?: (x: number, y: number) => boolean): void {
    this.pixelMask = predicate ?? null;
  }

  /**
   * `pal()` resets the draw palette, the display palette and transparency.
   * `pal(c0, c1)` remaps colour c0 to c1 when drawing; pass p=1 to remap at
   * display time instead.
   */
  pal(c0?: number, c1?: number, p = 0): void {
    if (c0 === undefined || c1 === undefined) {
      this.resetPalette();
      return;
    }
    const target = p === 1 ? this.dispPal : this.drawPal;
    target[c0 & 0xf] = c1 & 0xf;
  }

  /** `palt()` restores the default (only colour 0 transparent). */
  palt(c?: number, t?: boolean): void {
    if (c === undefined) {
      this.transparent.fill(0);
      this.transparent[0] = 1;
      return;
    }
    this.transparent[c & 0xf] = t ? 1 : 0;
  }

  camera(x = 0, y = 0): void {
    this.camX = flr(x);
    this.camY = flr(y);
  }

  // -- primitives ---------------------------------------------------------

  /** Writes one screen pixel, applying the camera, clipping and `pal`. */
  private plot(x: number, y: number, colour: number): void {
    const sx = x - this.camX;
    const sy = y - this.camY;
    if (sx < 0 || sx >= SCREEN_W || sy < 0 || sy >= SCREEN_H) return;
    if (this.ditherMask !== 0 && ((this.ditherMask >> (((sy & 3) << 2) | (sx & 3))) & 1) !== 0) {
      return;
    }
    if (this.pixelMask !== null && !this.pixelMask(x, y)) return;
    const i = sy * SCREEN_W + sx;
    const src = this.drawPal[colour & 0xf];
    this.screen[i] = this.blendTable === null ? src : this.blendTable[this.screen[i] * 16 + src];
  }

  /** A direct memory fill, so - as in PICO-8 - it ignores the draw palette. */
  cls(colour = 0): void {
    this.screen.fill(colour & 0xf);
    this.camX = 0;
    this.camY = 0;
  }

  /**
   * A pixel of a sprite, straight off the sheet.
   *
   * Not a PICO-8 call. Drawing the outline of something rather than the thing
   * itself means knowing which of its pixels sit on its edge, and that is a
   * question about the sheet, not about the screen `pget` reads back. Out of
   * range reads as 0, the transparent index, so edge tests need no bounds
   * checking of their own.
   */
  sprPixel(n: number, x: number, y: number): number {
    const index = flr(n);
    if (index < 0 || x < 0 || y < 0) return 0;
    const sx = (index % SPRITES_PER_ROW) * 8 + x;
    const sy = flr(index / SPRITES_PER_ROW) * 8 + y;
    if (sx >= SHEET_W || sy >= SHEET_H) return 0;
    return this.assets.sprites[sy * SHEET_W + sx] ?? 0;
  }

  pset(x: number, y: number, colour: number): void {
    this.plot(flr(x), flr(y), colour);
  }

  /** Reads back a screen pixel. Camera-relative, like `pset`. */
  pget(x: number, y: number): number {
    const sx = flr(x) - this.camX;
    const sy = flr(y) - this.camY;
    if (sx < 0 || sx >= SCREEN_W || sy < 0 || sy >= SCREEN_H) return 0;
    return this.screen[sy * SCREEN_W + sx];
  }

  /** Horizontal span, inclusive of both ends. */
  private hline(x0: number, x1: number, y: number, colour: number): void {
    const from = x0 < x1 ? x0 : x1;
    const to = x0 < x1 ? x1 : x0;
    for (let x = from; x <= to; x++) this.plot(x, y, colour);
  }

  private box(x0: number, y0: number, x1: number, y1: number): [number, number, number, number] {
    return [
      flr(x0 < x1 ? x0 : x1),
      flr(x0 < x1 ? x1 : x0),
      flr(y0 < y1 ? y0 : y1),
      flr(y0 < y1 ? y1 : y0),
    ];
  }

  rectfill(x0: number, y0: number, x1: number, y1: number, colour: number): void {
    const [left, right, top, bottom] = this.box(x0, y0, x1, y1);
    for (let y = top; y <= bottom; y++) this.hline(left, right, y, colour);
  }

  rect(x0: number, y0: number, x1: number, y1: number, colour: number): void {
    const [left, right, top, bottom] = this.box(x0, y0, x1, y1);
    this.hline(left, right, top, colour);
    this.hline(left, right, bottom, colour);
    for (let y = top + 1; y < bottom; y++) {
      this.plot(left, y, colour);
      this.plot(right, y, colour);
    }
  }

  /**
   * Midpoint circle fill. This reproduces PICO-8's shapes at the radii the
   * cart actually uses: r=1 is a 5-pixel plus, r=2 a 21-pixel blob - which is
   * what the player's trailing hair is made of.
   */
  circfill(cx: number, cy: number, r: number, colour: number): void {
    const ox = flr(cx);
    const oy = flr(cy);
    const radius = flr(r);
    if (radius < 0) return;
    if (radius === 0) {
      this.plot(ox, oy, colour);
      return;
    }
    let x = radius;
    let y = 0;
    let err = 1 - radius;
    while (x >= y) {
      this.hline(ox - x, ox + x, oy + y, colour);
      this.hline(ox - x, ox + x, oy - y, colour);
      this.hline(ox - y, ox + y, oy + x, colour);
      this.hline(ox - y, ox + y, oy - x, colour);
      y++;
      if (err < 0) {
        err += 2 * y + 1;
      } else {
        x--;
        err += 2 * (y - x) + 1;
      }
    }
  }

  /** Bresenham line, inclusive of both endpoints. */
  line(x0: number, y0: number, x1: number, y1: number, colour: number): void {
    let x = flr(x0);
    let y = flr(y0);
    const ex = flr(x1);
    const ey = flr(y1);
    const dx = Math.abs(ex - x);
    const dy = -Math.abs(ey - y);
    const stepX = x < ex ? 1 : -1;
    const stepY = y < ey ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.plot(x, y, colour);
      if (x === ex && y === ey) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x += stepX;
      }
      if (e2 <= dx) {
        err += dx;
        y += stepY;
      }
    }
  }

  // -- sprites ------------------------------------------------------------

  /**
   * Draws sprite `n` (a w x h block of 8x8 cells) at (x, y).
   *
   * The index is floored first, as PICO-8 does: carts animate by advancing a
   * fractional `spr` (the cart's run cycle is `1 + spr_off % 4`, and smoke
   * does `spr += 0.2`), and rely on the fraction being discarded here.
   */
  spr(n: number, x: number, y: number, w = 1, h = 1, flipX = false, flipY = false): void {
    const spriteIndex = flr(n);
    if (spriteIndex < 0) return;
    const srcX = (spriteIndex % SPRITES_PER_ROW) * 8;
    const srcY = flr(spriteIndex / SPRITES_PER_ROW) * 8;
    const pw = w * 8;
    const ph = h * 8;
    const dx0 = flr(x);
    const dy0 = flr(y);
    for (let dy = 0; dy < ph; dy++) {
      const sy = srcY + (flipY ? ph - 1 - dy : dy);
      if (sy < 0 || sy >= SHEET_H) continue;
      for (let dx = 0; dx < pw; dx++) {
        const sx = srcX + (flipX ? pw - 1 - dx : dx);
        if (sx < 0 || sx >= SHEET_W) continue;
        const colour = this.assets.sprites[sy * SHEET_W + sx];
        if (this.transparent[colour]) continue;
        this.plot(dx0 + dx, dy0 + dy, colour);
      }
    }
  }

  /**
   * Draws an arbitrary rectangle of the spritesheet, scaled to fit the
   * destination. The cart never calls this, but PICO-8 carts generally do.
   */
  sspr(
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw = sw,
    dh = sh,
    flipX = false,
    flipY = false,
  ): void {
    if (dw <= 0 || dh <= 0 || sw <= 0 || sh <= 0) return;
    const sx0 = flr(sx);
    const sy0 = flr(sy);
    const dx0 = flr(dx);
    const dy0 = flr(dy);
    for (let y = 0; y < dh; y++) {
      const srcY = sy0 + flr(((flipY ? dh - 1 - y : y) * sh) / dh);
      if (srcY < 0 || srcY >= SHEET_H) continue;
      for (let x = 0; x < dw; x++) {
        const srcX = sx0 + flr(((flipX ? dw - 1 - x : x) * sw) / dw);
        if (srcX < 0 || srcX >= SHEET_W) continue;
        const colour = this.assets.sprites[srcY * SHEET_W + srcX];
        if (this.transparent[colour]) continue;
        this.plot(dx0 + x, dy0 + y, colour);
      }
    }
  }

  /** Sprite flags. With `f`, returns that single bit. */
  fget(n: number, f?: number): number | boolean {
    const bits = this.assets.flags[n & 0xff] ?? 0;
    return f === undefined ? bits : (bits & (1 << f)) !== 0;
  }

  mget(x: number, y: number): number {
    const { tiles, mapWidth, mapHeight } = this.assets;
    if (x < 0 || y < 0 || x >= mapWidth || y >= mapHeight) return 0;
    return tiles[y * mapWidth + x];
  }

  mset(x: number, y: number, tile: number): void {
    const { tiles, mapWidth, mapHeight } = this.assets;
    if (x < 0 || y < 0 || x >= mapWidth || y >= mapHeight) return;
    tiles[y * mapWidth + x] = tile & 0xff;
  }

  /**
   * Draws a `celw` x `celh` block of map cells. Tile 0 is always skipped;
   * a non-zero `layer` additionally skips tiles whose flags miss the mask.
   */
  map(
    celx: number,
    cely: number,
    sx: number,
    sy: number,
    celw: number,
    celh: number,
    layer = 0,
  ): void {
    const { tiles, mapWidth: width, mapHeight: height } = this.assets;
    this.mapFrom({ tiles, width, height }, celx, cely, sx, sy, celw, celh, layer);
  }

  /**
   * `map`, reading cells from `source` instead of the cart's map: a level of
   * a course, which is not cut from any one map. Cells outside it are 0.
   */
  mapFrom(
    source: TileSource,
    celx: number,
    cely: number,
    sx: number,
    sy: number,
    celw: number,
    celh: number,
    layer = 0,
  ): void {
    const { tiles, width, height } = source;
    for (let j = 0; j < celh; j++) {
      for (let i = 0; i < celw; i++) {
        const x = celx + i;
        const y = cely + j;
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        const tile = tiles[y * width + x];
        if (tile === 0) continue;
        if (layer !== 0 && (this.assets.flags[tile] & layer) === 0) continue;
        this.spr(tile, sx + i * 8, sy + j * 8);
      }
    }
  }

  // -- text ---------------------------------------------------------------

  /** Draws `text` at (x, y). Advances 4px per character and 6px per line. */
  print(text: string, x: number, y: number, colour = 6): void {
    const startX = flr(x);
    let cx = startX;
    let cy = flr(y);
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code === 10) {
        cx = startX;
        cy += CHAR_H;
        continue;
      }
      const rows = glyph(code);
      for (let gy = 0; gy < GLYPH_H; gy++) {
        const mask = rows[gy];
        if (mask === 0) continue;
        for (let gx = 0; gx < GLYPH_W; gx++) {
          if (mask & (1 << gx)) this.plot(cx + gx, cy + gy, colour);
        }
      }
      cx += CHAR_W;
    }
  }

  // -- presentation -------------------------------------------------------

  /** Expands the index buffer through the display palette and blits it. */
  present(ctx: CanvasRenderingContext2D): void {
    if (!this.surface) {
      const imageData = ctx.createImageData(SCREEN_W, SCREEN_H);
      this.surface = { imageData, pixels: new Uint32Array(imageData.data.buffer) };
    }
    const { imageData, pixels } = this.surface;
    for (let i = 0; i < this.screen.length; i++) {
      pixels[i] = PICO8_PALETTE_ABGR[this.dispPal[this.screen[i]]];
    }
    ctx.putImageData(imageData, 0, 0);
  }
}

/**
 * Picks the displayed CSS pixel size of the square 128x128 screen inside a
 * `width` x `height` container.
 *
 * Keeps strict integer multiples of 128 on roomy viewports (desktops, tablets)
 * with a small breathing margin. On phone-sized containers where integer
 * scaling would drop below 3x (e.g. 360-375px portrait or ~330px landscape),
 * fills the available square instead of shrinking to 256px; high-DPR displays
 * keep `image-rendering: pixelated` sharp either way.
 */
export function displaySize(width: number, height: number): number {
  const minSide = Math.min(width, height);
  const pad = minSide >= SCREEN_W * 4 ? 16 : 0;
  const avail = Math.max(SCREEN_W, minSide - pad);
  if (avail < SCREEN_W * 3) return flr(avail);
  return SCREEN_W * flr(avail / SCREEN_W);
}

/**
 * `displaySize`, held to at most `limit` CSS pixels: the largest whole
 * multiple of 128 that fits, never under 3x. No limit, no change.
 */
export function limitedDisplaySize(width: number, height: number, limit: number | null): number {
  const size = displaySize(width, height);
  if (limit === null || size <= limit) return size;
  return Math.min(size, SCREEN_W * Math.max(3, flr(limit / SCREEN_W)));
}

/**
 * Sizes a canvas so the 128x128 screen fits its container cleanly with no
 * smoothing. `limit`, asked on every resize, can hold it smaller than the
 * container allows. Returns `resize`, to apply a changed limit, and a disposer.
 */
export function createDisplay(
  canvas: HTMLCanvasElement,
  container: HTMLElement,
  limit: () => number | null = () => null,
): { ctx: CanvasRenderingContext2D; resize: () => void; dispose: () => void } {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('could not get a 2D context for the screen');
  ctx.imageSmoothingEnabled = false;
  canvas.width = SCREEN_W;
  canvas.height = SCREEN_H;

  const resize = (): void => {
    const size = limitedDisplaySize(container.clientWidth, container.clientHeight, limit());
    canvas.style.width = `${size}px`;
    canvas.style.height = `${size}px`;
  };

  resize();
  window.addEventListener('resize', resize);
  const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
  observer?.observe(container);
  return {
    ctx,
    resize,
    dispose: () => {
      window.removeEventListener('resize', resize);
      observer?.disconnect();
    },
  };
}
