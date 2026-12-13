/**
 * The seams between the ported game and everything around it.
 *
 * The game never imports the browser, the engine's `Input`, or an audio
 * backend directly. It talks to these interfaces, which is what lets a
 * `World` be driven by recorded input in a test (Phase 2's determinism
 * criterion) and later by a race harness (Phase 5).
 */

import type { Gfx } from '../engine/gfx.ts';

/** A rectangle in room pixels. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Something the room has that is not currently being drawn, and the sprite it
 * would be drawn with.
 *
 * `sw`/`sh` are in 8x8 cells, as `spr` takes them - a fake wall is one sprite
 * two cells wide and two tall, not four separate ones.
 *
 * `outline` is the type's `hintOutline`: a colour to draw the footprint's
 * dotted rim in, or null to draw the sprite itself translucent.
 *
 * `draw` is how the thing draws itself when it is more than its own tile -
 * a balloon is a balloon and a string. Only things still in the room carry
 * one; for a thing that has been destroyed, or never spawned, there is
 * nothing left to ask and `spr` is all there is.
 */
export interface HiddenThing extends Box {
  spr: number;
  sw: number;
  sh: number;
  outline: number | null;
  draw?: (g: Gfx) => void;
}

/** Anything that can answer "is button b held this tick?". */
export interface InputSource {
  btn(button: number): boolean;
}

/** Nothing is held. Useful for spectating and for stepping a world idle. */
export const NO_INPUT: InputSource = {
  btn: () => false,
};

/**
 * Audio is Phase 7. The cart has 34 sound call sites and their position
 * matters for order of operations, so they are all ported and routed here.
 */
export interface AudioSink {
  sfx(n: number): void;
  music(n: number, fadeMs?: number, channelMask?: number): void;
}

export const NULL_AUDIO: AudioSink = {
  sfx: () => {},
  music: () => {},
};

/**
 * The cart's map and sprite flags. The cart never calls `mset`, so this is
 * read-only and many `World`s can share one copy.
 */
export interface MapData {
  readonly tiles: Uint8Array;
  readonly flags: Uint8Array;
  readonly width: number;
  readonly height: number;
}
