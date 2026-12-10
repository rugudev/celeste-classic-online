/**
 * A jitter buffer for remote player snapshots.
 *
 * Snapshots arrive at 20 Hz, late, out of order, and sometimes not at all,
 * while we draw at the display's refresh rate. So nothing is drawn the moment
 * it arrives: the buffer deliberately renders a fixed delay behind, and
 * interpolates between the two snapshots bracketing that moment. The delay is
 * what absorbs jitter - a packet that is 60 ms late still arrives before it is
 * needed - and it costs nothing in a race, because every client times its own
 * run locally.
 *
 * Timestamps are the sender's *generation* time, not arrival time. A snapshot
 * delayed in flight still describes where that player was when they sent it,
 * so late delivery affects whether we have the data, never where it is drawn.
 */

import type { Snapshot } from './snapshot.ts';

/** How far behind real time ghosts are drawn. Two 20 Hz frames, plus slack. */
export const INTERP_DELAY_MS = 100;

/** Snapshots older than this behind the play-out point are dropped. */
const HISTORY_MS = 2000;

/** Cap on buffered entries so a hidden tab (not calling `sample`) cannot grow unboundedly. */
const MAX_BUFFERED_ENTRIES = 256;

/**
 * A position jump larger than this is a teleport, not motion, so it is cut
 * rather than slid through.
 *
 * It has to clear real movement by a wide margin: a dash covers about 6px a
 * tick, and a run of dropped packets can leave eight ticks between the two
 * snapshots being interpolated - call it 50px of honest travel. This guard
 * is only a backstop anyway, because the two things it is meant to catch
 * already announce themselves: a room change changes `room`, and a respawn
 * is preceded by snapshots with `dead` set.
 */
const TELEPORT_PX = 48;

export interface GhostState {
  room: number;
  x: number;
  y: number;
  spr: number;
  flipX: boolean;
  djump: number;
  dashing: boolean;
  dead: boolean;
}

interface Entry {
  /** Sender's generation time, in the local clock's frame of reference. */
  t: number;
  snap: Snapshot;
}

function toState(s: Snapshot): GhostState {
  return {
    room: s.room,
    x: s.x,
    y: s.y,
    spr: s.spr,
    flipX: s.flipX,
    djump: s.djump,
    dashing: s.dashing,
    dead: s.dead,
  };
}

/**
 * Whether to cut rather than slide between two snapshots. Sliding through a
 * room change would drag the ghost across the screen, and sliding through a
 * respawn would have it glide back to the spawn point.
 */
function shouldSnap(a: Snapshot, b: Snapshot): boolean {
  return (
    a.room !== b.room ||
    a.dead !== b.dead ||
    Math.abs(a.x - b.x) > TELEPORT_PX ||
    Math.abs(a.y - b.y) > TELEPORT_PX
  );
}

export class SnapshotBuffer {
  private entries: Entry[] = [];

  /** How many snapshots are held. Exposed for the debug HUD and tests. */
  get size(): number {
    return this.entries.length;
  }

  clear(): void {
    this.entries = [];
  }

  /**
   * Adds a snapshot generated at `t`. Out-of-order arrivals are inserted in
   * place, and a repeat of a frame already held is ignored.
   */
  push(snap: Snapshot, t: number): void {
    const entry: Entry = { t, snap };
    const last = this.entries[this.entries.length - 1];

    if (!last || t > last.t) {
      if (last && last.snap.frame === snap.frame) return;
      this.entries.push(entry);
      if (this.entries.length > MAX_BUFFERED_ENTRIES) this.prune(t);
      return;
    }

    // Out of order: find where it belongs, newest-first since a late packet
    // is usually only one or two behind.
    let i = this.entries.length - 1;
    while (i >= 0) {
      const e = this.entries[i];
      if (e.t === t || e.snap.frame === snap.frame) return; // duplicate
      if (e.t < t) break;
      i--;
    }
    this.entries.splice(i + 1, 0, entry);
    if (this.entries.length > MAX_BUFFERED_ENTRIES) {
      this.prune(this.entries[this.entries.length - 1].t);
    }
  }

  /** Drops history well behind the play-out point, keeping a bracket pair. */
  private prune(target: number): void {
    const cutoff = target - HISTORY_MS;
    let drop = 0;
    while (drop < this.entries.length - 2 && this.entries[drop + 1].t < cutoff) drop++;
    if (drop > 0) this.entries.splice(0, drop);
  }

  /**
   * The ghost's state as it should be drawn at wall-clock `now`, or null if
   * nothing has arrived yet.
   */
  sample(now: number): GhostState | null {
    if (this.entries.length === 0) return null;

    const target = now - INTERP_DELAY_MS;
    this.prune(target);

    const first = this.entries[0];
    if (target <= first.t) return toState(first.snap);

    const last = this.entries[this.entries.length - 1];
    // Past the newest snapshot: hold position rather than extrapolate.
    // Guessing ahead in a platformer overshoots walls and looks worse than
    // a brief pause, and the sender is about to tell us the truth anyway.
    if (target >= last.t) return toState(last.snap);

    for (let i = this.entries.length - 2; i >= 0; i--) {
      const a = this.entries[i];
      const b = this.entries[i + 1];
      if (a.t <= target && target < b.t) {
        if (shouldSnap(a.snap, b.snap)) return toState(a.snap);
        const span = b.t - a.t;
        const alpha = span > 0 ? (target - a.t) / span : 0;
        const state = toState(a.snap);
        state.x = a.snap.x + (b.snap.x - a.snap.x) * alpha;
        state.y = a.snap.y + (b.snap.y - a.snap.y) * alpha;
        return state;
      }
    }

    return toState(last.snap);
  }
}
