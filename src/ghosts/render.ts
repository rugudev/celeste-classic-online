/**
 * Drawing other players.
 *
 * Ghosts are drawn solid, in their own colour: the colour is their name, so
 * it never moves, and their hair keeps it rather than taking the cart's
 * dash-state colour - in a race the thing you need to read at a glance is
 * *who* that is.
 *
 * Which leaves the dash with nothing to say, since the body never changes.
 * Three things say it, in rising order of how hard they are to miss:
 *
 * - the cart's own smoke, puffed for the four frames of the dash exactly as
 *   your own player puffs it, so a stranger's dash looks like yours;
 * - hair stepping toward white and cooling back down, which is the only one
 *   big enough to catch in the corner of your eye;
 * - a crescent behind where the dash started, which is the quietest.
 *
 * All three are drawn from events rather than positions, so all three have to
 * be dropped when a ghost is cut to a new room rather than moved there.
 *
 * Solid and loud are the defaults, not the only choice: the settings menu
 * lets a player fade ghosts, hide their names, or turn the dash effects off.
 */

import { DITHER_HALF, DITHER_QUARTER, DITHER_THREE_QUARTERS, type Gfx } from '../engine/gfx.ts';
import { textWidth } from '../engine/font.ts';
import { flr, Rng, sgn } from '../engine/p8math.ts';
import { createHair, updateHair, type HairNode } from '../game/hair.ts';
import type { GhostState } from './interp.ts';

/** The crouch sprite, used to guess where a ghost's hair should anchor. */
const SPR_DUCK = 6;

/**
 * Colours ghosts are assigned, in order. All are readable against the cart's
 * snow and rock, and distinct from the player's own red and blue hair.
 */
export const GHOST_COLOURS: readonly number[] = [11, 14, 10, 9, 3, 13, 15];

/**
 * A dash that has just happened, and is still being drawn.
 *
 * The direction starts at zero because the first frame of a dash has barely
 * moved: it is read a tick later from where the ghost has got to, which is
 * the only evidence we have - the snapshot carries a position, not a vector.
 */
export interface DashMark {
  /** Where the dash started, in room coordinates. */
  x: number;
  y: number;
  /** Which way it went, as -1, 0 or 1 per axis. */
  dx: number;
  dy: number;
  /** Frames since it started. Dropped once it reaches DASH_FRAMES. */
  age: number;
}

export interface Ghost {
  readonly id: string;
  name: string;
  /** PICO-8 palette index used for hair and the name tag. */
  colour: number;
  hair: HairNode[];
  /** Latest interpolated state, or null when nothing has arrived. */
  state: GhostState | null;
  /** The dash being drawn, if any. */
  dash: DashMark | null;
  /** Smoke left by recent dashes. */
  puffs: GhostPuff[];
  /** Frames of the current dash still to puff. */
  puffing: number;
  /** Steps toward white, 0 to HEAT_MAX. */
  heat: number;
  /** Frames until the next step of heat fades. */
  cool: number;
  /** Last frame's dash state, for the edge that starts a mark. */
  wasDashing: boolean;
  lastDjump: number;
}

export function createGhost(id: string, name: string, colour: number): Ghost {
  return {
    id,
    name,
    colour,
    hair: createHair({ x: 0, y: 0 }),
    state: null,
    dash: null,
    puffs: [],
    puffing: 0,
    heat: 0,
    cool: 0,
    wasDashing: false,
    lastDjump: 0,
  };
}

/**
 * Draw-only randomness, for the jitter on a puff.
 *
 * Deliberately not the world's RNG: nothing here may perturb the simulation,
 * and the simulation must not perturb how a ghost looks.
 */
const puffRng = new Rng(0x5e1f);

/** A puff of the cart's smoke, left by a ghost's dash. */
export interface GhostPuff {
  x: number;
  y: number;
  /** Fractional, as in the cart: the sprite advances 0.2 a frame. */
  spr: number;
  spdX: number;
  spdY: number;
  flipX: boolean;
  flipY: boolean;
}

/** How many frames of a dash puff smoke, as the cart's player does. */
const PUFF_FRAMES = 4;
/** A ceiling, so a stream of dashes can never grow the list without bound. */
const MAX_PUFFS = 24;

/** How many steps there are between a ghost's own colour and white. */
export const HEAT_MAX = 2;
/**
 * How long each of those steps holds on the way back down.
 *
 * Short on purpose: a dash goes white at once and is back to their own
 * colour inside two thirds of a second. Ramping *up* over several dashes was
 * the first try, and it was worse - a lone dash only ever reached the middle
 * of the ramp, which for half the roster is a washed-out grey, so players
 * spent their time looking like neither themselves nor a flash.
 */
export const COOL_FRAMES = 8;

/**
 * Each ghost colour's path toward white: their own, a step up, then white.
 *
 * The middle is where the hue survives if the palette has somewhere for it
 * to go - pink through peach, orange through yellow, dark green through
 * green. It is passed through on the way back down, which is the only reason
 * the grey middles are tolerable. Identity is carried by the name tag and by
 * the colour they return to.
 */
const WHITEN: ReadonlyMap<number, readonly number[]> = new Map([
  [11, [11, 6, 7]],
  [14, [14, 15, 7]],
  [10, [10, 15, 7]],
  [9, [9, 10, 7]],
  [3, [3, 11, 7]],
  [13, [13, 6, 7]],
  [15, [15, 7, 7]],
]);

/** A ghost's hair colour at a given heat: their own at rest, white when hot. */
export function heatedColour(colour: number, heat: number): number {
  const ramp = WHITEN.get(colour);
  if (!ramp) return heat > 0 ? 7 : colour;
  return ramp[Math.max(0, Math.min(ramp.length - 1, Math.round(heat)))];
}

/** How many frames a crescent is drawn for. */
export const DASH_FRAMES = 5;
/** It starts clear of the 8x8 body and ends barely wider than one. */
const DASH_R0 = 3;
const DASH_R1 = 6;
/** How much of the circle is kept: the arc behind the dash, and no more. */
const ARC_COS = 0.35;
/** The dissolve, one step per frame. */
const DASH_STENCILS = [0, 0, DITHER_THREE_QUARTERS, DITHER_HALF, DITHER_QUARTER];

/** The crescent's radius on a given frame of its life. */
export function dashRadius(age: number): number {
  const t = Math.max(0, Math.min(1, age / (DASH_FRAMES - 1)));
  return DASH_R0 + (DASH_R1 - DASH_R0) * t;
}

/** The stencil for that frame: solid at first, a quarter by the end. */
export function dashStencil(age: number): number {
  return DASH_STENCILS[Math.max(0, Math.min(DASH_STENCILS.length - 1, age))];
}

/**
 * Whether an offset from the dash origin lands on the crescent: on the ring
 * at radius `r`, and on the `(ax, ay)` side of it.
 *
 * Compared squared, so the per-pixel test needs no square root. With no
 * direction yet the whole ring is drawn rather than guessing which half.
 */
export function onCrescent(ox: number, oy: number, r: number, ax: number, ay: number): boolean {
  const d2 = ox * ox + oy * oy;
  const lo = (r - 0.5) * (r - 0.5);
  const hi = (r + 0.5) * (r + 0.5);
  if (d2 < lo || d2 > hi) return false;

  const len2 = ax * ax + ay * ay;
  if (len2 === 0) return true;
  const len = len2 === 1 ? 1 : Math.SQRT2;
  return ox * ax + oy * ay >= ARC_COS * r * len;
}

/** port of: smoke.init - one puff, jittered off a position. */
function puff(ghost: Ghost, x: number, y: number): void {
  if (ghost.puffs.length >= MAX_PUFFS) ghost.puffs.shift();
  ghost.puffs.push({
    x: x + (-1 + puffRng.rnd(2)),
    y: y + (-1 + puffRng.rnd(2)),
    spr: 29,
    spdX: 0.3 + puffRng.rnd(0.2),
    spdY: -0.1,
    flipX: puffRng.rnd(1) < 0.5,
    flipY: puffRng.rnd(1) < 0.5,
  });
}

/** port of: smoke.update, plus the move the base object would have done. */
function advancePuffs(ghost: Ghost): void {
  for (let i = ghost.puffs.length - 1; i >= 0; i--) {
    const p = ghost.puffs[i];
    p.x += p.spdX;
    p.y += p.spdY;
    p.spr += 0.2;
    if (p.spr >= 32) ghost.puffs.splice(i, 1);
  }
}

/**
 * Advances everything a dash leaves behind. Call once per simulation tick,
 * beside the hair: these are frame-rate-bound effects, not per-render ones.
 *
 * A dash is four frames and snapshots go out at 20 Hz, so the `dashing` flag
 * can fall between two of them - a spent `djump` is the other half of the
 * evidence, and either one starts a dash.
 */
export function updateGhostDash(ghost: Ghost): void {
  const s = ghost.state;
  if (!s) return;

  if (s.dead) {
    clearGhostDash(ghost);
    return;
  }

  advancePuffs(ghost);

  // Heat fades a step at a time rather than smoothly: a step is a palette
  // entry, so anything between two of them would just round to one of them.
  if (ghost.heat > 0 && --ghost.cool <= 0) {
    ghost.heat -= 1;
    ghost.cool = COOL_FRAMES;
  }

  const started = (s.dashing && !ghost.wasDashing) || s.djump < ghost.lastDjump;
  ghost.wasDashing = s.dashing;
  ghost.lastDjump = s.djump;

  if (started) {
    ghost.dash = { x: s.x, y: s.y, dx: 0, dy: 0, age: 0 };
    // Straight to white, then down: the loudest frame is the first one.
    ghost.heat = HEAT_MAX;
    ghost.cool = COOL_FRAMES;
    ghost.puffing = PUFF_FRAMES;
  }

  // The cart puffs smoke on every frame of a dash, not just the first, which
  // is what makes a dash read as a streak rather than a single mark.
  if (ghost.puffing > 0) {
    ghost.puffing -= 1;
    puff(ghost, s.x, s.y);
  }

  if (started) return;

  const mark = ghost.dash;
  if (!mark) return;

  mark.age += 1;
  if (mark.age >= DASH_FRAMES) {
    ghost.dash = null;
    return;
  }
  // Settle the direction from where they have got to. Two frames of a dash
  // is five pixels or more, which is plenty; a dash straight into a wall
  // never moves, and keeps the full ring.
  if (mark.age <= 2) {
    mark.dx = sgn(flr(s.x) - flr(mark.x));
    mark.dy = sgn(flr(s.y) - flr(mark.y));
  }
}

/**
 * Drops the mark, and resyncs what the edge detector compares against.
 *
 * Called wherever the ghost is cut rather than moved - a room change or a
 * respawn - so a crescent never appears at a position nobody was ever at.
 */
export function clearGhostDash(ghost: Ghost): void {
  ghost.dash = null;
  ghost.puffs.length = 0;
  ghost.puffing = 0;
  ghost.heat = 0;
  ghost.cool = 0;
  const s = ghost.state;
  ghost.wasDashing = s ? s.dashing : false;
  ghost.lastDjump = s ? s.djump : 0;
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

/**
 * How much of a ghost a player can choose to see, as a percentage. Solid is
 * the default; the rest are for players who find other climbers distracting.
 */
export const GHOST_OPACITIES = [100, 75, 50, 25] as const;
export type GhostOpacity = (typeof GHOST_OPACITIES)[number];

const OPACITY_STENCILS: Readonly<Record<GhostOpacity, number>> = {
  100: 0,
  75: DITHER_THREE_QUARTERS,
  50: DITHER_HALF,
  25: DITHER_QUARTER,
};

/** The dither stencil that draws a ghost at the given opacity. */
export function ghostOpacityStencil(opacity: GhostOpacity): number {
  return OPACITY_STENCILS[opacity];
}

export interface GhostDrawOptions {
  /** Defaults to 0, which is solid. Applied to the body, hair and smoke. */
  dither?: number;
  showName?: boolean;
  /**
   * Whether a dash is drawn: the smoke, the crescent and the hair going
   * white. Defaults to true. Off, a ghost always looks like itself.
   */
  dashEffects?: boolean;
  /**
   * Whether a ghost at this sprite position is inside something in *your*
   * world: a fake wall they have opened and you have not, a floor they
   * crumbled that you are still standing on.
   *
   * Everyone simulates their own room, so a peer can be somewhere your
   * terrain says nobody can be. Painting the usual solid body over the rock
   * reads as a drawing fault; thinning it to a sparse stencil reads as
   * somebody behind it (issue #13). Left out, nothing is tested and ghosts
   * draw as they always have.
   */
  blocked?: (x: number, y: number) => boolean;
}

/**
 * How much of a ghost is left once it is behind something.
 *
 * Sparse enough to read as "not in front of this", on top of whatever the
 * viewer's own ghost opacity already takes out - stencils are masks of the
 * pixels to skip, so combining them can only thin the ghost further.
 */
export const DITHER_BLOCKED = DITHER_QUARTER;

/** The cart's smoke, drawn under the ghost and in its own colours. */
function drawPuffs(g: Gfx, ghost: Ghost, dither: number): void {
  g.dither(dither);
  for (const p of ghost.puffs) g.spr(p.spr, p.x, p.y, 1, 1, p.flipX, p.flipY);
  g.dither();
}

/**
 * The crescent a dash leaves behind it, drawn under the ghost itself. Its
 * own fade is combined with the ghost's: a set bit skips a pixel, so OR-ing
 * two stencils skips whatever either one would.
 */
function drawDashCrescent(g: Gfx, ghost: Ghost, dither: number): void {
  const mark = ghost.dash;
  if (!mark) return;

  const r = dashRadius(mark.age);
  // White for the first two frames, then their own colour: the flash says
  // "now", the colour says "who". Two, not one, because on the frame a dash
  // fires the ghost has not moved yet and the arc is still behind her own
  // sprite - the flash would be spent on a frame nobody can see.
  const colour = mark.age <= 1 ? 7 : ghost.colour;
  const cx = mark.x + 4;
  const cy = mark.y + 4;
  const reach = flr(r + 1);

  g.dither(dashStencil(mark.age) | dither);
  for (let oy = -reach; oy <= reach; oy++) {
    for (let ox = -reach; ox <= reach; ox++) {
      // The arc is kept on the far side of the dash, which is where a
      // shockwave would be: hence the direction, negated.
      if (onCrescent(ox, oy, r, -mark.dx, -mark.dy)) g.pset(cx + ox, cy + oy, colour);
    }
  }
  g.dither();
}

export function drawGhost(g: Gfx, ghost: Ghost, options: GhostDrawOptions = {}): void {
  const s = ghost.state;
  if (!s || s.dead) return;

  const { dither = 0, showName = true, dashEffects = true, blocked } = options;
  const hidden = blocked?.(s.x, s.y) ?? false;
  // Behind something: the dash effects would be spray over solid rock, and
  // hair trailing out of a wall is worse than no hair at all.
  const bodyDither = hidden ? dither | DITHER_BLOCKED : dither;

  if (dashEffects && !hidden) {
    drawPuffs(g, ghost, dither);
    drawDashCrescent(g, ghost, dither);
  }

  g.dither(bodyDither);
  // Colour 8 carries the hair in both the trailing blobs and the sprite's
  // own pixels, so one swap tints the whole ghost's hair at once - which is
  // why stepping it toward white is the loudest thing a dash can do here.
  g.pal(8, dashEffects && !hidden ? heatedColour(ghost.colour, ghost.heat) : ghost.colour);
  if (!hidden) for (const h of ghost.hair) g.circfill(h.x, h.y, h.size, 8);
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
