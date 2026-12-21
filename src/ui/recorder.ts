/**
 * Records routes by hand, for rooms the solver cannot crack. Our own code
 * (MIT). Development only: `?record=21` or `?record=17,21,28-29` in `npm run dev`.
 *
 * Each room is played in the same fresh world the title screen's race uses
 * (`roomWorld`), and every frame's buttons are kept. Dying throws the
 * attempt away and starts the room again; leaving the room at the top keeps
 * it, once it has been replayed from scratch to prove it still works. The
 * result is a routes file that `npm run routes -- --import` adds to the rest.
 */

import { NO_INPUT, type GameData } from '../game/types.ts';
import type { World } from '../game/world.ts';
import {
  BitsInput,
  ROUTES_VERSION,
  encodeRoute,
  playRoute,
  roomWorld,
  type EncodedRoute,
  type RouteFile,
} from './routes.ts';

/** Ticks to watch a death before the room starts again: the cart's own delay. */
const DEATH_TICKS = 16;

export type RecorderEvent = 'playing' | 'died' | 'restarted' | 'kept' | 'finished';

/** Reads `17,21,28-29` into [17, 21, 28, 29]. Anything unreadable is dropped. */
export function parseLevelList(text: string, last = 29): number[] {
  const levels: number[] = [];
  for (const part of text.split(',')) {
    const match = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(part);
    if (!match) continue;
    const a = Number(match[1]);
    const end = match[2] === undefined ? a : Number(match[2]);
    for (let l = a; l <= end; l++) if (l >= 0 && l <= last && !levels.includes(l)) levels.push(l);
  }
  return levels;
}

export class RouteRecorder {
  world: World;
  private index = 0;
  private frames: number[] = [];
  private dying = 0;
  private readonly input = new BitsInput();
  private readonly kept = new Map<number, EncodedRoute>();
  private readonly game: GameData;
  private readonly levels: readonly number[];

  constructor(game: GameData, levels: readonly number[]) {
    if (levels.length === 0) throw new Error('nothing to record');
    this.game = game;
    this.levels = levels;
    this.world = roomWorld(game, levels[0]);
  }

  /** The room being played, or -1 once every room is recorded. */
  get level(): number {
    return this.finished ? -1 : this.levels[this.index];
  }

  get finished(): boolean {
    return this.index >= this.levels.length;
  }

  /** Which of the rooms this is, counting from 1, and how many there are. */
  get position(): { at: number; of: number } {
    return { at: Math.min(this.index + 1, this.levels.length), of: this.levels.length };
  }

  get recorded(): number {
    return this.kept.size;
  }

  /** One tick, with the buttons held this frame as a bitmask. */
  tick(bits: number): RecorderEvent {
    if (this.finished) return 'finished';
    const level = this.levels[this.index];

    if (this.dying > 0) {
      this.world.update(NO_INPUT);
      if (++this.dying < DEATH_TICKS) return 'died';
      this.restart();
      return 'restarted';
    }

    this.input.bits = bits;
    this.frames.push(bits);
    this.world.update(this.input);

    if (this.world.levelIndex() !== level) {
      // Replayed from scratch before it is kept: the file must never lie.
      const route = Uint8Array.from(this.frames);
      const exit = playRoute(this.game, level, route);
      if (exit < 0) {
        this.restart();
        return 'restarted';
      }
      this.kept.set(level, encodeRoute(this.frames.slice(0, exit + 1)));
      this.index++;
      if (this.finished) return 'finished';
      this.restart();
      return 'kept';
    }
    if (this.world.deaths > 0) {
      this.dying = 1;
      return 'died';
    }
    return 'playing';
  }

  /** Everything kept so far, as a routes file. */
  toFile(): RouteFile {
    const levels: Record<string, EncodedRoute[]> = {};
    for (const [level, route] of this.kept) levels[String(level)] = [route];
    return { version: ROUTES_VERSION, levels };
  }

  private restart(): void {
    this.world = roomWorld(this.game, this.levels[this.index]);
    this.frames = [];
    this.dying = 0;
  }
}
