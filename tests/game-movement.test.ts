import { describe, it, expect, beforeEach } from 'vitest';
import { GameObject } from '../src/game/object.ts';
import { World } from '../src/game/world.ts';
import { blankMap, flatRoomMap, SOLID_TILE } from './helpers/cart.ts';

/** A bare object, so movement can be tested without any game behaviour. */
class Mover extends GameObject {}

function makeWorld(map = blankMap()): World {
  return new World(map);
}

let world: World;
let obj: Mover;

beforeEach(() => {
  world = makeWorld();
  world.loadRoom(0, 0);
  obj = world.initObject(Mover, 40, 40) as Mover;
});

describe('rem sub-pixel accumulation', () => {
  it('rounds with flr(rem + 0.5), keeping the residue', () => {
    obj.move(0.3, 0);
    // flr(0.3 + 0.5) = 0, so nothing moves yet and the residue is kept.
    expect(obj.x).toBe(40);
    expect(obj.rem.x).toBeCloseTo(0.3, 10);

    obj.move(0.3, 0);
    // rem is now 0.6; flr(1.1) = 1, so a whole pixel is spent.
    expect(obj.rem.x).toBeCloseTo(-0.4, 10);
  });

  it('rounds half up, which is not symmetric about zero', () => {
    obj.rem.x = 0;
    obj.move(0.5, 0);
    expect(obj.rem.x).toBeCloseTo(-0.5, 10); // flr(1.0) = 1 spent

    const other = world.initObject(Mover, 40, 40) as Mover;
    other.move(-0.5, 0);
    expect(other.rem.x).toBeCloseTo(-0.5, 10); // flr(0.0) = 0 spent
  });

  it('resolves x fully before y', () => {
    world = makeWorld(
      blankMap((set) => {
        // A wall to the right of the object only.
        set(6, 5, SOLID_TILE);
      }),
    );
    world.loadRoom(0, 0);
    const o = world.initObject(Mover, 40, 40) as Mover;
    o.move(4, 4);
    expect(o.x).toBeLessThan(48); // blocked horizontally
    expect(o.y).toBeGreaterThan(40); // but still fell
  });
});

describe('the inclusive step loop', () => {
  it('takes one more step than the amount asked for', () => {
    // This off-by-one is in the original cart (and in ccleste): move_x loops
    // `for i=start,abs(amount)`, so an amount of 2 steps three times.
    obj.move(2, 0);
    expect(obj.x).toBe(43);
  });

  it('does not move at all for a zero amount', () => {
    obj.move(0, 0);
    expect(obj.x).toBe(40);
    expect(obj.y).toBe(40);
  });

  it('moves two pixels for a single-pixel amount', () => {
    obj.move(1, 0);
    expect(obj.x).toBe(42);
  });

  it('is symmetric for negative amounts', () => {
    obj.move(-2, 0);
    expect(obj.x).toBe(37);
  });

  it('applies to the vertical axis too', () => {
    obj.move(0, 2);
    expect(obj.y).toBe(43);
  });

  it('skips the extra step when start is 1, as a platform rider does', () => {
    obj.moveX(2, 1);
    expect(obj.x).toBe(42);
  });
});

describe('hitting a solid', () => {
  it('stops at the wall and zeroes both spd and rem on that axis', () => {
    world = makeWorld(
      blankMap((set) => {
        for (let ty = 0; ty < 16; ty++) set(6, ty, SOLID_TILE);
      }),
    );
    world.loadRoom(0, 0);
    const o = world.initObject(Mover, 40, 40) as Mover;
    o.spd.x = 4;
    o.rem.x = 0.25;
    o.move(4, 0);
    expect(o.x).toBe(40); // the wall at tile 6 starts at x=48, hitbox is 8 wide
    expect(o.spd.x).toBe(0);
    expect(o.rem.x).toBe(0);
  });

  it('leaves the other axis untouched', () => {
    world = makeWorld(
      blankMap((set) => {
        for (let ty = 0; ty < 16; ty++) set(6, ty, SOLID_TILE);
      }),
    );
    world.loadRoom(0, 0);
    const o = world.initObject(Mover, 40, 40) as Mover;
    o.spd.x = 4;
    o.spd.y = 1;
    o.move(4, 1);
    expect(o.spd.x).toBe(0);
    expect(o.spd.y).toBe(1);
    expect(o.y).toBe(42);
  });

  it('ignores solids entirely when solids is false', () => {
    world = makeWorld(
      blankMap((set) => {
        for (let ty = 0; ty < 16; ty++) set(6, ty, SOLID_TILE);
      }),
    );
    world.loadRoom(0, 0);
    const o = world.initObject(Mover, 40, 40) as Mover;
    o.solids = false;
    o.move(4, 0);
    // Straight through, and by exactly the amount - no extra step.
    expect(o.x).toBe(44);
    expect(o.spd.x).toBe(0);
  });
});

describe('a settled object on a floor', () => {
  it('rests exactly on top of the tile', () => {
    const w = new World(flatRoomMap(12));
    w.loadRoom(0, 0);
    const o = w.initObject(Mover, 40, 40) as Mover;
    for (let i = 0; i < 40; i++) o.move(0, 2);
    // Floor tiles start at y = 96; a default 8-tall hitbox rests at 88.
    expect(o.y).toBe(88);
  });
});
