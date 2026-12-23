/**
 * The keyboard controls in the settings: a card for each action, with the move
 * it makes and its keys. Click a key, then press the one to have instead. What
 * the action is for shows beside the card under the pointer. Our own code (MIT).
 */

import { button, el, releaseOnClick } from './dom.ts';
import { MOVE_H, MOVE_W } from './key-previews.ts';
import {
  ACTION_NAMES,
  DEFAULT_KEYS,
  MAX_KEYS,
  bindKey,
  isDefaultKeys,
  keyLabel,
  refusal,
  unbindKey,
  type KeyAction,
  type KeyBindings,
} from './keys.ts';
import { placePopover } from './popover.ts';
import { blitPreviewFrame, type SettingsPreviewBank } from './settings-preview.ts';

/** The cards in order, three to a row: the moves, then the dash and its aim. */
const CARDS: Readonly<Record<KeyAction, string>> = {
  left: 'Runs left. Held as you dash, it aims the dash left.',
  right: 'Runs right. Held as you dash, it aims the dash right.',
  jump: 'Jumps, or kicks off a wall you are next to.',
  dash: 'A burst of speed the way you hold, or face. Land to get it back.',
  up: 'Aims your dash up. With left or right, it goes diagonally.',
  down: 'Aims your dash down. With left or right, it goes diagonally.',
};

const IDLE_NOTE = 'click a key to change it';
/** The game's own speed. */
const FRAME_MS = 1000 / 30;

interface Card {
  readonly root: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly slots: HTMLElement;
}

/** The key waiting to be replaced, or the + (`code` null) waiting for one more. */
interface Waiting {
  readonly action: KeyAction;
  readonly code: string | null;
  readonly node: HTMLButtonElement;
  /** Whether to hand the keyboard back to the game afterwards. */
  readonly release: boolean;
}

export class KeySettings {
  readonly root = el('div', 'key-settings');
  private readonly cards = new Map<KeyAction, Card>();
  private readonly resetButton = button('tiny', 'RESET', () => {
    this.stop();
    this.onChange(DEFAULT_KEYS);
  });
  /** On the body, so that no scrolling panel clips it. */
  private readonly popover = el('div', 'settings-popover key-popover');
  private readonly popTitle = el('div', 'pop-title');
  private readonly popText = el('p', 'pop-desc');
  private readonly popNote = el('p', 'pop-note', IDLE_NOTE);
  private bindings: KeyBindings | null = null;
  private waiting: Waiting | null = null;
  /** The card under the pointer, or with the focus. */
  private pointed: KeyAction | null = null;
  /** The card explained and playing: the one waiting for a key, else `pointed`. */
  private shown: KeyAction | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly onChange: (bindings: KeyBindings) => void,
    private readonly blurOnPointer: boolean,
    private readonly previews: SettingsPreviewBank | null,
  ) {
    const heading = el('div', 'rule', 'controls');
    this.resetButton.title = 'Reset the controls to the defaults';
    this.resetButton.setAttribute('aria-label', this.resetButton.title);
    if (blurOnPointer) releaseOnClick(this.resetButton);
    heading.append(this.resetButton);

    const grid = el('div', 'key-cards');
    for (const action of Object.keys(CARDS) as KeyAction[]) {
      const card = this.buildCard(action);
      this.cards.set(action, card);
      grid.append(card.root);
    }
    this.root.append(heading, grid);

    this.popNote.setAttribute('aria-live', 'polite');
    this.popover.append(this.popTitle, this.popText, this.popNote);
    document.body.append(this.popover);

    // Filmed the first time the cards are seen, not as the page loads.
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      for (const a of this.cards.keys()) this.paint(a);
    });
    seen.observe(this.root);
  }

  private buildCard(action: KeyAction): Card {
    const root = el('div', `key-card ${action}`);
    root.setAttribute('role', 'group');
    root.setAttribute('aria-label', `${ACTION_NAMES[action]}: ${CARDS[action]}`);
    const scene = el('div', 'key-scene');
    const canvas = el('canvas');
    canvas.width = MOVE_W;
    canvas.height = MOVE_H;
    scene.append(canvas, el('span', 'key-name', ACTION_NAMES[action]));
    const slots = el('div', 'key-slots');
    root.append(scene, slots);

    const point = (): void => {
      if (this.pointed !== action && !this.waiting) this.popNote.textContent = IDLE_NOTE;
      this.pointed = action;
      this.show();
    };
    const leave = (): void => {
      // A key clicked and set loses the focus with the pointer still on it.
      if (root.matches(':hover') || root.contains(document.activeElement)) return;
      if (this.pointed === action) this.pointed = null;
      this.show();
    };
    root.addEventListener('mouseenter', point);
    root.addEventListener('mouseleave', leave);
    root.addEventListener('focusin', point);
    root.addEventListener('focusout', leave);
    return { root, canvas, slots };
  }

  sync(bindings: KeyBindings): void {
    if (bindings === this.bindings) return;
    this.stop();
    this.bindings = bindings;
    for (const [action, { slots }] of this.cards) {
      const keys = bindings[action].map((code) => this.keyButton(action, code));
      if (keys.length < MAX_KEYS) keys.push(this.keyButton(action, null));
      slots.replaceChildren(...keys);
    }
    this.resetButton.disabled = isDefaultKeys(bindings);
  }

  /** Stops waiting for a key and hides the popover, as the settings are hidden. */
  close(): void {
    this.stop();
    this.pointed = null;
    this.show();
  }

  /** Paints a frame of an action's move, or its still. */
  private paint(action: KeyAction, tick?: number): void {
    const card = this.cards.get(action);
    if (!card || !this.previews) return;
    const { frames, still } = this.previews.move(action);
    blitPreviewFrame(card.canvas, frames[(tick ?? still) % frames.length], MOVE_W, MOVE_H);
  }

  /** Explains and plays the card waiting for a key, or else the one pointed at. */
  private show(): void {
    const action = this.waiting?.action ?? this.pointed;
    if (action === this.shown) {
      this.place();
      return;
    }
    if (this.shown) {
      clearInterval(this.timer);
      this.paint(this.shown);
      this.cards.get(this.shown)?.root.classList.remove('playing');
    }
    this.shown = action;
    this.popover.classList.toggle('visible', action !== null);
    const card = action && this.cards.get(action);
    if (!action || !card) return;
    card.root.classList.add('playing');
    this.popTitle.textContent = ACTION_NAMES[action];
    this.popText.textContent = CARDS[action];
    this.place();
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let tick = 0;
    this.timer = setInterval(() => this.paint(action, tick++), FRAME_MS);
  }

  private place(): void {
    const card = this.shown && this.cards.get(this.shown);
    if (card) placePopover(this.popover, card.root, this.root);
  }

  private keyButton(action: KeyAction, code: string | null): HTMLButtonElement {
    const label = code === null ? '+' : keyLabel(code);
    const node = button(code === null ? 'key-slot add' : 'key-slot', label, () => {});
    const name = ACTION_NAMES[action];
    node.setAttribute(
      'aria-label',
      code === null ? `Add a key for ${name}` : `Change ${label} for ${name}`,
    );
    node.addEventListener('click', (e) => {
      const again = this.waiting?.node === node;
      this.stop();
      if (!again) this.wait({ action, code, node, release: this.blurOnPointer && e.detail > 0 });
    });
    return node;
  }

  private wait(waiting: Waiting): void {
    this.waiting = waiting;
    waiting.node.classList.add('waiting');
    const { code } = waiting;
    this.popNote.textContent =
      code === null
        ? 'press another key · esc cancels'
        : `press a new key · backspace removes ${keyLabel(code)} · esc cancels`;
    this.show();
    // Captured, so the key reaches neither the game nor the shortcuts.
    window.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('click', this.onClick, true);
  }

  private stop(): void {
    const { waiting } = this;
    if (!waiting) return;
    this.waiting = null;
    window.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('click', this.onClick, true);
    waiting.node.classList.remove('waiting');
    if (waiting.release) waiting.node.blur();
    this.popNote.textContent = IDLE_NOTE;
    this.show();
  }

  private readonly onClick = (e: MouseEvent): void => {
    if (!(e.target instanceof Node && this.root.contains(e.target))) this.stop();
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    const { waiting, bindings } = this;
    // The settings were closed under it: the key is not for us.
    if (!waiting || !bindings || this.root.getClientRects().length === 0) {
      this.stop();
      return;
    }
    const modifier = e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta';
    // A browser shortcut, which the game ignores too.
    if (!modifier && (e.ctrlKey || e.altKey || e.metaKey)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat) return;

    if (e.key === 'Escape') this.finish(waiting, bindings, waiting.code);
    else if (e.code === 'Backspace' || e.code === 'Delete') {
      if (waiting.code === null) return;
      const next = unbindKey(bindings, waiting.action, waiting.code);
      if (next) this.finish(waiting, next, null);
      else this.popNote.textContent = 'it needs a key: press a new one · esc cancels';
    } else {
      const refused = refusal(e);
      if (refused) {
        this.popNote.textContent = `${refused} · press another, or esc`;
        return;
      }
      const result = bindKey(bindings, waiting.action, e.code, waiting.code);
      if ('onlyKeyOf' in result) {
        const other = ACTION_NAMES[result.onlyKeyOf];
        this.popNote.textContent = `${keyLabel(e.code)} is the only key for ${other}: add another there first`;
        return;
      }
      // Some browsers click a focused button as Space is let go.
      swallowKeyUp(e.code);
      this.finish(waiting, result.bindings, e.code);
      if (result.movedFrom) {
        this.popNote.textContent = `${keyLabel(e.code)} moved here from ${ACTION_NAMES[result.movedFrom]}`;
      }
    }
  };

  /** Stops waiting, applies `next`, and puts the focus back on the key `code` (null: the +). */
  private finish({ action, release }: Waiting, next: KeyBindings, code: string | null): void {
    this.stop();
    if (next !== this.bindings) this.onChange(next);
    if (release) return;
    const index = code === null ? -1 : next[action].indexOf(code);
    const nodes = this.cards.get(action)?.slots.querySelectorAll('button');
    nodes?.[index < 0 ? nodes.length - 1 : index]?.focus();
  }
}

function swallowKeyUp(code: string): void {
  const onKeyUp = (e: KeyboardEvent): void => {
    if (e.code !== code) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  window.addEventListener('keyup', onKeyUp, { capture: true, once: true });
}
