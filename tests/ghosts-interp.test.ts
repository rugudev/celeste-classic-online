import { describe, it, expect } from 'vitest';
import { TICK_MS } from '../src/engine/loop.ts';
import { INTERP_DELAY_MS, SnapshotBuffer } from '../src/ghosts/interp.ts';
import {
  BAD_LINK,
  BAD_RELIABLE_LINK,
  PERFECT_LINK,
  ROUGH_LINK,
  TRYSTERO_LINK,
  ReplaySender,
  type LinkConditions,
} from '../src/ghosts/replay.ts';
import type { Snapshot } from '../src/ghosts/snapshot.ts';

function snap(over: Partial<Snapshot> = {}): Snapshot {
  return {
    frame: 0,
    room: 0,
    x: 0,
    y: 0,
    spr: 1,
    flipX: false,
    djump: 1,
    dashing: false,
    dead: false,
    ...over,
  };
}

describe('play-out delay', () => {
  it('returns nothing until something arrives', () => {
    expect(new SnapshotBuffer().sample(1000)).toBeNull();
  });

  it('draws the past, not the present', () => {
    const b = new SnapshotBuffer();
    b.push(snap({ frame: 0, x: 0 }), 1000);
    b.push(snap({ frame: 1, x: 20 }), 1100);
    // At t=1100 the play-out point is 1000, so the ghost is still at the
    // start even though a newer snapshot is already in hand.
    expect(b.sample(1100)?.x).toBe(0);
    // And half way between them one 20 Hz frame later.
    expect(b.sample(1150)?.x).toBeCloseTo(10, 6);
  });

  it('interpolates linearly between two snapshots', () => {
    const b = new SnapshotBuffer();
    b.push(snap({ frame: 0, x: 0, y: 20 }), 0);
    b.push(snap({ frame: 1, x: 40, y: 60 }), 100);
    const at = (p: number) => b.sample(p * 100 + INTERP_DELAY_MS);
    expect(at(0)?.x).toBeCloseTo(0, 6);
    expect(at(0.25)?.x).toBeCloseTo(10, 6);
    expect(at(0.5)?.x).toBeCloseTo(20, 6);
    expect(at(0.5)?.y).toBeCloseTo(40, 6);
    expect(at(1)?.x).toBeCloseTo(40, 6);
  });

  it('holds at the newest snapshot rather than extrapolating past it', () => {
    const b = new SnapshotBuffer();
    b.push(snap({ frame: 0, x: 0 }), 0);
    b.push(snap({ frame: 1, x: 10 }), 100);
    // Long after the last snapshot: guessing ahead would overshoot walls.
    expect(b.sample(5000)?.x).toBe(10);
  });

  it('carries the non-interpolated fields from the earlier snapshot', () => {
    const b = new SnapshotBuffer();
    b.push(snap({ frame: 0, spr: 3, flipX: true, djump: 0 }), 0);
    b.push(snap({ frame: 1, x: 10, spr: 4, flipX: false, djump: 1 }), 100);
    const s = b.sample(50 + INTERP_DELAY_MS);
    expect(s).toMatchObject({ spr: 3, flipX: true, djump: 0 });
  });
});

describe('snapping instead of sliding', () => {
  const cases: ReadonlyArray<readonly [string, Partial<Snapshot>]> = [
    ['a room change', { room: 1, x: 120 }],
    ['a death', { dead: true }],
    ['a respawn teleport', { x: 100, y: 100 }],
  ];

  it.each(cases)('cuts through %s', (_label, change) => {
    const b = new SnapshotBuffer();
    b.push(snap({ frame: 0, x: 0, y: 0 }), 0);
    b.push(snap({ frame: 1, ...change }), 100);
    // Mid-way it must still show the first snapshot, not a blend.
    const mid = b.sample(50 + INTERP_DELAY_MS);
    expect(mid?.x).toBe(0);
    expect(mid?.y).toBe(0);
    expect(mid?.room).toBe(0);
    // Once past, it shows the second outright.
    const after = b.sample(100 + INTERP_DELAY_MS);
    expect(after).toMatchObject(change);
  });

  it('still slides through ordinary movement', () => {
    const b = new SnapshotBuffer();
    b.push(snap({ frame: 0, x: 0 }), 0);
    b.push(snap({ frame: 1, x: 6 }), 100);
    expect(b.sample(50 + INTERP_DELAY_MS)?.x).toBeCloseTo(3, 6);
  });
});

describe('unreliable delivery', () => {
  it('accepts snapshots that arrive out of order', () => {
    const b = new SnapshotBuffer();
    b.push(snap({ frame: 0, x: 0 }), 0);
    b.push(snap({ frame: 2, x: 20 }), 200);
    b.push(snap({ frame: 1, x: 10 }), 100); // late
    expect(b.size).toBe(3);
    expect(b.sample(150 + INTERP_DELAY_MS)?.x).toBeCloseTo(15, 6);
  });

  it('ignores a repeat of a frame it already holds', () => {
    const b = new SnapshotBuffer();
    b.push(snap({ frame: 0, x: 0 }), 0);
    b.push(snap({ frame: 1, x: 10 }), 100);
    b.push(snap({ frame: 1, x: 999 }), 100);
    expect(b.size).toBe(2);
    expect(b.sample(100 + INTERP_DELAY_MS)?.x).toBe(10);
  });

  it('interpolates across a gap left by a dropped packet', () => {
    const b = new SnapshotBuffer();
    b.push(snap({ frame: 0, x: 0 }), 0);
    // frame 1 never arrives
    b.push(snap({ frame: 2, x: 20 }), 100);
    expect(b.sample(50 + INTERP_DELAY_MS)?.x).toBeCloseTo(10, 6);
  });

  it('prunes history but keeps enough to interpolate', () => {
    const b = new SnapshotBuffer();
    for (let i = 0; i < 400; i++) b.push(snap({ frame: i, x: i }), i * 50);
    b.sample(400 * 50);
    expect(b.size).toBeLessThan(100);
    expect(b.sample(300 * 50 + INTERP_DELAY_MS)).not.toBeNull();
  });

  it('caps buffered history even when sample() is never called, as in a hidden tab', () => {
    const b = new SnapshotBuffer();
    for (let i = 0; i < 1000; i++) b.push(snap({ frame: i, x: i }), i * 50);
    expect(b.size).toBeLessThanOrEqual(256);
    expect(b.sample(999 * 50 + INTERP_DELAY_MS)?.x).toBe(999);
  });
});

describe('smoothness through a simulated link', () => {
  /**
   * A straight run at a steady 2px per tick - roughly the player's real top
   * speed - so any stutter shows up as an irregular per-frame delta.
   */
  function straightRun(ticks: number): Snapshot[] {
    return Array.from({ length: ticks }, (_, i) => snap({ frame: i, x: i * 2, y: 64 }));
  }

  /** Plays a run through a link and samples at 60 Hz, returning positions. */
  function playOut(link: LinkConditions, seed: number): number[] {
    const run = straightRun(300);
    const buffer = new SnapshotBuffer();
    const sender = new ReplaySender(run, buffer, { link, seed });
    sender.loop = false;
    const start = 10_000;
    sender.start(start);

    const xs: number[] = [];
    const frameMs = 1000 / 60;
    for (let t = start; t < start + run.length * TICK_MS + 500; t += frameMs) {
      sender.update(t);
      const s = buffer.sample(t);
      if (s) xs.push(s.x);
    }
    return xs;
  }

  /** Fraction of consecutive frame deltas that stay <= 2px. */
  function smoothFraction(xs: number[]): number {
    let smooth = 0;
    for (let i = 1; i < xs.length; i++) if (Math.abs(xs[i] - xs[i - 1]) <= 2) smooth++;
    return smooth / (xs.length - 1);
  }

  /** The largest jump between consecutive rendered frames. */
  function maxStep(xs: number[]): number {
    let worst = 0;
    for (let i = 1; i < xs.length; i++) worst = Math.max(worst, Math.abs(xs[i] - xs[i - 1]));
    return worst;
  }

  it('is smooth on a perfect link', () => {
    const xs = playOut(PERFECT_LINK, 1);
    expect(xs.length).toBeGreaterThan(300);
    // At 2px per 33ms tick, a 60 Hz frame should advance about 1px.
    expect(maxStep(xs)).toBeLessThan(2);
  });

  it('is smooth on a plausibly poor connection', () => {
    // Measured over 40 seeds: at worst 99.7% of frames advance <=2px, and
    // the worst single catch-up is 4.4px.
    for (let seed = 1; seed <= 8; seed++) {
      const xs = playOut(ROUGH_LINK, seed);
      expect(smoothFraction(xs), `seed ${seed}`).toBeGreaterThan(0.99);
      expect(maxStep(xs), `seed ${seed}`).toBeLessThan(6);
    }
  });

  /**
   * At 15% loss the buffer sometimes has nothing to interpolate across,
   * because several consecutive packets were dropped. It then holds and
   * catches up, which is the right call - extrapolating a platformer
   * overshoots walls. What matters is that this stays rare and bounded.
   */
  it('stays smooth ~97% of the time even at 15% loss, with bounded catch-ups', () => {
    // Measured over 40 seeds: smooth fraction 96.6% at worst, 98.6% median,
    // worst single catch-up 11.2px. Thresholds sit just outside those.
    for (let seed = 1; seed <= 8; seed++) {
      const xs = playOut(BAD_LINK, seed);
      expect(xs.length, `seed ${seed}`).toBeGreaterThan(300);
      expect(smoothFraction(xs), `seed ${seed} smooth fraction`).toBeGreaterThan(0.95);
      // Bounded: a catch-up, never a teleport across the room.
      expect(maxStep(xs), `seed ${seed}`).toBeLessThan(16);
    }
  });

  it('absorbs the jitter completely, so nothing useful arrives late', () => {
    // This is the claim the 100ms play-out delay exists to make: with
    // clock sync cancelling constant latency, +-60ms of jitter fits inside
    // the budget, so every delivered packet is still in time to be drawn.
    for (const seed of [1, 2, 3]) {
      const run = straightRun(300);
      const buffer = new SnapshotBuffer();
      const sender = new ReplaySender(run, buffer, { link: BAD_LINK, seed });
      sender.loop = false;
      sender.start(0);
      for (let t = 0; t < run.length * TICK_MS + 500; t += 16) sender.update(t);
      expect(sender.stats.late, `seed ${seed}`).toBe(0);
    }
  });

  it('never runs backwards, even with packets arriving out of order', () => {
    for (const seed of [1, 2, 3]) {
      const xs = playOut(BAD_LINK, seed);
      for (let i = 1; i < xs.length; i++) {
        expect(xs[i], `seed ${seed} frame ${i}`).toBeGreaterThanOrEqual(xs[i - 1]);
      }
    }
  });

  it('tracks the real path rather than drifting away from it', () => {
    const xs = playOut(BAD_LINK, 7);
    // The run ends at frame 299, x=598; holding the last snapshot lands there.
    expect(xs[xs.length - 1]).toBe(598);
  });

  /**
   * The browser gives us no unreliable channel: a WebRTC data channel, and
   * so Trystero, is reliable and ordered. A packet that would have been lost
   * is retransmitted instead, and everything behind it waits. These measure
   * that failure mode, which is the one that will actually happen.
   */
  describe('on a reliable, ordered channel', () => {
    it('still keeps ~98% of frames smooth at a realistic 3% trouble rate', () => {
      // Measured over 40 seeds: 98.7% smooth at worst, 99.1% median, worst
      // single catch-up 7.4px.
      for (let seed = 1; seed <= 8; seed++) {
        const xs = playOut(TRYSTERO_LINK, seed);
        expect(smoothFraction(xs), `seed ${seed}`).toBeGreaterThan(0.97);
        expect(maxStep(xs), `seed ${seed}`).toBeLessThan(10);
      }
    });

    it('degrades but does not fall apart when the link is awful', () => {
      // Measured over 40 seeds: 94.1% smooth at worst, 11.2px worst catch-up.
      for (let seed = 1; seed <= 8; seed++) {
        const xs = playOut(BAD_RELIABLE_LINK, seed);
        expect(smoothFraction(xs), `seed ${seed}`).toBeGreaterThan(0.92);
        expect(maxStep(xs), `seed ${seed}`).toBeLessThan(16);
      }
    });

    it('never runs backwards, because ordered delivery cannot reorder', () => {
      for (let seed = 1; seed <= 5; seed++) {
        const xs = playOut(TRYSTERO_LINK, seed);
        for (let i = 1; i < xs.length; i++) {
          expect(xs[i], `seed ${seed} frame ${i}`).toBeGreaterThanOrEqual(xs[i - 1]);
        }
      }
    });

    it('is the reason some packets now miss their moment', () => {
      // The headline difference from the lossy model, and worth asserting
      // rather than discovering later: a retransmit costs a whole round trip,
      // which the 100ms play-out delay does not fully cover. If live play ever
      // looks choppy, raising INTERP_DELAY_MS is the lever.
      const run = straightRun(300);
      let sawLate = 0;
      for (let seed = 1; seed <= 8; seed++) {
        const buffer = new SnapshotBuffer();
        const sender = new ReplaySender(run, buffer, { link: TRYSTERO_LINK, seed });
        sender.loop = false;
        sender.start(0);
        for (let t = 0; t < run.length * TICK_MS + 1500; t += 16) sender.update(t);
        expect(sender.stats.retransmitted).toBeGreaterThan(0);
        expect(sender.stats.dropped).toBe(0); // nothing is ever truly lost
        sawLate += sender.stats.late;
      }
      expect(sawLate).toBeGreaterThan(0);
    });

    it('delivers every packet, unlike a lossy link', () => {
      const run = straightRun(200);
      const buffer = new SnapshotBuffer();
      const sender = new ReplaySender(run, buffer, { link: BAD_RELIABLE_LINK, seed: 4 });
      sender.loop = false;
      sender.start(0);
      for (let t = 0; t < run.length * TICK_MS + 3000; t += 16) sender.update(t);
      expect(sender.stats.delivered).toBe(sender.stats.sent);
      expect(sender.stats.dropped).toBe(0);
    });
  });

  it('reports what the link did', () => {
    const run = straightRun(300);
    const buffer = new SnapshotBuffer();
    const sender = new ReplaySender(run, buffer, { link: BAD_LINK, seed: 3 });
    sender.loop = false;
    sender.start(0);
    for (let t = 0; t < run.length * TICK_MS + 500; t += 16) sender.update(t);

    expect(sender.stats.sent).toBeGreaterThan(100);
    expect(sender.stats.dropped).toBeGreaterThan(0);
    expect(sender.stats.delivered + sender.stats.dropped).toBe(sender.stats.sent);
    // 80ms + up to 60ms jitter stays inside the 100ms buffer most of the
    // time; a few arriving late is expected and is what the delay absorbs.
    expect(sender.stats.late).toBeLessThan(sender.stats.delivered / 2);
  });
});
