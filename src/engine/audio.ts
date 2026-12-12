/**
 * The Web Audio side of the PICO-8 audio model: our own code (MIT).
 *
 * `synth.ts` turns cart data into PCM. This file owns the parts that need a
 * browser: the four hardware channels, the song sequencer, and the rules
 * PICO-8 uses to decide which channel a sound effect lands on.
 *
 * Two things shape the design.
 *
 * Browsers will not start an `AudioContext` until the user has interacted with
 * the page, and the title screen asks for music during boot. So the context is
 * created on the first gesture and a pending `music()` request is replayed
 * once it exists.
 *
 * PICO-8 only has four channels, and the cart reserves three of them for music
 * (`music(n, 0, 7)`). Every sound effect therefore shares the fourth, and a new
 * one cuts off whatever was playing. That is audible in normal play - a dash
 * clips the jump before it - so the channel model is emulated rather than
 * letting sounds pile up.
 */

import type { AudioSink } from '../game/types.ts';
import {
  nextPatternIndex,
  patternTicks,
  renderSfx,
  sfxSpeed,
  P8_SAMPLE_RATE,
  TICK_SECONDS,
  type CartAudio,
} from './synth.ts';

const CHANNELS = 4;

/** How far ahead song rows are queued, and how often we top that queue up. */
const LOOKAHEAD_SECONDS = 0.4;
const SCHEDULER_MS = 100;

/**
 * Cap on cached PCM, in samples (~32 MB as 32-bit floats). A song row can be
 * six seconds long on three channels, so the whole soundtrack does not fit;
 * the least recently used rows are dropped.
 */
const CACHE_SAMPLE_BUDGET = 8_000_000;

/** Headroom: four channels summed can exceed 1.0, as they do on real hardware. */
const DEFAULT_VOLUME = 0.7;

interface Channel {
  /** The sfx currently assigned, or -1 when idle. */
  sfx: number;
  /** Whether music owns this channel. */
  isMusic: boolean;
  source: AudioBufferSourceNode | null;
  /** Context time at which this channel frees up. */
  endsAt: number;
}

function stopSource(source: AudioBufferSourceNode): void {
  source.onended = null;
  try {
    source.stop();
  } catch {
    // Already stopped, or never started.
  }
  source.disconnect();
}

function resetChannel(channel: Channel): void {
  channel.source = null;
  channel.sfx = -1;
  channel.isMusic = false;
  channel.endsAt = 0;
}

export interface Pico8AudioOptions {
  /** Master volume, 0 to 1, where 1 is the cart's normal loudness. */
  volume?: number;
  muted?: boolean;
}

function clampVolume(volume: number): number {
  return Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1;
}

export class Pico8Audio implements AudioSink {
  private readonly data: CartAudio;
  /** The player's chosen volume, 0 to 1, before headroom is applied. */
  private level: number;

  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private musicGain: GainNode | null = null;

  private readonly channels: Channel[] = Array.from({ length: CHANNELS }, () => ({
    sfx: -1,
    isMusic: false,
    source: null,
    endsAt: 0,
  }));

  /** Rendered PCM, keyed by sfx and length. Insertion order is the LRU order. */
  private readonly cache = new Map<string, AudioBuffer>();
  private cachedSamples = 0;

  private musicRow = -1;
  private musicNextTime = 0;
  private musicMask = 0;
  private musicChannels = 0;
  private musicSources = new Set<AudioBufferSourceNode>();
  private scheduler: ReturnType<typeof setInterval> | null = null;
  private fadeOutTimer: ReturnType<typeof setTimeout> | null = null;

  /** A `music()` call that arrived before the context existed. */
  private pending: { row: number; fadeMs: number; mask: number } | null = null;

  private isMuted: boolean;
  private detach: (() => void) | null = null;

  constructor(data: CartAudio, options: Pico8AudioOptions = {}) {
    this.data = data;
    this.level = clampVolume(options.volume ?? 1);
    this.isMuted = options.muted ?? false;
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  /**
   * Starts listening for the first user gesture, which is the earliest moment
   * a browser will let audio play. Returns a function that stops listening.
   */
  attach(target: EventTarget = window): () => void {
    this.detach?.();

    const events = ['pointerdown', 'keydown', 'touchstart'] as const;
    const onGesture = (): void => {
      this.unlock();
    };
    for (const name of events) {
      target.addEventListener(name, onGesture, { passive: true });
    }

    const detach = (): void => {
      for (const name of events) target.removeEventListener(name, onGesture);
      if (this.detach === detach) this.detach = null;
    };
    this.detach = detach;
    return detach;
  }

  /**
   * Brings the audio context up, creating it the first time. Safe to call as
   * often as you like; browsers only honour it inside a gesture.
   */
  unlock(): void {
    if (!this.ctx) {
      const Ctor: typeof AudioContext | undefined =
        window.AudioContext ??
        // Older WebKit. Cast because the prefixed name is not in the DOM types.
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;

      let ctx: AudioContext;
      try {
        ctx = new Ctor();
      } catch {
        // Audio is never important enough to stop the game.
        return;
      }

      this.ctx = ctx;
      this.master = ctx.createGain();
      this.master.gain.value = this.isMuted ? 0 : this.gain;
      this.master.connect(ctx.destination);

      this.sfxGain = ctx.createGain();
      this.sfxGain.connect(this.master);

      this.musicGain = ctx.createGain();
      this.musicGain.connect(this.master);

      const pending = this.pending;
      this.pending = null;
      if (pending) this.music(pending.row, pending.fadeMs, pending.mask);
    }

    if (!this.isMuted && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {
        // Still locked; the next gesture will try again.
      });
    }
  }

  get muted(): boolean {
    return this.isMuted;
  }

  /**
   * Muting also suspends the context, so a muted player does not spend any
   * time rendering music they cannot hear.
   */
  setMuted(muted: boolean): void {
    this.isMuted = muted;
    const { ctx, master } = this;
    if (!ctx || !master) return;

    master.gain.cancelScheduledValues(ctx.currentTime);
    master.gain.value = muted ? 0 : this.gain;

    if (muted) {
      void ctx.suspend().catch(() => {});
    } else if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  }

  /** The player's volume, 0 to 1. */
  get volume(): number {
    return this.level;
  }

  /** Sets the volume, 0 to 1. Takes effect at once, and is kept while muted. */
  setVolume(volume: number): void {
    this.level = clampVolume(volume);
    const { ctx, master } = this;
    if (!ctx || !master || this.isMuted) return;
    master.gain.cancelScheduledValues(ctx.currentTime);
    master.gain.value = this.gain;
  }

  /** The master gain: the player's volume, scaled down to leave headroom. */
  private get gain(): number {
    return this.level * DEFAULT_VOLUME;
  }

  /** Silences everything and forgets the current song. */
  stop(): void {
    this.stopMusic();
    for (const channel of this.channels) {
      this.releaseChannel(channel);
    }
  }

  dispose(): void {
    this.detach?.();
    this.stop();
    this.cache.clear();
    this.cachedSamples = 0;
    const ctx = this.ctx;
    this.ctx = null;
    this.master = null;
    this.sfxGain = null;
    this.musicGain = null;
    if (ctx) void ctx.close().catch(() => {});
  }

  // -------------------------------------------------------------------------
  // port of: sfx
  // -------------------------------------------------------------------------

  /**
   * Plays a sound effect on the first channel PICO-8 would choose: one that is
   * idle or already playing this same sound, otherwise - every channel being
   * busy - the one running the fastest sfx, since that is the one about to
   * finish anyway.
   *
   * Looping sounds are played once through. The cart has none on the paths
   * `sfx()` reaches, and nothing would ever call `sfx(-1)` to stop them.
   */
  sfx(n: number): void {
    const { ctx, sfxGain } = this;
    if (!ctx || !sfxGain || n < 0 || n >= this.data.sfx.length) return;
    if (ctx.state !== 'running') return;

    const buffer = this.buffer(n, null);
    if (!buffer) return;

    const channel = this.pickChannel(n, ctx.currentTime);
    if (channel === null) return;

    // PICO-8 never lets the same sfx sound twice at once.
    for (const other of this.channels) {
      if (other.sfx === n && !other.isMusic) this.releaseChannel(other);
    }

    this.releaseChannel(channel);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(sfxGain);
    source.start();

    channel.sfx = n;
    channel.isMusic = false;
    channel.source = source;
    channel.endsAt = ctx.currentTime + buffer.duration;

    source.onended = (): void => {
      if (channel.source === source) {
        channel.source = null;
        channel.sfx = -1;
      }
    };
  }

  /**
   * Chooses a channel, preferring those music has not reserved. Stealing a
   * channel from music is not emulated: this cart reserves channels 0-2 with
   * `music(n, 0, 7)` and keeps the fourth for effects, so there is never any
   * contention to resolve.
   */
  private pickChannel(n: number, now: number): Channel | null {
    const reserved = this.musicMask | this.musicChannels;
    let candidates = this.channels.filter((_, i) => (reserved & (1 << i)) === 0);
    if (candidates.length === 0) candidates = this.channels;

    const idle = candidates.find((c) => c.source === null || c.endsAt <= now || c.sfx === n);
    if (idle) return idle;

    let best: Channel | null = null;
    let bestSpeed = Infinity;
    for (const channel of candidates) {
      const sfx = this.data.sfx[channel.sfx];
      const speed = sfx ? sfxSpeed(sfx) : 1;
      // `<=` so that, among equals, the last channel wins - as PICO-8 does.
      if (speed <= bestSpeed) {
        best = channel;
        bestSpeed = speed;
      }
    }
    return best;
  }

  private releaseChannel(channel: Channel): void {
    const source = channel.source;
    resetChannel(channel);
    if (source) stopSource(source);
  }

  // -------------------------------------------------------------------------
  // port of: music
  // -------------------------------------------------------------------------

  /**
   * Starts the song at row `n`, or stops the music when `n` is negative.
   *
   * `mask` is the set of channels reserved for music; `fadeMs` fades the music
   * bus in (or, when stopping, out) over that many milliseconds.
   */
  music(n: number, fadeMs = 0, mask = 0): void {
    if (n >= this.data.music.length) return;

    if (!this.ctx) {
      // Boot order: the title screen asks for music before any gesture has
      // let us build a context. Remember the request and honour it later.
      this.pending = n < 0 ? null : { row: n, fadeMs, mask };
      return;
    }

    const { ctx, musicGain } = this;
    if (!musicGain) return;

    if (n < 0) {
      this.fadeOutMusic(fadeMs);
      return;
    }

    this.stopMusic();

    this.musicMask = mask & 0xf;
    this.musicChannels = 0;
    this.musicRow = n;
    this.musicNextTime = ctx.currentTime;

    const now = ctx.currentTime;
    musicGain.gain.cancelScheduledValues(now);
    if (fadeMs > 0) {
      musicGain.gain.setValueAtTime(0, now);
      musicGain.gain.linearRampToValueAtTime(1, now + fadeMs / 1000);
    } else {
      musicGain.gain.setValueAtTime(1, now);
    }

    this.pumpMusic();
    this.scheduler ??= setInterval(() => this.pumpMusic(), SCHEDULER_MS);
  }

  private fadeOutMusic(fadeMs: number): void {
    const { ctx, musicGain } = this;
    if (!ctx || !musicGain || fadeMs <= 0) {
      this.stopMusic();
      return;
    }

    const now = ctx.currentTime;
    musicGain.gain.cancelScheduledValues(now);
    musicGain.gain.setValueAtTime(musicGain.gain.value, now);
    musicGain.gain.linearRampToValueAtTime(0, now + fadeMs / 1000);

    if (this.fadeOutTimer !== null) clearTimeout(this.fadeOutTimer);
    this.fadeOutTimer = setTimeout(() => {
      this.fadeOutTimer = null;
      this.stopMusic();
    }, fadeMs);
  }

  private stopMusic(): void {
    if (this.fadeOutTimer !== null) {
      clearTimeout(this.fadeOutTimer);
      this.fadeOutTimer = null;
    }
    if (this.scheduler !== null) {
      clearInterval(this.scheduler);
      this.scheduler = null;
    }

    this.musicRow = -1;
    this.musicNextTime = 0;
    this.musicMask = 0;
    this.musicChannels = 0;

    for (const source of this.musicSources) stopSource(source);
    this.musicSources.clear();

    for (const channel of this.channels) {
      if (channel.isMusic) resetChannel(channel);
    }
  }

  /**
   * Queues song rows until there are `LOOKAHEAD_SECONDS` of them scheduled.
   *
   * Rows are handed to Web Audio with explicit start times so that they butt
   * up against each other sample-accurately; a timer that only has to run
   * ahead of the audio clock cannot make the music stutter.
   */
  private pumpMusic(): void {
    const { ctx, musicGain } = this;
    if (!ctx || !musicGain || this.musicRow < 0) return;
    if (ctx.state !== 'running') return;

    while (this.musicRow >= 0 && this.musicNextTime < ctx.currentTime + LOOKAHEAD_SECONDS) {
      const pattern = this.data.music[this.musicRow];
      if (!pattern) {
        this.stopMusic();
        return;
      }

      const ticks = patternTicks(pattern, this.data.sfx);
      if (ticks <= 0) {
        // Nothing to play and no length to wait out: PICO-8 stops here.
        this.stopMusic();
        return;
      }

      const startAt = Math.max(this.musicNextTime, ctx.currentTime);

      for (let ch = 0; ch < CHANNELS; ch++) {
        const index = pattern.channels[ch] ?? -1;
        if (index < 0) continue;

        this.musicChannels |= 1 << ch;
        const buffer = this.buffer(index, ticks);
        if (!buffer) continue;

        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(musicGain);
        source.start(startAt);
        this.musicSources.add(source);

        const channel = this.channels[ch];
        channel.sfx = index;
        channel.isMusic = true;
        channel.source = source;
        channel.endsAt = startAt + buffer.duration;

        source.onended = (): void => {
          this.musicSources.delete(source);
          source.disconnect();
          if (channel.source === source) channel.source = null;
        };
      }

      this.musicNextTime = startAt + ticks * TICK_SECONDS;
      this.musicRow = nextPatternIndex(this.musicRow, this.data.music);
    }
  }

  // -------------------------------------------------------------------------
  // Rendering and caching
  // -------------------------------------------------------------------------

  /**
   * The rendered PCM for an sfx, as an `AudioBuffer`.
   *
   * `ticks` is the length a song row needs filled, with the sfx looping to
   * reach it; `null` renders the sfx's own one-shot length instead.
   */
  private buffer(index: number, ticks: number | null): AudioBuffer | null {
    const ctx = this.ctx;
    const sfx = this.data.sfx[index];
    if (!ctx || !sfx) return null;

    const key = ticks === null ? `${index}` : `${index}:${ticks}`;
    const hit = this.cache.get(key);
    if (hit) {
      // Re-insert so the map's order stays "least recently used first".
      this.cache.delete(key);
      this.cache.set(key, hit);
      return hit;
    }

    const pcm =
      ticks === null
        ? renderSfx(sfx, { seed: index + 1 })
        : renderSfx(sfx, { ticks, loop: true, seed: index + 1 });
    if (pcm.length === 0) return null;

    let buffer: AudioBuffer;
    try {
      buffer = ctx.createBuffer(1, pcm.length, P8_SAMPLE_RATE);
    } catch {
      return null;
    }
    // `set` rather than `copyToChannel`: it avoids a needless dependency on
    // which ArrayBuffer flavour the typed-array generics infer.
    buffer.getChannelData(0).set(pcm);

    this.cache.set(key, buffer);
    this.cachedSamples += pcm.length;
    this.evictIfNeeded();
    return buffer;
  }

  private evictIfNeeded(): void {
    while (this.cachedSamples > CACHE_SAMPLE_BUDGET && this.cache.size > 1) {
      const oldest = this.cache.entries().next();
      if (oldest.done) return;
      const [key, dropped] = oldest.value;
      this.cache.delete(key);
      this.cachedSamples -= dropped.length;
    }
  }
}
