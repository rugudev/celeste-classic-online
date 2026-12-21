/**
 * The per-tick player state that travels between peers.
 *
 * Only the local player is ever simulated, so this is everything a remote
 * client needs to draw someone else: where they are, which sprite they are
 * showing, and enough state to colour their hair. It is deliberately small -
 * 11 bytes - because it goes out at 20 Hz per player.
 *
 * Hair is NOT sent. It is a pure easing filter over the body position, so
 * each client regenerates it locally and gets the same look for free.
 */

import { TICK_HZ } from '../engine/loop.ts';
import { flr } from '../engine/p8math.ts';
import type { Player } from '../game/objects/index.ts';
import type { World } from '../game/world.ts';

export interface Snapshot {
  /** The sender's simulation tick. Orders snapshots and detects gaps. */
  frame: number;
  /** Level index 0..255 (see MAX_LEVELS), so ghosts in other rooms can be skipped. */
  room: number;
  x: number;
  y: number;
  /** Already floored: the cart animates with a fractional sprite index. */
  spr: number;
  flipX: boolean;
  /** 0..2. Drives hair colour, which is how you read someone's dash state. */
  djump: number;
  dashing: boolean;
  /** No live player: dead, or still spawning. Ghost is not drawn. */
  dead: boolean;
}

/** Bytes per encoded snapshot. */
export const SNAPSHOT_BYTES = 11;

/** Snapshots per second on the wire. */
export const SEND_HZ = 20;

/**
 * Whether a simulation tick is one we send on.
 *
 * Spreads 20 sends evenly over 30 ticks - 0, 2, 3, 5, 6, ... - rather than
 * taking every other tick, which would be 15 Hz.
 */
export function isSendTick(frame: number, sendHz: number = SEND_HZ): boolean {
  if (frame <= 0) return true;
  return Math.floor((frame * sendHz) / TICK_HZ) !== Math.floor(((frame - 1) * sendHz) / TICK_HZ);
}

const FLAG_FLIP_X = 1 << 0;
const FLAG_DASHING = 1 << 1;
const FLAG_DEAD = 1 << 2;
const DJUMP_SHIFT = 3;
const DJUMP_MASK = 0b11;

/** Reads the local player's state out of a running world. */
export function captureSnapshot(world: World, frame: number): Snapshot {
  const player = world.objects.find((o) => o.isPlayer) as Player | undefined;
  const room = world.levelIndex();

  if (!player) {
    return { frame, room, x: 0, y: 0, spr: 0, flipX: false, djump: 0, dashing: false, dead: true };
  }

  return {
    frame,
    room,
    x: player.x,
    y: player.y,
    spr: flr(player.spr),
    flipX: player.flip.x,
    djump: player.djump,
    dashing: player.dashTime > 0,
    dead: false,
  };
}

export function encodeSnapshot(s: Snapshot): ArrayBuffer {
  const buffer = new ArrayBuffer(SNAPSHOT_BYTES);
  const view = new DataView(buffer);
  view.setUint32(0, s.frame >>> 0);
  view.setUint8(4, s.room & 0xff);
  // Positions are whole pixels - move_x/move_y only ever step by one - and
  // can go slightly negative or past the screen during transitions.
  view.setInt16(5, flr(s.x));
  view.setInt16(7, flr(s.y));
  view.setUint8(9, s.spr & 0xff);

  let flags = 0;
  if (s.flipX) flags |= FLAG_FLIP_X;
  if (s.dashing) flags |= FLAG_DASHING;
  if (s.dead) flags |= FLAG_DEAD;
  flags |= (s.djump & DJUMP_MASK) << DJUMP_SHIFT;
  view.setUint8(10, flags);

  return buffer;
}

export function decodeSnapshot(data: ArrayBuffer | Uint8Array): Snapshot {
  const view =
    data instanceof Uint8Array
      ? new DataView(data.buffer, data.byteOffset, data.byteLength)
      : new DataView(data);
  if (view.byteLength !== SNAPSHOT_BYTES) {
    throw new Error(`snapshot should be ${SNAPSHOT_BYTES} bytes, got ${view.byteLength}`);
  }
  const flags = view.getUint8(10);
  return {
    frame: view.getUint32(0),
    room: view.getUint8(4),
    x: view.getInt16(5),
    y: view.getInt16(7),
    spr: view.getUint8(9),
    flipX: (flags & FLAG_FLIP_X) !== 0,
    dashing: (flags & FLAG_DASHING) !== 0,
    dead: (flags & FLAG_DEAD) !== 0,
    djump: (flags >> DJUMP_SHIFT) & DJUMP_MASK,
  };
}
