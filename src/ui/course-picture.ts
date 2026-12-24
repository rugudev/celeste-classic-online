/**
 * A course's first room as a small picture, for its cartridge in the course
 * picker. Our own code (MIT).
 *
 * Drawn the way the editor shows a room: the tiles as placed, its hint, and
 * no climber. No world runs for it, so it costs one draw and cannot change
 * any game state.
 */

import { Gfx, SCREEN_W, type TileSource } from '../engine/gfx.ts';
import { flr } from '../engine/p8math.ts';
import type { Level } from '../game/course.ts';
import { OWN_TYPES, PlayerSpawn } from '../game/objects/index.ts';
import { TILE_PLATFORM_LEFT, TILE_PLATFORM_RIGHT } from '../game/constants.ts';
import { drawLine, drawOwn, drawPieces } from '../game/own/rail.ts';
import { drawHint } from '../game/text.ts';
import type { GameData } from '../game/types.ts';

const OWN_TILES: ReadonlySet<number> = new Set(OWN_TYPES.map((type) => type.tile));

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

/** Draws one of our own objects as placed, over what the sheet holds under its number. */
export function drawOwnTile(g: Gfx, tile: number, x: number, y: number): void {
  if (!OWN_TILES.has(tile)) return;
  g.rectfill(x, y, x + 7, y + 7, 0);
  drawOwn(g, tile, x, y);
}

export function isCloud(tile: number): boolean {
  return tile === TILE_PLATFORM_LEFT || tile === TILE_PLATFORM_RIGHT;
}

/** A cloud placed at `x`,`y`: two tiles wide with its cell in the middle, where `Platform` starts it. */
export function drawCloud(g: Gfx, x: number, y: number): void {
  g.spr(TILE_PLATFORM_LEFT, x - 4, y - 1);
  g.spr(TILE_PLATFORM_RIGHT, x + 4, y - 1);
}

/** A room as placed: its tiles and its hint, seen from `view` or else from its spawn. */
export function drawRoomPicture(g: Gfx, level: Level, view = spawnView(level)): void {
  g.pal();
  g.camera(0, 0);
  g.rectfill(0, 0, 127, 127, 0);
  g.camera(view.x, view.y);
  for (const rail of level.rails ?? []) drawLine(g, rail);
  // Clouds go behind the terrain, as in the game, and are wider than their tile.
  level.tiles.forEach((tile, i) => {
    if (isCloud(tile)) drawCloud(g, (i % level.width) * 8, flr(i / level.width) * 8);
  });
  const { width, height } = level;
  const tiles = level.tiles.map((tile) => (isCloud(tile) ? 0 : tile));
  g.map({ tiles, width, height }, 0, 0, 0, 0, width, height);
  level.tiles.forEach((tile, i) =>
    drawOwnTile(g, tile, (i % level.width) * 8, flr(i / level.width) * 8),
  );
  drawPieces(g, level);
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
