import { describe, it, expect, beforeEach } from 'vitest';
import {
  TILE_SPIKE_CEILING,
  TILE_SPIKE_FLOOR,
  TILE_SPIKE_LEFT_WALL,
  TILE_SPIKE_RIGHT_WALL,
} from '../src/game/constants.ts';
import { GameObject } from '../src/game/object.ts';
import { World } from '../src/game/world.ts';
import { blankMap, ICE_TILE, SOLID_TILE } from './helpers/cart.ts';

class Box extends GameObject {}
class OtherBox extends GameObject {}

let world: World;

beforeEach(() => {
  world = new World(blankMap());
  world.loadRoom(0, 0);
});

describe('collide', () => {
  it('finds an overlapping object of the exact type', () => {
    const a = world.initObject(Box, 40, 40) as Box;
    const b = world.initObject(Box, 44, 40) as Box;
    expect(a.collide(Box, 0, 0)).toBe(b);
  });

  it('does not match a different type', () => {
    const a = world.initObject(Box, 40, 40) as Box;
    world.initObject(OtherBox, 44, 40);
    expect(a.collide(Box, 0, 0)).toBeNull();
  });

  it('never matches itself', () => {
    const a = world.initObject(Box, 40, 40) as Box;
    expect(a.collide(Box, 0, 0)).toBeNull();
  });

  it('skips objects that are not collideable', () => {
    const a = world.initObject(Box, 40, 40) as Box;
    const b = world.initObject(Box, 44, 40) as Box;
    b.collideable = false;
    expect(a.collide(Box, 0, 0)).toBeNull();
  });

  it('returns the first match in list order, so spawn order is observable', () => {
    const a = world.initObject(Box, 40, 40) as Box;
    const first = world.initObject(Box, 44, 40) as Box;
    world.initObject(Box, 45, 40);
    expect(a.collide(Box, 0, 0)).toBe(first);
  });

  it('uses strict inequalities, so touching edges do not collide', () => {
    const a = world.initObject(Box, 40, 40) as Box;
    // Default hitbox is 8 wide, so x=48 shares exactly one edge.
    const touching = world.initObject(Box, 48, 40) as Box;
    expect(a.collide(Box, 0, 0)).toBeNull();
    touching.x = 47;
    expect(a.collide(Box, 0, 0)).toBe(touching);
  });

  it('applies the offset to itself only', () => {
    const a = world.initObject(Box, 40, 40) as Box;
    world.initObject(Box, 48, 40);
    expect(a.check(Box, 0, 0)).toBe(false);
    expect(a.check(Box, 1, 0)).toBe(true);
  });
});

describe('solidAt and iceAt', () => {
  beforeEach(() => {
    world = new World(
      blankMap((set) => {
        set(5, 5, SOLID_TILE);
        set(7, 5, ICE_TILE);
      }),
    );
    world.loadRoom(0, 0);
  });

  it('reports a solid tile under a box', () => {
    expect(world.solidAt(40, 40, 8, 8)).toBe(true);
    expect(world.solidAt(0, 0, 8, 8)).toBe(false);
  });

  it('treats ice as solid too', () => {
    expect(world.solidAt(56, 40, 8, 8)).toBe(true);
    expect(world.iceAt(56, 40, 8, 8)).toBe(true);
  });

  it('does not report plain solid tiles as ice', () => {
    expect(world.iceAt(40, 40, 8, 8)).toBe(false);
  });

  it('is room relative, so the same query differs per room', () => {
    expect(world.solidAt(40, 40, 8, 8)).toBe(true);
    world.loadRoom(1, 0);
    expect(world.solidAt(40, 40, 8, 8)).toBe(false);
  });

  it('clamps queries to the 16x16 room', () => {
    expect(world.solidAt(-50, -50, 8, 8)).toBe(false);
    expect(world.solidAt(500, 500, 8, 8)).toBe(false);
  });
});

describe('spikesAt', () => {
  /** Puts one spike tile at cell (2,2), covering x and y 16..23. */
  function withSpike(tile: number): World {
    const w = new World(blankMap((set) => set(2, 2, tile)));
    w.loadRoom(0, 0);
    return w;
  }

  it('floor spikes only kill something moving down onto them', () => {
    const w = withSpike(TILE_SPIKE_FLOOR);
    // Bottom edge at y=23, which is 7 within its tile: deep enough.
    expect(w.spikesAt(16, 22, 8, 2, 0, 1)).toBe(true);
    expect(w.spikesAt(16, 22, 8, 2, 0, 0)).toBe(true); // resting counts
    expect(w.spikesAt(16, 22, 8, 2, 0, -1)).toBe(false); // moving up is safe
  });

  it('floor spikes ignore something only shallowly overlapping', () => {
    const w = withSpike(TILE_SPIKE_FLOOR);
    // Bottom edge at y=19 is only 3 into the tile.
    expect(w.spikesAt(16, 18, 8, 2, 0, 1)).toBe(false);
  });

  it('ceiling spikes only kill something moving up', () => {
    const w = withSpike(TILE_SPIKE_CEILING);
    expect(w.spikesAt(16, 16, 8, 4, 0, -1)).toBe(true);
    expect(w.spikesAt(16, 16, 8, 4, 0, 1)).toBe(false);
  });

  it('left wall spikes only kill something moving left', () => {
    const w = withSpike(TILE_SPIKE_LEFT_WALL);
    expect(w.spikesAt(16, 16, 4, 8, -1, 0)).toBe(true);
    expect(w.spikesAt(16, 16, 4, 8, 1, 0)).toBe(false);
  });

  it('right wall spikes only kill something moving right', () => {
    const w = withSpike(TILE_SPIKE_RIGHT_WALL);
    expect(w.spikesAt(18, 16, 6, 8, 1, 0)).toBe(true);
    expect(w.spikesAt(18, 16, 6, 8, -1, 0)).toBe(false);
  });

  it('finds nothing on an empty room', () => {
    const w = new World(blankMap());
    w.loadRoom(0, 0);
    expect(w.spikesAt(16, 16, 8, 8, 1, 1)).toBe(false);
  });
});
