/**
 * What each control does, filmed in the game itself: a second or so of
 * scripted input on flat ground, made to play as an endless loop. Only the
 * climber and their smoke are drawn, to stand on the keys in the settings.
 * Our own code (MIT).
 */

import { Gfx, SCREEN_W, type GfxAssets } from '../engine/gfx.ts';
import { PICO8_PALETTE_ABGR } from '../engine/palette.ts';
import { COURSE_FORMAT, type Course, type Level } from '../game/course.ts';
import { CART_TYPES } from '../game/objects/index.ts';
import type { Player } from '../game/objects/player.ts';
import { World } from '../game/world.ts';
import { actionButton, type KeyAction } from './keys.ts';
import { BitsInput } from './routes.ts';

export interface MovePreview {
  /** One per tick of the game. They end as they began, bar a pixel or so. */
  readonly frames: readonly Uint32Array[];
  readonly width: number;
  readonly height: number;
  /** The frame that shows the move best, for when nothing should move. */
  readonly still: number;
}

type Hold = readonly [ticks: number, ...held: KeyAction[]];

interface Script {
  readonly width: number;
  readonly height: number;
  /** Where the climber starts. */
  readonly x: number;
  /** The film's left edge, or null to keep the climber in the middle. */
  readonly left: number | null;
  /** What is held before filming starts; the loop itself unless given. */
  readonly before?: readonly Hold[];
  /** What is held in the loop, one after another. */
  readonly holds: readonly Hold[];
  readonly still: number;
}

/** How far the dash's film goes, in the game's pixels: its two keys stand this far apart. */
export const DASH_REACH = 38;

/** The walk's sprites come round every 16 ticks. */
const WALK = 16;

const SCRIPTS: Readonly<Record<KeyAction, Script>> = {
  left: {
    width: 24,
    height: 14,
    x: 104,
    left: null,
    before: [[WALK * 2, 'left']],
    holds: [[WALK, 'left']],
    still: 4,
  },
  right: {
    width: 24,
    height: 14,
    x: 16,
    left: null,
    before: [[WALK * 2, 'right']],
    holds: [[WALK, 'right']],
    still: 4,
  },
  up: { width: 16, height: 14, x: 60, left: null, holds: [[14], [40, 'up']], still: 30 },
  down: { width: 16, height: 14, x: 60, left: null, holds: [[14], [40, 'down']], still: 30 },
  jump: { width: 20, height: 34, x: 60, left: null, holds: [[6], [14, 'jump'], [22]], still: 14 },
  // Along the ground to the other key, and back.
  dash: {
    width: 64,
    height: 16,
    x: 50,
    left: 42,
    holds: [[8], [3, 'right', 'dash'], [27], [3, 'left', 'dash'], [19]],
    still: 18,
  },
};

const SIZE = 16;
/** The ground's top row. */
const GROUND_ROW = 12;
/** Any solid tile will do: it is not drawn. */
const SOLID = 32;
/** Ticks for the climber to have spawned and their smoke to have gone. */
const SPAWN_TICKS = 70;

function flatCourse(): Course {
  const tiles = new Uint8Array(SIZE * SIZE).fill(SOLID, GROUND_ROW * SIZE);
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
  const { width, height, x, left, holds, before = holds, still } = SCRIPTS[action];
  const world = new World(
    { course: flatCourse(), flags: assets.flags },
    { ...CART_TYPES, seed: 1 },
  );
  world.loadLevel(0);
  const input = new BitsInput();
  for (let i = 0; i < SPAWN_TICKS; i++) world.update(input);
  const player = world.objects.find((o) => o.isPlayer) as Player | undefined;
  if (!player) throw new Error('the preview room has no climber');
  player.x = x;
  for (const node of player.hair) Object.assign(node, { x: x + 2, y: player.y + 3 });

  const run = (script: readonly Hold[], onTick?: () => void): void => {
    for (const [ticks, ...held] of script) {
      input.bits = held.reduce((bits, a) => bits | (1 << actionButton(a)), 0);
      for (let i = 0; i < ticks; i++) {
        world.update(input);
        onTick?.();
      }
    }
  };

  // Once through unfilmed, so that the loop starts as it will end.
  run(before);
  const frames: Uint32Array[] = [];
  const gfx = new Gfx(assets);
  const top = GROUND_ROW * 8 - height;
  run(holds, () => {
    gfx.cls(0);
    for (const obj of world.objects) obj.draw(gfx);
    const cropX = left ?? Math.floor(player.x) + 4 - width / 2;
    frames.push(crop(gfx.screen, cropX, top, width, height));
  });
  return { frames, width, height, still };
}

/** Part of the screen, with black see-through. */
function crop(screen: Uint8Array, cx: number, cy: number, w: number, h: number): Uint32Array {
  const out = new Uint32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const colour = screen[(cy + y) * SCREEN_W + cx + x];
      if (colour) out[y * w + x] = PICO8_PALETTE_ABGR[colour];
    }
  }
  return out;
}
