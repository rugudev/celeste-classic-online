/**
 * A course's first room as a small picture, for its cartridge in the course
 * picker. Our own code (MIT).
 *
 * Drawn the way the editor shows a room: the tiles as placed, its hint, and
 * no climber. No world runs for it, so it costs one draw and cannot change
 * any game state.
 */

import { Gfx } from '../engine/gfx.ts';
import type { Level } from '../game/course.ts';
import { drawHint } from '../game/text.ts';
import type { GameData } from '../game/types.ts';

/** A room as placed: its tiles and its hint. */
export function drawRoomPicture(g: Gfx, level: Level): void {
  g.pal();
  g.camera(0, 0);
  g.rectfill(0, 0, 127, 127, 0);
  g.map(level, 0, 0, 0, 0, level.width, level.height);
  if (level.hint) drawHint(g, level.hint);
}

/** Every course's picture, made once: they never change while the page is open. */
const pictures = new WeakMap<GameData, string>();

/** A data URL of the course's first room, or '' where a canvas is not available. */
export function coursePicture(game: GameData, sprites: Uint8Array): string {
  const known = pictures.get(game);
  if (known !== undefined) return known;
  const gfx = new Gfx({ sprites, flags: game.flags });
  drawRoomPicture(gfx, game.course.levels[0]);
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  gfx.present(ctx);
  const url = canvas.toDataURL();
  pictures.set(game, url);
  return url;
}
