/**
 * A course's first room as a small picture, for its cartridge in the course
 * picker. Our own code (MIT).
 *
 * Drawn the way the editor shows a room: the tiles as placed, its hint, and
 * no climber. No world runs for it, so it costs one draw and cannot change
 * any game state.
 */

import { Gfx, SCREEN_W, type TileSource } from '../engine/gfx.ts';
import type { Level } from '../game/course.ts';
import { PlayerSpawn } from '../game/objects/index.ts';
import { drawHint } from '../game/text.ts';
import type { GameData } from '../game/types.ts';

/** Where a view of `level` centred on a spot has its top left, held to the room's edges. */
export function clampView(level: TileSource, x: number, y: number): { x: number; y: number } {
  const fit = (v: number, tiles: number): number =>
    Math.round(Math.max(0, Math.min(tiles * 8 - SCREEN_W, v - SCREEN_W / 2)));
  return { x: fit(x, level.width), y: fit(y, level.height) };
}

/** The part of a room you start in: the screen around its spawn. */
export function spawnView(level: TileSource): { x: number; y: number } {
  const at = level.tiles.indexOf(PlayerSpawn.tile);
  if (at < 0) return clampView(level, 0, level.height * 8);
  return clampView(level, (at % level.width) * 8 + 4, Math.floor(at / level.width) * 8 + 4);
}

/** A room as placed: its tiles and its hint, seen from `view` or else from its spawn. */
export function drawRoomPicture(g: Gfx, level: Level, view = spawnView(level)): void {
  g.pal();
  g.camera(0, 0);
  g.rectfill(0, 0, 127, 127, 0);
  g.camera(view.x, view.y);
  g.map(level, 0, 0, 0, 0, level.width, level.height);
  g.camera(0, 0);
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
