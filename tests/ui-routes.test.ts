import { describe, it, expect } from 'vitest';
import { NO_INPUT } from '../src/game/types.ts';
import {
  ROUTES_VERSION,
  decodeRoute,
  encodeRoute,
  parseRoutes,
  PAUSE_CAP,
  playRoute,
  preferRoutes,
  roomWorld,
  routeEnd,
  trimPauses,
  varyRoute,
} from '../src/ui/routes.ts';
import { K_RIGHT } from '../src/game/constants.ts';
import { SUMMIT_LEVEL } from '../src/game/classic-course.ts';
import { digest, loadCartGame, loadRaceRoutes, loadRouteFile } from './helpers/cart.ts';

const map = loadCartGame();

describe('route encoding', () => {
  it('round-trips through run-length encoding', () => {
    const frames = [0, 0, 2, 2, 2, 16, 0, 34, 34];
    const encoded = encodeRoute(frames);
    expect(encoded).toEqual([
      [0, 2],
      [2, 3],
      [16, 1],
      [0, 1],
      [34, 2],
    ]);
    expect([...decodeRoute(encoded)]).toEqual(frames);
  });

  it('ignores a file from another version, or one that is not routes at all', () => {
    expect(parseRoutes({ version: ROUTES_VERSION + 1, levels: { 0: [[[0, 1]]] } }).size).toBe(0);
    expect(parseRoutes(null).size).toBe(0);
    expect(parseRoutes('nope').size).toBe(0);
    expect(parseRoutes({ version: ROUTES_VERSION, levels: { x: [[[0, 1]]], 3: [] } }).size).toBe(0);
  });
});

describe('roomWorld', () => {
  it('starts a room the same way every time', () => {
    const a = roomWorld(map, 5);
    const b = roomWorld(map, 5);
    for (let i = 0; i < 90; i++) {
      a.update(NO_INPUT);
      b.update(NO_INPUT);
    }
    expect(digest(a)).toBe(digest(b));
  });
});

describe('preferRoutes', () => {
  it('takes a room from the preferred book when it has one, else the fallback', () => {
    const a = new Uint8Array([1]);
    const b = new Uint8Array([2]);
    const book = preferRoutes(
      new Map([[3, [a]]]),
      new Map([
        [3, [b]],
        [4, [b]],
      ]),
    );
    expect(book.get(3)).toEqual([a]);
    expect(book.get(4)).toEqual([b]);
  });
});

describe('the shipped routes', () => {
  const recorded = loadRouteFile('routes.json');
  const searched = loadRouteFile('routes-searched.json');

  it('have a recording of every room, so the race is all people playing', () => {
    for (let level = 0; level < SUMMIT_LEVEL; level++) {
      expect(recorded.has(level), `level ${level}`).toBe(true);
    }
  });

  it('cover the whole climb between them', () => {
    const race = loadRaceRoutes();
    for (let level = 0; level < SUMMIT_LEVEL; level++)
      expect(race.has(level), `level ${level}`).toBe(true);
  });

  it('each leave their room alive, in a fresh world', () => {
    for (const book of [recorded, searched]) {
      for (const [level, routes] of book) {
        for (const route of routes) {
          expect(playRoute(map, level, route), `level ${level}`).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });
});

describe('varyRoute', () => {
  const recorded = loadRouteFile('routes.json');

  /** A small seeded generator, so a failure can be replayed. */
  const seeded = (seed: number): (() => number) => {
    let x = seed >>> 0;
    return () => {
      x = (x * 1664525 + 1013904223) >>> 0;
      return x / 2 ** 32;
    };
  };

  it('retimes a recording so it still clears the room, sometimes faster, sometimes slower', () => {
    let changed = 0;
    let faster = 0;
    let slower = 0;
    let tries = 0;
    for (const [level, routes] of recorded) {
      const original = routes[0];
      const exit = playRoute(map, level, original);
      for (let seed = 1; seed <= 4; seed++) {
        tries++;
        const varied = varyRoute(map, level, original, seeded(seed * 31 + level));
        const variedExit = playRoute(map, level, varied);
        expect(variedExit, `level ${level}, seed ${seed}`).toBeGreaterThanOrEqual(0);
        // Only pauses change: the buttons pressed, in order, are the same.
        const presses = (r: Uint8Array): string => [...r].filter((b) => b !== 0).join(',');
        expect(presses(varied)).toBe(presses(original));
        if (varied !== original) changed++;
        if (variedExit < exit) faster++;
        if (variedExit > exit) slower++;
      }
    }
    expect(changed / tries).toBeGreaterThan(0.6);
    expect(faster).toBeGreaterThan(0);
    expect(slower).toBeGreaterThan(0);
  });

  it('is the same for the same random numbers', () => {
    const [level, routes] = [...recorded][0];
    const a = varyRoute(map, level, routes[0], seeded(9));
    const b = varyRoute(map, level, routes[0], seeded(9));
    expect([...a]).toEqual([...b]);
  });

  it('leaves a route with no pauses in it alone', () => {
    const busy = new Uint8Array([2, 2, 2]);
    expect(varyRoute(map, 0, busy, seeded(1))).toBe(busy);
  });
});

describe('routeEnd', () => {
  it('tells getting out, dying and getting stuck apart', () => {
    const recorded = loadRouteFile('routes.json');

    // A recording of a room does what it was recorded doing.
    const out = routeEnd(map, 1, recorded.get(1)![0]);
    expect(out.kind).toBe('exited');
    if (out.kind === 'exited') expect(out.frame).toBeGreaterThanOrEqual(0);

    // Standing on the start tile gets nowhere, but is not a death.
    expect(routeEnd(map, 0, new Uint8Array(120)).kind).toBe('stranded');

    // Walking into room 2 without stopping kills on frame 64.
    const right = Uint8Array.from({ length: 200 }, () => 1 << K_RIGHT);
    expect(routeEnd(map, 2, right).kind).toBe('died');
  });

  it('agrees with playRoute', () => {
    const recorded = loadRouteFile('routes.json');
    for (const [level, routes] of recorded) {
      for (const route of routes) {
        const end = routeEnd(map, level, route);
        const frame = playRoute(map, level, route);
        if (end.kind === 'exited') expect(frame).toBe(end.frame);
        else expect(frame).toBe(-1);
      }
    }
  });
});

describe('trimPauses', () => {
  const recorded = loadRouteFile('routes.json');

  it('shortens a long pause, and the run still clears the room', () => {
    // Room 18 was recorded with 238 frames of standing still at the start.
    const route = recorded.get(18)![0];
    let before = 0;
    while (route[before] === 0) before++;
    expect(before).toBeGreaterThan(200);

    const trimmed = trimPauses(map, 18, route);
    expect(trimmed.length).toBeLessThan(route.length);
    let after = 0;
    while (trimmed[after] === 0) after++;
    expect(after).toBeLessThan(before);
    expect(playRoute(map, 18, trimmed)).toBeGreaterThanOrEqual(0);
  });

  it('never hands back a run that cannot clear its room', () => {
    for (const [level, routes] of recorded) {
      for (const route of routes) {
        const trimmed = trimPauses(map, level, route);
        expect(playRoute(map, level, trimmed), `level ${level}`).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('leaves a run whose pauses are already short alone', () => {
    const brisk = Uint8Array.from({ length: 60 }, (_, i) =>
      i % 10 < PAUSE_CAP ? 1 << K_RIGHT : 0,
    );
    expect(trimPauses(map, 0, brisk)).toBe(brisk);
  });
});
