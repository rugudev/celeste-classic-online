/**
 * A PICO-8 sound synthesizer: cart sfx data in, PCM samples out.
 *
 * This is our own code (MIT). It is a software model of PICO-8's audio
 * hardware, not a copy of any sound: it reads the `speed`/`loop`/note tables
 * that `npm run extract` pulls out of the cart and works out what the console
 * would have put on its speaker.
 *
 * Nothing here touches the DOM or Web Audio, so a sound can be rendered and
 * asserted on in a unit test. `audio.ts` is the part that plays the result.
 *
 * Everything renders at PICO-8's native 22050 Hz. That is not just tidiness:
 * the noise instrument is a one-pole filter whose coefficient is derived from
 * the per-sample phase step, so rendering at another rate changes its timbre.
 * `AudioBuffer` resamples for us on playback instead.
 *
 * The oscillator shapes and effect behaviour follow Sam Hocevar's
 * reverse-engineering of PICO-8 in ZEPTO-8 (`src/synth.cpp`, `src/pico8/sfx.cpp`),
 * which derived them by matching frequency graphs of PICO-8's own WAV exports.
 * The constants below are the measured ones; the implementation is ours.
 */

/** PICO-8 mixes at 22050 Hz and gives each note 183 samples per speed unit. */
export const P8_SAMPLE_RATE = 22050;
export const SAMPLES_PER_TICK = 183;
/** A "tick" is one speed unit: 183/22050 s, near enough 1/120 s. */
export const TICK_SECONDS = SAMPLES_PER_TICK / P8_SAMPLE_RATE;

export const NOTES_PER_SFX = 32;
/** Each note is stored as pitch, waveform, volume, effect. */
export const FIELDS_PER_NOTE = 4;

/** Song row flags. */
export const SONG_LOOP_START = 0x1;
export const SONG_LOOP_END = 0x2;
export const SONG_STOP = 0x4;

export const INST_TRIANGLE = 0;
export const INST_TILTED_SAW = 1;
export const INST_SAW = 2;
export const INST_SQUARE = 3;
export const INST_PULSE = 4;
export const INST_ORGAN = 5;
export const INST_NOISE = 6;
export const INST_PHASER = 7;

const FX_NONE = 0;
const FX_SLIDE = 1;
const FX_VIBRATO = 2;
const FX_DROP = 3;
const FX_FADE_IN = 4;
const FX_FADE_OUT = 5;
const FX_ARP_FAST = 6;
const FX_ARP_SLOW = 7;

/**
 * Starting a note with the slide effect produces no audible bend in PICO-8,
 * so C-2 is taken to be the implicit "previous" note on a fresh channel.
 */
const SLIDE_START_KEY = 24;

/** A semitone, the depth of the vibrato effect. */
const SEMITONE = 1.0594630943592953;
/** Vibrato and the arpeggios run off a 7.5 Hz clock. */
const MODULATION_HZ = 7.5;

/** One sound effect, as stored in the cart. */
export interface Sfx {
  /** Ticks per note, 1 (fastest) to 255. 0 means the slot is unused. */
  readonly speed: number;
  readonly loopStart: number;
  readonly loopEnd: number;
  /** `NOTES_PER_SFX * FIELDS_PER_NOTE` values; see `FIELDS_PER_NOTE`. */
  readonly notes: readonly number[];
}

/** One row of the song table. */
export interface MusicPattern {
  readonly flags: number;
  /** sfx index per channel, or -1 where the channel is unused. */
  readonly channels: readonly number[];
}

export interface CartAudio {
  readonly sfx: readonly Sfx[];
  readonly music: readonly MusicPattern[];
}

/** PICO-8 pitch 0-63 to Hz. Pitch 33 is concert A. */
export function keyToFreq(key: number): number {
  return 440 * Math.pow(2, (key - 33) / 12);
}

/** A speed of 0 would divide by zero; PICO-8 treats anything below 1 as 1. */
export function sfxSpeed(sfx: Sfx): number {
  return Math.max(1, sfx.speed);
}

/** Looping is off when the start index is at or past the end index. */
export function sfxHasLoop(sfx: Sfx): boolean {
  return sfx.loopEnd > 0 && sfx.loopEnd > sfx.loopStart;
}

function noteField(sfx: Sfx, note: number, field: number): number {
  return sfx.notes[note * FIELDS_PER_NOTE + field] ?? 0;
}

const KEY = 0;
const WAVEFORM = 1;
const VOLUME = 2;
const EFFECT = 3;

/**
 * How many notes a one-shot `sfx()` call plays for.
 *
 * PICO-8 stops at the last note that has any volume, which is what lets a
 * three-note sound release its channel immediately instead of sitting through
 * 29 silent steps. A `loopStart` with no `loopEnd` is PICO-8's other way of
 * marking an early end.
 */
export function sfxEndNote(sfx: Sfx): number {
  let endNote = NOTES_PER_SFX;
  if (sfx.loopEnd === 0 && sfx.loopStart > 0) {
    endNote = Math.min(endNote, sfx.loopStart);
  }
  if (!sfxHasLoop(sfx)) {
    let lastAudible = 0;
    for (let n = 0; n < NOTES_PER_SFX; n++) {
      if (noteField(sfx, n, VOLUME) > 0) lastAudible = Math.min(NOTES_PER_SFX, n + 1);
    }
    endNote = Math.min(endNote, lastAudible);
  }
  return endNote;
}

/**
 * How long a song row lasts, in ticks.
 *
 * A row holds up to four sfx that may have completely different speeds, so
 * something has to decide when to move on. PICO-8 uses the leftmost channel
 * that does *not* loop, letting the looping ones repeat to fill the row. When
 * every channel loops there is no such anchor, so the slowest one wins and the
 * row lasts until all of them have played through at least once.
 */
export function patternTicks(pattern: MusicPattern, sfxList: readonly Sfx[]): number {
  let looping = -1;
  let noLoop = -1;

  for (let c = 0; c < 4; c++) {
    const index = pattern.channels[c] ?? -1;
    if (index < 0) continue;
    const sfx = sfxList[index];
    if (!sfx) continue;
    const speed = sfxSpeed(sfx);

    if (sfxHasLoop(sfx)) {
      looping = Math.max(looping, NOTES_PER_SFX * speed);
    } else {
      let endNote = NOTES_PER_SFX;
      if (sfx.loopEnd === 0 && sfx.loopStart > 0) endNote = Math.min(endNote, sfx.loopStart);
      noLoop = endNote * speed;
      break;
    }
  }

  return noLoop > 0 ? noLoop : Math.max(0, looping);
}

/**
 * The row to play after `index`, or -1 to stop.
 *
 * On a loop-end row PICO-8 walks *backwards* to the nearest loop-start row,
 * which is how a song repeats without storing a target.
 */
export function nextPatternIndex(index: number, patterns: readonly MusicPattern[]): number {
  const pattern = patterns[index];
  if (!pattern) return -1;
  if ((pattern.flags & SONG_STOP) !== 0) return -1;

  if ((pattern.flags & SONG_LOOP_END) !== 0) {
    let at = index;
    while (at > 0 && ((patterns[at]?.flags ?? 0) & SONG_LOOP_START) === 0) at--;
    return at;
  }

  const next = index + 1;
  return next < patterns.length ? next : -1;
}

// ---------------------------------------------------------------------------
// Oscillators
// ---------------------------------------------------------------------------

/** Deterministic noise, so that rendering the same sfx twice is reproducible. */
function makeRandom(seed: number): () => number {
  let state = seed | 0 || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) | 0;
    return (state >>> 8) / 0x1000000;
  };
}

interface NoiseState {
  lastPhase: number;
  lastSample: number;
  random: () => number;
}

/**
 * Noise is white noise through a one-pole lowpass whose cutoff tracks the
 * phase step, scaled so that the top of the pitch range is unfiltered.
 */
const NOISE_SCALE = P8_SAMPLE_RATE / keyToFreq(63);

function frac(v: number): number {
  return v - Math.floor(v);
}

/**
 * One sample of an instrument at accumulated phase `phase` (in cycles).
 *
 * The amplitudes differ per instrument on real hardware - a square is quieter
 * than a triangle - so the measured multipliers are kept rather than
 * normalised.
 *
 * The noiz/buzz/detune/reverb filters PICO-8 gained in 0.2.0 are not modelled:
 * this cart predates them, and the header byte it does use (the sfx editor's
 * view mode) decodes to "no filters" regardless.
 */
export function instrumentSample(
  instrument: number,
  phase: number,
  key: number,
  noise: NoiseState,
): number {
  const t = frac(phase);

  switch (instrument) {
    case INST_TRIANGLE:
      return (1 - Math.abs(4 * t - 2)) * 0.5;

    case INST_TILTED_SAW: {
      const tilt = 0.875;
      const v = t < tilt ? (2 * t) / tilt - 1 : (2 * (1 - t)) / (1 - tilt) - 1;
      return v * 0.5;
    }

    case INST_SAW:
      return 0.653 * (t < 0.5 ? t : t - 1);

    case INST_SQUARE:
      return t < 0.5 ? 0.25 : -0.25;

    case INST_PULSE:
      return t < 0.316 ? 0.25 : -0.25;

    case INST_ORGAN:
      // Two triangles of different widths back to back.
      return (t < 0.5 ? 3 - Math.abs(24 * t - 6) : 1 - Math.abs(16 * t - 12)) / 9;

    case INST_NOISE: {
      // Guarded because phase is rewound between notes, which would otherwise
      // make the step negative and the filter unstable.
      const step = Math.max(0, phase - noise.lastPhase) * NOISE_SCALE;
      const sample = (noise.lastSample + step * (noise.random() * 2 - 1)) / (1 + step);
      noise.lastPhase = phase;
      noise.lastSample = sample;
      // Low notes are louder, which keeps them audible through the filter.
      const tilt = 1 - key / 63;
      return sample * 1.5 * (1 + tilt * tilt);
    }

    case INST_PHASER: {
      // Two triangles a whisker apart in frequency, beating against each other.
      const detuned = phase * (109 / 110);
      return (2 - Math.abs(8 * t - 4) + (1 - Math.abs(4 * frac(detuned) - 2))) / 6;
    }

    default:
      return 0;
  }
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/**
 * PICO-8 crossfades roughly 8 ms of the previous note's waveform over a new
 * one to hide the discontinuity. Smoothing the applied gain over 1.5 ms is a
 * cheaper stand-in that removes the clicks without audibly softening attacks.
 */
const GAIN_SMOOTHING_SECONDS = 0.0015;
const GAIN_SMOOTHING = 1 - Math.exp(-1 / (GAIN_SMOOTHING_SECONDS * P8_SAMPLE_RATE));
/** Below this the tail of a note has decayed; stop generating and save the work. */
const SILENCE = 1 / 4096;

export interface RenderOptions {
  /**
   * How long to render for, in ticks. Defaults to the sfx's own one-shot
   * length; music passes the length of the song row instead.
   */
  ticks?: number;
  /** Whether loop points apply. Music loops short sfx to fill a row. */
  loop?: boolean;
  /** Seed for the noise instrument. */
  seed?: number;
}

/**
 * Renders one sfx to mono PCM at `P8_SAMPLE_RATE`, in [-1, 1].
 *
 * Samples are produced one at a time, exactly as PICO-8 does it, because the
 * effects are defined against the playback position: vibrato and the arpeggios
 * run off wall-clock time within the note, and slide interpolates from the
 * previous note's pitch and volume.
 */
export function renderSfx(sfx: Sfx, options: RenderOptions = {}): Float32Array {
  const speed = sfxSpeed(sfx);
  const ticks = options.ticks ?? sfxEndNote(sfx) * speed;
  const total = Math.max(0, Math.round(ticks * SAMPLES_PER_TICK));
  const out = new Float32Array(total);
  if (total === 0) return out;

  // `offset` counts notes, so one sample is this much of a note.
  const notesPerSample = 1 / (SAMPLES_PER_TICK * speed);
  // Turns a note position into elapsed seconds, for the time-based effects.
  const secondsPerNote = speed * TICK_SECONDS;

  const looping = options.loop === true && sfxHasLoop(sfx);
  const loopRange = sfx.loopEnd - sfx.loopStart;

  const noise: NoiseState = {
    lastPhase: 0,
    lastSample: 0,
    random: makeRandom(options.seed ?? 1),
  };

  let offset = 0;
  let phase = 0;
  let gain = 0;
  let prevKey = SLIDE_START_KEY;
  let prevVolume = 0;

  // Held across silent notes so their tail decays with the right voice.
  let instrument = INST_TRIANGLE;
  let freq = keyToFreq(SLIDE_START_KEY);
  let key = SLIDE_START_KEY;
  let lastInstrument = -1;
  let lastFreq = 0;

  for (let i = 0; i < total; i++) {
    let nextOffset = offset + notesPerSample;
    if (looping && nextOffset >= sfx.loopEnd) {
      nextOffset = ((nextOffset - sfx.loopStart) % loopRange) + sfx.loopStart;
    }

    const note = Math.floor(offset);
    let target = 0;

    if (note < NOTES_PER_SFX) {
      const noteKey = noteField(sfx, note, KEY);
      const noteVolume = noteField(sfx, note, VOLUME) / 7;

      if (noteVolume > 0) {
        key = noteKey;
        instrument = noteField(sfx, note, WAVEFORM) & 7;
        freq = keyToFreq(noteKey);
        target = noteVolume;

        const withinNote = frac(offset);
        const seconds = offset * secondsPerNote;

        switch (noteField(sfx, note, EFFECT)) {
          case FX_NONE:
            break;

          case FX_SLIDE:
            // Documented as sliding *to* the next note; it is actually *from*
            // the previous one.
            freq = keyToFreq(prevKey) + (freq - keyToFreq(prevKey)) * withinNote;
            if (prevVolume > 0) target = prevVolume + (target - prevVolume) * withinNote;
            break;

          case FX_VIBRATO: {
            // A triangle between -0.25 and 0.25, bending up by a semitone.
            const bend = Math.abs(frac(MODULATION_HZ * seconds) - 0.5) - 0.25;
            freq += (freq * SEMITONE - freq) * bend;
            break;
          }

          case FX_DROP:
            freq *= 1 - withinNote;
            break;

          case FX_FADE_IN:
            target *= withinNote;
            break;

          case FX_FADE_OUT:
            target *= 1 - withinNote;
            break;

          case FX_ARP_FAST:
          case FX_ARP_SLOW: {
            // Cycle the group of four notes this one belongs to. Fast runs at
            // a quarter of the row, slow at an eighth, both halved when the
            // sfx is already quick.
            const divisor = noteField(sfx, note, EFFECT) === FX_ARP_FAST ? 4 : 8;
            const rate = (speed <= 8 ? 32 : 16) / divisor;
            const step = Math.floor(rate * MODULATION_HZ * seconds);
            const arpNote = (note & ~3) | (step & 3);
            freq = keyToFreq(noteField(sfx, arpNote, KEY));
            break;
          }
        }
      }
    }

    gain += (target - gain) * GAIN_SMOOTHING;

    if (gain > SILENCE || target > 0) {
      // Rewind the phase when the voice changes, both to match PICO-8's
      // behaviour at note edges and to stop it growing large enough to lose
      // precision over a long sound.
      const drift = Math.min(freq, lastFreq) * 0.01;
      if (instrument !== lastInstrument || Math.abs(freq - lastFreq) > drift) {
        phase = frac(phase);
      }
      phase += freq / P8_SAMPLE_RATE;
      const sample = instrumentSample(instrument, phase, key, noise) * gain;
      out[i] = sample < -1 ? -1 : sample > 1 ? 1 : sample;
    } else {
      gain = 0;
    }

    lastInstrument = instrument;
    lastFreq = freq;

    // The slide effect reads the previous note raw, silent ones included.
    if (note < NOTES_PER_SFX && Math.floor(nextOffset) !== note) {
      prevKey = noteField(sfx, note, KEY);
      prevVolume = noteField(sfx, note, VOLUME) / 7;
    }

    offset = nextOffset;
  }

  return out;
}

/** How long `renderSfx` output lasts, in seconds. */
export function samplesToSeconds(samples: number): number {
  return samples / P8_SAMPLE_RATE;
}
