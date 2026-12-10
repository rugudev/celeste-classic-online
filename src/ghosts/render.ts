/**
 * Drawing other players.
 *
 * Ghosts are deliberately not solid-looking: they are dithered to about half
 * opacity so they read as "not part of your world" - you cannot collide with
 * them - and their hair takes their own colour rather than the dash-state
 * colour, because in a race the thing you need to read at a glance is *who*
 * that is, not whether they still have their dash.
 */

import { DITHER_HALF, type Gfx } from '../engine/gfx.ts';
import { textWidth } from '../engine/font.ts';
import { flr } from '../engine/p8math.ts';
import { createHair, updateHair, type HairNode } from '../game/hair.ts';
import type { GhostState } from './interp.ts';

/** The crouch sprite, used to guess where a ghost's hair should anchor. */
const SPR_DUCK = 6;

/**
 * Colours ghosts are assigned, in order. All are readable against the cart's
 * snow and rock, and distinct from the player's own red hair.
 */
export const GHOST_COLOURS: readonly number[] = [12, 11, 14, 10, 9, 3, 13, 15];

export interface Ghost {
  readonly id: string;
  name: string;
  /** PICO-8 palette index used for hair and the name tag. */
  colour: number;
  hair: HairNode[];
  /** Latest interpolated state, or null when nothing has arrived. */
  state: GhostState | null;
}

export function createGhost(id: string, name: string, colour: number): Ghost {
  return { id, name, colour, hair: createHair({ x: 0, y: 0 }), state: null };
}

/** Wraps any colour index (even negative or fractional) into GHOST_COLOURS. */
export function normaliseColourIndex(index: number): number {
  const len = GHOST_COLOURS.length;
  if (!Number.isFinite(index)) return 0;
  return ((Math.floor(index) % len) + len) % len;
}

/** Picks a stable colour for a peer, by index into GHOST_COLOURS. */
export function ghostColour(index: number): number {
  return GHOST_COLOURS[normaliseColourIndex(index)];
}

/**
 * Advances a ghost's hair. Call once per simulation tick, not per rendered
 * frame: the chain is an easing filter, so running it at the display's
 * refresh rate would make hair trail further on a faster monitor.
 */
export function updateGhostHair(ghost: Ghost): void {
  const s = ghost.state;
  if (!s || s.dead) return;
  // The ghost's own crouch sprite stands in for "is holding down", which is
  // the only thing the real anchor needs it for.
  updateHair(ghost.hair, s, s.flipX ? -1 : 1, s.spr === SPR_DUCK);
}

/** Moves a ghost's hair to its body without easing, after a snap. */
export function resetGhostHair(ghost: Ghost): void {
  const s = ghost.state;
  if (!s) return;
  for (const h of ghost.hair) {
    h.x = s.x + 4;
    h.y = s.y + 4;
  }
}

export interface GhostDrawOptions {
  /** 0 draws solid; defaults to the half-opacity checkerboard. */
  dither?: number;
  showName?: boolean;
}

export function drawGhost(g: Gfx, ghost: Ghost, options: GhostDrawOptions = {}): void {
  const s = ghost.state;
  if (!s || s.dead) return;

  const { dither = DITHER_HALF, showName = true } = options;

  g.dither(dither);
  // Colour 8 carries the hair in both the trailing blobs and the sprite's
  // own pixels, so one swap tints the whole ghost's hair at once.
  g.pal(8, ghost.colour);
  for (const h of ghost.hair) g.circfill(h.x, h.y, h.size, 8);
  g.spr(s.spr, s.x, s.y, 1, 1, s.flipX, false);
  g.pal(8, 8);
  g.dither();

  if (showName && ghost.name.length > 0) {
    // Name tags stay solid: a dithered 3x5 glyph is unreadable.
    const width = textWidth(ghost.name) - 1;
    g.print(ghost.name, flr(s.x) + 4 - flr(width / 2), flr(s.y) - 7, ghost.colour);
  }
}

/**
 * Draws every ghost currently in `room`. Players in other rooms are skipped
 * rather than drawn at their raw coordinates, which would put them at a
 * meaningless position in your room.
 */
export function drawGhosts(
  g: Gfx,
  ghosts: Iterable<Ghost>,
  room: number,
  options: GhostDrawOptions = {},
): void {
  for (const ghost of ghosts) {
    if (ghost.state && ghost.state.room === room) drawGhost(g, ghost, options);
  }
}
