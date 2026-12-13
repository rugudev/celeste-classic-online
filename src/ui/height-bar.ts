/**
 * The climb gauge: how far up the mountain everyone is. Our own code (MIT).
 *
 * This is deliberately DOM rather than something drawn into the game canvas.
 * The canvas is a faithful 128x128 PICO-8 screen and every pixel of it belongs
 * to the port; a gauge painted over the top would cover the real thing and
 * would not have existed in the cart.
 *
 * It comes in two sizes, chosen from the room beside the screen rather than
 * from a media query, because what matters is the margin the canvas leaves
 * once it has taken the integer scale it wants:
 *
 *   peak - the mountain itself, drawn pixel by pixel at half size and shown at
 *          2x: a jagged ridge, dithered snow, and the part you have climbed
 *          lit while the part above you is not.
 *   line - a single hairline with a rung per room, for when there is no margin
 *          to spare. Same information, a tenth of the width.
 *
 * Either way each player is Madeline looking up the slope, hair at rest,
 * standing at their own altitude in the colour their ghost wears in game.
 *
 * Heights use the cart's own reckoning, the same as its room titles: the first
 * room is 100 m and each one above it is another 100, with the last named
 * rather than numbered.
 */

import { cssColour } from '../engine/palette.ts';
import { SUMMIT_LEVEL, TITLE_LEVEL } from '../game/constants.ts';
import { ghostColour } from '../ghosts/render.ts';
import { el } from './dom.ts';
import { CLIMBER, climberIcon, flagIcon, svgNode } from './icons.ts';
import { formatAltitude } from './runs.ts';

/** Screen pixels per drawn pixel. Everything here is a whole multiple of it. */
const SCALE = 2;

/** The gauge's height in CSS pixels, before the viewport trims it. */
const MAX_HEIGHT = 360;
/** The fraction of the window's height the gauge may take. */
const HEIGHT_SHARE = 0.56;

/** Where the snow line sits, as a fraction of the climb. */
const SNOW_T = 0.74;
/** How many times the trail doubles back on its way up. */
const SWITCHBACKS = 3;

/** Rock and snow, unlit above the climb and lit below it. */
const ROCK_DIM = cssColour(1);
const ROCK_DIM_SHADE = '#141d36';
const ROCK_LIT = cssColour(5);
const ROCK_LIT_SHADE = '#4a443f';
const ROCK_GRAIN = '#6f6459';
const ROCK_GRAIN_DIM = '#243160';
const SNOW_DIM = '#44528a';
const SNOW_DIM_SHADE = '#2c3760';
const SNOW_LIT = cssColour(7);
const SNOW_LIT_SHADE = cssColour(6);
const TRAIL_LIT = cssColour(13);
const TRAIL_DIM = '#2b3147';
const STAR_BRIGHT = cssColour(13);
const STAR_FAINT = '#3f4660';

/** Your own Madeline keeps her red hair here, as she has it on screen. */
const SELF_HAIR = cssColour(8);

/** Vertical room, in CSS pixels, that a name needs beside its climber. */
const NAME_GAP = CLIMBER.height * SCALE - 4;
/**
 * How far apart climbers on the same level step, in CSS pixels. A whole body
 * width, so two people on one rung do not merge into one two-headed climber.
 */
const DODGE = 16;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function clampLevel(level: number): number {
  if (!Number.isFinite(level)) return 0;
  return Math.min(SUMMIT_LEVEL, Math.max(0, Math.floor(level)));
}

/** How far up the climb a level is, 0 at the foot and 1 at the summit. */
export function climbFraction(level: number): number {
  if (level === TITLE_LEVEL) return 0;
  return clampLevel(level) / SUMMIT_LEVEL;
}

// -- choosing a gauge --------------------------------------------------------

export type GaugeKind = 'peak' | 'line';

export interface GaugeSpec {
  kind: GaugeKind;
  /** The drawing's width in CSS pixels, names excluded. */
  width: number;
  /** Names are only written when they would not land on the game screen. */
  showNames: boolean;
}

/** Roughly the width a name needs to the left of a climber. */
const NAME_ROOM = 74;
/** The gap between the gauge and the edge of the window. */
const EDGE = 12;

/**
 * Picks the gauge that fits in `margin` pixels of free space beside the
 * screen. The mountain is worth a lot of that space, so it is tried first and
 * at two widths; below that the hairline keeps the gauge alive down to almost
 * nothing, and below *that* it is better to show no gauge than to draw one
 * over the game.
 */
export function chooseGauge(margin: number): GaugeSpec | null {
  const room = margin - EDGE;
  if (room >= 160 + NAME_ROOM) return { kind: 'peak', width: 160, showNames: true };
  if (room >= 112 + NAME_ROOM) return { kind: 'peak', width: 112, showNames: true };
  if (room >= 112) return { kind: 'peak', width: 112, showNames: false };
  if (room >= 72) return { kind: 'peak', width: 72, showNames: false };
  // 24 of rope plus the overhang of a climber standing on it.
  if (room >= 36) return { kind: 'line', width: 24, showNames: false };
  return null;
}

// -- the mountain ------------------------------------------------------------

/**
 * Half the mountain's width at height `t`, in drawn pixels. The curve matters:
 * a straight taper draws a tower, so the profile falls away quickly at first
 * and then flares out into the skirt a mountain actually sits on.
 */
export function peakHalfWidth(width: number, t: number): number {
  const top = Math.max(2, width * 0.06);
  const base = width / 2 - 1;
  return top + (base - top) * Math.pow(1 - clamp01(t), 1.6);
}

/**
 * Where the trail is at height `t`, in drawn pixels. It doubles back the way a
 * mountain path does, and converges on the centre as the rock runs out so that
 * climbers near the summit are not standing on thin air.
 */
export function peakTrailX(width: number, t: number): number {
  const u = clamp01(t);
  const reach = Math.max(0, peakHalfWidth(width, u) - width * 0.16) * 0.55;
  const phase = u * SWITCHBACKS;
  // A triangle wave: 0 at the centre, +-1 at the ends of each switchback.
  const swing = 2 * Math.abs(((phase + 0.5) % 2) - 1) - 1;
  return width / 2 + reach * swing;
}

/** A stable scatter in [0,1), so the rock looks grainy but never crawls. */
function hash(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

/** A stable per-row wobble, so the ridge is jagged but never jitters. */
function wobble(row: number, seed: number): number {
  const n = Math.sin(row * 12.9898 + seed * 78.233) * 43758.5453;
  return Math.floor((n - Math.floor(n)) * 3) - 1;
}

/**
 * Draws the mountain a pixel at a time. Everything that makes it look drawn
 * rather than computed lives here: the ridge steps every third row, the rock
 * carries grain and the odd ledge, the shaded face fades across two dithered
 * columns, and the snow line is a checkerboard rather than an edge.
 */
function drawPeak(
  g: CanvasRenderingContext2D,
  width: number,
  height: number,
  climbed: number,
): void {
  g.clearRect(0, 0, width, height);
  const climbRow = height - clamp01(climbed) * height;

  // A thin scatter of stars, thinning further towards the horizon.
  for (let y = 0; y < height; y++) {
    const density = 0.9992 - 0.0025 * (1 - y / height);
    for (let x = 0; x < width; x++) {
      if (hash(x + 7, y + 13) <= density) continue;
      g.fillStyle = hash(x, y) > 0.6 ? STAR_BRIGHT : STAR_FAINT;
      g.fillRect(x, y, 1, 1);
    }
  }

  for (let y = 0; y < height; y++) {
    const t = 1 - y / (height - 1);
    const step = Math.floor(y / 3);
    const half = peakHalfWidth(width, t);
    const left = Math.round(width / 2 - half) + wobble(step, 1);
    const right = Math.round(width / 2 + half) + wobble(step, 2);
    const lit = y >= climbRow;
    const snowy = t > SNOW_T;
    const snowEdge = t > SNOW_T - 0.06 && t <= SNOW_T;

    for (let x = left; x <= right; x++) {
      if (x < 0 || x >= width) continue;
      const ledge = y % 13 < 2 && !snowy && hash(3, Math.floor(y / 13)) > 0.35;
      const turn = width / 2 + half * 0.2;
      const shade = x > turn + 1 || (x > turn - 2 && (x + y) % 2 === 0) || ledge;
      const white = snowy || (snowEdge && (x + y) % 2 === 0);
      const grain = hash(x, y) > 0.82;

      let colour: string;
      if (white) {
        colour = lit ? (shade ? SNOW_LIT_SHADE : SNOW_LIT) : shade ? SNOW_DIM_SHADE : SNOW_DIM;
      } else {
        colour = lit ? (shade ? ROCK_LIT_SHADE : ROCK_LIT) : shade ? ROCK_DIM_SHADE : ROCK_DIM;
      }
      if (grain) colour = lit ? (white ? SNOW_LIT_SHADE : ROCK_GRAIN) : ROCK_GRAIN_DIM;
      g.fillStyle = colour;
      g.fillRect(x, y, 1, 1);
    }

    // The trail, scratched up the rock every third row.
    if (y % 3 === 0) {
      g.fillStyle = lit ? TRAIL_LIT : TRAIL_DIM;
      g.fillRect(Math.round(peakTrailX(width, t)), y, 1, 1);
    }

    // The dithered edge where the light you have climbed into runs out.
    if (climbed > 0 && y === Math.round(climbRow)) {
      for (let x = left; x <= right; x++) {
        if (x < 0 || x >= width || (x + y) % 2 === 0) continue;
        g.fillStyle = snowy ? SNOW_LIT : TRAIL_LIT;
        g.fillRect(x, y, 1, 1);
      }
    }
  }
}

// -- placing climbers --------------------------------------------------------

/** A climber to place on the gauge. */
export interface Climber {
  id: string;
  /** What to write beside them: a name, or your own altitude. */
  label: string;
  /** CSS colour for the hair. */
  hair: string;
  level: number;
  isSelf: boolean;
}

/** One placed climber, in gauge coordinates. */
export interface ClimberMark extends Climber {
  /** Height up the track, 0 to 1. */
  t: number;
  /** Where her feet go, in pixels from the gauge's left edge. */
  x: number;
  /** False when a neighbour is too close for the label to be readable. */
  showName: boolean;
}

/**
 * Places climbers on the trail, highest first, with you placed before anyone
 * else so that your own altitude is never the label that gets dropped.
 */
export function layoutClimbers(
  climbers: readonly Climber[],
  trackPx: number,
  xAt: (t: number) => number,
): readonly ClimberMark[] {
  const ordered = [...climbers].sort((a, b) => {
    if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1;
    return climbFraction(b.level) - climbFraction(a.level);
  });

  // Climbers on one level share a rung, so spread them out along it.
  const perLevel = new Map<number, number>();
  for (const climber of ordered) {
    const level = clampLevel(climber.level);
    perLevel.set(level, (perLevel.get(level) ?? 0) + 1);
  }

  const placed = new Map<number, number>();
  const labelled: number[] = [];

  return ordered.map((climber) => {
    const level = clampLevel(climber.level);
    const t = climbFraction(climber.level);
    const count = perLevel.get(level) ?? 1;
    const index = placed.get(level) ?? 0;
    placed.set(level, index + 1);

    const y = t * trackPx;
    const showName =
      climber.label.length > 0 && labelled.every((at) => Math.abs(at - y) >= NAME_GAP);
    if (showName) labelled.push(y);

    return { ...climber, t, x: xAt(t) + (index - (count - 1) / 2) * DODGE, showName };
  });
}

/** What the gauge needs to know about another player. */
export interface PeerClimber {
  id: string;
  name: string;
  /** Index into `GHOST_COLOURS`, as the roster reports it. */
  colour: number;
  /** The room they were last seen in, or null if nothing has arrived yet. */
  level: number | null;
}

// -- the gauge ---------------------------------------------------------------

export class HeightBar {
  private readonly root = el('div', 'heightbar hidden');
  private readonly track = el('div', 'hb-track');
  private readonly climbers = el('div');
  private readonly best = el('div', 'hb-best hidden');

  private canvas: HTMLCanvasElement | null = null;
  private lineRopeLit: SVGRectElement | null = null;
  private lineRungs: SVGRectElement[] = [];
  private spec: GaugeSpec | null = null;
  /** The spec and height the drawing was last built for. */
  private built = '';
  /** Last state drawn, so a 60 Hz render loop does not touch the DOM. */
  private shown = '';
  private visible = false;
  private height = 0;
  private anchored = false;
  private marginOverride: number | null = null;

  /**
   * `host` is the stage the gauge floats inside on narrow screens, `screen`
   * the game canvas it must not cover, and `anchoredHost` the container beside
   * the canvas it docks into on wide desktop screens.
   */
  constructor(
    private readonly host: HTMLElement,
    private readonly screen: HTMLElement,
    private readonly anchoredHost: HTMLElement = host,
  ) {
    // The flag says "summit" on its own; the word would only be the caption
    // of a picture nobody needs captioned.
    const cap = el('div', 'hb-cap');
    cap.append(flagIcon(2));

    this.track.append(this.best, this.climbers);
    this.root.append(cap, this.track);
    this.root.setAttribute('aria-hidden', 'true');
    host.append(this.root);

    this.measure();
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => this.measure()).observe(host);
    }
  }

  /**
   * Docks the gauge directly beside the game canvas on wide desktops (with
   * labels flowing right, away from the screen), or floats it in the stage's
   * right margin on narrow viewports.
   */
  setAnchored(anchored: boolean, availableMargin?: number): void {
    const nextMargin = anchored ? (availableMargin ?? null) : null;
    if (anchored === this.anchored && nextMargin === this.marginOverride) return;
    this.anchored = anchored;
    this.marginOverride = nextMargin;
    this.root.classList.toggle('hb-anchored', anchored);
    const parent = anchored ? this.anchoredHost : this.host;
    if (this.root.parentElement !== parent) parent.append(this.root);
    this.measure();
  }

  setVisible(visible: boolean): void {
    if (visible === this.visible) return;
    this.visible = visible;
    this.applyVisibility();
  }

  private applyVisibility(): void {
    this.root.classList.toggle('hidden', !this.visible || this.spec === null);
  }

  /** Re-reads the room beside the screen and swaps the gauge if it changed. */
  measure(): void {
    const margin =
      this.marginOverride !== null
        ? this.marginOverride
        : (this.host.clientWidth - this.screen.clientWidth) / 2;
    const targetHeight =
      this.anchored && this.screen.clientHeight > 0
        ? Math.min(this.screen.clientHeight * 0.82, MAX_HEIGHT)
        : Math.min(window.innerHeight * HEIGHT_SHARE, MAX_HEIGHT);
    const height = Math.max(120, Math.round(targetHeight / 2) * 2);

    const spec = chooseGauge(margin);
    const key = spec ? `${spec.kind}:${spec.width}:${spec.showNames}:${height}` : 'none';
    if (key === this.built) return;
    this.built = key;
    this.spec = spec;
    this.height = height;
    this.applyVisibility();
    if (spec) this.build(spec, height);
    // Force the next `set` to redraw into the new drawing.
    this.shown = '';
  }

  private build(spec: GaugeSpec, height: number): void {
    this.track.style.width = `${spec.width}px`;
    this.track.style.height = `${height}px`;

    if (spec.kind === 'peak') {
      const canvas = document.createElement('canvas');
      canvas.className = 'hb-mountain';
      canvas.width = spec.width / SCALE;
      canvas.height = height / SCALE;
      canvas.style.width = `${spec.width}px`;
      canvas.style.height = `${height}px`;
      this.canvas = canvas;
      this.lineRopeLit = null;
      this.lineRungs = [];
      this.track.replaceChildren(canvas, this.best, this.climbers);
    } else {
      this.canvas = null;
      this.track.replaceChildren(this.buildLine(spec.width, height), this.best, this.climbers);
    }
  }

  /**
   * The narrow gauge: one hairline with a rung per room. Rungs are drawn in
   * both states up front and the lit ones simply redrawn on top, which keeps
   * `set` to a handful of attribute writes.
   */
  private buildLine(width: number, height: number): SVGSVGElement {
    const svg = svgNode('svg', {
      class: 'hb-line',
      viewBox: `0 0 ${width} ${height}`,
      width,
      height,
      'shape-rendering': 'crispEdges',
      'aria-hidden': 'true',
    });
    const cx = Math.round(width / 2);
    const lit = svgNode('rect', { class: 'hb-rope-lit', x: cx, y: height, width: 1, height: 0 });
    svg.append(svgNode('rect', { class: 'hb-rope', x: cx, y: 0, width: 1, height }), lit);

    const rungs: SVGRectElement[] = [];
    for (let level = 0; level <= SUMMIT_LEVEL; level++) {
      const y = Math.round(height - climbFraction(level) * height);
      const w = level % 5 === 0 ? 11 : 7;
      const rung = svgNode('rect', {
        class: 'hb-rung',
        x: cx - Math.floor(w / 2),
        y: Math.min(height - 1, y),
        width: w,
        height: 1,
      });
      rungs.push(rung);
      svg.append(rung);
    }
    this.lineRopeLit = lit;
    this.lineRungs = rungs;
    return svg;
  }

  /**
   * `level` is the room you are in, `best` the highest you have ever reached,
   * and `peers` everyone else in the room. The cart's title screen is level 31,
   * which is not part of the climb, so it reads as the foot of the mountain.
   */
  set(level: number, best: number, peers: readonly PeerClimber[] = []): void {
    const spec = this.spec;
    if (!spec) return;

    const climbed = climbFraction(level);
    const highest = climbFraction(best);
    const key = `${climbed}|${highest}|${peers.map(peerKey).join(',')}`;
    if (key === this.shown) return;
    this.shown = key;

    if (spec.kind === 'peak') this.drawMountain(climbed);
    else this.drawLine(level, climbed);

    // The best-ever line is only worth drawing while it is still ahead of you.
    const showBest = highest > climbed;
    this.best.classList.toggle('hidden', !showBest);
    if (showBest) {
      // Only as wide as the gauge is at that height, so it reads as a line
      // scratched across the rock rather than a ruler laid over it.
      const reach =
        spec.kind === 'peak' ? peakHalfWidth(spec.width / SCALE, highest) * SCALE + 3 : 8;
      this.best.style.bottom = `${highest * 100}%`;
      this.best.style.left = `${spec.width / 2 - reach}px`;
      this.best.style.width = `${reach * 2}px`;
    }

    this.drawClimbers(spec, level, peers);
  }

  private drawMountain(climbed: number): void {
    const ctx = this.canvas?.getContext('2d');
    if (!ctx || !this.canvas) return;
    drawPeak(ctx, this.canvas.width, this.canvas.height, climbed);
  }

  private drawLine(level: number, climbed: number): void {
    if (this.lineRopeLit) {
      const height = this.height * climbed;
      this.lineRopeLit.setAttribute('y', String(this.height - height));
      this.lineRopeLit.setAttribute('height', String(height));
    }
    const reached = clampLevel(level);
    for (let at = 0; at < this.lineRungs.length; at++) {
      this.lineRungs[at].classList.toggle('lit', at <= reached && level !== TITLE_LEVEL);
    }
  }

  private drawClimbers(spec: GaugeSpec, level: number, peers: readonly PeerClimber[]): void {
    const selfLevel = level === TITLE_LEVEL ? 0 : level;
    const list: Climber[] = [
      {
        id: 'you',
        label: formatAltitude(selfLevel),
        hair: SELF_HAIR,
        level: selfLevel,
        isSelf: true,
      },
    ];
    for (const peer of peers) {
      // A peer we have heard nothing from yet has no altitude to draw.
      if (peer.level === null || peer.level === TITLE_LEVEL) continue;
      list.push({
        id: peer.id,
        label: peer.name,
        hair: cssColour(ghostColour(peer.colour)),
        level: peer.level,
        isSelf: false,
      });
    }

    // Dodging may put a climber on the very lip of the ridge, but no further.
    const bodyHalf = 4 * SCALE;
    const limit = (t: number, x: number): number => {
      const reach =
        spec.kind === 'peak'
          ? Math.max(bodyHalf, peakHalfWidth(spec.width / SCALE, t) * SCALE)
          : spec.width / 2 + bodyHalf;
      const centre = spec.width / 2;
      return Math.min(centre + reach, Math.max(centre - reach, x));
    };
    const xAt =
      spec.kind === 'peak'
        ? (t: number): number => peakTrailX(spec.width / SCALE, t) * SCALE
        : (): number => Math.round(spec.width / 2);

    const nodes = layoutClimbers(list, this.height, xAt).map((mark) => {
      const node = el('div', mark.isSelf ? 'hb-climber hb-self' : 'hb-climber');
      node.style.left = `${limit(mark.t, mark.x) - CLIMBER.anchorX * SCALE}px`;
      node.style.bottom = `${mark.t * this.height - CLIMBER.anchorBelow * SCALE}px`;
      if (mark.showName && spec.showNames) {
        const label = el('span', 'hb-label', mark.label);
        if (!mark.isSelf) label.style.color = mark.hair;
        node.append(label);
      }
      node.append(climberIcon(mark.hair, SCALE));
      return node;
    });
    // Drawn highest-first, so a climber lower down overlaps the one above.
    this.climbers.replaceChildren(...nodes);
  }
}

function peerKey(peer: PeerClimber): string {
  return `${peer.id}:${peer.level ?? ''}:${peer.colour}:${peer.name}`;
}
