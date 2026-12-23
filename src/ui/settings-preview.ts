/**
 * Tiny pixel-art preview frames for the "other players" settings popovers.
 *
 * Rendered straight from the already-loaded cart assets using `World`, `Gfx`,
 * and `drawGhost`, so no static preview PNGs have to be shipped or kept in
 * sync with the game. Each preview is built lazily on first hover/open and
 * cached in memory.
 */

import { Gfx, SCREEN_H, SCREEN_W, type GfxAssets } from '../engine/gfx.ts';
import { PICO8_PALETTE_ABGR } from '../engine/palette.ts';
import { CART_TYPES, FallFloor, Fruit } from '../game/objects/index.ts';
import { NO_INPUT, type GameData } from '../game/types.ts';
import { World } from '../game/world.ts';
import {
  createGhost,
  drawGhost,
  drawHints,
  resetGhostHair,
  updateGhostDash,
  updateGhostHair,
  type Ghost,
} from '../ghosts/render.ts';
import { filmMove, type MovePreview } from './key-previews.ts';
import type { KeyAction } from './keys.ts';

export type SettingPreviewKey = 'players' | 'names' | 'dashes' | 'hints';

export const PREVIEW_W = 56;
export const PREVIEW_H = 40;

export interface SettingPreviewSpec {
  readonly title: string;
  readonly description: string;
  readonly onLabel: string;
  readonly offLabel: string;
  /** Frames shown on the "on" (left) side; >1 plays as a loop. */
  readonly onFrames: readonly Uint32Array[];
  /** Frames shown on the "off" (right) side; >1 plays as a loop. */
  readonly offFrames: readonly Uint32Array[];
}

const DASH_STEP_COUNT = 6;

/** Room 0 crop showing sky, dark rock, snowy platform, and flowers. */
const ROOM0_CROP_X = 16;
const ROOM0_CROP_Y = 64;

/** Converts a cropped region of `Gfx.screen` into little-endian ABGR pixels. */
function cropToAbgr(screen: Uint8Array, cx: number, cy: number): Uint32Array {
  const out = new Uint32Array(PREVIEW_W * PREVIEW_H);
  for (let y = 0; y < PREVIEW_H; y++) {
    const srcRow = (cy + y) * SCREEN_W + cx;
    const dstRow = y * PREVIEW_W;
    for (let x = 0; x < PREVIEW_W; x++) {
      out[dstRow + x] = PICO8_PALETTE_ABGR[screen[srcRow + x]] ?? 0xff000000;
    }
  }
  return out;
}

function makeWorld(game: GameData, roomIndex: number, ticks: number): World {
  const world = new World(game, CART_TYPES);
  world.loadLevel(roomIndex);
  for (let i = 0; i < ticks; i++) world.update(NO_INPUT);
  return world;
}

/** Your own red-haired Madeline standing on the left stone ledge in room 0. */
function makeSelfClimber(): Ghost {
  const self = createGhost('self', '', 8);
  self.state = {
    room: 0,
    x: 26,
    y: 88,
    spr: 1,
    flipX: false,
    dashing: false,
    djump: 1,
    dead: false,
  };
  resetGhostHair(self);
  for (let i = 0; i < 8; i++) updateGhostHair(self);
  return self;
}

/** Two sample friends climbing nearby in room 0. */
function makeFriendGhosts(): Ghost[] {
  const alex = createGhost('alex', 'alex', 10);
  alex.state = {
    room: 0,
    x: 34,
    y: 74,
    spr: 3,
    flipX: false,
    dashing: false,
    djump: 1,
    dead: false,
  };
  resetGhostHair(alex);
  for (let i = 0; i < 6; i++) {
    alex.state.x += 0.5;
    updateGhostHair(alex);
  }

  const sam = createGhost('sam', 'sam', 9);
  sam.state = {
    room: 0,
    x: 56,
    y: 86,
    spr: 2,
    flipX: true,
    dashing: false,
    djump: 1,
    dead: false,
  };
  resetGhostHair(sam);
  for (let i = 0; i < 6; i++) {
    sam.state.x -= 0.5;
    updateGhostHair(sam);
  }

  return [alex, sam];
}

function findHintRoom(game: GameData): number {
  for (let r = 0; r < game.course.summitLevel; r++) {
    const w = new World(game, CART_TYPES);
    w.loadLevel(r);
    const hasFloor = w.objects.some((o) => o instanceof FallFloor);
    const hasFruit = w.objects.some((o) => o instanceof Fruit);
    if (hasFloor && hasFruit) return r;
  }
  return 2;
}

/**
 * Lazily renders and caches visual preview frames for each "other players"
 * setting, using the cart's own assets and drawing code.
 */
export class SettingsPreviewBank {
  private readonly cache = new Map<SettingPreviewKey, SettingPreviewSpec>();
  private readonly moves = new Map<KeyAction, MovePreview>();
  private room0: World | null = null;

  /** `game` is the classic course: the previews show its rooms. */
  constructor(
    private readonly assets: GfxAssets,
    private readonly game: GameData,
  ) {}

  get(key: SettingPreviewKey): SettingPreviewSpec {
    const cached = this.cache.get(key);
    if (cached) return cached;
    const built = this.build(key);
    this.cache.set(key, built);
    return built;
  }

  /** What a control does, to play over its keys in the settings. */
  move(action: KeyAction): MovePreview {
    const cached = this.moves.get(action);
    if (cached) return cached;
    const filmed = filmMove(this.assets, action);
    this.moves.set(action, filmed);
    return filmed;
  }

  private getRoom0(): World {
    if (!this.room0) this.room0 = makeWorld(this.game, 0, 45);
    return this.room0;
  }

  private build(key: SettingPreviewKey): SettingPreviewSpec {
    switch (key) {
      case 'players':
        return this.buildPlayers();
      case 'names':
        return this.buildNames();
      case 'dashes':
        return this.buildDashes();
      case 'hints':
        return this.buildHints();
    }
  }

  private buildPlayers(): SettingPreviewSpec {
    const room = this.getRoom0();
    const render = (showOthers: boolean): Uint32Array => {
      const g = new Gfx(this.assets);
      room.draw(g);
      if (showOthers) {
        for (const ghost of makeFriendGhosts()) {
          drawGhost(g, ghost, { showName: false, dashEffects: false });
        }
      }
      // Your own red-haired Madeline stays visible either way.
      drawGhost(g, makeSelfClimber(), { showName: false, dashEffects: false });
      return cropToAbgr(g.screen, ROOM0_CROP_X, ROOM0_CROP_Y);
    };

    return {
      title: 'Other Players',
      description:
        'Shows friends climbing in your room. Hiding them keeps your own Madeline visible while clearing the screen.',
      onLabel: 'show',
      offLabel: 'hide',
      onFrames: [render(true)],
      offFrames: [render(false)],
    };
  }

  private buildNames(): SettingPreviewSpec {
    const room = this.getRoom0();
    const render = (showName: boolean): Uint32Array => {
      const g = new Gfx(this.assets);
      room.draw(g);
      for (const ghost of makeFriendGhosts()) {
        drawGhost(g, ghost, { showName, dashEffects: false });
      }
      return cropToAbgr(g.screen, ROOM0_CROP_X, ROOM0_CROP_Y);
    };

    return {
      title: 'Name Tags',
      description: 'Floats each friend’s name above their head in their colour.',
      onLabel: 'show',
      offLabel: 'hide',
      onFrames: [render(true)],
      offFrames: [render(false)],
    };
  }

  private buildDashes(): SettingPreviewSpec {
    const room = this.getRoom0();
    const renderStep = (dashEffects: boolean, step: number): Uint32Array => {
      const g = new Gfx(this.assets);
      room.draw(g);
      const ghost = createGhost('dash', 'alex', 10);
      ghost.state = {
        room: 0,
        x: 28,
        y: 82,
        spr: 3,
        flipX: false,
        dashing: false,
        djump: 1,
        dead: false,
      };
      resetGhostHair(ghost);
      updateGhostDash(ghost);

      // Start an up-right dash.
      ghost.state.dashing = true;
      ghost.state.djump = 0;
      updateGhostDash(ghost);
      updateGhostHair(ghost);

      for (let t = 1; t <= step; t++) {
        ghost.state.x += 4.2;
        ghost.state.y -= 2.2;
        ghost.state.dashing = t <= 3;
        updateGhostDash(ghost);
        updateGhostHair(ghost);
      }

      drawGhost(g, ghost, { showName: false, dashEffects });
      return cropToAbgr(g.screen, ROOM0_CROP_X, ROOM0_CROP_Y);
    };

    const onFrames: Uint32Array[] = [];
    const offFrames: Uint32Array[] = [];
    for (let step = 0; step < DASH_STEP_COUNT; step++) {
      onFrames.push(renderStep(true, step));
      offFrames.push(renderStep(false, step));
    }

    return {
      title: 'Dash Effects',
      description:
        'Shows when friends dash: a white hair flash, smoke puffs, and a brief shockwave arc.',
      onLabel: 'on',
      offLabel: 'off',
      onFrames,
      offFrames,
    };
  }

  private buildHints(): SettingPreviewSpec {
    const hintRoom = findHintRoom(this.game);
    const world = makeWorld(this.game, hintRoom, 75);
    const fallFloor = world.objects.find((o) => o instanceof FallFloor);
    const fruit = world.objects.find((o) => o instanceof Fruit);
    if (fallFloor) {
      fallFloor.state = 2;
      fallFloor.delay = 60;
      fallFloor.solids = false;
    }
    if (fruit) fruit.destroyed = true;

    const anchorX = fallFloor ? fallFloor.x : 48;
    const anchorY = fallFloor ? fallFloor.y : 64;
    const cx = Math.max(0, Math.min(SCREEN_W - PREVIEW_W, Math.floor(anchorX - PREVIEW_W / 2 + 4)));
    const cy = Math.max(0, Math.min(SCREEN_H - PREVIEW_H, Math.floor(anchorY - PREVIEW_H / 2)));

    const render = (showHints: boolean): Uint32Array => {
      const g = new Gfx(this.assets);
      world.draw(g);
      if (showHints) {
        const hidden = world.hiddenAt(0, 0, SCREEN_W, SCREEN_H);
        const hasFruitInCrop = hidden.some(
          (t) =>
            t.outline === null &&
            t.x >= cx + 4 &&
            t.x <= cx + PREVIEW_W - 12 &&
            t.y >= cy + 4 &&
            t.y <= cy + PREVIEW_H - 12,
        );
        if (!hasFruitInCrop) {
          hidden.push({
            x: anchorX + 16,
            y: anchorY - 4,
            w: 8,
            h: 8,
            spr: Fruit.tile,
            sw: 1,
            sh: 1,
            outline: null,
          });
        }
        drawHints(g, hidden, 0);
      }
      const peer = createGhost('peer', 'alex', 10);
      peer.state = {
        room: hintRoom,
        x: anchorX,
        y: anchorY - 8,
        spr: 1,
        flipX: false,
        dashing: false,
        djump: 1,
        dead: false,
      };
      resetGhostHair(peer);
      updateGhostHair(peer);
      drawGhost(g, peer, { showName: false, dashEffects: false });
      return cropToAbgr(g.screen, cx, cy);
    };

    return {
      title: 'Room Hints',
      description:
        'Marks crumbled floors, opened fake walls, and berries you already took — so friends don’t look like they are standing on air.',
      onLabel: 'show',
      offLabel: 'hide',
      onFrames: [render(true)],
      offFrames: [render(false)],
    };
  }
}

/** Paints an ABGR frame, `PREVIEW_W` x `PREVIEW_H` by default, onto a canvas at 1:1 native pixels. */
export function blitPreviewFrame(
  canvas: HTMLCanvasElement,
  pixels: Uint32Array,
  width = PREVIEW_W,
  height = PREVIEW_H,
): void {
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const imageData = ctx.createImageData(width, height);
  new Uint32Array(imageData.data.buffer).set(pixels);
  ctx.putImageData(imageData, 0, 0);
}
