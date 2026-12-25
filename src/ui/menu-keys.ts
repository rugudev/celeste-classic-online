/**
 * The menus from the keyboard: up and down go between the rows of what is on
 * show, left and right along the row, and jump, Enter or Space press. Our own
 * code (MIT).
 *
 * The mark is the page's real focus, so Tab, screen readers and the arrows
 * are always in the same place. There is one whenever a menu is up, from the
 * start, drawn by `:focus` under `by-keys` on the body (layout.css). While the
 * mouse is on a button that one is lit instead, so there are never two.
 * Escape is not here but in main.ts: what it does depends on the screen.
 */

import type { KeyAction, KeyBindings } from './keys.ts';

export type Direction = 'up' | 'down' | 'left' | 'right';

/** Where something is on the page. `scroller` is the area it scrolls in, if any. */
export interface Box {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly scroller?: unknown;
}

/**
 * Groups boxes, in the page's order, into the rows they are seen in: one goes
 * on the row of the one before if it is right of it and level with it. Not
 * across the edge of a scrolling area: what is scrolled out of view there can
 * be level with anything.
 */
export function rowsOf<T extends Box>(boxes: readonly T[]): T[][] {
  const rows: T[][] = [];
  for (const box of boxes) {
    const row = rows[rows.length - 1];
    const before = row?.[row.length - 1];
    const middle = (box.top + box.bottom) / 2;
    if (
      before &&
      box.scroller === before.scroller &&
      box.left >= before.right - 1 &&
      middle > before.top &&
      middle < before.bottom
    ) {
      row.push(box);
    } else rows.push([box]);
  }
  return rows;
}

/** The box of a row nearest to being above or below `x`. */
export function nearestIn<T extends Box>(row: readonly T[], x: number): T {
  const off = (b: Box): number => Math.max(b.left - x, x - b.right, 0);
  return row.reduce((best, box) => (off(box) < off(best) ? box : best));
}

const ARROWS: Readonly<Record<string, Direction>> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};
const MOVES: readonly (KeyAction & Direction)[] = ['up', 'down', 'left', 'right'];

/** Shift, for one, is part of Shift+Tab here, though it can be a key of the game. */
function isModifier(code: string): boolean {
  return /^(Shift|Control|Alt|Meta)/.test(code);
}

/** Which way a key goes in the menus: the arrows always do, and the player's own keys to move. */
export function directionOf(code: string, keys: KeyBindings): Direction | null {
  if (isModifier(code)) return null;
  return ARROWS[code] ?? MOVES.find((move) => keys[move].includes(code)) ?? null;
}

export function isEnterOrSpace(code: string): boolean {
  return code === 'Enter' || code === 'NumpadEnter' || code === 'Space';
}

/** Whether a key presses what is marked: Enter and Space always do, and jump. */
export function confirms(code: string, keys: KeyBindings): boolean {
  return (
    isEnterOrSpace(code) || (!isModifier(code) && !(code in ARROWS) && keys.jump.includes(code))
  );
}

/** What the keys work on now. */
export interface MenuPlace {
  /** Which menu it is. A key held since an earlier one does nothing until let go. */
  readonly id: string;
  readonly root: HTMLElement;
  /** What is marked first, instead of its main button. */
  readonly first?: HTMLElement;
}

export interface MenuKeysParts {
  /** The menu on show, or null while the keys are the game's. */
  place(): MenuPlace | null;
  /** Whether nothing can be pressed for now: a climb is about to begin. */
  busy(): boolean;
  /** Whether the next key pressed becomes one of the game's (key-settings.ts). */
  choosingKey(): boolean;
  keys(): KeyBindings;
  /** Left or right on something alone on its row, or with nothing marked. */
  sideways(by: -1 | 1, on: HTMLElement | null): void;
  /** Something was pressed from the keyboard. */
  pressed(control: HTMLElement): void;
}

/** In place of where a held key was pressed, once it has done its work. */
const SPENT = 'spent';
const CONTROLS = 'button, a[href], input, [role="button"], [tabindex="0"]';
/** How far up and down scroll an area with nothing in it to press (px). */
const SCROLL_STEP = 48;
/** How far the mouse has to go to count as used (px): a nudged desk does not. */
const MOUSE_SLACK = 4;

type Field = HTMLInputElement;

function isField(node: Element | null): node is Field {
  return node instanceof HTMLInputElement && node.type !== 'range';
}

function isSlider(node: Element | null): node is HTMLInputElement {
  return node instanceof HTMLInputElement && node.type === 'range';
}

function isControl(node: Element | null): node is HTMLElement {
  return node instanceof HTMLElement && node.matches(CONTROLS);
}

function isUsable(node: HTMLElement): boolean {
  return (
    !node.matches(':disabled, [tabindex="-1"]') &&
    node.closest('[inert]') === null &&
    node.checkVisibility({ visibilityProperty: true })
  );
}

/** The area `node` scrolls in within `root`, if any. */
function scrollerOf(node: HTMLElement, root: HTMLElement): HTMLElement | null {
  for (let at = node.parentElement; at && at !== root; at = at.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
  }
  return null;
}

export class MenuKeys {
  /** Whether the mark shows: not while the mouse is on a button, nor for touch. */
  private leading = false;
  /**
   * Tab was pressed last. Past the page's last control it leaves nothing
   * marked, and marking something then would keep it from the rest of the page.
   */
  private tabbing = false;
  /** The menu on show at the last look. */
  private shown = '';
  /** What was marked last in each menu, to come back to. */
  private readonly last = new Map<string, HTMLElement>();
  /** Where each key now held was pressed, or SPENT. */
  private readonly heldFrom = new Map<string, string>();
  /** The field being typed in, if a key opened it. */
  private opened: Field | null = null;
  /** The middle of where up and down started, to keep to one column. */
  private column: number | null = null;
  private mouse: { x: number; y: number } | null = null;

  constructor(private readonly parts: MenuKeysParts) {
    // Captured, to come before the game's own keys and the page's shortcuts.
    window.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('keyup', this.onKeyUp, true);
    window.addEventListener('blur', () => this.heldFrom.clear());
    window.addEventListener('pointerdown', (e) => this.followPointer(e), true);
    window.addEventListener('pointermove', (e) => {
      const { mouse } = this;
      if (mouse && Math.hypot(e.screenX - mouse.x, e.screenY - mouse.y) < MOUSE_SLACK) return;
      this.mouse = { x: e.screenX, y: e.screenY };
      if (mouse) this.followPointer(e);
    });
    document.documentElement.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse') this.setLeading(true);
    });
    // A touch screen has nothing to mark for, until a key is pressed.
    this.setLeading(matchMedia('(any-hover: hover)').matches);
  }

  private followPointer(e: PointerEvent): void {
    const over = e.target instanceof Element ? e.target.closest(CONTROLS) : null;
    this.setLeading(e.pointerType === 'mouse' && !over);
  }

  /** Call often: keeps something marked as the screen changes by itself. */
  sync(): void {
    const place = this.parts.place();
    const id = place?.id ?? '';
    const changed = id !== this.shown;
    this.shown = id;
    if (changed) this.column = null;
    if (!this.leading || !place || this.parts.busy()) return;
    // One just hidden can still have the focus: the browser takes it off later.
    const active = document.activeElement;
    const lost = !this.tabbing && !(isControl(active) && isUsable(active));
    if (lost || (changed && !place.root.contains(active))) this.mark(this.startOf(place));
  }

  private setLeading(on: boolean): void {
    if (!on) this.tabbing = false;
    if (on === this.leading) return;
    this.leading = on;
    document.body.classList.toggle('by-keys', on);
  }

  private stops(root: HTMLElement): HTMLElement[] {
    return [...root.querySelectorAll<HTMLElement>(CONTROLS)].filter(isUsable);
  }

  /** What to mark on coming to a menu. */
  private startOf({ id, root, first }: MenuPlace): HTMLElement | undefined {
    const last = this.last.get(id);
    if (last && root.contains(last) && isUsable(last)) return last;
    const stops = this.stops(root);
    if (first && stops.includes(first)) return first;
    return stops.find((n) => n.matches('.primary')) ?? stops[0];
  }

  private mark(node: HTMLElement | undefined): void {
    if (!node) return;
    this.opened = null;
    // Passed over like a button until it is pressed, or a letter meant as a
    // key would be typed. Put back as soon as the focus leaves.
    if (isField(node)) {
      node.readOnly = true;
      node.addEventListener('blur', () => (node.readOnly = false), { once: true });
    }
    node.focus();
    if (this.shown) this.last.set(this.shown, node);
  }

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    const from = this.heldFrom.get(e.code);
    this.heldFrom.delete(e.code);
    // Firefox presses a button as Space is let go, whatever came of the key down.
    if (e.code === 'Space' && from === SPENT) e.preventDefault();
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    this.tabbing = e.key === 'Tab' || (this.tabbing && e.key === 'Shift');
    if (this.tabbing) this.setLeading(true);
    const unmarked = !this.leading;
    this.sync();
    const place = this.parts.place();
    const keys = this.parts.keys();
    const direction = directionOf(e.code, keys);
    const confirm = confirms(e.code, keys);

    // A key held since another screen, or that has pressed something already.
    const held = e.repeat && this.heldFrom.get(e.code) !== this.shown;
    if (!e.repeat) this.heldFrom.set(e.code, this.shown);
    if (this.parts.choosingKey()) {
      this.heldFrom.set(e.code, SPENT);
      return;
    }
    if (e.key === 'Escape') {
      if (e.repeat) take(e);
      else if (this.stopTyping()) this.spend(e);
      return;
    }
    if (!place) return;
    if (held || this.parts.busy()) {
      if (direction || confirm || held) take(e);
      return;
    }
    const active = document.activeElement;
    if (isField(active) && !active.readOnly) {
      this.typeIn(active, e);
      return;
    }
    if (!direction && !confirm) return;
    take(e);
    this.setLeading(true);
    if (direction) this.move(direction, place, unmarked, e.repeat);
    else if (!e.repeat) {
      this.heldFrom.set(e.code, SPENT);
      // With the mark hidden, the first press only shows what the next would do.
      if (!unmarked && isControl(active)) this.press(active);
      else this.sync();
    }
  };

  /** While a field is typed in every key is its own, but for Enter if a key opened it. */
  private typeIn(field: Field, e: KeyboardEvent): void {
    if (e.key !== 'Enter') return;
    if (e.repeat) take(e);
    // `go` is a field whose Enter does what it was filled in for.
    else if (this.opened === field && field.enterKeyHint !== 'go') {
      this.spend(e);
      this.mark(field);
    } else this.heldFrom.set(e.code, SPENT);
  }

  /** Escape out of a field in a menu: back to choosing. */
  private stopTyping(): boolean {
    const active = document.activeElement;
    const place = this.parts.place();
    if (!place?.root.contains(active) || !isField(active) || active.readOnly) return false;
    this.setLeading(true);
    this.mark(active);
    return true;
  }

  private spend(e: KeyboardEvent): void {
    take(e);
    this.heldFrom.set(e.code, SPENT);
  }

  private press(control: HTMLElement): void {
    if (isSlider(control)) return;
    if (isField(control)) {
      control.readOnly = false;
      this.opened = control;
      return;
    }
    if (this.shown) this.last.set(this.shown, control);
    control.click();
    this.parts.pressed(control);
    // It may have gone, been drawn again, or put up another screen.
    this.sync();
  }

  private move(to: Direction, place: MenuPlace, unmarked: boolean, repeat: boolean): void {
    const active = document.activeElement;
    const { root } = place;
    const inside = isControl(active) && root.contains(active) ? active : null;
    const by = to === 'left' || to === 'up' ? -1 : 1;
    const along = to === 'left' || to === 'right';
    if (unmarked || !inside) {
      this.column = null;
      this.mark(inside ?? this.startOf(place));
      // The courses go by without having to mark anything first.
      if (along) this.parts.sideways(by, null);
      return;
    }

    if (along) this.column = null;
    if (isSlider(inside) && along && !(by < 0 && Number(inside.value) <= Number(inside.min))) {
      if (by < 0) inside.stepDown();
      else inside.stepUp();
      inside.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if (!along && inside.matches('[tabindex="0"]') && scrollBy(inside, by * SCROLL_STEP)) return;

    const rows = rowsOf(
      this.stops(root).map((node) => {
        const { left, right, top, bottom } = node.getBoundingClientRect();
        return { node, left, right, top, bottom, scroller: scrollerOf(node, root) };
      }),
    );
    const at = rows.findIndex((row) => row.some((box) => box.node === inside));
    if (at < 0) {
      this.mark(this.startOf(place));
      return;
    }
    const row = rows[at];
    if (along) {
      if (row.length === 1) this.parts.sideways(by, inside);
      else this.mark(row[row.findIndex((box) => box.node === inside) + by]?.node);
      return;
    }
    // Round from one end to the other, but not while the key is held.
    const next = at + by;
    if (repeat && !rows[next]) return;
    const box = inside.getBoundingClientRect();
    this.column ??= (box.left + box.right) / 2;
    this.mark(nearestIn(rows[(next + rows.length) % rows.length], this.column).node);
  }
}

function take(e: Event): void {
  e.preventDefault();
  e.stopImmediatePropagation();
}

/** Scrolls an area, or returns false if it is at that end already. */
function scrollBy(area: HTMLElement, by: number): boolean {
  const before = area.scrollTop;
  area.scrollTop += by;
  return Math.abs(area.scrollTop - before) >= 1;
}
