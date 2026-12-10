import { describe, it, expect, beforeEach } from 'vitest';
import { DITHER_HALF, Gfx, SCREEN_W, type GfxAssets } from '../src/engine/gfx.ts';
import type { GhostState } from '../src/ghosts/interp.ts';
import {
  createGhost,
  drawGhost,
  drawGhosts,
  ghostColour,
  GHOST_COLOURS,
  resetGhostHair,
  updateGhostHair,
} from '../src/ghosts/render.ts';

/** Sprite 1 is a solid 8x8 block of colour 8, the hair colour. */
function makeAssets(): GfxAssets {
  const sprites = new Uint8Array(128 * 128);
  for (let y = 0; y < 8; y++) for (let x = 8; x < 16; x++) sprites[y * 128 + x] = 8;
  return {
    sprites,
    flags: new Uint8Array(256),
    tiles: new Uint8Array(8 * 4),
    mapWidth: 8,
    mapHeight: 4,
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

  it('draws at reduced opacity', () => {
    const ghost = createGhost('a', '', 12);
    ghost.state = state();
    drawGhost(gfx, ghost, { showName: false });

    let drawn = 0;
    for (let y = 40; y < 48; y++) for (let x = 40; x < 48; x++) if (at(x, y) !== 0) drawn++;
    // The sprite is a solid 8x8 block, so a solid draw would be 64.
    expect(drawn).toBeGreaterThan(20);
    expect(drawn).toBeLessThan(40);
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
  it('gives the eight supported players distinct colours', () => {
    const colours = Array.from({ length: 8 }, (_, i) => ghostColour(i));
    expect(new Set(colours).size).toBe(8);
  });

  it('wraps around beyond the palette', () => {
    expect(ghostColour(GHOST_COLOURS.length)).toBe(ghostColour(0));
  });

  it('never reuses the red the local player wears', () => {
    expect(GHOST_COLOURS).not.toContain(8);
  });

  it('handles negative, fractional and non-finite indices safely', () => {
    expect(ghostColour(-1)).toBe(GHOST_COLOURS[GHOST_COLOURS.length - 1]);
    expect(ghostColour(1.9)).toBe(GHOST_COLOURS[1]);
    expect(ghostColour(Number.NaN)).toBe(GHOST_COLOURS[0]);
    expect(ghostColour(Infinity)).toBe(GHOST_COLOURS[0]);
  });
});
