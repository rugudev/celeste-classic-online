import { describe, it, expect } from 'vitest';
import { Pico8Audio } from '../src/engine/audio.ts';
import type { CartAudio } from '../src/engine/synth.ts';

/**
 * Enough of a cart to build a player. The synth itself is covered by
 * `audio-synth.test.ts`; what matters here is the state the UI reads.
 */
const cart: CartAudio = { sfx: [], music: [] };

describe('sound the browser has not allowed yet', () => {
  it('is not the same thing as sound the player turned off', () => {
    // Nothing has been let through, and nobody asked for silence: the sound
    // control has to say so rather than wear its "on" face over a silent page.
    expect(new Pico8Audio(cart).blocked).toBe(true);

    // Muted is a decision, not an obstacle. There is nothing to enable.
    expect(new Pico8Audio(cart, { muted: true }).blocked).toBe(false);
  });

  it('stops being blocked once the player chooses silence', () => {
    const audio = new Pico8Audio(cart);
    expect(audio.blocked).toBe(true);
    audio.setMuted(true);
    expect(audio.blocked).toBe(false);
  });

  it('asks for music it cannot play yet without complaining', () => {
    // The title screen calls this before any context exists. It has to be
    // remembered rather than thrown away or thrown over.
    const audio = new Pico8Audio(cart);
    expect(() => audio.music(0)).not.toThrow();
    expect(audio.blocked).toBe(true);
  });
});
