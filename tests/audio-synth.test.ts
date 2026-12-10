import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  keyToFreq,
  nextPatternIndex,
  patternTicks,
  renderSfx,
  samplesToSeconds,
  sfxEndNote,
  sfxHasLoop,
  sfxSpeed,
  FIELDS_PER_NOTE,
  INST_NOISE,
  NOTES_PER_SFX,
  P8_SAMPLE_RATE,
  SAMPLES_PER_TICK,
  SONG_LOOP_END,
  SONG_LOOP_START,
  SONG_STOP,
  type CartAudio,
  type MusicPattern,
  type Sfx,
} from '../src/engine/synth.ts';

/** `[pitch, waveform, volume, effect]` per note, zero-padded to 32 notes. */
type Note = [number, number, number, number];

function makeSfx(
  notes: Note[],
  header: { speed?: number; loopStart?: number; loopEnd?: number } = {},
): Sfx {
  const flat = new Array<number>(NOTES_PER_SFX * FIELDS_PER_NOTE).fill(0);
  notes.forEach((note, i) => {
    for (let f = 0; f < FIELDS_PER_NOTE; f++) flat[i * FIELDS_PER_NOTE + f] = note[f];
  });
  return {
    speed: header.speed ?? 1,
    loopStart: header.loopStart ?? 0,
    loopEnd: header.loopEnd ?? 0,
    notes: flat,
  };
}

/** A note at concert A, full volume, with no effect. */
function tone(waveform = 0, effect = 0): Note {
  return [33, waveform, 7, effect];
}

function peak(pcm: Float32Array): number {
  let max = 0;
  for (const v of pcm) max = Math.max(max, Math.abs(v));
  return max;
}

function rms(pcm: Float32Array, from = 0, to = pcm.length): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += pcm[i] * pcm[i];
  return Math.sqrt(sum / Math.max(1, to - from));
}

function row(channels: number[], flags = 0): MusicPattern {
  return { flags, channels };
}

describe('keyToFreq', () => {
  it('puts concert A at pitch 33', () => {
    expect(keyToFreq(33)).toBeCloseTo(440, 6);
  });

  it('is one octave per twelve steps', () => {
    expect(keyToFreq(21)).toBeCloseTo(220, 6);
    expect(keyToFreq(45)).toBeCloseTo(880, 6);
  });

  it('spans PICO-8s whole range', () => {
    expect(keyToFreq(0)).toBeCloseTo(65.406, 3);
    expect(keyToFreq(63)).toBeCloseTo(2489.016, 3);
  });
});

describe('sfx headers', () => {
  it('treats a zero speed as the fastest', () => {
    expect(sfxSpeed(makeSfx([], { speed: 0 }))).toBe(1);
    expect(sfxSpeed(makeSfx([], { speed: 7 }))).toBe(7);
  });

  it('only counts a loop when the end is past the start', () => {
    expect(sfxHasLoop(makeSfx([], { loopStart: 0, loopEnd: 32 }))).toBe(true);
    expect(sfxHasLoop(makeSfx([], { loopStart: 0, loopEnd: 0 }))).toBe(false);
    expect(sfxHasLoop(makeSfx([], { loopStart: 8, loopEnd: 4 }))).toBe(false);
  });
});

describe('sfxEndNote', () => {
  it('stops after the last note that has volume', () => {
    expect(sfxEndNote(makeSfx([tone(), tone(), tone()]))).toBe(3);
  });

  it('is zero when nothing is audible', () => {
    expect(sfxEndNote(makeSfx([[33, 0, 0, 0]]))).toBe(0);
  });

  it('honours a loop start used as an early end marker', () => {
    const sfx = makeSfx(
      Array.from({ length: 10 }, () => tone()),
      { loopStart: 5, loopEnd: 0 },
    );
    expect(sfxEndNote(sfx)).toBe(5);
  });

  it('runs the full 32 notes when the sfx loops', () => {
    const sfx = makeSfx([tone(), tone()], { loopStart: 0, loopEnd: 32 });
    expect(sfxEndNote(sfx)).toBe(NOTES_PER_SFX);
  });
});

describe('patternTicks', () => {
  const looping8 = makeSfx([tone()], { speed: 8, loopStart: 0, loopEnd: 32 });
  const looping16 = makeSfx([tone()], { speed: 16, loopStart: 0, loopEnd: 32 });
  const oneShot32 = makeSfx(
    Array.from({ length: 32 }, () => tone()),
    { speed: 32 },
  );

  it('takes its length from the leftmost channel that does not loop', () => {
    const sfxList = [looping8, oneShot32];
    expect(patternTicks(row([0, 1, -1, -1]), sfxList)).toBe(32 * 32);
  });

  it('falls back to the slowest channel when every channel loops', () => {
    const sfxList = [looping8, looping16];
    expect(patternTicks(row([0, 1, -1, -1]), sfxList)).toBe(32 * 16);
  });

  it('is zero for a row with nothing on it', () => {
    expect(patternTicks(row([-1, -1, -1, -1]), [looping8])).toBe(0);
  });
});

describe('nextPatternIndex', () => {
  it('walks forwards by default', () => {
    const song = [row([0]), row([0]), row([0])];
    expect(nextPatternIndex(0, song)).toBe(1);
  });

  it('jumps back to the loop start at the end of a loop', () => {
    const song = [row([0]), row([0], SONG_LOOP_START), row([0]), row([0], SONG_LOOP_END), row([0])];
    expect(nextPatternIndex(3, song)).toBe(1);
  });

  it('stops on a stop flag', () => {
    const song = [row([0]), row([0], SONG_STOP), row([0])];
    expect(nextPatternIndex(1, song)).toBe(-1);
  });

  it('stops when it runs off the end of the table', () => {
    expect(nextPatternIndex(1, [row([0]), row([0])])).toBe(-1);
    expect(nextPatternIndex(9, [row([0])])).toBe(-1);
  });
});

describe('renderSfx', () => {
  it('lasts one note times its speed times 183 samples', () => {
    const pcm = renderSfx(makeSfx([tone(), tone()], { speed: 4 }));
    expect(pcm).toHaveLength(2 * 4 * SAMPLES_PER_TICK);
    expect(samplesToSeconds(pcm.length)).toBeCloseTo((2 * 4 * 183) / 22050, 9);
  });

  it('renders exactly the number of ticks it is asked for', () => {
    const pcm = renderSfx(makeSfx([tone()], { speed: 2 }), { ticks: 100 });
    expect(pcm).toHaveLength(100 * SAMPLES_PER_TICK);
  });

  it('is silent when every note has zero volume', () => {
    const pcm = renderSfx(
      makeSfx(
        [
          [33, 0, 0, 0],
          [40, 2, 0, 0],
        ],
        { speed: 4 },
      ),
      { ticks: 8 },
    );
    expect(peak(pcm)).toBe(0);
  });

  it('stays inside [-1, 1] and never produces NaN', () => {
    const pcm = renderSfx(
      makeSfx(
        Array.from({ length: 8 }, (_, i) => tone(i, 0)),
        { speed: 8 },
      ),
    );
    expect(pcm.every((v) => Number.isFinite(v) && v >= -1 && v <= 1)).toBe(true);
    expect(peak(pcm)).toBeGreaterThan(0);
  });

  it('gives every instrument a voice', () => {
    for (let waveform = 0; waveform < 8; waveform++) {
      const pcm = renderSfx(makeSfx([tone(waveform)], { speed: 8 }), { seed: 11 });
      expect(peak(pcm), `instrument ${waveform} is silent`).toBeGreaterThan(0.01);
    }
  });

  it('renders the same sound twice from the same seed', () => {
    const noisy = makeSfx([tone(INST_NOISE), tone(INST_NOISE)], { speed: 8 });
    expect(Array.from(renderSfx(noisy, { seed: 4 }))).toEqual(
      Array.from(renderSfx(noisy, { seed: 4 })),
    );
  });

  it('varies the noise instrument with the seed', () => {
    const noisy = makeSfx([tone(INST_NOISE)], { speed: 16 });
    expect(Array.from(renderSfx(noisy, { seed: 1 }))).not.toEqual(
      Array.from(renderSfx(noisy, { seed: 2 })),
    );
  });

  describe('effects', () => {
    const SPEED = 16;

    it('fades out across the note', () => {
      const pcm = renderSfx(makeSfx([tone(0, 5)], { speed: SPEED }));
      const quarter = Math.floor(pcm.length / 4);
      expect(rms(pcm, 0, quarter)).toBeGreaterThan(rms(pcm, pcm.length - quarter) * 4);
    });

    it('fades in across the note', () => {
      const pcm = renderSfx(makeSfx([tone(0, 4)], { speed: SPEED }));
      const quarter = Math.floor(pcm.length / 4);
      expect(rms(pcm, pcm.length - quarter)).toBeGreaterThan(rms(pcm, 0, quarter) * 4);
    });

    it('drops the pitch to nothing across the note', () => {
      // A falling pitch crosses zero less often as the note goes on.
      const pcm = renderSfx(makeSfx([tone(0, 3)], { speed: SPEED }));
      const crossings = (from: number, to: number): number => {
        let n = 0;
        for (let i = from + 1; i < to; i++) if (pcm[i - 1] < 0 !== pcm[i] < 0) n++;
        return n;
      };
      const half = Math.floor(pcm.length / 2);
      expect(crossings(0, half)).toBeGreaterThan(crossings(half, pcm.length));
    });

    it('slides from the previous note rather than the next', () => {
      // Second note slides; it should start near the first note's pitch, so
      // the two halves of it differ in how often the wave crosses zero.
      const sfx = makeSfx(
        [
          [21, 0, 7, 0],
          [45, 0, 7, 1],
        ],
        { speed: SPEED },
      );
      const pcm = renderSfx(sfx);
      const note = pcm.length / 2;
      const crossings = (from: number, to: number): number => {
        let n = 0;
        for (let i = from + 1; i < to; i++) if (pcm[i - 1] < 0 !== pcm[i] < 0) n++;
        return n;
      };
      const quarter = Math.floor(note / 4);
      expect(crossings(note, note + quarter)).toBeLessThan(
        crossings(pcm.length - quarter, pcm.length),
      );
    });
  });

  it('loops a short sfx to fill a longer run', () => {
    // Two audible notes, looping, asked for eight notes' worth: the whole
    // buffer should have sound in it rather than six notes of silence.
    const sfx = makeSfx([tone(), tone()], { speed: 4, loopStart: 0, loopEnd: 2 });
    const pcm = renderSfx(sfx, { ticks: 8 * 4, loop: true });
    const tail = pcm.subarray(pcm.length - 4 * SAMPLES_PER_TICK);
    expect(peak(tail)).toBeGreaterThan(0.01);
  });

  it('leaves the tail silent when looping is off', () => {
    const sfx = makeSfx([tone(), tone()], { speed: 4, loopStart: 0, loopEnd: 2 });
    const pcm = renderSfx(sfx, { ticks: 8 * 4, loop: false });
    const tail = pcm.subarray(pcm.length - 4 * SAMPLES_PER_TICK);
    expect(peak(tail)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// The real extracted cart
// ---------------------------------------------------------------------------

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function loadCartAudio(): CartAudio {
  return JSON.parse(readFileSync(resolve(root, 'public/assets/sfx.json'), 'utf8')) as CartAudio;
}

describe('the extracted cart audio', () => {
  const audio = loadCartAudio();

  it('has a full sfx bank and song table', () => {
    expect(audio.sfx).toHaveLength(64);
    expect(audio.music.length).toBeGreaterThan(0);
    for (const pattern of audio.music) {
      expect(pattern.channels).toHaveLength(4);
    }
  });

  /** Every sound the ported game actually asks for, by its cart index. */
  const GAME_SFX = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 13, 14, 15, 16, 23, 35, 37, 38, 51, 54, 55];

  it.each(GAME_SFX)('renders sfx %i as audible, finite, one-shot sound', (n) => {
    const sfx = audio.sfx[n];
    const pcm = renderSfx(sfx, { seed: n + 1 });

    expect(pcm.length).toBe(sfxEndNote(sfx) * sfxSpeed(sfx) * SAMPLES_PER_TICK);
    expect(pcm.every((v) => Number.isFinite(v) && v >= -1 && v <= 1)).toBe(true);
    expect(peak(pcm)).toBeGreaterThan(0.01);
    // Nothing the game plays as a one-shot should outstay a few seconds.
    expect(samplesToSeconds(pcm.length)).toBeLessThan(3);
  });

  /** The rows the cart's `music()` calls start from. */
  const SONGS = [0, 10, 20, 30, 40];

  it.each(SONGS)('song at row %i has length and loops back on itself', (start) => {
    let at = start;
    const visited: number[] = [];

    while (at >= 0 && !visited.includes(at) && visited.length < 64) {
      visited.push(at);
      expect(patternTicks(audio.music[at], audio.sfx)).toBeGreaterThan(0);
      at = nextPatternIndex(at, audio.music);
    }

    expect(visited.length).toBeGreaterThan(0);
    // It must come back round rather than run off the end of the table.
    expect(visited).toContain(at);
  });

  it('renders a song row on every channel it uses', () => {
    const pattern = audio.music[SONGS[1]];
    const ticks = patternTicks(pattern, audio.sfx);
    const expected = ticks * SAMPLES_PER_TICK;

    const used = pattern.channels.filter((index) => index >= 0);
    expect(used.length).toBeGreaterThan(0);

    for (const index of used) {
      const pcm = renderSfx(audio.sfx[index], { ticks, loop: true, seed: index + 1 });
      // Channels stay the same length so a row's parts line up exactly.
      expect(pcm).toHaveLength(expected);
      expect(pcm.every((v) => Number.isFinite(v))).toBe(true);
      expect(peak(pcm)).toBeGreaterThan(0.01);
    }
  });

  it('renders at PICO-8s own sample rate', () => {
    expect(P8_SAMPLE_RATE).toBe(22050);
    expect(SAMPLES_PER_TICK).toBe(183);
  });
});
