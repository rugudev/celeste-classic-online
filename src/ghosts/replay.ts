/**
 * Recording your own run and playing it back as a ghost.
 *
 * This exists to prove the snapshot pipeline before any networking: the
 * recorder captures exactly what a peer would send, and the sender feeds it
 * into a SnapshotBuffer the way a network would - at the send rate, late,
 * out of order and occasionally not at all. If a ghost looks smooth through
 * a deliberately bad link here, it is the transport's fault if it does not
 * look smooth in Phase 4.
 */

import { TICK_MS } from '../engine/loop.ts';
import { Rng } from '../engine/p8math.ts';
import type { World } from '../game/world.ts';
import { INTERP_DELAY_MS, type SnapshotBuffer } from './interp.ts';
import { captureSnapshot, type Snapshot } from './snapshot.ts';

/** Snapshots per second on the wire, as planned for the real transport. */
export const SEND_HZ = 20;

export interface LinkConditions {
  /** One-way delay added to every packet. */
  baseLatencyMs: number;
  /** Extra delay, uniformly +/- this much, which reorders packets. */
  jitterMs: number;
  /** Fraction of packets dropped outright, 0..1. */
  lossRate: number;
}

export const PERFECT_LINK: LinkConditions = { baseLatencyMs: 0, jitterMs: 0, lossRate: 0 };

/** A plausibly poor real connection: still fully smooth in practice. */
export const ROUGH_LINK: LinkConditions = { baseLatencyMs: 60, jitterMs: 30, lossRate: 0.03 };

/**
 * Deliberately nasty - worse than a real connection should ever be.
 *
 * The 100 ms play-out delay absorbs this much jitter completely (nothing
 * arrives late), so what remains is loss: about 1% of frames show a small
 * catch-up where several consecutive packets were dropped and there was
 * simply nothing to interpolate across.
 */
export const BAD_LINK: LinkConditions = { baseLatencyMs: 80, jitterMs: 60, lossRate: 0.15 };

/** Captures the local player once per simulation tick. */
export class GhostRecorder {
  private frames: Snapshot[] = [];
  private active = false;

  get recording(): boolean {
    return this.active;
  }

  get length(): number {
    return this.frames.length;
  }

  /** Length of the recording in milliseconds of simulation. */
  get durationMs(): number {
    return this.frames.length * TICK_MS;
  }

  start(): void {
    this.frames = [];
    this.active = true;
  }

  stop(): void {
    this.active = false;
  }

  /** Call once per simulation tick. Does nothing unless recording. */
  capture(world: World): void {
    if (!this.active) return;
    this.frames.push(captureSnapshot(world, this.frames.length));
  }

  /** The recorded run. Not copied - the sender only reads it. */
  take(): readonly Snapshot[] {
    return this.frames;
  }
}

export interface LinkStats {
  sent: number;
  dropped: number;
  delivered: number;
  /** Arrived after the moment it was due to be drawn, so it was wasted. */
  late: number;
}

interface InFlight {
  deliverAt: number;
  /** Generation time on the sender's clock. */
  genAt: number;
  snap: Snapshot;
}

/**
 * Plays a recording into a buffer as if it were arriving from a peer.
 *
 * Snapshots keep their generation timestamp, so a delayed packet still
 * describes where that player *was* - delay decides whether we have the data
 * in time, never where the ghost is drawn.
 */
export class ReplaySender {
  link: LinkConditions = { ...PERFECT_LINK };
  loop = true;
  readonly stats: LinkStats = { sent: 0, dropped: 0, delivered: 0, late: 0 };

  private readonly snaps: readonly Snapshot[];
  private readonly buffer: SnapshotBuffer;
  private readonly rng: Rng;
  private readonly sendHz: number;

  private startedAt = 0;
  private nextIndex = 0;
  private inFlight: InFlight[] = [];
  private running = false;

  constructor(
    snaps: readonly Snapshot[],
    buffer: SnapshotBuffer,
    options: { link?: LinkConditions; seed?: number; sendHz?: number } = {},
  ) {
    this.snaps = snaps;
    this.buffer = buffer;
    this.rng = new Rng(options.seed ?? 20250101);
    if (options.link) this.link = { ...options.link };
    this.sendHz = options.sendHz ?? SEND_HZ;
  }

  get active(): boolean {
    return this.running;
  }

  start(now: number): void {
    this.startedAt = now;
    this.nextIndex = 0;
    this.inFlight = [];
    this.running = this.snaps.length > 0;
    this.buffer.clear();
    this.stats.sent = 0;
    this.stats.dropped = 0;
    this.stats.delivered = 0;
    this.stats.late = 0;
  }

  stop(): void {
    this.running = false;
    this.inFlight = [];
  }

  /** Call every rendered frame with the current wall clock. */
  update(now: number): void {
    if (!this.running) return;

    // Send everything whose moment has passed.
    while (this.nextIndex < this.snaps.length) {
      const genAt = this.startedAt + this.nextIndex * TICK_MS;
      if (genAt > now) break;
      if (this.isSendTick(this.nextIndex)) this.send(this.snaps[this.nextIndex], genAt);
      this.nextIndex++;
    }

    // Deliver whatever has arrived. Jitter can reorder these, which is the
    // point: the buffer has to cope with out-of-order arrivals.
    const stillFlying: InFlight[] = [];
    for (const packet of this.inFlight) {
      if (packet.deliverAt > now) {
        stillFlying.push(packet);
        continue;
      }
      this.buffer.push(packet.snap, packet.genAt);
      this.stats.delivered++;
      // Too late to have been drawn: the jitter buffer was not deep enough.
      if (packet.deliverAt > packet.genAt + INTERP_DELAY_MS) this.stats.late++;
    }
    this.inFlight = stillFlying;

    if (this.nextIndex >= this.snaps.length && this.inFlight.length === 0) {
      if (this.loop) this.start(now);
      else this.running = false;
    }
  }

  /**
   * Spreads sends evenly over the 30 Hz simulation: at 20 Hz that is ticks
   * 0, 2, 3, 5, 6, ... - twenty sends per thirty ticks, not every other one.
   */
  private isSendTick(frame: number): boolean {
    if (frame === 0) return true;
    return Math.floor((frame * this.sendHz) / 30) !== Math.floor(((frame - 1) * this.sendHz) / 30);
  }

  private send(snap: Snapshot, genAt: number): void {
    this.stats.sent++;
    if (this.link.lossRate > 0 && this.rng.rnd(1) < this.link.lossRate) {
      this.stats.dropped++;
      return;
    }
    const jitter = this.link.jitterMs > 0 ? (this.rng.rnd(2) - 1) * this.link.jitterMs : 0;
    // A packet cannot arrive before it was sent.
    const deliverAt = Math.max(genAt, genAt + this.link.baseLatencyMs + jitter);
    // Timestamp it as the receiver will reconstruct it. Phase 4's clock sync
    // estimates the offset from the lowest round-trip time, which cancels
    // constant latency - so what the jitter buffer actually has to absorb is
    // the variation around it, which is what this models.
    this.inFlight.push({ deliverAt, genAt: genAt + this.link.baseLatencyMs, snap });
  }
}
