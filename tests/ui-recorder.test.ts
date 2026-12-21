import { describe, it, expect } from 'vitest';
import { K_RIGHT } from '../src/game/constants.ts';
import { RouteRecorder, parseLevelList } from '../src/ui/recorder.ts';
import { decodeRoute, parseRoutes, playRoute } from '../src/ui/routes.ts';
import { loadCartGame, loadRaceRoutes } from './helpers/cart.ts';

const map = loadCartGame();
const book = loadRaceRoutes();
const [first, second] = [...book.keys()].sort((a, b) => a - b);

describe('parseLevelList', () => {
  it('reads single rooms and ranges, once each, within the climb', () => {
    expect(parseLevelList('21')).toEqual([21]);
    expect(parseLevelList('17,21,28-29')).toEqual([17, 21, 28, 29]);
    expect(parseLevelList('3, 3, 2-4')).toEqual([3, 2, 4]);
    expect(parseLevelList('30,-1,x,')).toEqual([]);
    expect(parseLevelList('')).toEqual([]);
  });
});

describe('RouteRecorder', () => {
  it('keeps a run that leaves the room, then moves on to the next', () => {
    const recorder = new RouteRecorder(map, [first, second]);
    const run = (book.get(first) ?? [])[0];
    let event = 'playing';
    for (const bits of run) event = recorder.tick(bits);
    expect(event).toBe('kept');
    expect(recorder.level).toBe(second);
    expect(recorder.recorded).toBe(1);

    for (const bits of (book.get(second) ?? [])[0]) event = recorder.tick(bits);
    expect(event).toBe('finished');
    expect(recorder.finished).toBe(true);
  });

  it('writes a file whose routes replay', () => {
    const recorder = new RouteRecorder(map, [first]);
    for (const bits of (book.get(first) ?? [])[0]) recorder.tick(bits);
    const file = parseRoutes(JSON.parse(JSON.stringify(recorder.toFile())));
    const [route] = file.get(first) ?? [];
    expect(route).toBeDefined();
    expect(playRoute(map, first, route)).toBeGreaterThanOrEqual(0);
  });

  it('keeps nothing until the room is left', () => {
    const recorder = new RouteRecorder(map, [first]);
    // Walking right for a few seconds does not get anyone out of a room.
    for (let i = 0; i < 90; i++) expect(recorder.tick(1 << K_RIGHT)).not.toBe('kept');
    expect(recorder.recorded).toBe(0);
    expect(recorder.toFile().levels).toEqual({});
    expect(decodeRoute([[1, 3]]).length).toBe(3);
  });
});
