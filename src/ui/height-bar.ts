/**
 * The climb gauge: how far up the mountain everyone is. Our own code (MIT).
 *
 * This is deliberately DOM rather than something drawn into the game canvas.
 * The canvas is a faithful 128x128 PICO-8 screen and every pixel of it belongs
 * to the port; a gauge painted over the top would cover the real thing and
 * would not have existed in the cart.
 *
 * A full mountain fits beside the screen on wider layouts. Otherwise the
 * trail runs above the screen or shares the header on short viewports.
 *
 * Heights use the cart's own reckoning, the same as its room titles: the first
 * room is 100 m and each one above it is another 100, with the last named
 * rather than numbered.
 */

import { cssColour } from '../engine/palette.ts';
import { ghostColour } from '../ghosts/render.ts';
import type { ClimbClock } from './climb-clock.ts';
import { el } from './dom.ts';
import { CLIMBER, climberIcon, flagIcon } from './icons.ts';
import { drawTrail } from './trail.ts';
import { groupClimbers, playerRank, type Climber } from './climbers.ts';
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
// Offsets from the ridge in CSS pixels, front to back. The leader's
// feet stay on the room line while the other two recede up the slope.
const PEAK_POSES = [
  { dx: 6, rise: 0, scale: 2.4, opacity: 1 },
  { dx: -4, rise: 8, scale: 1.8, opacity: 0.9 },
  { dx: -12, rise: 15, scale: 1.35, opacity: 0.8 },
];

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/** What the gauge needs to know about a course. A `Course` is one. */
export interface Climb {
  readonly summitLevel: number;
  /** Not part of the climb: the cart's title screen reads as the foot. */
  readonly titleLevel?: number;
}

function clampLevel(level: number, summit: number): number {
  if (!Number.isFinite(level)) return 0;
  return Math.min(summit, Math.max(0, Math.floor(level)));
}

/** How far up the climb a level is, 0 at the foot and 1 at the summit. */
export function climbFraction(level: number, climb: Climb): number {
  if (level === climb.titleLevel || climb.summitLevel <= 0) return 0;
  return clampLevel(level, climb.summitLevel) / climb.summitLevel;
}

// -- choosing a gauge --------------------------------------------------------

interface Peak {
  kind: 'peak';
  width: number;
  showNames: boolean;
}

type GaugeSpec = Peak | { kind: 'trail' };

/** Roughly the width a name needs to the left of a climber. */
const NAME_ROOM = 74;
/** The gap between the gauge and the edge of the window. */
const EDGE = 12;

export function chooseGauge(margin: number): GaugeSpec {
  const room = margin - EDGE;
  if (room >= 160 + NAME_ROOM) return { kind: 'peak', width: 160, showNames: true };
  if (room >= 112 + NAME_ROOM) return { kind: 'peak', width: 112, showNames: true };
  if (room >= 112) return { kind: 'peak', width: 112, showNames: false };
  return { kind: 'trail' };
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

/** One placed climber, in gauge coordinates. */
export interface ClimberMark extends Climber {
  /** Height up the track, 0 to 1. */
  t: number;
  /** Where her feet go, in pixels from the gauge's left edge. */
  x: number;
  y: number;
  rise: number;
  scale: number;
  opacity: number;
  /** False when a neighbour is too close for the label to be readable. */
  showName: boolean;
  extra: number;
}

/**
 * Places climbers on the trail, highest first, with you placed before anyone
 * else so that your own altitude is never the label that gets dropped.
 */
export function layoutClimbers(
  climbers: readonly Climber[],
  climb: Climb,
  trackPx: number,
  xAt: (t: number) => number,
  labelsOnRight = true,
): readonly ClimberMark[] {
  const groups = groupClimbers(climbers).sort(
    (a, b) => Number(b.visible[0].isSelf) - Number(a.visible[0].isSelf) || b.level - a.level,
  );
  const labelled: number[] = [];
  const self = groups.find((g) => g.visible[0].isSelf);
  return groups.flatMap(({ level, visible, extra }) => {
    const t = climbFraction(level, climb);
    const y = t * trackPx;
    const nearRank =
      self && !visible[0].isSelf && Math.abs(y - climbFraction(self.level, climb) * trackPx) < 24;
    const showName =
      !!visible[0].label && !nearRank && labelled.every((at) => Math.abs(at - y) >= NAME_GAP);
    if (showName) labelled.push(y);
    const direction = labelsOnRight ? 1 : -1;
    return visible.map((climber, index) => {
      const { dx, rise, scale, opacity } = PEAK_POSES[index];
      return {
        ...climber,
        t,
        y,
        rise,
        scale,
        opacity,
        x: xAt(t) + (visible.length === 1 ? 0 : direction * dx),
        showName: showName && index === 0,
        extra: index === visible.length - 1 ? extra : 0,
      };
    });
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

  private readonly canvas = document.createElement('canvas');
  private readonly cap = el('div', 'hb-cap');
  private readonly caption = el('div', 'hb-caption');
  private spec: GaugeSpec = { kind: 'trail' };
  /** The spec and height the drawing was last built for. */
  private built = '';
  /** Last state drawn, so a 60 Hz render loop does not touch the DOM. */
  private shown = '';
  private visible = false;
  private height = 0;
  private climb: Climb = { summitLevel: 1 };

  constructor(
    private readonly host: HTMLElement,
    private readonly anchoredHost: HTMLElement,
    private readonly topbar: HTMLElement,
    private readonly sprites: Uint8Array,
    /** Beside the game with the mountain; its time joins the height of a trail. */
    private readonly clock: ClimbClock,
  ) {
    this.cap.append(flagIcon(2));
    this.canvas.className = 'hb-mountain';
    this.track.append(this.canvas, this.best, this.climbers);
    this.root.setAttribute('aria-hidden', 'true');
  }

  layout(anchored: boolean, margin: number, size: number, touch: boolean): void {
    // Landscape touch controls occupy the side margins.
    const spec = chooseGauge(touch ? 0 : margin);
    const trail = spec.kind === 'trail';
    const above = (this.host.clientHeight - size) / 2;
    const inline = trail && above < 82;
    const parent = inline ? this.topbar : anchored ? this.anchoredHost : this.host;
    // The overlay rebuilds the header when switching sessions.
    if (this.root.parentElement !== parent) {
      if (inline) parent.insertBefore(this.root, parent.lastElementChild);
      else parent.append(this.root);
    }
    const target = anchored ? size * 0.82 : window.innerHeight * HEIGHT_SHARE;
    const height = Math.max(120, Math.round(Math.min(target, MAX_HEIGHT) / 2) * 2);
    const key = trail
      ? 'trail:' + size + ':' + above
      : [spec.width, spec.showNames, height, anchored].join(':');
    if (key === this.built) return;
    this.built = key;
    this.spec = spec;
    this.shown = '';
    this.root.classList.toggle('hb-anchored', anchored);
    this.root.classList.toggle('hb-trail', trail);
    this.root.classList.toggle('hb-names', !trail && spec.showNames);
    this.clock.setBeside(!trail);
    if (trail) {
      this.root.style.setProperty('--trail-width', size + 'px');
      this.root.style.setProperty('--trail-top', Math.round(above / 2) + 'px');
      this.canvas.height = inline ? 30 : 54;
      this.root.replaceChildren(this.caption, this.canvas);
    } else {
      this.height = height;
      this.root.style.setProperty('--peak-half-height', height / 2 + 'px');
      this.track.style.width = spec.width + 'px';
      this.track.style.height = height + 'px';
      this.canvas.width = spec.width / SCALE;
      this.canvas.height = height / SCALE;
      this.track.prepend(this.canvas);
      this.root.replaceChildren(this.cap, this.track);
      if (!spec.showNames) this.root.append(this.caption);
    }
  }

  setVisible(visible: boolean): void {
    if (visible === this.visible) return;
    this.visible = visible;
    this.root.classList.toggle('hidden', !visible);
    if (!visible) this.root.remove();
  }

  /**
   * `climb` is the course being played, `level` the room you are in, `best`
   * the highest you have ever reached on it, and `peers` everyone else in the
   * room. A title screen is not part of the climb, so it reads as the foot of
   * the mountain.
   */
  set(climb: Climb, level: number, best: number, peers: readonly PeerClimber[] = []): void {
    const spec = this.spec;

    if (spec.kind === 'trail') {
      const width = Math.max(56, this.canvas.clientWidth);
      if (this.canvas.width !== width) {
        this.canvas.width = width;
        this.shown = '';
      }
    }
    const climbed = climbFraction(level, climb);
    const highest = climbFraction(best, climb);
    const key = `${climb.summitLevel}|${climbed}|${highest}|${peers.map(peerKey).join(',')}`;
    if (key === this.shown) return;
    this.shown = key;
    this.climb = climb;

    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    const selfLevel = level === climb.titleLevel ? 0 : level;
    const list = this.climberList(selfLevel, peers);
    const rank = playerRank(list);
    this.caption.textContent = formatAltitude(selfLevel, climb.summitLevel);
    if (spec.kind === 'trail') this.caption.append(this.clock.time);
    if (rank) this.caption.append(el('span', 'hb-rank', rank));
    if (spec.kind === 'trail') {
      drawTrail(ctx, this.sprites, list, selfLevel, best, climb.summitLevel);
      return;
    }
    drawPeak(ctx, this.canvas.width, this.canvas.height, climbed);

    // The best-ever line is only worth drawing while it is still ahead of you.
    const showBest = highest > climbed;
    this.best.classList.toggle('hidden', !showBest);
    if (showBest) {
      // Only as wide as the gauge is at that height, so it reads as a line
      // scratched across the rock rather than a ruler laid over it.
      const reach = peakHalfWidth(spec.width / SCALE, highest) * SCALE + 3;
      this.best.style.bottom = `${highest * 100}%`;
      this.best.style.left = `${spec.width / 2 - reach}px`;
      this.best.style.width = `${reach * 2}px`;
    }

    this.drawClimbers(spec, list);
  }

  private climberList(selfLevel: number, peers: readonly PeerClimber[]): Climber[] {
    const list: Climber[] = [
      {
        id: 'you',
        label: formatAltitude(selfLevel, this.climb.summitLevel),
        hair: SELF_HAIR,
        level: selfLevel,
        isSelf: true,
      },
    ];
    for (const peer of peers) {
      // A peer we have heard nothing from yet has no altitude to draw.
      if (peer.level === null || peer.level === this.climb.titleLevel) continue;
      list.push({
        id: peer.id,
        label: peer.name,
        hair: cssColour(ghostColour(peer.colour)),
        level: peer.level,
        isSelf: false,
      });
    }

    return list;
  }

  private drawClimbers(spec: Peak, list: Climber[]): void {
    // Put the local player on the label side and the count on the other.
    // Keep enough space for the group even where the peak tapers to a point.
    const anchored = this.root.classList.contains('hb-anchored');
    // Allow one offset sprite and an overflow badge on either edge.
    const inset = 42;
    const xAt = (t: number) =>
      Math.min(spec.width - inset, Math.max(inset, peakTrailX(spec.width / SCALE, t) * SCALE));
    // Paint the back of each group first, and your own group last.
    const marks = layoutClimbers(list, this.climb, this.height, xAt, anchored);
    const highest = Math.max(...marks.map((m) => m.y + m.rise + CLIMBER.height * m.scale));
    this.cap.style.transform = `translate(3px, -${Math.max(0, Math.ceil(highest - this.height))}px)`;
    const nodes = [...marks].reverse().map((mark) => {
      const node = el('div', mark.isSelf ? 'hb-climber hb-self' : 'hb-climber');
      node.style.left = Math.round(mark.x - CLIMBER.anchorX * mark.scale) + 'px';
      node.style.bottom = Math.round(mark.y + mark.rise - CLIMBER.anchorBelow * mark.scale) + 'px';
      if (mark.showName && spec.showNames) {
        const label = el('div', 'hb-label');
        if (mark.isSelf) label.append(this.caption);
        else {
          label.textContent = mark.label;
          label.style.color = mark.hair;
        }
        node.append(label);
      }
      const icon = climberIcon(mark.hair, mark.scale);
      icon.style.opacity = String(mark.opacity);
      node.append(icon);
      if (mark.extra) {
        const badge = el('span', 'hb-extra', `+${mark.extra}`);
        badge.style.top = mark.rise + 'px';
        node.append(badge);
      }
      return node;
    });
    this.climbers.replaceChildren(...nodes);
  }
}

function peerKey(peer: PeerClimber): string {
  return `${peer.id}:${peer.level ?? ''}:${peer.colour}:${peer.name}`;
}
