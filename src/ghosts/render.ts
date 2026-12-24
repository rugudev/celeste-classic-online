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

import {
  DITHER_HALF,
  DITHER_QUARTER,
  DITHER_THREE_EIGHTHS,
  DITHER_THREE_QUARTERS,
  SCREEN_H,
  SCREEN_W,
  type Gfx,
} from '../engine/gfx.ts';
import { textWidth } from '../engine/font.ts';
import { flr, Rng, sgn } from '../engine/p8math.ts';
import { createHair, updateHair, type HairNode } from '../game/hair.ts';
import type { Box, HiddenThing } from '../game/types.ts';
import { fitsScreen } from '../game/course.ts';
import type { World } from '../game/world.ts';
import type { GhostState } from './interp.ts';

/** The crouch sprite, used to guess where a ghost's hair should anchor. */
const SPR_DUCK = 6;

/**
 * Colours ghosts are assigned, in order. All are readable against the cart's
 * snow and rock, and none of them says anything about dashes.
 *
 * Hair is how both games count your dashes. The cart spends red on one, blue on
 * none, and a white/green flash on two once room 21's orb has raised max_djump;
 * dark green reads as that green at this size. Celeste (2018) spends pink on
 * two, which its players know far better than they know the cart's flash. So
 * red, blue, green, dark green, white and pink are all spoken for.
 *
 * That leaves too little for the seven others a full room can hold: the only
 * candidates left are greys that fight the snow and the rock. Six colours that
 * each mean nothing but "another player" beats seven where one is noise or a
 * half-truth, so a full room repeats a colour rather than borrowing a meaning.
 *
 * Ordered by how far each is from the ones before it, so the first few - which
 * is all most rooms hand out - stay apart even dithered down by ghost opacity.
 */
export const GHOST_COLOURS: readonly number[] = [10, 13, 9, 15, 2, 4];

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
  [10, [10, 15, 7]],
  [13, [13, 6, 7]],
  [9, [9, 10, 7]],
  [15, [15, 7, 7]],
  // Not through pink, the obvious lightening of this one: a dark purple ghost
  // would then flash the colour Celeste uses for a double dash on every dash.
  [2, [2, 15, 7]],
  [4, [4, 15, 7]],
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

/** The part of the room on screen, in room pixels. */
function viewOf(world: World): Box {
  return { x: world.viewX, y: world.viewY, w: SCREEN_W, h: SCREEN_H };
}

export function ghostTerrain(
  world: World,
  hints: boolean,
): Pick<GhostDrawOptions, 'blocked' | 'hidden' | 'view'> {
  const terrain: Pick<GhostDrawOptions, 'blocked' | 'hidden' | 'view'> = {
    view: viewOf(world),
    blocked: (x, y, w, h) => world.blockedAt(x, y, w, h),
  };
  if (hints) terrain.hidden = (x, y, w, h) => world.hiddenAt(x, y, w, h);
  return terrain;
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
   * Whether a box `(x, y, w, h)` sits inside something solid in *your* world:
   * a fake wall a peer has opened and you have not, or a floor they crumbled
   * that you are still standing on.
   *
   * Everyone simulates their own room, so a peer can be somewhere your
   * terrain says nobody can be. Painting the usual solid body over the rock
   * reads as a drawing fault; splitting the sprite per pixel so only the
   * covered pixels thin out (and hair clips cleanly at the rock edge) reads
   * as somebody behind it without a whole-body pop (issue #13). Left out,
   * nothing is tested and ghosts draw as they always have.
   */
  blocked?: (x: number, y: number, w: number, h: number) => boolean;
  /**
   * Boxes where *your* world is hiding something: a floor you crumbled, a
   * balloon you popped, a berry on a level whose fruit you already took.
   *
   * The mirror of `blocked`. That one explains a climber who is inside
   * something; this one explains one who is standing on nothing. Asked once
   * for the whole room rather than per ghost, so the room reads the same
   * whether or not anybody happens to be standing there - a hint is a fact
   * about the room, not about a player, and one that blinks into existence
   * under somebody's feet is harder to trust than one that is simply there.
   *
   * Drawn anonymously: what is marked is "something is here", not what, and
   * not whose (issue #13). Left out, nothing is drawn.
   */
  hidden?: (x: number, y: number, w: number, h: number) => readonly HiddenThing[];
  /** The part of the room to ask `hidden` about. Defaults to a room of one screen. */
  view?: Box;
}

/**
 * How much of a hidden object's own colour survives, over the room behind it.
 *
 * Half: enough that a berry is still red and a key still yellow, little
 * enough that neither reads as something you can still collect. It is a
 * colour mix rather than a stencil because a stencil on an 8x8 tile is
 * speckle - see `Gfx.blend`.
 */
export const HINT_ALPHA = 0.5;

/**
 * The viewer's ghost fade, as an alpha for the hints drawn by mixing.
 *
 * Steps down with the ghost opacity so that turning other climbers down
 * turns the room's hints down with them, rather than leaving a faint room
 * full of things nobody can see any more.
 */
export function hintAlpha(dither: number): number {
  if (dither === DITHER_THREE_QUARTERS) return 0.4;
  if (dither === DITHER_HALF) return 0.3;
  if (dither === DITHER_QUARTER) return 0.2;
  return HINT_ALPHA;
}

/**
 * The viewer's ghost fade, as a stencil for the hints drawn as outlines.
 *
 * Stepped rather than OR-ed, and deliberately skipping `DITHER_HALF`: the
 * dots sit on `(x + y) % 2`, which is exactly the checkerboard that stencil
 * is, so OR-ing it would either leave the outline untouched or erase all of
 * it depending on where the rim happens to fall. The same reasoning as
 * `blockedDither`, for the same reason.
 */
export function outlineStencil(dither: number): number {
  if (dither === DITHER_HALF) return DITHER_THREE_EIGHTHS;
  if (dither === DITHER_QUARTER || dither === DITHER_THREE_QUARTERS) return dither;
  return 0;
}

/** Every other pixel of a box's rim, which is as much line as a hint needs. */
function dottedRect(g: Gfx, t: HiddenThing, colour: number): void {
  const x1 = t.x + t.w - 1;
  const y1 = t.y + t.h - 1;
  const dot = (x: number, y: number): void => {
    if ((x + y) % 2 === 0) g.pset(x, y, colour);
  };
  for (let x = t.x; x <= x1; x++) {
    dot(x, t.y);
    dot(x, y1);
  }
  for (let y = t.y + 1; y < y1; y++) {
    dot(t.x, y);
    dot(x1, y);
  }
}

/**
 * Draws the things the viewer's own world is hiding.
 *
 * Two treatments, because hidden things answer two different questions. A
 * *volume* - a fake wall, a crumbling floor - is asked "what was somebody
 * standing on", and the answer is a footprint, so it gets a dotted rim and
 * nothing inside it: drawing the rock texture of a wall that is not there
 * buries the one fact worth having. An *object* - a berry, a key, a spring -
 * is asked "what are they going for", and the answer is which object it was,
 * so it gets its own tile, mixed half-way into the room behind it.
 *
 * Both fade with the viewer's own ghost opacity, by different means: see
 * `hintAlpha` and `outlineStencil`.
 */
export function drawHints(g: Gfx, things: readonly HiddenThing[], dither = 0): void {
  for (const t of things) {
    if (t.outline === null) {
      g.blend(hintAlpha(dither));
      if (t.draw) t.draw(g);
      else g.spr(t.spr, t.x, t.y, t.sw, t.sh);
      g.blend();
    } else {
      g.dither(outlineStencil(dither));
      dottedRect(g, t, t.outline);
      g.dither();
    }
  }
}

/**
 * How much of a ghost is left on pixels behind solid terrain.
 *
 * Half opacity (50% checkerboard) keeps Madeline's silhouette and eyes
 * readable over textured stone, whereas a quarter leaves too few dots on an
 * 8x8 sprite.
 */
export const DITHER_BLOCKED = DITHER_HALF;

/**
 * Stencil for occluded pixels, stepped down cleanly from the viewer's own
 * ghost opacity instead of bitwise-OR stacking it down to near-invisibility.
 */
export function blockedDither(dither: number): number {
  if (dither === 0 || dither === DITHER_THREE_QUARTERS) return DITHER_BLOCKED;
  if (dither === DITHER_HALF) return DITHER_THREE_EIGHTHS;
  if (dither === DITHER_QUARTER) return DITHER_QUARTER;
  return dither | DITHER_BLOCKED;
}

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
  const x0 = flr(s.x);
  const y0 = flr(s.y);
  // The cart's own 6x5 player hitbox: if the body itself is inside terrain,
  // drop dash smoke, crescent and hair flash so effects aren't sprayed on rock.
  const bodyHidden = blocked ? blocked(x0 + 1, y0 + 3, 6, 5) : false;

  if (dashEffects && !bodyHidden) {
    drawPuffs(g, ghost, dither);
    drawDashCrescent(g, ghost, dither);
  }

  // Broad-phase check: unobstructed ghosts skip per-pixel masking entirely.
  let anyBlocked = false;
  if (blocked) {
    if (bodyHidden || blocked(x0, y0, 8, 8)) {
      anyBlocked = true;
    } else {
      let minX = x0;
      let minY = y0;
      let maxX = x0 + 8;
      let maxY = y0 + 8;
      for (const h of ghost.hair) {
        const r = flr(h.size);
        const hx = flr(h.x);
        const hy = flr(h.y);
        if (hx - r < minX) minX = hx - r;
        if (hy - r < minY) minY = hy - r;
        if (hx + r + 1 > maxX) maxX = hx + r + 1;
        if (hy + r + 1 > maxY) maxY = hy + r + 1;
      }
      anyBlocked = blocked(minX, minY, maxX - minX, maxY - minY);
    }
  }

  // Colour 8 carries the hair in both the trailing blobs and the sprite's
  // own pixels, so one swap tints the whole ghost's hair at once - which is
  // why stepping it toward white is the loudest thing a dash can do here.
  const hairColour =
    dashEffects && !bodyHidden ? heatedColour(ghost.colour, ghost.heat) : ghost.colour;

  if (!anyBlocked || !blocked) {
    g.dither(dither);
    g.pal(8, hairColour);
    for (const h of ghost.hair) g.circfill(h.x, h.y, h.size, 8);
    g.spr(s.spr, s.x, s.y, 1, 1, s.flipX, false);
    g.pal(8, 8);
    g.dither();
  } else {
    // Exposed pixels: normal hair and body at the viewer's ghost opacity.
    g.mask((px, py) => !blocked(px, py, 1, 1));
    g.dither(dither);
    g.pal(8, hairColour);
    for (const h of ghost.hair) g.circfill(h.x, h.y, h.size, 8);
    g.spr(s.spr, s.x, s.y, 1, 1, s.flipX, false);

    // Occluded pixels: body only (no hair trailing into stone), thinned smoothly.
    g.mask((px, py) => blocked(px, py, 1, 1));
    g.dither(blockedDither(dither));
    g.pal(8, ghost.colour);
    g.spr(s.spr, s.x, s.y, 1, 1, s.flipX, false);

    g.mask();
    g.pal(8, 8);
    g.dither();
  }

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
  // Once for the room, before anybody is drawn into it: the hints belong to
  // the room, and a climber standing on one should cover it rather than the
  // other way round.
  if (options.hidden) {
    const { x, y, w, h } = options.view ?? { x: 0, y: 0, w: SCREEN_W, h: SCREEN_H };
    drawHints(g, options.hidden(x, y, w, h), options.dither ?? 0);
  }

  for (const ghost of ghosts) {
    if (ghost.state && ghost.state.room === room) drawGhost(g, ghost, options);
  }
}

/** How far an arrow's tip stays from the screen's edge, and how long it is, in pixels. */
const ARROW_MARGIN = 2;
const ARROW_LENGTH = 4;

/**
 * An arrow at the edge of the screen, in their colour, for every player who
 * is in this room but out of view. Only in rooms larger than the screen: in
 * any other, everyone in the room can be seen.
 *
 * Call after `world.draw`, so nothing covers them.
 */
export function drawGhostArrows(g: Gfx, ghosts: Iterable<Ghost>, world: World): void {
  // Nothing was redrawn on a freeze frame, so arrows would smear.
  if (world.isFrozen || fitsScreen(world.currentLevel)) return;
  const view = viewOf(world);
  g.camera(0, 0);
  for (const ghost of ghosts) {
    const s = ghost.state;
    if (!s || s.dead || s.room !== world.levelIndex()) continue;
    // The middle of their body, on the screen or off it.
    const x = flr(s.x) + 4 - view.x;
    const y = flr(s.y) + 4 - view.y;
    const outX = x < -4 ? x + 4 : x >= view.w + 4 ? x - view.w - 3 : 0;
    const outY = y < -4 ? y + 4 : y >= view.h + 4 ? y - view.h - 3 : 0;
    if (outX === 0 && outY === 0) continue;
    // Towards the side they are further past, and level with them along it.
    const sideways = Math.abs(outX) >= Math.abs(outY);
    const dx = sideways ? sgn(outX) : 0;
    const dy = sideways ? 0 : sgn(outY);
    const inside = (v: number, size: number, along: boolean): number => {
      const margin = ARROW_MARGIN + (along ? 0 : ARROW_LENGTH);
      return Math.max(margin, Math.min(size - 1 - margin, v));
    };
    drawArrow(g, inside(x, view.w, dx !== 0), inside(y, view.h, dy !== 0), dx, dy, ghost.colour);
  }
}

/** A solid triangle with its tip at (x, y), pointing along (dx, dy), edged in black. */
function drawArrow(g: Gfx, x: number, y: number, dx: number, dy: number, colour: number): void {
  const wedge = (tip: number, length: number, c: number): void => {
    for (let back = 0; back < length; back++) {
      const cx = x + dx * (tip - back);
      const cy = y + dy * (tip - back);
      g.rectfill(cx - dy * back, cy - dx * back, cx + dy * back, cy + dx * back, c);
    }
  };
  wedge(2, ARROW_LENGTH + 3, 0);
  wedge(0, ARROW_LENGTH, colour);
}
