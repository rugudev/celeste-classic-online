/**
 * Phase 0 scaffolding: proves the extracted assets are correct by drawing the
 * spritesheet and the game's rooms. Phase 1 replaces this with the real
 * PICO-8 runtime (src/engine) and Phase 2 with the ported game.
 */

import { loadCartAssets, PICO8_PALETTE, SHEET_W, type CartAssets } from './assets.ts';

const SCREEN = 128;
const ROOM_TILES = 16; // rooms are 16x16 tiles, as in load_room()
const ROOMS_X = 8;
const ROOMS_Y = 4;

type View = 'room' | 'sheet';

function requireEl<T extends Element>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`page is missing ${selector}`);
  return el;
}

const canvas = requireEl<HTMLCanvasElement>('#screen');
const hud = requireEl<HTMLElement>('#hud');
const stage = requireEl<HTMLElement>('#stage');

function require2d(target: HTMLCanvasElement): CanvasRenderingContext2D {
  const c = target.getContext('2d');
  if (!c) throw new Error('could not get a 2D context for the screen');
  c.imageSmoothingEnabled = false;
  return c;
}

const ctx = require2d(canvas);

const frame = ctx.createImageData(SCREEN, SCREEN);
/** RGBA view of the frame, written as whole 32-bit pixels. */
const framePixels = new Uint32Array(frame.data.buffer);

/** Palette as little-endian 0xAABBGGRR, ready to drop into framePixels. */
const palette32 = new Uint32Array(
  PICO8_PALETTE.map(
    (c) => (0xff << 24) | ((c & 0xff) << 16) | (((c >> 8) & 0xff) << 8) | ((c >> 16) & 0xff),
  ),
);

let view: View = 'room';
let room = 0;

function clear(colour = 0): void {
  framePixels.fill(palette32[colour]);
}

/** Draws sprite `n` from the sheet at screen (sx, sy); index 0 is transparent. */
function drawSprite(assets: CartAssets, n: number, sx: number, sy: number): void {
  const srcX = (n % 16) * 8;
  const srcY = Math.floor(n / 16) * 8;
  for (let y = 0; y < 8; y++) {
    const dy = sy + y;
    if (dy < 0 || dy >= SCREEN) continue;
    for (let x = 0; x < 8; x++) {
      const dx = sx + x;
      if (dx < 0 || dx >= SCREEN) continue;
      const index = assets.sprites[(srcY + y) * SHEET_W + srcX + x];
      if (index === 0) continue; // PICO-8's default palt(0, true)
      framePixels[dy * SCREEN + dx] = palette32[index];
    }
  }
}

/** Draws one 16x16-tile room, the way the cart's draw loop walks the map. */
function drawRoom(assets: CartAssets, index: number): void {
  const roomX = index % ROOMS_X;
  const roomY = Math.floor(index / ROOMS_X);
  for (let ty = 0; ty < ROOM_TILES; ty++) {
    for (let tx = 0; tx < ROOM_TILES; tx++) {
      const mx = roomX * ROOM_TILES + tx;
      const my = roomY * ROOM_TILES + ty;
      const tile = assets.tiles[my * assets.mapWidth + mx];
      if (tile === 0) continue; // tile 0 is empty, map() skips it
      drawSprite(assets, tile, tx * 8, ty * 8);
    }
  }
}

/** Draws the whole 128x128 spritesheet, filling the screen exactly. */
function drawSheet(assets: CartAssets): void {
  for (let i = 0; i < framePixels.length; i++) {
    framePixels[i] = palette32[assets.sprites[i]];
  }
}

function render(assets: CartAssets): void {
  clear(0);
  if (view === 'sheet') drawSheet(assets);
  else drawRoom(assets, room);
  ctx.putImageData(frame, 0, 0);

  const label =
    view === 'sheet'
      ? 'spritesheet (128x128)'
      : `room ${room}  (load_room(${room % ROOMS_X}, ${Math.floor(room / ROOMS_X)}))`;
  hud.innerHTML =
    `<b>${label}</b>\n` + 'left/right or click: change room   ·   S: spritesheet / room';
}

/** Scales the canvas by the largest whole number that still fits the stage. */
function resize(): void {
  const pad = 16;
  const scale = Math.max(
    1,
    Math.floor(Math.min((stage.clientWidth - pad) / SCREEN, (stage.clientHeight - pad) / SCREEN)),
  );
  canvas.style.width = `${SCREEN * scale}px`;
  canvas.style.height = `${SCREEN * scale}px`;
}

async function boot(): Promise<void> {
  const assets = await loadCartAssets();

  const step = (delta: number): void => {
    room = (room + delta + ROOMS_X * ROOMS_Y) % (ROOMS_X * ROOMS_Y);
    view = 'room';
    render(assets);
  };

  window.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'ArrowLeft') step(-1);
    else if (e.key.toLowerCase() === 's') {
      view = view === 'sheet' ? 'room' : 'sheet';
      render(assets);
    } else return;
    e.preventDefault();
  });
  canvas.addEventListener('click', () => step(1));

  const onResize = (): void => {
    resize();
    render(assets);
  };
  window.addEventListener('resize', onResize);
  onResize();
}

boot().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  hud.innerHTML = `<b>failed to start</b>\n${message}`;
  console.error(err);
});
