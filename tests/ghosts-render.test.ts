import { describe, it, expect, beforeEach } from 'vitest';
import {
  DITHER_HALF,
  DITHER_QUARTER,
  DITHER_THREE_EIGHTHS,
  DITHER_THREE_QUARTERS,
  Gfx,
  SCREEN_H,
  SCREEN_W,
  type GfxAssets,
} from '../src/engine/gfx.ts';
import type { Level } from '../src/game/course.ts';
import { CART_TYPES } from '../src/game/objects/index.ts';
import { World } from '../src/game/world.ts';
import type { GhostState } from '../src/ghosts/interp.ts';
import {
  blockedDither,
  clearGhostDash,
  COOL_FRAMES,
  createGhost,
  heatedColour,
  HEAT_MAX,
  dashRadius,
  dashStencil,
  drawGhost,
  hintAlpha,
  drawGhostArrows,
  drawGhosts,
  ghostTerrain,
  ghostColour,
  GHOST_COLOURS,
  DASH_FRAMES,
  onCrescent,
  resetGhostHair,
  updateGhostDash,
  updateGhostHair,
} from '../src/ghosts/render.ts';

/**
 * Sprite 1 is a solid 8x8 block of colour 8, the hair colour; sprite 29 - the
 * cart's smoke - is a solid block of colour 7, so puffs can be counted.
 */
function makeAssets(): GfxAssets {
  const sprites = new Uint8Array(128 * 128);
  for (let y = 0; y < 8; y++) for (let x = 8; x < 16; x++) sprites[y * 128 + x] = 8;
  for (let y = 8; y < 16; y++) for (let x = 104; x < 112; x++) sprites[y * 128 + x] = 7;
  return {
    sprites,
    flags: new Uint8Array(256),
  };
}

function state(over: Partial<GhostState> = {}): GhostState {
  return {
    room: 0,
    x: 40,
    y: 40,
    spr: 1,
    flipX: false,
    djump: 1,
    dashing: false,
    dead: false,
    ...over,
  };
}

let gfx: Gfx;
const at = (x: number, y: number): number => gfx.screen[y * SCREEN_W + x];

beforeEach(() => {
  gfx = new Gfx(makeAssets());
  gfx.cls(0);
});

describe('the dither stencil', () => {
  it('draws every other pixel in a checkerboard', () => {
    gfx.dither(DITHER_HALF);
    gfx.rectfill(0, 0, 7, 7, 7);
    let drawn = 0;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if (at(x, y) === 7) drawn++;
    expect(drawn).toBe(32); // exactly half of 64
    // Opposite parities, so the pattern is a checkerboard not stripes.
    expect(at(0, 0) === 7).not.toBe(at(1, 0) === 7);
    expect(at(0, 0) === 7).not.toBe(at(0, 1) === 7);
  });

  it('applies to sprites as well as primitives', () => {
    gfx.dither(DITHER_HALF);
    gfx.spr(1, 0, 0);
    let drawn = 0;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if (at(x, y) !== 0) drawn++;
    expect(drawn).toBe(32);
  });

  it('is cleared by a bare pal(), as PICO-8 clears fillp', () => {
    gfx.dither(DITHER_HALF);
    gfx.pal();
    gfx.rectfill(0, 0, 3, 3, 7);
    expect(at(0, 0)).toBe(7);
    expect(at(1, 0)).toBe(7);
  });

  it('draws everything again once reset', () => {
    gfx.dither(DITHER_HALF);
    gfx.dither();
    gfx.rectfill(0, 0, 3, 3, 7);
    expect(at(1, 0)).toBe(7);
  });

  it('keeps 37.5% of pixels in DITHER_THREE_EIGHTHS without clumping', () => {
    gfx.dither(DITHER_THREE_EIGHTHS);
    gfx.rectfill(0, 0, 7, 7, 7);
    let drawn = 0;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if (at(x, y) === 7) drawn++;
    expect(drawn).toBe(24); // 6/16 of 64
  });

  it('restricts writes via mask() and clears on mask() or pal()', () => {
    gfx.mask((x) => x >= 4);
    gfx.rectfill(0, 0, 7, 7, 7);
    expect(at(3, 0)).toBe(0);
    expect(at(4, 0)).toBe(7);

    gfx.pal();
    gfx.rectfill(0, 0, 3, 3, 7);
    expect(at(0, 0)).toBe(7);
  });
});

describe('drawGhost', () => {
  it('tints the ghost to its own colour rather than the dash colour', () => {
    const ghost = createGhost('a', '', 12);
    ghost.state = state();
    resetGhostHair(ghost);
    drawGhost(gfx, ghost);

    const colours = new Set<number>();
    for (let y = 38; y < 50; y++)
      for (let x = 38; x < 50; x++) if (at(x, y) !== 0) colours.add(at(x, y));
    expect(colours).toEqual(new Set([12]));
  });

  it('draws solid: the colour is the player, so none of it is faded away', () => {
    const ghost = createGhost('a', '', 12);
    ghost.state = state();
    drawGhost(gfx, ghost, { showName: false });

    let drawn = 0;
    for (let y = 40; y < 48; y++) for (let x = 40; x < 48; x++) if (at(x, y) !== 0) drawn++;
    // The fixture's sprite is a solid 8x8 block.
    expect(drawn).toBe(64);
  });

  it('still fades when a caller asks it to', () => {
    const ghost = createGhost('a', '', 12);
    ghost.state = state();
    drawGhost(gfx, ghost, { showName: false, dither: DITHER_HALF });

    let drawn = 0;
    for (let y = 40; y < 48; y++) for (let x = 40; x < 48; x++) if (at(x, y) !== 0) drawn++;
    expect(drawn).toBe(32);
  });

  it('leaves the palette and stencil clean for whatever draws next', () => {
    const ghost = createGhost('a', '', 11);
    ghost.state = state();
    drawGhost(gfx, ghost);
    gfx.cls(0);
    gfx.spr(1, 0, 0);
    // Solid colour 8 again, not the ghost tint, and not dithered.
    expect(at(0, 0)).toBe(8);
    expect(at(1, 0)).toBe(8);
  });

  it('thins a ghost that is behind something in your world to half opacity', () => {
    const ghost = createGhost('a', '', 12);
    ghost.state = state();
    drawGhost(gfx, ghost, { showName: false, blocked: () => true });

    let drawn = 0;
    for (let y = 40; y < 48; y++) for (let x = 40; x < 48; x++) if (at(x, y) !== 0) drawn++;
    // Half of the 64 solid pixels survive: enough to read Madeline clearly.
    expect(drawn).toBe(32);

    // Mask and stencil are left clean for whatever draws next.
    gfx.cls(0);
    gfx.spr(1, 0, 0);
    expect(at(0, 0)).toBe(8);
    expect(at(1, 0)).toBe(8);
  });

  it('splits a ghost per pixel across a terrain boundary', () => {
    const ghost = createGhost('a', '', 12);
    ghost.state = state({ x: 40, y: 40 });
    resetGhostHair(ghost);
    // Wall covers x < 44; right half (44..47) is in open air.
    const wallLeft = (x: number, _y: number, _w: number, _h: number): boolean => x < 44;
    drawGhost(gfx, ghost, { showName: false, blocked: wallLeft });

    let inside = 0;
    let outside = 0;
    for (let y = 40; y < 48; y++) {
      for (let x = 40; x < 44; x++) if (at(x, y) !== 0) inside++;
      for (let x = 44; x < 48; x++) if (at(x, y) !== 0) outside++;
    }
    expect(outside).toBe(32); // exposed half stays 100% solid
    expect(inside).toBe(16); // occluded half thins to 50% dither
  });

  it('clips hair cleanly at the rock edge without dropping exposed hair', () => {
    const ghost = createGhost('a', '', 12);
    ghost.state = state({ x: 40, y: 40 });
    // Put a hair node clearly outside the body to the left (x=36), behind rock,
    // and one clearly outside to the right (x=50), in open air.
    ghost.hair[0] = { x: 36, y: 44, size: 2 };
    ghost.hair[1] = { x: 50, y: 44, size: 2 };
    for (let i = 2; i < ghost.hair.length; i++) ghost.hair[i] = { x: 44, y: 44, size: 1 };

    const wallLeft = (x: number, _y: number, _w: number, _h: number): boolean => x < 44;
    drawGhost(gfx, ghost, { showName: false, blocked: wallLeft });

    expect(at(36, 44)).toBe(0); // hair behind rock is clipped
    expect(at(50, 44)).toBe(12); // hair in open air stays drawn
  });

  it('skips per-pixel checks when the ghost does not touch terrain', () => {
    const ghost = createGhost('a', '', 12);
    ghost.state = state({ x: 72, y: 24 });
    resetGhostHair(ghost);
    const asked: [number, number, number, number][] = [];
    drawGhost(gfx, ghost, {
      showName: false,
      blocked: (x, y, w, h) => {
        asked.push([x, y, w, h]);
        return false;
      },
    });
    expect(asked.length).toBeGreaterThan(0);
    // Broad-phase only: no 1x1 pixel probes needed for an unobstructed ghost.
    expect(asked.every(([, , w, h]) => w > 1 || h > 1)).toBe(true);
  });

  it('steps occluded dither cleanly across viewer opacities without vanishing', () => {
    expect(blockedDither(0)).toBe(DITHER_HALF);
    expect(blockedDither(DITHER_THREE_QUARTERS)).toBe(DITHER_HALF);
    expect(blockedDither(DITHER_HALF)).toBe(DITHER_THREE_EIGHTHS);
    expect(blockedDither(DITHER_QUARTER)).toBe(DITHER_QUARTER);

    const count = (opts: Parameters<typeof drawGhost>[2]): number => {
      gfx.cls(0);
      const ghost = createGhost('a', '', 12);
      ghost.state = state();
      drawGhost(gfx, ghost, opts);
      let drawn = 0;
      for (let y = 40; y < 48; y++) for (let x = 40; x < 48; x++) if (at(x, y) !== 0) drawn++;
      return drawn;
    };
    const faded = count({ showName: false, dither: DITHER_HALF });
    const both = count({ showName: false, dither: DITHER_HALF, blocked: () => true });
    expect(both).toBe(24);
    expect(both).toBeLessThan(faded);
    expect(count({ showName: false, dither: DITHER_QUARTER, blocked: () => true })).toBe(16);
  });

  it('drops the hair and the dash spray while behind something', () => {
    const ghost = createGhost('a', '', 12);
    ghost.state = state();
    resetGhostHair(ghost);
    for (let i = 0; i < 3; i++) updateGhostHair(ghost);
    ghost.state = state({ dashing: true });
    updateGhostDash(ghost);

    gfx.cls(0);
    drawGhost(gfx, ghost, { showName: false, blocked: () => true });
    // Nothing drawn outside the body's own 8x8: no hair trailing out of the
    // wall, no smoke sprayed over the rock.
    let outside = 0;
    for (let y = 24; y < 64; y++) {
      for (let x = 24; x < 64; x++) {
        if (x >= 40 && x < 48 && y >= 40 && y < 48) continue;
        if (at(x, y) !== 0) outside++;
      }
    }
    expect(outside).toBe(0);
  });

  it('draws nothing for a dead ghost', () => {
    const ghost = createGhost('a', 'bob', 12);
    ghost.state = state({ dead: true });
    drawGhost(gfx, ghost);
    expect(gfx.screen.every((v) => v === 0)).toBe(true);
  });

  it('draws nothing before any snapshot arrives', () => {
    const ghost = createGhost('a', 'bob', 12);
    drawGhost(gfx, ghost);
    expect(gfx.screen.every((v) => v === 0)).toBe(true);
  });

  it('writes a name tag above the sprite in the ghost colour', () => {
    const ghost = createGhost('a', 'ann', 11);
    ghost.state = state();
    drawGhost(gfx, ghost);
    let tag = 0;
    for (let y = 30; y < 39; y++) for (let x = 30; x < 55; x++) if (at(x, y) === 11) tag++;
    expect(tag).toBeGreaterThan(0);
  });

  it('can be asked not to draw name tags', () => {
    const ghost = createGhost('a', 'ann', 11);
    ghost.state = state();
    drawGhost(gfx, ghost, { showName: false });
    let tag = 0;
    for (let y = 30; y < 39; y++) for (let x = 30; x < 55; x++) if (at(x, y) !== 0) tag++;
    expect(tag).toBe(0);
  });
});

describe('hints for what your world is hiding', () => {
  // Sprite 1 in the fixture is a solid 8x8 block of colour 8.
  const object = { x: 40, y: 40, w: 8, h: 8, spr: 1, sw: 1, sh: 1, outline: null };
  const volume = { ...object, outline: 7 };
  const count = (x0: number, y0: number, x1: number, y1: number): number => {
    let n = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (at(x, y) !== 0) n++;
    return n;
  };

  it('draws a volume as a dotted rim, and nothing inside it', () => {
    drawGhosts(gfx, [], 0, { showName: false, hidden: () => [volume] });
    // The rim is 28 pixels, every other one of them drawn.
    expect(count(40, 40, 48, 48)).toBe(14);
    for (let y = 41; y < 47; y++) for (let x = 41; x < 47; x++) expect(at(x, y)).toBe(0);
  });

  it('draws the rim in the colour the room asked for', () => {
    drawGhosts(gfx, [], 0, { showName: false, hidden: () => [{ ...volume, outline: 9 }] });
    const colours = new Set<number>();
    for (let y = 40; y < 48; y++)
      for (let x = 40; x < 48; x++) if (at(x, y) !== 0) colours.add(at(x, y));
    expect(colours).toEqual(new Set([9]));
  });

  it('dots alternate, so the rim never closes into a solid line', () => {
    drawGhosts(gfx, [], 0, { showName: false, hidden: () => [volume] });
    for (let x = 40; x < 48; x++) expect(at(x, 40) !== 0).toBe((x + 40) % 2 === 0);
  });

  it('gives a 16x16 volume one rim, not four', () => {
    drawGhosts(gfx, [], 0, {
      showName: false,
      hidden: () => [{ x: 40, y: 40, w: 16, h: 16, spr: 1, sw: 2, sh: 2, outline: 7 }],
    });
    // Nothing is drawn across the middle, where four separate boxes would meet.
    for (let y = 41; y < 55; y++) for (let x = 41; x < 55; x++) expect(at(x, y)).toBe(0);
    expect(count(40, 40, 56, 56)).toBe(30);
  });

  it('draws an object whole, so you can still tell what it was', () => {
    drawGhosts(gfx, [], 0, { showName: false, hidden: () => [object] });
    expect(count(40, 40, 48, 48)).toBe(64);
  });

  it('mixes that object into the room instead of drawing it solid', () => {
    gfx.rectfill(40, 40, 47, 47, 1);
    drawGhosts(gfx, [], 0, { showName: false, hidden: () => [object] });
    for (let y = 40; y < 48; y++) {
      for (let x = 40; x < 48; x++) {
        // Neither the tile's own colour nor the room's: something between.
        expect(at(x, y)).not.toBe(8);
        expect(at(x, y)).not.toBe(1);
      }
    }
  });

  it('leaves what is behind it alone where the tile is transparent', () => {
    // Sprite 2 is empty in the fixture, so the room shows through untouched.
    gfx.rectfill(40, 40, 47, 47, 3);
    drawGhosts(gfx, [], 0, { showName: false, hidden: () => [{ ...object, spr: 2 }] });
    expect(count(40, 40, 48, 48)).toBe(64);
    expect(at(43, 43)).toBe(3);
  });

  it('asks once for the whole room, not once per ghost', () => {
    const asked: number[][] = [];
    const ghosts = [createGhost('a', '', 12), createGhost('b', '', 10)];
    for (const [i, gh] of ghosts.entries()) gh.state = state({ x: 20 + i * 30, y: 90 });

    drawGhosts(gfx, ghosts, 0, {
      showName: false,
      hidden: (x, y, w, h) => {
        asked.push([x, y, w, h]);
        return [];
      },
    });
    expect(asked).toEqual([[0, 0, SCREEN_W, SCREEN_H]]);
  });

  it('is drawn whether or not anyone is standing on it', () => {
    drawGhosts(gfx, [], 0, { showName: false, hidden: () => [volume] });
    expect(count(40, 40, 48, 48)).toBeGreaterThan(0);
  });

  it('goes under a climber standing on it, not over them', () => {
    const ghost = createGhost('a', '', 12);
    ghost.state = state({ x: 40, y: 40 });
    drawGhosts(gfx, [ghost], 0, { showName: false, hidden: () => [object] });
    expect(at(43, 43)).toBe(12);
  });

  it('thins a rim with the ghost stencil', () => {
    drawGhosts(gfx, [], 0, { showName: false, hidden: () => [volume] });
    const plain = count(40, 40, 48, 48);
    for (const dither of [DITHER_THREE_QUARTERS, DITHER_HALF, DITHER_QUARTER]) {
      gfx.cls(0);
      drawGhosts(gfx, [], 0, {
        showName: false,
        hidden: () => [volume],
        dither,
      });
      expect(count(40, 40, 48, 48)).toBeLessThan(plain);
    }
  });

  it('mixes an object further into the room as ghost opacity drops', () => {
    gfx.rectfill(40, 40, 47, 47, 7);
    drawGhosts(gfx, [], 0, { showName: false, hidden: () => [object] });
    const plain = at(43, 43);
    gfx.rectfill(40, 40, 47, 47, 7);
    drawGhosts(gfx, [], 0, {
      showName: false,
      hidden: () => [object],
      dither: DITHER_QUARTER,
    });
    // Closer to the white room behind it than the half-mixed one is.
    expect(at(43, 43)).not.toBe(plain);
    expect(hintAlpha(DITHER_QUARTER)).toBeLessThan(hintAlpha(0));
  });

  it('leaves the stencil and the blend clean for whatever draws next', () => {
    drawGhosts(gfx, [], 0, { showName: false, hidden: () => [object, volume] });
    gfx.rectfill(60, 60, 67, 67, 12);
    expect(count(60, 60, 68, 68)).toBe(64);
    expect(at(60, 60)).toBe(12);
  });

  it('draws nothing when the caller offers no boxes', () => {
    drawGhosts(gfx, [], 0, { showName: false, hidden: () => [] });
    expect(count(36, 36, 52, 52)).toBe(0);
  });
});

describe('drawGhosts', () => {
  it('only draws ghosts in the room you are looking at', () => {
    const here = createGhost('here', '', 12);
    here.state = state({ room: 3, x: 40 });
    const elsewhere = createGhost('away', '', 11);
    elsewhere.state = state({ room: 4, x: 60 });

    drawGhosts(gfx, [here, elsewhere], 3, { showName: false });

    const drawnNear = (x0: number): boolean => {
      for (let y = 40; y < 48; y++)
        for (let x = x0; x < x0 + 8; x++) if (at(x, y) !== 0) return true;
      return false;
    };
    expect(drawnNear(40)).toBe(true);
    expect(drawnNear(60)).toBe(false);
  });
});

describe('ghost hair', () => {
  it('eases towards the body rather than snapping to it', () => {
    const ghost = createGhost('a', '', 12);
    ghost.state = state({ x: 100, y: 100 });
    resetGhostHair(ghost);
    ghost.state = state({ x: 40, y: 40 });

    updateGhostHair(ghost);
    const first = ghost.hair[0].x;
    expect(first).toBeLessThan(104); // moved towards the body
    expect(first).toBeGreaterThan(44); // but did not arrive
  });

  it('snaps to the body on request, for a room change or respawn', () => {
    const ghost = createGhost('a', '', 12);
    ghost.state = state({ x: 40, y: 40 });
    resetGhostHair(ghost);
    for (const h of ghost.hair) {
      expect(h.x).toBe(44);
      expect(h.y).toBe(44);
    }
  });

  it('does nothing for a ghost with no state', () => {
    const ghost = createGhost('a', '', 12);
    expect(() => updateGhostHair(ghost)).not.toThrow();
  });
});

describe('ghost colours', () => {
  it('gives every player it can a colour of their own', () => {
    expect(new Set(GHOST_COLOURS).size).toBe(GHOST_COLOURS.length);
  });

  it('repeats a colour rather than borrowing one that means something', () => {
    // A full room is you and seven others, one more than the palette holds.
    // Between them the two games spend red, blue, green and white on dash
    // state, and pink too, which leaves only greys that fight the snow. Two
    // players sharing a colour is the smaller problem.
    expect(GHOST_COLOURS.length).toBe(6);
    expect(ghostColour(6)).toBe(ghostColour(0));
  });

  it('wraps around beyond the palette', () => {
    expect(ghostColour(GHOST_COLOURS.length)).toBe(ghostColour(0));
  });

  it('never wears a colour the cart spends on a dash count', () => {
    // Hair says how many dashes are left: the cart spends red on one, blue on
    // none and a white/green flash on two after room 21's orb, and Celeste
    // (2018) spends pink on two. Dark green reads as the cart's green at this
    // size - and so does a whitening ramp that flashes through any of them.
    const dashStates = [8, 12, 11, 3, 14];
    for (const colour of GHOST_COLOURS) {
      expect(dashStates).not.toContain(colour);
      for (let heat = 0; heat <= HEAT_MAX; heat++) {
        expect(dashStates).not.toContain(heatedColour(colour, heat));
      }
    }
  });

  it('handles negative, fractional and non-finite indices safely', () => {
    expect(ghostColour(-1)).toBe(GHOST_COLOURS[GHOST_COLOURS.length - 1]);
    expect(ghostColour(1.9)).toBe(GHOST_COLOURS[1]);
    expect(ghostColour(Number.NaN)).toBe(GHOST_COLOURS[0]);
    expect(ghostColour(Infinity)).toBe(GHOST_COLOURS[0]);
  });
});

describe('the dash crescent', () => {
  /** A ghost that has just been seen dashing, with its mark settled. */
  function dashed(over: Partial<GhostState> = {}): ReturnType<typeof createGhost> {
    const ghost = createGhost('a', '', 12);
    ghost.state = state({ djump: 1, ...over });
    updateGhostDash(ghost); // the frame before
    ghost.state = state({ dashing: true, djump: 0, ...over });
    updateGhostDash(ghost); // the edge
    return ghost;
  }

  it('grows from clear of the body to barely wider than it', () => {
    expect(dashRadius(0)).toBe(3);
    expect(dashRadius(DASH_FRAMES - 1)).toBe(6);
    expect(dashRadius(2)).toBeGreaterThan(dashRadius(1));
    // Never inside the 8x8 sprite, which is what made the old ring read as
    // noise on the body rather than as a circle around it.
    for (let age = 0; age < DASH_FRAMES; age++) expect(dashRadius(age)).toBeGreaterThanOrEqual(3);
  });

  it('dissolves rather than stopping', () => {
    expect(dashStencil(0)).toBe(0); // solid
    expect(dashStencil(DASH_FRAMES - 1)).not.toBe(0);
    // Out of range is clamped, not undefined.
    expect(dashStencil(99)).toBe(dashStencil(DASH_FRAMES - 1));
    expect(dashStencil(-1)).toBe(dashStencil(0));
  });

  it('keeps the arc behind the dash and drops the rest', () => {
    // Dashing right, so the arc is kept on the left.
    const behind = onCrescent(-4, 0, 4, -1, 0);
    const ahead = onCrescent(4, 0, 4, -1, 0);
    expect(behind).toBe(true);
    expect(ahead).toBe(false);
  });

  it('is a ring, not a disc', () => {
    expect(onCrescent(0, 0, 4, 0, 0)).toBe(false);
    expect(onCrescent(-4, 0, 4, 0, 0)).toBe(true);
    expect(onCrescent(-9, 0, 4, 0, 0)).toBe(false);
  });

  it('draws the whole ring until it knows which way they went', () => {
    expect(onCrescent(4, 0, 4, 0, 0)).toBe(true);
    expect(onCrescent(-4, 0, 4, 0, 0)).toBe(true);
  });

  it('starts a mark on the frame the dash flag arrives', () => {
    const ghost = dashed();
    expect(ghost.dash).not.toBeNull();
    expect(ghost.dash?.x).toBe(40);
    expect(ghost.dash?.age).toBe(0);
  });

  it('starts one from a spent djump alone, when the flag fell between snapshots', () => {
    const ghost = createGhost('a', '', 12);
    ghost.state = state({ djump: 1 });
    updateGhostDash(ghost);
    // No dashing flag ever seen - only the dash it must have cost.
    ghost.state = state({ djump: 0 });
    updateGhostDash(ghost);
    expect(ghost.dash).not.toBeNull();
  });

  it('does not fire again while the flag stays up', () => {
    const ghost = dashed();
    const first = ghost.dash;
    updateGhostDash(ghost);
    expect(ghost.dash).toBe(first);
    expect(ghost.dash?.age).toBe(1);
  });

  it('settles the direction from where they got to', () => {
    const ghost = dashed();
    ghost.state = state({ x: 46, y: 34, dashing: true, djump: 0 });
    updateGhostDash(ghost);
    expect(ghost.dash?.dx).toBe(1);
    expect(ghost.dash?.dy).toBe(-1);
  });

  it('expires after its five frames', () => {
    const ghost = dashed();
    for (let i = 0; i < DASH_FRAMES; i++) updateGhostDash(ghost);
    expect(ghost.dash).toBeNull();
  });

  it('is dropped by a death and by a cut', () => {
    const dead = dashed();
    dead.state = state({ dead: true });
    updateGhostDash(dead);
    expect(dead.dash).toBeNull();

    const cut = dashed();
    clearGhostDash(cut);
    expect(cut.dash).toBeNull();
  });

  it('does not fire on the respawn that follows a death', () => {
    const ghost = dashed();
    ghost.state = state({ dead: true, djump: 0 });
    updateGhostDash(ghost);
    // Back with a dash in hand, then spending it would be a real dash - but
    // the arrival itself must not draw one.
    ghost.state = state({ djump: 1 });
    updateGhostDash(ghost);
    expect(ghost.dash).toBeNull();
  });

  it('draws pixels behind the ghost and leaves the stencil clean', () => {
    const ghost = dashed();
    ghost.state = state({ x: 46, dashing: true, djump: 0 });
    updateGhostDash(ghost);
    resetGhostHair(ghost);
    drawGhost(gfx, ghost, { showName: false });

    // The mark is at x=40; dashing right, so the arc is to its left.
    let left = 0;
    for (let y = 36; y < 52; y++) for (let x = 36; x < 44; x++) if (at(x, y) !== 0) left++;
    expect(left).toBeGreaterThan(0);

    gfx.cls(0);
    gfx.spr(1, 0, 0);
    expect(at(1, 0)).toBe(8);
  });
});

describe('a dash in smoke and heat', () => {
  /** A ghost one frame into a dash, through the real edge detector. */
  function dashing(): ReturnType<typeof createGhost> {
    const ghost = createGhost('a', '', 10);
    ghost.state = state({ djump: 1 });
    updateGhostDash(ghost);
    ghost.state = state({ dashing: true, djump: 0 });
    updateGhostDash(ghost);
    return ghost;
  }

  it('keeps their colour at rest and gives it up at full heat', () => {
    expect(heatedColour(13, 0)).toBe(13);
    expect(heatedColour(13, HEAT_MAX)).toBe(7);
    // The middle step keeps the hue where the palette has somewhere to go.
    expect(heatedColour(10, 1)).toBe(15);
    expect(heatedColour(9, 1)).toBe(10);
  });

  it('clamps rather than reading off the end of a ramp', () => {
    expect(heatedColour(13, 99)).toBe(7);
    expect(heatedColour(13, -3)).toBe(13);
    // A colour outside the roster still has to do something sensible.
    expect(heatedColour(6, 0)).toBe(6);
    expect(heatedColour(6, 1)).toBe(7);
  });

  it('goes white on the dash itself, not on the third one', () => {
    const ghost = dashing();
    expect(ghost.heat).toBe(HEAT_MAX);
    expect(heatedColour(ghost.colour, ghost.heat)).toBe(7);
  });

  it('cools back through the middle to their own colour', () => {
    const ghost = dashing();
    ghost.state = state({ djump: 0 });
    for (let i = 0; i < COOL_FRAMES; i++) updateGhostDash(ghost);
    expect(ghost.heat).toBe(HEAT_MAX - 1);
    for (let i = 0; i < COOL_FRAMES; i++) updateGhostDash(ghost);
    expect(ghost.heat).toBe(0);
    expect(heatedColour(ghost.colour, ghost.heat)).toBe(10);
  });

  it('is back to itself inside a second, however many dashes went in', () => {
    const ghost = dashing();
    ghost.state = state({ djump: 1 });
    updateGhostDash(ghost);
    ghost.state = state({ dashing: true, djump: 0 });
    updateGhostDash(ghost); // a second dash, straight after the first
    expect(ghost.heat).toBe(HEAT_MAX);
    for (let i = 0; i < COOL_FRAMES * HEAT_MAX; i++) updateGhostDash(ghost);
    expect(ghost.heat).toBe(0);
  });

  it('puffs smoke for the frames of the dash, as the cart does', () => {
    const ghost = dashing();
    expect(ghost.puffs).toHaveLength(1);
    ghost.state = state({ dashing: true, djump: 0 });
    for (let i = 0; i < 3; i++) updateGhostDash(ghost);
    expect(ghost.puffs).toHaveLength(4);
    // And then stops, rather than smoking for as long as the flag is up.
    for (let i = 0; i < 3; i++) updateGhostDash(ghost);
    expect(ghost.puffs).toHaveLength(4);
  });

  it('lets each puff age out, like the object it is copied from', () => {
    const ghost = dashing();
    ghost.state = state({ djump: 0 });
    // The cart's smoke advances its sprite 0.2 a frame from 29 and dies at
    // 32, so fifteen frames each - and the last of them is puffed three
    // frames after the first.
    for (let i = 0; i < 14; i++) updateGhostDash(ghost);
    expect(ghost.puffs.length).toBeGreaterThan(0);
    for (let i = 0; i < 6; i++) updateGhostDash(ghost);
    expect(ghost.puffs).toHaveLength(0);
  });

  it('drops smoke and heat when the ghost is cut to a new room', () => {
    const ghost = dashing();
    expect(ghost.puffs.length).toBeGreaterThan(0);
    clearGhostDash(ghost);
    expect(ghost.puffs).toHaveLength(0);
    expect(ghost.heat).toBe(0);
  });

  it('drops them on death too, so a respawn arrives clean', () => {
    const ghost = dashing();
    ghost.state = state({ dead: true });
    updateGhostDash(ghost);
    expect(ghost.puffs).toHaveLength(0);
    expect(ghost.heat).toBe(0);
  });

  it('draws the smoke, in its own colours rather than the ghost tint', () => {
    const ghost = dashing();
    resetGhostHair(ghost);
    drawGhost(gfx, ghost, { showName: false });

    let smoke = 0;
    for (let y = 30; y < 56; y++) for (let x = 30; x < 56; x++) if (at(x, y) === 7) smoke++;
    expect(smoke).toBeGreaterThan(0);
  });

  it('whitens the body with the hair, which is the point of it', () => {
    const cold = createGhost('a', '', 11);
    cold.state = state();
    resetGhostHair(cold);
    drawGhost(gfx, cold, { showName: false });
    const before = at(44, 44);

    gfx.cls(0);
    const hot = createGhost('b', '', 11);
    hot.state = state();
    hot.heat = HEAT_MAX;
    resetGhostHair(hot);
    drawGhost(gfx, hot, { showName: false });

    expect(before).toBe(11);
    expect(at(44, 44)).toBe(7);
  });
});

describe('ghost display preferences', () => {
  /** A ghost one frame into a dash: hot, with smoke and a crescent. */
  function dashingGhost(): ReturnType<typeof createGhost> {
    const ghost = createGhost('a', '', 11);
    ghost.state = state({ djump: 1 });
    updateGhostDash(ghost);
    ghost.state = state({ dashing: true, djump: 0 });
    updateGhostDash(ghost);
    resetGhostHair(ghost);
    return ghost;
  }

  const countBody = (): number => {
    let drawn = 0;
    for (let y = 40; y < 48; y++) for (let x = 40; x < 48; x++) if (at(x, y) !== 0) drawn++;
    return drawn;
  };

  it('maps each opacity to a stencil that draws that share of the ghost', () => {
    for (const [opacity, dither] of [
      [100, 0],
      [75, DITHER_THREE_QUARTERS],
      [50, DITHER_HALF],
      [25, DITHER_QUARTER],
    ] as const) {
      gfx.cls(0);
      const ghost = createGhost('a', '', 12);
      ghost.state = state();
      drawGhost(gfx, ghost, { showName: false, dither });
      expect(countBody()).toBe((64 * opacity) / 100);
    }
  });

  it('draws a dash white, with smoke, by default', () => {
    const ghost = dashingGhost();
    drawGhost(gfx, ghost, { showName: false });
    expect(gfx.screen.some((v) => v === 7)).toBe(true);
  });

  it('draws a dashing ghost in its own colour, without smoke, when effects are off', () => {
    const ghost = dashingGhost();
    expect(ghost.puffs.length).toBeGreaterThan(0);
    drawGhost(gfx, ghost, { showName: false, dashEffects: false });
    const colours = new Set(gfx.screen.filter((v) => v !== 0));
    expect(colours).toEqual(new Set([11]));
  });

  it('fades the smoke along with the ghost', () => {
    const ghost = dashingGhost();
    ghost.dash = null; // just the smoke and the body
    ghost.heat = 0;
    drawGhost(gfx, ghost, { showName: false, dither: DITHER_HALF });
    const smoke = gfx.screen.filter((v) => v === 7).length;
    const solid = new Gfx(makeAssets());
    solid.cls(0);
    drawGhost(solid, ghost, { showName: false });
    expect(smoke).toBeLessThan(solid.screen.filter((v) => v === 7).length);
  });
});

describe('in a room larger than the screen', () => {
  const level = (width: number, height: number): Level => ({
    tiles: new Uint8Array(width * height),
    width,
    height,
  });
  /** A world with the camera in the middle of a 64x64 room, or in one of one screen. */
  function worldOf(size: number): World {
    const course = {
      formatVersion: 1,
      id: 'test',
      title: 'test',
      levels: [level(size, size)],
      summitLevel: 0,
    };
    const world = new World({ course, flags: new Uint8Array(256) }, CART_TYPES);
    world.placeCamera({ x: size * 4 - 4, y: size * 4 - 4 });
    return world;
  }
  /** Where the arrow for someone at (x, y) in the 64x64 room is drawn: its box on screen. */
  function arrowFor(x: number, y: number, world = worldOf(64), over = {}): number[] | null {
    const gfx = new Gfx(makeAssets());
    const ghost = createGhost('a', 'a', 10);
    ghost.state = state({ x, y, ...over });
    drawGhostArrows(gfx, [ghost], world);
    const lit = [...gfx.screen.keys()].filter((i) => gfx.screen[i] === 10);
    if (lit.length === 0) return null;
    const xs = lit.map((i) => i % SCREEN_W);
    const ys = lit.map((i) => Math.floor(i / SCREEN_W));
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }

  // The view is 192..319 both ways.
  it('points an arrow at anyone out of view, level with them', () => {
    expect(arrowFor(100, 252)).toEqual([2, 61, 5, 67]);
    expect(arrowFor(400, 252)).toEqual([122, 61, 125, 67]);
    expect(arrowFor(252, 100)).toEqual([61, 2, 67, 5]);
    expect(arrowFor(252, 400)).toEqual([61, 122, 67, 125]);
  });

  it('keeps arrows whole in the corners', () => {
    expect(arrowFor(0, 100)).toEqual([2, 3, 5, 9]);
  });

  it('draws none for those in view, in other rooms or dead, nor in a room of one screen', () => {
    expect(arrowFor(200, 200)).toBeNull();
    expect(arrowFor(186, 200)).toBeNull();
    expect(arrowFor(100, 252, worldOf(64), { room: 1 })).toBeNull();
    expect(arrowFor(100, 252, worldOf(64), { dead: true })).toBeNull();
    expect(arrowFor(60, -30, worldOf(16))).toBeNull();
  });

  it('draws ghosts and asks for hints where the camera is', () => {
    const world = worldOf(64);
    const gfx = new Gfx(makeAssets());
    const ghost = createGhost('a', '', 10);
    ghost.state = state({ x: 252, y: 252 });
    resetGhostHair(ghost);
    const asked: number[][] = [];
    world.particles = [];
    world.clouds = [];
    world.draw(gfx, (g) =>
      drawGhosts(g, [ghost], 0, {
        ...ghostTerrain(world, true),
        hidden: (...box) => {
          asked.push(box);
          return [];
        },
      }),
    );
    expect(asked).toEqual([[192, 192, 128, 128]]);
    expect(gfx.screen[64 * SCREEN_W + 64]).toBe(10);
  });
});
