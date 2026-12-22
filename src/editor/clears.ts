/**
 * Records clears of rooms while a course is playtested. Our own code (MIT).
 *
 * Every frame's buttons are kept from the moment a room starts, and start
 * again when it does after a death. On leaving the room the buttons are
 * replayed in a fresh copy of it (`routeEnd`): only a route that gets out
 * there is kept, so a recorded clear is proof the room can be finished, and
 * the title race can play it back.
 */

import type { GameData } from '../game/types.ts';
import type { World } from '../game/world.ts';
import { encodeRoute, routeEnd, type EncodedRoute } from '../ui/routes.ts';

export interface Clear {
  level: number;
  route: EncodedRoute;
}

export class ClearRecorder {
  private level: number;
  private ticks: number;
  private frames: number[] = [];

  constructor(
    private readonly game: GameData,
    world: World,
  ) {
    this.level = world.levelIndex();
    this.ticks = world.roomTicks;
  }

  /** Call after each `world.update`, with the buttons it was given. A room just cleared, if any. */
  after(world: World, bits: number): Clear | null {
    const level = world.levelIndex();
    if (level !== this.level) {
      const left = this.level;
      const frames = [...this.frames, bits];
      this.level = level;
      this.frames = [];
      this.ticks = world.roomTicks;
      const route = this.proven(left, frames);
      return route ? { level: left, route } : null;
    }
    // The room loaded again after a death: the tick it did so is its first.
    if (world.roomTicks < this.ticks) this.frames = [bits];
    else this.frames.push(bits);
    this.ticks = world.roomTicks;
    return null;
  }

  /**
   * The route through `level`, if replaying it gets out. A playtest changes
   * rooms partway through a tick, not between ticks as a replay does, so a
   * frame either way is tried too.
   */
  private proven(level: number, frames: number[]): EncodedRoute | null {
    for (const attempt of [frames, frames.slice(1), [0, ...frames]]) {
      const end = routeEnd(this.game, level, Uint8Array.from(attempt));
      if (end.kind === 'exited') return encodeRoute(attempt.slice(0, end.frame + 1));
    }
    return null;
  }
}
