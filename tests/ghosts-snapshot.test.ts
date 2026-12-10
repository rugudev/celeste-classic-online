import { describe, it, expect } from 'vitest';
import {
  SNAPSHOT_BYTES,
  captureSnapshot,
  decodeSnapshot,
  encodeSnapshot,
  type Snapshot,
} from '../src/ghosts/snapshot.ts';
import { CART_TYPES, Player } from '../src/game/objects/index.ts';
import { World } from '../src/game/world.ts';
import { flatRoomMap, loadCartMap, TestInput } from './helpers/cart.ts';

function sample(over: Partial<Snapshot> = {}): Snapshot {
  return {
    frame: 1234,
    room: 7,
    x: 64,
    y: 100,
    spr: 3,
    flipX: true,
    djump: 2,
    dashing: true,
    dead: false,
    ...over,
  };
}

describe('encoding', () => {
  it('fits in the byte budget', () => {
    expect(SNAPSHOT_BYTES).toBeLessThanOrEqual(16);
    expect(encodeSnapshot(sample()).byteLength).toBe(SNAPSHOT_BYTES);
  });

  it('round-trips every field', () => {
    const s = sample();
    expect(decodeSnapshot(encodeSnapshot(s))).toEqual(s);
  });

  it('round-trips each flag independently', () => {
    for (const flipX of [false, true]) {
      for (const dashing of [false, true]) {
        for (const dead of [false, true]) {
          for (const djump of [0, 1, 2]) {
            const s = sample({ flipX, dashing, dead, djump });
            expect(decodeSnapshot(encodeSnapshot(s))).toEqual(s);
          }
        }
      }
    }
  });

  it('handles the off-screen positions a room transition produces', () => {
    for (const [x, y] of [
      [-1, -8],
      [121, 128],
      [0, 0],
    ]) {
      const s = sample({ x, y });
      expect(decodeSnapshot(encodeSnapshot(s))).toEqual(s);
    }
  });

  it('survives a large frame counter', () => {
    // 30 Hz for a day is ~2.6M ticks; the field must not wrap in a session.
    const s = sample({ frame: 2_600_000 });
    expect(decodeSnapshot(encodeSnapshot(s)).frame).toBe(2_600_000);
  });

  it('rejects a buffer of the wrong size', () => {
    expect(() => decodeSnapshot(new ArrayBuffer(4))).toThrow(/11 bytes/);
  });

  it('decodes directly from a sliced Uint8Array view without copying', () => {
    const s = sample({ x: -1, y: 120, spr: 5 });
    const raw = new Uint8Array(encodeSnapshot(s));
    const pooled = new Uint8Array(32);
    pooled.set(raw, 7);
    const slice = pooled.subarray(7, 7 + SNAPSHOT_BYTES);
    expect(decodeSnapshot(slice)).toEqual(s);
  });
});

describe('capture', () => {
  it('reads the live player out of a world', () => {
    const w = new World(flatRoomMap(12));
    w.loadRoom(0, 0);
    const p = w.initObject(Player, 40, 88) as Player;
    p.djump = 2;
    p.flip.x = true;
    p.dashTime = 3;
    p.spr = 2.75; // the cart animates with a fractional index

    const snap = captureSnapshot(w, 9);
    expect(snap).toMatchObject({
      frame: 9,
      room: 0,
      x: 40,
      y: 88,
      spr: 2, // floored, as gfx.spr would
      flipX: true,
      djump: 2,
      dashing: true,
      dead: false,
    });
  });

  it('reports dead when there is no player, as while respawning', () => {
    const w = new World(loadCartMap(), { ...CART_TYPES, seed: 1 });
    const input = new TestInput();
    // Level 0 spawns a player_spawn, not a player, so nothing is live yet.
    w.loadRoom(0, 0);
    w.update(input);
    const snap = captureSnapshot(w, 0);
    expect(snap.dead).toBe(true);
    expect(snap.room).toBe(0);
  });

  it('round-trips a captured snapshot unchanged', () => {
    const w = new World(flatRoomMap(12));
    w.loadRoom(0, 0);
    w.initObject(Player, 33, 77);
    const snap = captureSnapshot(w, 5);
    expect(decodeSnapshot(encodeSnapshot(snap))).toEqual(snap);
  });
});
