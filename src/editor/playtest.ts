/**
 * Running the draft in a real `World`: playing it, recording a clear of one
 * room, and watching the clears it has. Our own code (MIT).
 */

import type { Pico8Audio } from '../engine/audio.ts';
import type { Input } from '../engine/input.ts';
import { TICK_HZ, startLoop } from '../engine/loop.ts';
import { CART_TYPES } from '../game/objects/index.ts';
import type { GameData } from '../game/types.ts';
import { World } from '../game/world.ts';
import { BitsInput, roomWorld, startingDjump, type EncodedRoute } from '../ui/routes.ts';
import { ClearRecorder } from './clears.ts';

/**
 * `play` goes from the room shown and keeps nothing; `record` is the room
 * shown alone, keeping its clear once you get out; `watch` plays its recorded
 * clears back.
 */
export type RunMode = 'play' | 'record' | 'watch';

export interface Run {
  readonly mode: RunMode;
  /** The level it is on now. */
  level(): number;
  /** Watching: goes to another clear, `by` places on. */
  step?(by: number): void;
  stop(): void;
}

/** How long a watched clear stays on its last frame before the next one starts. */
const WATCH_HOLD = TICK_HZ;
/** Ticks past a watched clear's last input before giving up on it leaving. */
const WATCH_SLACK = 2 * TICK_HZ;

interface RunOptions {
  readonly game: GameData;
  /** The level to start on. */
  readonly room: number;
  readonly draw: (world: World) => void;
  /** Says what is running, over the room. */
  readonly note: (text: string) => void;
}

interface PlayOptions extends RunOptions {
  readonly input: Input;
  readonly audio: Pico8Audio;
  /** Record the room alone, handing over its clear, rather than play on from it. */
  readonly onClear?: ((route: EncodedRoute) => void) | undefined;
}

export function playRoom(options: PlayOptions): Run {
  const { game, room, draw, note, input, audio, onClear } = options;
  const world = new World(game, {
    ...CART_TYPES,
    seed: Math.floor(Math.random() * 0x7fffffff),
    // The climb's sound effects, but no music: the editor stays quiet.
    audio: { sfx: (n) => audio.sfx(n), music: () => {} },
  });
  world.beginGame();
  if (room > 0) {
    // As if climbed to here: past the orb's room, with its second dash.
    world.maxDjump = startingDjump(game.course, room);
    world.loadLevel(room);
  }
  input.reset();
  const recorder = onClear ? new ClearRecorder(game, world) : null;
  const loop = startLoop({
    update: () => {
      input.update();
      const bits = input.btnBits();
      world.update(input);
      const clear = recorder?.after(world, bits);
      if (clear?.level === room) onClear?.(clear.route);
    },
    render: () => draw(world),
  });
  note(
    onClear
      ? `recording room ${room + 1} · get out of it to keep the clear · esc to stop`
      : 'playing · esc to stop · nothing is recorded',
  );
  return {
    mode: onClear ? 'record' : 'play',
    level: () => world.levelIndex(),
    stop: () => loop.stop(),
  };
}

/**
 * Plays a room's recorded clears back, one after another and round again:
 * each in a fresh room, as the title race plays them, holding on its last
 * frame for a moment before the next. Nothing is kept or changed.
 */
export function watchClears(options: RunOptions, routes: readonly Uint8Array[]): Run {
  const { game, room, draw, note } = options;
  const input = new BitsInput();
  let world: World;
  let which: number;
  let frame: number;
  /** Ticks left on a finished clear's last frame; 0 while it plays. */
  let hold: number;
  const begin = (index: number): void => {
    which = (index + routes.length) % routes.length;
    frame = 0;
    hold = 0;
    world = roomWorld(game, room);
    note(
      `watching clear ${which + 1} of ${routes.length} · room ${room + 1}` +
        (routes.length > 1 ? ' · ← → for another' : '') +
        ' · esc to stop',
    );
  };
  begin(0);
  const loop = startLoop({
    update: () => {
      if (hold > 0) {
        if (--hold === 0) begin(which + 1);
        return;
      }
      const route = routes[which];
      input.bits = frame < route.length ? route[frame] : 0;
      frame++;
      world.update(input);
      // Out of the room (or, never, stuck in it): the last frame drawn stays.
      if (world.levelIndex() !== room || frame > route.length + WATCH_SLACK) hold = WATCH_HOLD;
    },
    render: () => {
      if (hold === 0) draw(world);
    },
  });
  return {
    mode: 'watch',
    level: () => world.levelIndex(),
    step: (by) => begin(which + by),
    stop: () => loop.stop(),
  };
}
