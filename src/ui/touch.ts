/**
 * On-screen touch controls for phones and tablets. Our own code (MIT).
 *
 * Celeste Classic relies heavily on eight-way dashes, so the left side is a
 * single continuous D-pad rather than four separate buttons: rolling a thumb
 * across it hits diagonals cleanly without lifting. The right side tracks each
 * finger independently so you can hold a direction, jump and dash at the same
 * time—or roll one thumb straight from jump onto dash.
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
import { arrowIcon, type Direction } from './icons.ts';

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

/**
 * Maps a thumb offset `(dx, dy)` from the D-pad's centre (screen coordinates,
 * +y down) to a button bitmask across eight equal 45-degree sectors.
 */
export function dpadButtons(dx: number, dy: number, radius: number): number {
  if (radius <= 0 || !Number.isFinite(dx) || !Number.isFinite(dy)) return 0;
  if (Math.hypot(dx, dy) < radius * DPAD_DEADZONE) return 0;

  const octant = ((Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) % 8) + 8) % 8;
  switch (octant) {
    case 0:
      return BIT_RIGHT;
    case 1:
      return BIT_RIGHT | BIT_DOWN;
    case 2:
      return BIT_DOWN;
    case 3:
      return BIT_LEFT | BIT_DOWN;
    case 4:
      return BIT_LEFT;
    case 5:
      return BIT_LEFT | BIT_UP;
    case 6:
      return BIT_UP;
    case 7:
      return BIT_RIGHT | BIT_UP;
    default:
      return 0;
  }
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

function zoneFromElement(button: number, el: HTMLElement): ButtonZone {
  const rect = el.getBoundingClientRect();
  return {
    button,
    cx: rect.left + rect.width / 2,
    cy: rect.top + rect.height / 2,
    radius: Math.max(rect.width, rect.height) / 2,
  };
}

function div(className: string, text?: string): HTMLDivElement {
  const node = document.createElement('div');
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export class TouchControls {
  private readonly leftZone = div('tc-zone tc-zone-left');
  private readonly dpad = div('tc-dpad');
  private readonly nub = div('tc-nub');
  private readonly arms: Readonly<Record<Direction, { bit: number; el: HTMLDivElement }>>;

  private readonly rightZone = div('tc-zone tc-zone-right');
  private readonly jumpBtn = div('tc-btn tc-jump', 'jump');
  private readonly dashBtn = div('tc-btn tc-dash', 'dash');

  /** Active pointers on each zone -> the bitmask that pointer currently holds. */
  private readonly pointers = new Map<number, { kind: 'dpad' | 'action'; mask: number }>();
  private heldMask = 0;
  private enabled = false;
  private visible = false;
  private readonly cleanups: (() => void)[] = [];

  constructor(
    private readonly root: HTMLElement,
    private readonly onButton: (button: number, down: boolean) => void,
    private readonly onEnable?: () => void,
  ) {
    const makeArm = (dir: Direction, bit: number): { bit: number; el: HTMLDivElement } => {
      const arm = div(`tc-arm tc-${dir}`);
      arm.append(arrowIcon(dir, 3));
      return { bit, el: arm };
    };

    this.arms = {
      up: makeArm('up', BIT_UP),
      down: makeArm('down', BIT_DOWN),
      left: makeArm('left', BIT_LEFT),
      right: makeArm('right', BIT_RIGHT),
    };

    this.dpad.append(
      this.arms.up.el,
      this.arms.down.el,
      this.arms.left.el,
      this.arms.right.el,
      this.nub,
    );
    this.leftZone.append(this.dpad);

    const actions = div('tc-actions');
    actions.append(this.jumpBtn, this.dashBtn);
    this.rightZone.append(actions);

    this.root.replaceChildren(this.leftZone, this.rightZone);

    this.bindZone(this.leftZone, 'dpad');
    this.bindZone(this.rightZone, 'action');

    // Prevent long-press menus and iOS rubber-band scrolling inside the pad.
    const prevent = (e: Event): void => e.preventDefault();
    this.root.addEventListener('contextmenu', prevent);
    this.root.addEventListener('touchmove', prevent, { passive: false });

    const onReset = (): void => this.reset();
    const onVisibility = (): void => {
      if (document.hidden) this.reset();
    };
    window.addEventListener('blur', onReset);
    document.addEventListener('visibilitychange', onVisibility);

    // Enable immediately on coarse-pointer devices, or on the first real touch.
    const onFirstTouch = (e: PointerEvent): void => {
      if (e.pointerType === 'touch') this.enable();
    };
    window.addEventListener('pointerdown', onFirstTouch, { passive: true });

    this.cleanups.push(
      () => this.root.removeEventListener('contextmenu', prevent),
      () => this.root.removeEventListener('touchmove', prevent),
      () => window.removeEventListener('blur', onReset),
      () => document.removeEventListener('visibilitychange', onVisibility),
      () => window.removeEventListener('pointerdown', onFirstTouch),
    );

    if (isCoarsePointer()) this.enable();
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  private enable(): void {
    if (this.enabled) return;
    this.enabled = true;
    this.syncVisibility();
    this.onEnable?.();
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

  dispose(): void {
    this.reset();
    for (const off of this.cleanups) off();
    this.cleanups.length = 0;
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

    this.cleanups.push(
      () => zone.removeEventListener('pointerdown', onDown),
      () => zone.removeEventListener('pointermove', onMove),
      () => zone.removeEventListener('pointerup', onUp),
      () => zone.removeEventListener('pointercancel', onUp),
      () => zone.removeEventListener('lostpointercapture', onUp),
    );
  }

  private updatePointer(id: number, kind: 'dpad' | 'action', x: number, y: number): void {
    let mask: number;
    if (kind === 'dpad') {
      const rect = this.dpad.getBoundingClientRect();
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
    if (changed !== 0) {
      for (let btn = 0; btn < BUTTON_COUNT; btn++) {
        const bit = 1 << btn;
        if ((changed & bit) !== 0) this.onButton(btn, (nextMask & bit) !== 0);
      }
      this.heldMask = nextMask;
    }

    for (const arm of Object.values(this.arms)) {
      arm.el.classList.toggle('active', (nextMask & arm.bit) !== 0);
    }
    this.jumpBtn.classList.toggle('active', (nextMask & BIT_JUMP) !== 0);
    this.dashBtn.classList.toggle('active', (nextMask & BIT_DASH) !== 0);

    // Nudge the centre nub subtly toward the active direction.
    const dx = ((nextMask & BIT_RIGHT) !== 0 ? 1 : 0) - ((nextMask & BIT_LEFT) !== 0 ? 1 : 0);
    const dy = ((nextMask & BIT_DOWN) !== 0 ? 1 : 0) - ((nextMask & BIT_UP) !== 0 ? 1 : 0);
    const scale = dx !== 0 && dy !== 0 ? 10 : 14;
    this.nub.style.transform = `translate(${dx * scale}px, ${dy * scale}px)`;
    this.nub.classList.toggle('active', dx !== 0 || dy !== 0);
  }
}
