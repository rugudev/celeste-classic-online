import { describe, it, expect } from 'vitest';
import { Gfx } from '../src/engine/gfx.ts';
import { SUMMIT_LEVEL } from '../src/game/classic-course.ts';
import { Attract, Racer, SUMMIT_TICKS } from '../src/ui/attract.ts';
import type { RouteBook } from '../src/ui/routes.ts';
import { digest, loadCartGame, loadRaceRoutes } from './helpers/cart.ts';

const map = loadCartGame();
const book = loadRaceRoutes();

/** A small seeded generator, so a failure can be replayed. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const gfx = (): Gfx =>
  new Gfx({
    sprites: new Uint8Array(128 * 128),
    flags: map.flags,
    tiles: new Uint8Array(0),
    mapWidth: 0,
    mapHeight: 0,
  });

describe('Attract', () => {
  it('stops marking what a room is hiding when hints are turned off', () => {
    const attract = new Attract(map, book, seeded(7));
    const shot = (hints: boolean): string => {
      attract.showHints(hints);
      const g = gfx();
      g.cls(0);
      attract.draw(g);
      return g.screen.join(',');
    };

    // Run until the room is hiding something, which needs somebody to have
    // crumbled a floor or opened a wall first.
    let on = '';
    let off = '';
    for (let i = 0; i < 900 && on === off; i++) {
      attract.tick();
      on = shot(true);
      off = shot(false);
    }
    expect(off).not.toBe(on);
    // And the switch only changes the drawing: the same frame, drawn twice
    // with hints back on, is the frame it was before.
    expect(shot(true)).toBe(on);
  });

  it('enters a room standing, with the spawn already spent', () => {
    const racer = new Racer(map, book, seeded(3), 0, null, 0);
    const standing = (): boolean => racer.world.objects.some((o) => o.isPlayer);

    // No climber is ever caught mid-entrance: the spawn runs inside `enter`.
    expect(standing()).toBe(true);
    expect(racer.inPlay).toBe(true);
    // It really ran, rather than the room having started with a player in it.
    expect(racer.roomAge).toBeGreaterThan(0);
    // And the room clock counted those frames, or `syncPlatforms` would rewind
    // the platforms the spawn had just moved.
    expect(racer.roomAge).toBe(racer.world.roomTicks);

    racer.enter(5);
    expect(standing()).toBe(true);
    expect(racer.roomAge).toBe(racer.world.roomTicks);
  });

  it('marks itself as a recording: a blinking dot, PREVIEW and the run clock', () => {
    const attract = new Attract(map, book, seeded(6));
    const g = gfx();
    // "preview" is 7 letters: the box starts at 125 - (7 * 4 + 7) = 90, the dot 2px in.
    const red = (): boolean => g.screen.slice(5 * 128 + 92, 5 * 128 + 94).includes(8);
    attract.draw(g);
    expect(red()).toBe(true);
    // The letters, white on the badge's black box.
    expect(g.screen.slice(4 * 128 + 96, 8 * 128 + 125).includes(7)).toBe(true);
    for (let i = 0; i < 15; i++) attract.tick();
    attract.draw(g);
    expect(red()).toBe(false);
    for (let i = 0; i < 41 * 30 - 15; i++) attract.tick();
    expect(attract.clock).toBe('0:41');
  });

  it('shows a course without routes too: you, standing in its first room', () => {
    const attract = new Attract(map, new Map(), seeded(5));
    expect(attract.racers).toHaveLength(0);
    for (let i = 0; i < 600; i++) attract.tick();
    expect(attract.world.levelIndex()).toBe(0);
    expect(attract.world.objects.some((o) => o.isPlayer)).toBe(true);
    expect(attract.world.deaths).toBe(0);
  });

  it('says whether there are routes to race', () => {
    expect(Attract.hasRoutes(new Map(), map)).toBe(false);
    expect(Attract.hasRoutes(book, map)).toBe(true);
  });

  it('climbs: the screen follows you up through the rooms', () => {
    const attract = new Attract(map, book, seeded(1));
    const seen: number[] = [attract.player.level];
    for (let i = 0; i < 30 * 60; i++) {
      attract.tick();
      const level = attract.player.level;
      if (level !== seen[seen.length - 1]) seen.push(level);
    }
    expect(seen.length).toBeGreaterThanOrEqual(8);
    // Always upward, until the summit sends everyone back down.
    for (let i = 1; i < seen.length; i++) {
      if (seen[i - 1] !== SUMMIT_LEVEL) expect(seen[i]).toBeGreaterThan(seen[i - 1]);
    }
  });

  it('keeps the others within a room of you, and some of them fall', () => {
    const attract = new Attract(map, book, seeded(2));
    const ticks = 30 * 90;
    let together = 0;
    for (let i = 0; i < ticks; i++) {
      attract.tick();
      for (const racer of attract.racers) {
        expect(Math.abs(racer.progress - attract.player.progress)).toBeLessThanOrEqual(1);
        if (racer.level === attract.player.level) together++;
      }
    }
    const falls = attract.racers.reduce((n, r) => n + r.deaths, 0);
    expect(falls).toBeGreaterThan(0);
    // Mostly in the same room, so there is someone to race against on screen.
    expect(together / (ticks * attract.racers.length)).toBeGreaterThan(0.5);
  });

  it('waits at the summit, then starts the race again', () => {
    const first = Math.min(...book.keys());
    const one: RouteBook = new Map([[first, book.get(first) ?? []]]);
    // Never slips, so the one room is always cleared.
    const attract = new Attract(map, one, () => 0.99);
    let ticks = 0;
    while (attract.player.level !== SUMMIT_LEVEL && ticks < 30 * 30) {
      attract.tick();
      ticks++;
    }
    expect(attract.player.level).toBe(SUMMIT_LEVEL);
    for (let i = 0; i < SUMMIT_TICKS; i++) attract.tick();
    expect(attract.player.level).toBe(first);
    expect(attract.player.progress).toBe(0);
  });

  it('holds still when asked to, on a frame with racers in it', () => {
    const attract = new Attract(map, book, seeded(3));
    attract.holdStill(true);
    const live = attract.racers.filter(
      (r) => r.level === attract.player.level && r.world.objects.some((o) => o.isPlayer),
    );
    expect(attract.world.objects.some((o) => o.isPlayer)).toBe(true);
    expect(live.length).toBeGreaterThanOrEqual(2);

    const before = digest(attract.world);
    for (let i = 0; i < 100; i++) attract.tick();
    expect(digest(attract.world)).toBe(before);

    attract.holdStill(false);
    attract.tick();
    expect(digest(attract.world)).not.toBe(before);
  });

  it('is not changed by drawing it', () => {
    const run = (draw: boolean): string => {
      const attract = new Attract(map, book, seeded(4));
      const g = gfx();
      for (let i = 0; i < 600; i++) {
        attract.tick();
        if (draw) attract.draw(g);
      }
      return [attract.world, ...attract.racers.map((r) => r.world)].map(digest).join('|');
    };
    expect(run(true)).toBe(run(false));
  });
});

describe('racers that go nowhere', () => {
  /**
   * The stuck timeout is two seconds; a racer standing still for anything
   * near that reads as frozen rather than as someone playing. Recordings are
   * trimmed and fumbles are replayed before use precisely to stop it.
   */
  const MAX_STILL = 60;

  it('never leaves a racer standing still long enough to look frozen', () => {
    for (const seed of [1, 2, 3]) {
      const attract = new Attract(map, book, seeded(seed));
      const still = attract.racers.map(() => 0);
      const last = attract.racers.map(() => '');
      let worst = 0;
      let where = '';
      for (let t = 0; t < 30 * 90; t++) {
        attract.tick();
        attract.racers.forEach((racer, i) => {
          const them = racer.inPlay ? racer.world.objects.find((o) => o.isPlayer) : undefined;
          if (!them) {
            still[i] = 0;
            last[i] = '';
            return;
          }
          const at = `${Math.round(them.x)},${Math.round(them.y)}`;
          still[i] = at === last[i] ? still[i] + 1 : 0;
          last[i] = at;
          if (still[i] > worst) {
            worst = still[i];
            where = `racer ${i} in room ${racer.level} at tick ${t}`;
          }
        });
      }
      expect(worst, `seed ${seed}: ${where}`).toBeLessThan(MAX_STILL);
    }
  });
});
