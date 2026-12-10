/**
 * Estimating how far another peer's clock is from ours.
 *
 * Phase 5 needs this so a countdown that the host schedules for "now + 3s"
 * starts at roughly the same instant everywhere. It is deliberately NOT used
 * for timing runs: each client counts its own simulation frames from its own
 * GO, which is fair without needing the clocks to agree precisely.
 *
 * The method is the usual one. A ping records three times - when we sent it,
 * when they saw it, and when the reply got back - and assumes the trip took
 * the same time each way:
 *
 *   rtt    = t3 - t0
 *   offset = t1 - (t0 + t3) / 2
 *
 * That assumption is wrong whenever a packet is queued, and it is wrong in
 * the direction of whichever leg was slower. So samples are kept and the one
 * with the LOWEST round-trip time wins: the fastest exchange we have seen is
 * the one least distorted by queueing, which makes this robust to jitter
 * without any filtering or averaging.
 */

import type { PeerId } from './transport.ts';
import type { PingMessage, PongMessage } from './protocol.ts';

/** How many exchanges to remember per peer. */
export const SAMPLE_COUNT = 8;

export interface ClockSample {
  rtt: number;
  offset: number;
}

export class ClockSync {
  private readonly samples = new Map<PeerId, ClockSample[]>();
  private readonly pending = new Map<number, { peer: PeerId; t0: number }>();
  private nextId = 1;

  /** A ping to send to `peer`. Record the id so the reply can be matched. */
  createPing(peer: PeerId, now: number): PingMessage {
    const id = this.nextId++;
    this.pending.set(id, { peer, t0: now });
    // Never let an unanswered ping pile up forever.
    if (this.pending.size > SAMPLE_COUNT * 4) {
      const oldest = this.pending.keys().next().value;
      if (oldest !== undefined) this.pending.delete(oldest);
    }
    return { t: 'ping', id, t0: now };
  }

  /** The reply to someone else's ping. Their `t0` is echoed untouched. */
  createPong(ping: PingMessage, now: number): PongMessage {
    return { t: 'pong', id: ping.id, t0: ping.t0, t1: now };
  }

  /**
   * Records a reply. Ignores anything we did not ask for, or that claims to
   * answer a ping we sent to a different peer.
   */
  acceptPong(peer: PeerId, pong: PongMessage, now: number): void {
    const sent = this.pending.get(pong.id);
    if (!sent || sent.peer !== peer) return;
    this.pending.delete(pong.id);

    const rtt = now - sent.t0;
    if (!Number.isFinite(rtt) || rtt < 0) return;
    const offset = pong.t1 - (sent.t0 + now) / 2;

    const list = this.samples.get(peer) ?? [];
    list.push({ rtt, offset });
    while (list.length > SAMPLE_COUNT) list.shift();
    this.samples.set(peer, list);
  }

  /** The best sample held for a peer: the one with the lowest round trip. */
  best(peer: PeerId): ClockSample | null {
    const list = this.samples.get(peer);
    if (!list || list.length === 0) return null;
    let best = list[0];
    for (const s of list) if (s.rtt < best.rtt) best = s;
    return best;
  }

  /** Round-trip time in milliseconds, or null before any reply. */
  rttTo(peer: PeerId): number | null {
    return this.best(peer)?.rtt ?? null;
  }

  /** How far ahead that peer's clock runs, or null before any reply. */
  offsetTo(peer: PeerId): number | null {
    return this.best(peer)?.offset ?? null;
  }

  /** How many exchanges have completed with a peer. */
  sampleCount(peer: PeerId): number {
    return this.samples.get(peer)?.length ?? 0;
  }

  /** Converts one of our timestamps into that peer's frame of reference. */
  toPeerTime(peer: PeerId, localTime: number): number {
    return localTime + (this.offsetTo(peer) ?? 0);
  }

  /** Converts one of their timestamps into ours. */
  toLocalTime(peer: PeerId, peerTime: number): number {
    return peerTime - (this.offsetTo(peer) ?? 0);
  }

  forget(peer: PeerId): void {
    this.samples.delete(peer);
    for (const [id, sent] of [...this.pending]) {
      if (sent.peer === peer) this.pending.delete(id);
    }
  }

  clear(): void {
    this.samples.clear();
    this.pending.clear();
  }
}
