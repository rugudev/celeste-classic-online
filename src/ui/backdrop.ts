/**
 * The mountain behind the title screen: a long icy ramp climbing to a summit
 * just above the race, two dark ranges behind it, a starry sky and the moon
 * in the gap between the card and the race.
 *
 * Our own code (MIT). It is drawn once per layout, never per frame, in blocks
 * the same size as the race's pixels so the two read as one picture. Where it
 * goes is worked out from the card and the race, in `paintBackdrop`, which
 * only does arithmetic and so can be tested without a page.
 */

/** A box in CSS pixels, relative to the stage. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface BackdropLayout {
  /** The stage the backdrop fills. */
  readonly width: number;
  readonly height: number;
  /** CSS pixels per backdrop pixel: the race's scale, so the blocks match. */
  readonly scale: number;
  readonly race: Box;
  readonly card: Box;
}

/** Layout for the quiet starry night sky behind gameplay. */
export interface SkyLayout {
  readonly width: number;
  readonly height: number;
  /** CSS pixels per sky pixel: matches the game screen's pixel scale. */
  readonly scale: number;
  /** Screen origin inside the stage, to keep sky pixels on the game's grid. */
  readonly originX: number;
  readonly originY: number;
}

/** A run of one colour, in backdrop pixels. */
export interface Block {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly colour: string;
}

export interface Backdrop {
  readonly cols: number;
  readonly rows: number;
  readonly blocks: readonly Block[];
  /** Where the moon went, in backdrop pixels, or null when the gap was too narrow. */
  readonly moon: { readonly x: number; readonly y: number; readonly r: number } | null;
  /** The summit, in backdrop pixels. */
  readonly summit: { readonly x: number; readonly y: number };
}

const SKY_STAR = '#fff1e8';
const SKY_STAR_DIM = '#83769c';
const SKY_STAR_FAINT = '#3f4660';
const SKY_HORIZON = '#161b30';
const RAMP = {
  lit: '#83769c',
  shade: '#1d2b53',
  snow: '#fff1e8',
  snowShade: '#c2c3c7',
  rim: '#29adff',
};
/** The ranges behind, far to near. */
const RANGES = ['#1d2b53', '#1a2448'];
const MOON = '#fff1e8';
const MOON_PATCH = '#c2c3c7';

/** A small seeded generator, so the mountain is the same on every visit. */
function seeded(seed: number): () => number {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    return x / 2 ** 32;
  };
}

/**
 * Lays the mountain out around the card and the race. Points along a ridge
 * are [x, y] in backdrop pixels, y measured down from the top.
 */
export function paintBackdrop(layout: BackdropLayout, seed = 7): Backdrop {
  const s = Math.max(1, layout.scale);
  const cols = Math.ceil(layout.width / s);
  const rows = Math.ceil(layout.height / s);
  const px = (v: number): number => Math.round(v / s);
  const race = {
    left: px(layout.race.left),
    top: px(layout.race.top),
    width: px(layout.race.width),
  };
  const cardRight = px(layout.card.left + layout.card.width);
  const rnd = seeded(seed);
  const blocks: Block[] = [];
  const add = (x: number, y: number, w: number, h: number, colour: string): void => {
    const x0 = Math.max(0, x);
    const y0 = Math.max(0, y);
    const x1 = Math.min(cols, x + w);
    const y1 = Math.min(rows, y + h);
    if (x1 > x0 && y1 > y0) blocks.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0, colour });
  };

  // The summit peeks over the race a third of the way along it, with room
  // above it for its snow.
  const summit = {
    x: race.left + Math.round(race.width * 0.3),
    y: Math.max(2, race.top - Math.round(race.width * 0.17)),
  };
  const foot = Math.round(rows * 0.7);
  const gapMid = Math.round((cardRight + race.left) / 2);

  // Stars, before anything that might stand in front of them.
  const starCount = Math.round((cols * rows) / 900);
  for (let i = 0; i < starCount; i++) {
    add(Math.floor(rnd() * cols), Math.floor(rnd() * rows * 0.55), 1, 1, SKY_STAR);
  }

  // The moon, in the gap, its top level with the race's.
  const gap = race.left - cardRight;
  const r = Math.min(Math.round(rows * 0.075), Math.floor(gap / 2) - 3);
  let moon: Backdrop['moon'] = null;
  if (r >= 4) {
    const cy = race.top + r + 1;
    for (let dy = -r; dy <= r; dy++) {
      const half = Math.floor(Math.sqrt(r * r - dy * dy));
      add(gapMid - half, cy + dy, half * 2 + 1, 1, MOON);
    }
    add(gapMid - Math.round(r * 0.4), cy - Math.round(r * 0.3), 2, 2, MOON_PATCH);
    add(gapMid + Math.round(r * 0.3), cy + Math.round(r * 0.2), 3, 2, MOON_PATCH);
    add(gapMid - Math.round(r * 0.1), cy + Math.round(r * 0.5), 1, 1, MOON_PATCH);
    moon = { x: gapMid, y: cy, r };
  }

  /** Heights of a ridge through `pts`, one per column, with a little crag. */
  const ridge = (pts: readonly (readonly [number, number])[]): number[] => {
    const tops: number[] = [];
    let noise = 0;
    for (let x = 0; x < cols; x++) {
      let i = 0;
      while (i < pts.length - 2 && x > pts[i + 1][0]) i++;
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[i + 1];
      const t = x1 === x0 ? 0 : Math.min(1, Math.max(0, (x - x0) / (x1 - x0)));
      if (x % 4 === 0 && rnd() < 0.5) noise = Math.floor(rnd() * 3) - 1;
      const nearPoint = pts.some(([px0]) => Math.abs(x - px0) < 6);
      tops.push(Math.round(y0 + (y1 - y0) * t) + (nearPoint ? 0 : noise));
    }
    return tops;
  };

  // Two ranges behind, lower towards the viewer, a little snow on the far one.
  RANGES.forEach((colour, i) => {
    const n = 7 + i * 2;
    const pts: [number, number][] = [];
    for (let k = 0; k <= n; k++) {
      const height = 0.47 - 0.12 * i + (k % 2 ? 0.16 + rnd() * 0.16 : rnd() * 0.06);
      pts.push([Math.round((k / n) * (cols - 1)), Math.round(rows * (1 - height))]);
    }
    const tops = ridge(pts);
    for (let x = 0; x < cols; x++) add(x, tops[x], 1, rows - tops[x], colour);
    if (i === 0) {
      for (const [kx, ky] of pts.filter((_, k) => k % 2)) {
        for (let x = kx - 4; x <= kx + 4; x++) {
          const depth = 3 - Math.floor(Math.abs(x - kx) / 2);
          if (x >= 0 && x < cols && tops[x] <= ky + 2) add(x, tops[x], 1, depth, SKY_STAR);
        }
      }
    }
  });

  // The ramp: up from the left, over the summit, gently down to the right.
  const rw = race.width;
  const ramp = ridge([
    [0, foot],
    [Math.round(cols * 0.3), Math.round(rows * 0.45)],
    // Through the gap below the moon, so none of it is hidden.
    [
      gapMid,
      Math.max(Math.round(summit.y + (foot - summit.y) * 0.35), moon ? moon.y + moon.r + 3 : 0),
    ],
    [race.left + Math.round(rw * 0.15), summit.y + Math.round(rw * 0.055)],
    [summit.x, summit.y],
    [race.left + Math.round(rw * 0.45), summit.y + Math.round(rw * 0.096)],
    [race.left + Math.round(rw * 0.78), summit.y + Math.round(rw * 0.26)],
    [cols - 1, summit.y + Math.round(rw * 0.4)],
  ]);
  const summitHeight = rows - summit.y;
  for (let x = 0; x < cols; x++) {
    const y = ramp[x];
    if (y >= rows) continue;
    // Lit from the left: past the summit a crease runs down and out, and the
    // face beyond it is in shadow.
    const dx = x - summit.x;
    const shadeTo = dx > 0 ? Math.min(rows, summit.y + Math.floor(dx * 2.6)) : y;
    add(x, y, 1, rows - y, RAMP.lit);
    if (shadeTo > y) add(x, y, 1, shadeTo - y, RAMP.shade);
    // Snow over the top, deepest at the summit, with a ragged lower edge.
    const line =
      summit.y +
      Math.floor(summitHeight * 0.3) -
      Math.floor(Math.abs(dx) * 0.35) +
      (rnd() < 0.3 ? 1 : 0) +
      (rnd() < 0.12 ? 2 : 0);
    if (line > y) {
      add(x, y, 1, line - y, RAMP.snow);
      const shaded = Math.min(line - y, shadeTo - y);
      if (shaded > 0) add(x, y, 1, shaded, RAMP.snowShade);
    }
    // An icy edge along the ridge.
    const lo = Math.max(ramp[x - 1] ?? y, ramp[x + 1] ?? y);
    add(x, y, 1, Math.max(1, Math.min(lo - y, 4)), RAMP.rim);
  }

  return { cols, rows, blocks, moon, summit };
}

/**
 * A quiet starry night sky for gameplay: sparse dim pixel stars and a faint
 * distant horizon silhouette so the stage carries the landing page's sky
 * without pulling attention from the 128x128 game canvas.
 */
export function paintSky(
  width: number,
  height: number,
  scale: number,
  seed = 19,
): { readonly cols: number; readonly rows: number; readonly blocks: readonly Block[] } {
  const s = Math.max(1, scale);
  const cols = Math.ceil(width / s);
  const rows = Math.ceil(height / s);
  const rnd = seeded(seed);
  const blocks: Block[] = [];
  const add = (x: number, y: number, w: number, h: number, colour: string): void => {
    const x0 = Math.max(0, x);
    const y0 = Math.max(0, y);
    const x1 = Math.min(cols, x + w);
    const y1 = Math.min(rows, y + h);
    if (x1 > x0 && y1 > y0) blocks.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0, colour });
  };

  // Sparse low-contrast stars, thinner toward the bottom.
  const starCount = Math.round((cols * rows) / 750);
  for (let i = 0; i < starCount; i++) {
    const x = Math.floor(rnd() * cols);
    const y = Math.floor(rnd() * rows * 0.78);
    const tone = rnd();
    const colour = tone > 0.85 ? SKY_STAR : tone > 0.4 ? SKY_STAR_DIM : SKY_STAR_FAINT;
    add(x, y, 1, 1, colour);
  }

  // A very low, dim ridge along the foot of the stage.
  const peaks = 9;
  const pts: [number, number][] = [];
  for (let k = 0; k <= peaks; k++) {
    const ridgeHeight = 0.08 + (k % 2 ? 0.06 + rnd() * 0.05 : rnd() * 0.03);
    pts.push([Math.round((k / peaks) * (cols - 1)), Math.round(rows * (1 - ridgeHeight))]);
  }
  let noise = 0;
  for (let x = 0; x < cols; x++) {
    let i = 0;
    while (i < pts.length - 2 && x > pts[i + 1][0]) i++;
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    const t = x1 === x0 ? 0 : Math.min(1, Math.max(0, (x - x0) / (x1 - x0)));
    if (x % 5 === 0 && rnd() < 0.45) noise = Math.floor(rnd() * 3) - 1;
    const top = Math.round(y0 + (y1 - y0) * t) + noise;
    add(x, top, 1, rows - top, SKY_HORIZON);
  }

  return { cols, rows, blocks };
}

/** Paints the backdrop onto a canvas laid over the whole stage. */
export class BackdropCanvas {
  readonly canvas: HTMLCanvasElement;
  private shown = '';

  constructor(stage: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.id = 'backdrop';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.canvas.classList.add('hidden');
    stage.prepend(this.canvas);
  }

  /** Draws for this layout, or hides when there is none. Repeats are free. */
  show(layout: BackdropLayout | null): void {
    const key = layout ? `landing:${JSON.stringify(layout)}` : '';
    if (key === this.shown) return;
    this.shown = key;
    this.canvas.classList.toggle('hidden', layout === null);
    if (!layout) return;
    // Start the canvas a little up and left of the stage so its blocks fall
    // on the same grid as the race's pixels.
    const s = layout.scale;
    const left = (((layout.race.left % s) + s) % s) - s;
    const top = (((layout.race.top % s) + s) % s) - s;
    const shift = (b: Box): Box => ({ ...b, left: b.left - left, top: b.top - top });
    const backdrop = paintBackdrop({
      ...layout,
      width: layout.width - left,
      height: layout.height - top,
      race: shift(layout.race),
      card: shift(layout.card),
    });
    this.render(backdrop.cols, backdrop.rows, backdrop.blocks, left, top, s);
  }

  /** Draws the subtle starry sky behind gameplay, aligned to the game's pixel grid. */
  showSky(layout: SkyLayout | null): void {
    const key = layout ? `sky:${JSON.stringify(layout)}` : '';
    if (key === this.shown) return;
    this.shown = key;
    this.canvas.classList.toggle('hidden', layout === null);
    if (!layout) return;
    const s = Math.max(1, layout.scale);
    const left = (((layout.originX % s) + s) % s) - s;
    const top = (((layout.originY % s) + s) % s) - s;
    const sky = paintSky(layout.width - left, layout.height - top, s);
    this.render(sky.cols, sky.rows, sky.blocks, left, top, s);
  }

  private render(
    cols: number,
    rows: number,
    blocks: readonly Block[],
    left: number,
    top: number,
    scale: number,
  ): void {
    this.canvas.width = cols;
    this.canvas.height = rows;
    this.canvas.style.left = `${left}px`;
    this.canvas.style.top = `${top}px`;
    this.canvas.style.width = `${cols * scale}px`;
    this.canvas.style.height = `${rows * scale}px`;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, cols, rows);
    for (const b of blocks) {
      ctx.fillStyle = b.colour;
      ctx.fillRect(b.x, b.y, b.w, b.h);
    }
  }
}
