/**
 * On-screen touch controls for phones and tablets. Our own code (MIT).
 *
 * Celeste Classic relies heavily on eight-way dashes, so the left side is a
 * rocking cross-on-disc D-pad: a raised cardinal cross for crisp running and
 * wall-jumps seated on a circular disc with recessed diagonal dimples in the
 * four corners, so all eight directions are immediately visible and smooth to
 * roll across. The right side tracks each finger independently so you can hold
 * a direction, jump and dash at the same time—or roll one thumb straight from
 * jump onto dash.
 *
 * Nothing here touches simulation state directly; it only reports button
 * transitions to the `Input` instance via `onButton`.
 */

import {
  BTN_DASH,
  BTN_DOWN,
  BTN_JUMP,
  BTN_LEFT,
  BTN_RIGHT,
  BTN_UP,
  BUTTON_COUNT,
} from '../engine/input.ts';
import { el } from './dom.ts';
import { type ActionIconName, actionIcon, pixelText, svgNode } from './icons.ts';

const BIT_LEFT = 1 << BTN_LEFT;
const BIT_RIGHT = 1 << BTN_RIGHT;
const BIT_UP = 1 << BTN_UP;
const BIT_DOWN = 1 << BTN_DOWN;
const BIT_JUMP = 1 << BTN_JUMP;
const BIT_DASH = 1 << BTN_DASH;

/** Deadzone as a fraction of the D-pad radius. */
const DPAD_DEADZONE = 0.2;

/** Forgiving hit expansion around each action button, as a radius multiplier. */
const ACTION_HIT_SCALE = 1.35;

/** The eight directions in screen angle order (0 = right, +45 deg clockwise). */
const OCTANTS = [
  { dx: 1, dy: 0, angle: 0, cardinal: true, mask: BIT_RIGHT },
  { dx: 1, dy: 1, angle: 45, cardinal: false, mask: BIT_RIGHT | BIT_DOWN },
  { dx: 0, dy: 1, angle: 90, cardinal: true, mask: BIT_DOWN },
  { dx: -1, dy: 1, angle: 135, cardinal: false, mask: BIT_LEFT | BIT_DOWN },
  { dx: -1, dy: 0, angle: 180, cardinal: true, mask: BIT_LEFT },
  { dx: -1, dy: -1, angle: 225, cardinal: false, mask: BIT_LEFT | BIT_UP },
  { dx: 0, dy: -1, angle: 270, cardinal: true, mask: BIT_UP },
  { dx: 1, dy: -1, angle: 315, cardinal: false, mask: BIT_RIGHT | BIT_UP },
] as const;

/**
 * Maps a thumb offset `(dx, dy)` from the D-pad's centre (screen coordinates,
 * +y down) to a button bitmask across eight equal 45-degree sectors.
 */
export function dpadButtons(dx: number, dy: number, radius: number): number {
  if (radius <= 0 || !Number.isFinite(dx) || !Number.isFinite(dy)) return 0;
  if (Math.hypot(dx, dy) < radius * DPAD_DEADZONE) return 0;

  const octant = ((Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) % 8) + 8) % 8;
  return OCTANTS[octant]?.mask ?? 0;
}

export interface ButtonZone {
  readonly button: number;
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
}

/**
 * Returns the bitmask of the action button pressed at `(x, y)`, or 0 if the
 * pointer is outside every button's forgiving hit circle. Ties break toward
 * the nearest centre so rolling a thumb between jump and dash transitions
 * cleanly at the midpoint.
 */
export function hitActionButton(x: number, y: number, zones: readonly ButtonZone[]): number {
  let bestMask = 0;
  let bestDist = Infinity;
  for (const zone of zones) {
    const dist = Math.hypot(x - zone.cx, y - zone.cy);
    if (dist <= zone.radius * ACTION_HIT_SCALE && dist < bestDist) {
      bestDist = dist;
      bestMask = 1 << zone.button;
    }
  }
  return bestMask;
}

/** Whether the device primarily uses touch (phones and tablets, not laptops). */
export function isCoarsePointer(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches === true;
}

function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
  const rad = (deg * Math.PI) / 180;
  return [cx + Math.cos(rad) * r, cy + Math.sin(rad) * r];
}

function arcPath(cx: number, cy: number, r: number, a0: number, a1: number): string {
  const [x0, y0] = polar(cx, cy, r, a0);
  const [x1, y1] = polar(cx, cy, r, a1);
  return `M ${x0.toFixed(1)} ${y0.toFixed(1)} A ${r} ${r} 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`;
}

function arrowPoints(cx: number, cy: number, r: number, angle: number, size: number): string {
  const [tx, ty] = polar(cx, cy, r + size, angle);
  const [lx, ly] = polar(cx, cy, r - size * 0.4, angle - 11);
  const [rx, ry] = polar(cx, cy, r - size * 0.4, angle + 11);
  return `${tx.toFixed(1)},${ty.toFixed(1)} ${lx.toFixed(1)},${ly.toFixed(1)} ${rx.toFixed(1)},${ry.toFixed(1)}`;
}

function octantForMask(mask: number): number {
  const dx = ((mask & BIT_RIGHT) !== 0 ? 1 : 0) - ((mask & BIT_LEFT) !== 0 ? 1 : 0);
  const dy = ((mask & BIT_DOWN) !== 0 ? 1 : 0) - ((mask & BIT_UP) !== 0 ? 1 : 0);
  if (dx === 0 && dy === 0) return -1;
  return OCTANTS.findIndex((o) => o.dx === dx && o.dy === dy);
}

function zoneFromElement(button: number, el: HTMLElement): ButtonZone {
  const rect = el.getBoundingClientRect();
  return {
    button,
    cx: rect.left + rect.width / 2,
    cy: rect.top + rect.height / 2,
    radius: Math.max(rect.width, rect.height) / 2,
  };
}

interface DpadVisual {
  svg: SVGSVGElement;
  disc: SVGGElement;
  marks: SVGElement[];
  arcs: SVGPathElement[];
}

/**
 * Builds the cross-on-disc hybrid D-pad SVG: a raised cardinal cross seated
 * on a rocking circular disc, with four recessed diagonal dimples in the
 * corners and per-octant rim arcs.
 */
function buildDpadSvg(): DpadVisual {
  const svg = svgNode('svg', {
    class: 'tc-dpad',
    viewBox: '0 0 144 144',
    'aria-hidden': 'true',
  });

  // Outer well
  svg.append(svgNode('circle', { class: 'tc-well', cx: 72, cy: 72, r: 68 }));

  // Floating disc that subtly shifts toward the pressed direction
  const disc = svgNode('g', { class: 'tc-disc' });
  disc.append(svgNode('circle', { class: 'tc-disc-base', cx: 72, cy: 72, r: 58 }));
  disc.append(
    svgNode('path', {
      class: 'tc-cross',
      d: 'M 58 20 H 86 V 58 H 124 V 86 H 86 V 124 H 58 V 86 H 20 V 58 H 58 Z',
    }),
  );
  disc.append(svgNode('circle', { class: 'tc-hub', cx: 72, cy: 72, r: 8 }));

  const marks: SVGElement[] = [];
  const arcs: SVGPathElement[] = [];

  for (const dir of OCTANTS) {
    if (dir.cardinal) {
      const arrow = svgNode('polygon', {
        class: 'tc-mark',
        points: arrowPoints(72, 72, 42, dir.angle, 8),
      });
      disc.append(arrow);
      marks.push(arrow);
    } else {
      const [x, y] = polar(72, 72, 42, dir.angle);
      const dimple = svgNode('circle', {
        class: 'tc-dimple',
        cx: x.toFixed(1),
        cy: y.toFixed(1),
        r: 7,
      });
      disc.append(dimple);
      marks.push(dimple);
    }

    const arc = svgNode('path', {
      class: 'tc-rim-arc',
      d: arcPath(72, 72, 57, dir.angle - 20, dir.angle + 20),
    });
    disc.append(arc);
    arcs.push(arc);
  }

  svg.append(disc);
  return { svg, disc, marks, arcs };
}

/** A touch action button: its pixel icon over a small caption in the cart's font. */
function actionButton(name: ActionIconName, className: string): HTMLDivElement {
  const button = el('div', className);
  button.setAttribute('aria-label', name);
  button.append(actionIcon(name), pixelText(name.toUpperCase(), 2, 'tc-caption'));
  return button;
}

export class TouchControls {
  private readonly leftZone = el('div', 'tc-zone tc-zone-left');
  private readonly dpad: DpadVisual;

  private readonly rightZone = el('div', 'tc-zone tc-zone-right');
  private readonly jumpBtn = actionButton('jump', 'tc-btn tc-jump');
  private readonly dashBtn = actionButton('dash', 'tc-btn tc-dash');
  /** Last hair colour shown on dash, so the style is only written on change. */
  private hair = '';

  /** Active pointers on each zone -> the bitmask that pointer currently holds. */
  private readonly pointers = new Map<number, { kind: 'dpad' | 'action'; mask: number }>();
  private heldMask = 0;
  private enabled = false;
  private visible = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly onButton: (button: number, down: boolean) => void,
    private readonly onEnable?: () => void,
  ) {
    this.dpad = buildDpadSvg();
    this.leftZone.append(this.dpad.svg);

    // Dash sits low and inboard, jump raised at the outer edge.
    const actions = el('div', 'tc-actions');
    actions.append(this.dashBtn, this.jumpBtn);
    this.rightZone.append(actions);

    this.root.replaceChildren(this.leftZone, this.rightZone);

    this.bindZone(this.leftZone, 'dpad');
    this.bindZone(this.rightZone, 'action');

    // Prevent long-press menus, and iOS rubber-band scrolling and double-tap
    // zoom inside the pad. Safari can zoom on quick taps despite the pad's
    // `touch-action: none`, and cancelling pointer events does not stop it: only
    // cancelling the touch does. Pointer events still arrive for every finger.
    const prevent = (e: Event): void => {
      if (e.cancelable) e.preventDefault();
    };
    this.root.addEventListener('contextmenu', prevent);
    for (const type of ['touchstart', 'touchmove', 'touchend']) {
      this.root.addEventListener(type, prevent, { passive: false });
    }

    window.addEventListener('blur', () => this.reset());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.reset();
    });

    // Enable immediately on coarse-pointer devices, or on the first real touch.
    window.addEventListener(
      'pointerdown',
      (e: PointerEvent) => {
        if (e.pointerType === 'touch') this.enable();
      },
      { passive: true },
    );

    if (isCoarsePointer()) this.enable();
  }

  private enable(): void {
    if (this.enabled) return;
    this.enabled = true;
    this.syncVisibility();
    this.onEnable?.();
  }

  /**
   * Paints the dash button in the hair's colour: red with a dash ready, blue
   * once it is spent. Display only; called from render with the player's state.
   */
  setHairColour(colour: string): void {
    if (colour === this.hair) return;
    this.hair = colour;
    this.dashBtn.style.setProperty('--hair', colour);
  }

  setVisible(visible: boolean): void {
    if (visible === this.visible) return;
    this.visible = visible;
    if (!visible) this.reset();
    this.syncVisibility();
  }

  private syncVisibility(): void {
    this.root.classList.toggle('hidden', !this.enabled || !this.visible);
  }

  /** Releases every held touch button, e.g. on blur or leaving gameplay. */
  reset(): void {
    if (this.pointers.size === 0 && this.heldMask === 0) return;
    this.pointers.clear();
    this.applyMask(0);
  }

  private bindZone(zone: HTMLElement, kind: 'dpad' | 'action'): void {
    const onDown = (e: PointerEvent): void => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      try {
        zone.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic or cancelled pointers may reject capture.
      }
      this.updatePointer(e.pointerId, kind, e.clientX, e.clientY);
    };

    const onMove = (e: PointerEvent): void => {
      const active = this.pointers.get(e.pointerId);
      if (!active || active.kind !== kind) return;
      e.preventDefault();
      this.updatePointer(e.pointerId, kind, e.clientX, e.clientY);
    };

    const onUp = (e: PointerEvent): void => {
      if (!this.pointers.delete(e.pointerId)) return;
      this.recompute();
    };

    zone.addEventListener('pointerdown', onDown);
    zone.addEventListener('pointermove', onMove);
    zone.addEventListener('pointerup', onUp);
    zone.addEventListener('pointercancel', onUp);
    zone.addEventListener('lostpointercapture', onUp);
  }

  private updatePointer(id: number, kind: 'dpad' | 'action', x: number, y: number): void {
    let mask: number;
    if (kind === 'dpad') {
      const rect = this.dpad.svg.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      mask = dpadButtons(x - cx, y - cy, Math.min(rect.width, rect.height) / 2);
    } else {
      mask = hitActionButton(x, y, [
        zoneFromElement(BTN_JUMP, this.jumpBtn),
        zoneFromElement(BTN_DASH, this.dashBtn),
      ]);
    }
    this.pointers.set(id, { kind, mask });
    this.recompute();
  }

  private recompute(): void {
    let mask = 0;
    for (const entry of this.pointers.values()) mask |= entry.mask;
    this.applyMask(mask);
  }

  private applyMask(nextMask: number): void {
    const changed = nextMask ^ this.heldMask;
    if (changed === 0) return;
    for (let btn = 0; btn < BUTTON_COUNT; btn++) {
      const bit = 1 << btn;
      if ((changed & bit) !== 0) this.onButton(btn, (nextMask & bit) !== 0);
    }
    this.heldMask = nextMask;

    const oct = octantForMask(nextMask);
    for (let i = 0; i < OCTANTS.length; i++) {
      const active = i === oct;
      this.dpad.marks[i].classList.toggle('active', active);
      this.dpad.arcs[i].classList.toggle('active', active);
    }

    if (oct < 0) {
      this.dpad.disc.style.transform = '';
    } else {
      const dir = OCTANTS[oct];
      const shift = dir.cardinal ? 4 : 3;
      this.dpad.disc.style.transform = `translate(${dir.dx * shift}px, ${dir.dy * shift}px)`;
    }

    this.jumpBtn.classList.toggle('active', (nextMask & BIT_JUMP) !== 0);
    this.dashBtn.classList.toggle('active', (nextMask & BIT_DASH) !== 0);
  }
}
