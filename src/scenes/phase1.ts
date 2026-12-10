/**
 * Phase 1 test scene: drawing only.
 *
 * This is deliberately free of DOM, input and timing so that it can be
 * rendered headlessly in a check script as well as in the browser, and so
 * that it cannot accidentally mutate simulation state - `drawScene` takes a
 * readonly snapshot and only calls into `Gfx`.
 */

import { Gfx, SCREEN_W } from '../engine/gfx.ts';
import { flr, sin, cos } from '../engine/p8math.ts';

export const PAGES = ['map', 'sprites', 'hair', 'text', 'input', 'shapes'] as const;
export type Page = (typeof PAGES)[number];

export interface HairBlob {
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

export interface ButtonView {
  readonly name: string;
  readonly down: boolean;
  readonly heldFrames: number;
  readonly pressed: boolean;
}

export interface SceneState {
  readonly page: Page;
  readonly frames: number;
  /** Camera offset for screen shake, already randomised by the caller. */
  readonly shakeX: number;
  readonly shakeY: number;
  readonly hair: readonly HairBlob[];
  readonly heroX: number;
  readonly heroY: number;
  readonly heroFlip: boolean;
  readonly djump: number;
  readonly buttons: readonly ButtonView[];
  readonly bits: number;
  readonly log: readonly string[];
}

function drawHeader(gfx: Gfx, title: string, frames: number): void {
  gfx.rectfill(0, 0, 127, 6, 1);
  gfx.print(title, 1, 1, 7);
  const count = `${frames}`;
  gfx.print(count, SCREEN_W - 4 * count.length - 1, 1, 13);
}

function drawSpritesPage(gfx: Gfx): void {
  const row = (y: number, n: number, label: string): void => {
    gfx.print(label, 1, y + 2, 5);
    gfx.spr(n, 40, y, 1, 1, false, false);
    gfx.spr(n, 56, y, 1, 1, true, false);
    gfx.spr(n, 72, y, 1, 1, false, true);
    gfx.spr(n, 88, y, 1, 1, true, true);
  };
  gfx.print('none fx   fy   fxy', 40, 12, 13);
  row(20, 1, 'player');
  row(32, 11, 'spring');
  row(44, 22, 'balloon');
  row(56, 26, 'fruit');

  gfx.print('2x2', 1, 74, 5);
  gfx.spr(96, 40, 70, 2, 2);
  gfx.spr(96, 60, 70, 2, 2, true, false);

  gfx.print('palt(0) on / off', 1, 92, 5);
  gfx.rectfill(40, 98, 104, 110, 3);
  gfx.spr(1, 44, 100);
  gfx.palt(0, false);
  gfx.spr(1, 60, 100);
  gfx.palt();
}

function drawHairPage(gfx: Gfx, s: SceneState): void {
  // port of: set_hair_color - colour 8 carries the hair both in the sprite
  // and in the trailing blobs, so one swap recolours them together.
  gfx.pal(8, s.djump === 1 ? 8 : s.djump === 2 ? 7 + flr((s.frames / 3) % 2) * 4 : 12);
  for (const h of s.hair) gfx.circfill(h.x, h.y, h.size, 8);
  gfx.spr(1, s.heroX, s.heroY, 1, 1, s.heroFlip, false);
  gfx.pal();

  gfx.print('arrows move', 1, 100, 5);
  gfx.print(`jump: djump=${s.djump}`, 1, 106, 5);
  gfx.print('dash: shake', 1, 112, 5);
  gfx.print(s.djump === 1 ? 'red' : s.djump === 2 ? 'flash' : 'blue', 1, 118, 7);
}

function drawTextPage(gfx: Gfx): void {
  const lines = [
    'abcdefghijklm',
    'nopqrstuvwxyz',
    'ABCDEFGHIJKLM',
    '0123456789',
    '.,:;!?-+*=/',
    '<>()[]#%_~@&',
    '',
    'deaths:12  x3',
    '1000 m  x+c',
  ];
  lines.forEach((line, i) => gfx.print(line, 2, 12 + i * 7, 6));
  for (let c = 0; c < 16; c++) gfx.print('8', 2 + c * 5, 86, c);
  gfx.print('wrapped\nby newline', 2, 96, 11);
  gfx.print('4px advance ->', 2, 114, 5);
}

function drawInputPage(gfx: Gfx, s: SceneState): void {
  s.buttons.forEach((b, i) => {
    const y = 12 + i * 7;
    gfx.print(b.name, 2, y, b.down ? 7 : 5);
    gfx.print(b.down ? 'down' : 'up', 30, y, b.down ? 11 : 5);
    gfx.print(`${b.heldFrames}`, 56, y, 13);
    if (b.pressed) gfx.rectfill(76, y, 82, y + 4, 8);
  });
  gfx.print(`bits ${s.bits.toString(2).padStart(6, '0')}`, 2, 56, 12);
  gfx.print('btnp log:', 2, 66, 6);
  s.log.forEach((line, i) => gfx.print(line, 2, 74 + i * 6, 13));
}

function drawShapesPage(gfx: Gfx, frames: number): void {
  gfx.print('circfill r=0..5', 2, 10, 5);
  let cx = 10;
  for (let r = 0; r <= 5; r++) {
    gfx.circfill(cx, 26, r, 8 + (r % 8));
    gfx.print(`${r}`, cx - 1, 36, 5);
    cx += r * 2 + 6;
  }
  gfx.print('circ rect rectfill line', 2, 44, 5);
  gfx.circ(16, 62, 8, 11);
  gfx.rect(32, 54, 50, 70, 12);
  gfx.rectfill(56, 54, 74, 70, 14);
  gfx.line(82, 70, 118, 54, 10);

  gfx.print('clipped at edges', 2, 78, 5);
  gfx.circfill(0, 92, 6, 9);
  gfx.circfill(127, 92, 6, 9);
  gfx.rectfill(-6, 104, 6, 112, 3);

  // A rotating hand, to show sin/cos take turns and sin points down.
  const a = (frames / 60) % 1;
  gfx.line(100, 108, 100 + cos(a) * 16, 108 + sin(a) * 16, 7);
  gfx.print('sin/cos turns', 2, 120, 5);
}

/** Draws one frame of the scene. Never mutates `s`. */
export function drawScene(gfx: Gfx, s: SceneState): void {
  gfx.cls(0);
  gfx.camera(s.shakeX, s.shakeY);

  switch (s.page) {
    case 'map':
      gfx.map(0, 0, 0, 0, 16, 16, 0);
      drawHeader(gfx, 'map room 0', s.frames);
      gfx.print('dash shakes camera', 1, 120, 5);
      break;
    case 'sprites':
      drawHeader(gfx, 'spr + flip', s.frames);
      drawSpritesPage(gfx);
      break;
    case 'hair':
      drawHeader(gfx, 'pal + circfill', s.frames);
      drawHairPage(gfx, s);
      break;
    case 'text':
      drawHeader(gfx, 'print 3x5', s.frames);
      drawTextPage(gfx);
      break;
    case 'input':
      drawHeader(gfx, 'btn / btnp', s.frames);
      drawInputPage(gfx, s);
      break;
    case 'shapes':
      drawHeader(gfx, 'primitives', s.frames);
      drawShapesPage(gfx, s.frames);
      break;
  }

  gfx.camera();
}
