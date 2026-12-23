/**
 * What each control does, filmed in the game itself: a second or so of
 * scripted input on a stretch of flat ground, cropped around the climber.
 * Our own code (MIT).
 */

import { groundTile } from '../editor/autotile.ts';
import { Gfx, SCREEN_W, type GfxAssets } from '../engine/gfx.ts';
import { PICO8_PALETTE_ABGR } from '../engine/palette.ts';
import { COURSE_FORMAT, type Course, type Level } from '../game/course.ts';
import { CART_TYPES } from '../game/objects/index.ts';
import type { Player } from '../game/objects/player.ts';
import { World } from '../game/world.ts';
import { actionButton, type KeyAction } from './keys.ts';
import { BitsInput } from './routes.ts';

export const MOVE_W = 56;
export const MOVE_H = 24;

export interface MovePreview {
  /** One per tick of the game, to play as a loop. */
  readonly frames: readonly Uint32Array[];
  /** The frame to show while it is not playing. */
  readonly still: number;
}

const SIZE = 16;
/** The ground's top row, and where a climber on it stands. */
const GROUND_ROW = 12;
const STAND_Y = GROUND_ROW * 8 - 8;
/** The crop's left edge, and its top while the climber is near the ground. */
const CROP_X = 36;
const CROP_Y = GROUND_ROW * 8 + 2 - MOVE_H;
/** Room kept over the climber's head: the crop follows them up. */
const HEADROOM = 5;

interface Script {
  /** Where the climber starts, clear of the name in the top left corner. */
  readonly x: number;
  readonly y?: number;
  /** What is held, and for how many ticks, one after another. */
  readonly holds: readonly (readonly [ticks: number, ...held: KeyAction[]])[];
  readonly still: number;
}

const SCRIPTS: Readonly<Record<KeyAction, Script>> = {
  left: { x: 76, holds: [[5], [24, 'left'], [12]], still: 18 },
  right: { x: 44, holds: [[5], [24, 'right'], [12]], still: 18 },
  jump: { x: 46, holds: [[5], [16, 'right', 'jump'], [18]], still: 14 },
  dash: { x: 42, y: 83, holds: [[1], [3, 'right', 'dash'], [29]], still: 10 },
  up: { x: 75, holds: [[8, 'up'], [3, 'up', 'dash'], [12, 'up'], [16]], still: 17 },
  down: {
    x: 75,
    y: 48,
    holds: [
      [4, 'down'],
      [3, 'down', 'dash'],
      [22, 'down'],
    ],
    still: 12,
  },
};

/** Ticks for the climber to have spawned and the room's banner to have gone. */
const SPAWN_TICKS = 60;

function flatCourse(): Course {
  const tiles = new Uint8Array(SIZE * SIZE);
  for (let y = GROUND_ROW; y < SIZE; y++) {
    tiles.fill(groundTile(y > GROUND_ROW, true, true, true), y * SIZE, (y + 1) * SIZE);
  }
  tiles[(GROUND_ROW - 1) * SIZE + 7] = 1; // the climber
  const level: Level = { tiles, width: SIZE, height: SIZE };
  return {
    formatVersion: COURSE_FORMAT,
    id: 'key-previews',
    title: '',
    levels: [level, level],
    summitLevel: 1,
  };
}

export function filmMove(assets: GfxAssets, action: KeyAction): MovePreview {
  const { x, y = STAND_Y, holds, still } = SCRIPTS[action];
  const world = new World(
    { course: flatCourse(), flags: assets.flags },
    { ...CART_TYPES, seed: 1 },
  );
  // The clouds' bands would hide the climber's hair at this size.
  world.clouds = [];
  world.loadLevel(0);
  const input = new BitsInput();
  for (let i = 0; i < SPAWN_TICKS; i++) world.update(input);
  const player = world.objects.find((o) => o.isPlayer) as Player | undefined;
  if (!player) throw new Error('the preview room has no climber');
  player.x = x;
  player.y = y;
  for (const node of player.hair) Object.assign(node, { x: x + 2, y: y + 3 });

  const frames: Uint32Array[] = [];
  const gfx = new Gfx(assets);
  for (const [ticks, ...held] of holds) {
    input.bits = held.reduce((bits, a) => bits | (1 << actionButton(a)), 0);
    for (let i = 0; i < ticks; i++) {
      world.update(input);
      world.shakeX = 0;
      world.shakeY = 0;
      world.draw(gfx);
      frames.push(crop(gfx.screen, Math.min(CROP_Y, Math.floor(player.y) - HEADROOM)));
    }
  }
  return { frames, still };
}

function crop(screen: Uint8Array, top: number): Uint32Array {
  const out = new Uint32Array(MOVE_W * MOVE_H);
  for (let y = 0; y < MOVE_H; y++) {
    for (let x = 0; x < MOVE_W; x++) {
      out[y * MOVE_W + x] = PICO8_PALETTE_ABGR[screen[(top + y) * SCREEN_W + CROP_X + x]];
    }
  }
  return out;
}
