import { describe, it, expect } from 'vitest';
import { ClockSync, SAMPLE_COUNT } from '../src/net/clock.ts';

/**
 * Simulates one ping/pong exchange between a local clock and a peer whose
 * clock runs `trueOffset` ms ahead of ours, with distinct outbound/return
 * leg latencies.
 */
function exchange(
  clock: ClockSync,
  peer: string,
  sendAt: number,
  trueOffset: number,
  outboundMs: number,
  returnMs: number,
): void {
  const ping = clock.createPing(peer, sendAt);
  const peerSeesAt = sendAt + outboundMs + trueOffset;
  const pong = clock.createPong(ping, peerSeesAt);
  const arrivesAt = sendAt + outboundMs + returnMs;
  clock.acceptPong(peer, pong, arrivesAt);
}

describe('ClockSync', () => {
  it('returns null before any exchange has completed', () => {
    const clock = new ClockSync();
    expect(clock.rttTo('p1')).toBeNull();
    expect(clock.offsetTo('p1')).toBeNull();
    expect(clock.best('p1')).toBeNull();
    expect(clock.sampleCount('p1')).toBe(0);
  });

  it('recovers the exact offset when latency is symmetric', () => {
    const clock = new ClockSync();
    exchange(clock, 'host', 1000, 5000, 25, 25);

    expect(clock.rttTo('host')).toBe(50);
    expect(clock.offsetTo('host')).toBe(5000);
    expect(clock.toPeerTime('host', 2000)).toBe(7000);
    expect(clock.toLocalTime('host', 7000)).toBe(2000);
  });

  it('picks the lowest-RTT sample under asymmetric jitter', () => {
    const clock = new ClockSync();
    const trueOffset = -1250;

    // Several queued/asymmetric exchanges with large error, plus one clean fast one.
    exchange(clock, 'host', 1000, trueOffset, 120, 20); // rtt 140, err +50
    exchange(clock, 'host', 2000, trueOffset, 15, 95); // rtt 110, err -40
    exchange(clock, 'host', 3000, trueOffset, 18, 22); // rtt 40,  err -2  <-- fastest
    exchange(clock, 'host', 4000, trueOffset, 80, 15); // rtt 95,  err +32.5
    exchange(clock, 'host', 5000, trueOffset, 30, 60); // rtt 90,  err -15

    expect(clock.sampleCount('host')).toBe(5);
    expect(clock.rttTo('host')).toBe(40);
    expect(clock.offsetTo('host')).toBeCloseTo(trueOffset - 2, 5);
  });

  it('keeps only the most recent SAMPLE_COUNT samples per peer', () => {
    const clock = new ClockSync();
    // First exchange is very fast (rtt 10).
    exchange(clock, 'host', 0, 100, 5, 5);
    expect(clock.rttTo('host')).toBe(10);

    // Push SAMPLE_COUNT slower exchanges (rtt 60) so the first one ages out.
    for (let i = 1; i <= SAMPLE_COUNT; i++) {
      exchange(clock, 'host', i * 1000, 100, 30, 30);
    }

    expect(clock.sampleCount('host')).toBe(SAMPLE_COUNT);
    expect(clock.rttTo('host')).toBe(60);
  });

  it('ignores unsolicited pongs, wrong-peer pongs, duplicate replies and negative RTTs', () => {
    const clock = new ClockSync();

    // Unsolicited.
    clock.acceptPong('p1', { t: 'pong', id: 99, t0: 0, t1: 0 }, 10);
    expect(clock.sampleCount('p1')).toBe(0);

    // Wrong peer answering p1's ping.
    const ping = clock.createPing('p1', 100);
    clock.acceptPong('p2', { t: 'pong', id: ping.id, t0: ping.t0, t1: 110 }, 120);
    expect(clock.sampleCount('p1')).toBe(0);
    expect(clock.sampleCount('p2')).toBe(0);

    // Genuine reply accepted, duplicate ignored.
    clock.acceptPong('p1', { t: 'pong', id: ping.id, t0: ping.t0, t1: 110 }, 120);
    clock.acceptPong('p1', { t: 'pong', id: ping.id, t0: ping.t0, t1: 110 }, 121);
    expect(clock.sampleCount('p1')).toBe(1);

    // Negative RTT rejected.
    const bad = clock.createPing('p1', 500);
    clock.acceptPong('p1', { t: 'pong', id: bad.id, t0: bad.t0, t1: 495 }, 490);
    expect(clock.sampleCount('p1')).toBe(1);
  });

  it('forgets one peer or clears all peers cleanly', () => {
    const clock = new ClockSync();
    exchange(clock, 'a', 0, 10, 10, 10);
    exchange(clock, 'b', 0, 20, 15, 15);
    const pending = clock.createPing('a', 1000);

    clock.forget('a');
    expect(clock.rttTo('a')).toBeNull();
    expect(clock.rttTo('b')).toBe(30);
    // Pending ping for 'a' was also dropped.
    clock.acceptPong('a', { t: 'pong', id: pending.id, t0: pending.t0, t1: 1010 }, 1020);
    expect(clock.rttTo('a')).toBeNull();

    clock.clear();
    expect(clock.rttTo('b')).toBeNull();
  });
});
