/**
 * The keyboard controls in the settings: each action with its keys. Click a
 * key, then press the one to have instead. Our own code (MIT).
 */

import { button, el, releaseOnClick } from './dom.ts';
import {
  DEFAULT_KEYS,
  KEY_ACTIONS,
  MAX_KEYS,
  bindKey,
  isDefaultKeys,
  keyLabel,
  refusal,
  unbindKey,
  type KeyAction,
  type KeyBindings,
} from './keys.ts';

const IDLE_HINT = 'click a key to change it';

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
  private readonly slots = new Map<KeyAction, HTMLElement>();
  /** Under the row last changed, so it is in view however little of the menu is. */
  private readonly hint = el('p', 'hint small key-hint', IDLE_HINT);
  private readonly resetButton = button('tiny', 'RESET TO DEFAULTS', () => {
    this.stop();
    this.onChange(DEFAULT_KEYS);
  });
  private bindings: KeyBindings | null = null;
  private waiting: Waiting | null = null;

  constructor(
    private readonly onChange: (bindings: KeyBindings) => void,
    private readonly blurOnPointer: boolean,
  ) {
    this.root.append(el('div', 'rule', 'controls'), this.hint);
    for (const action of KEY_ACTIONS) {
      const row = el('div', 'row');
      const slots = el('div', 'key-slots');
      slots.setAttribute('role', 'group');
      slots.setAttribute('aria-label', `keys for ${action}`);
      this.slots.set(action, slots);
      row.append(el('span', 'label', action), slots);
      this.root.append(row);
    }
    this.hint.setAttribute('aria-live', 'polite');
    if (blurOnPointer) releaseOnClick(this.resetButton);
    this.root.append(this.resetButton);
  }

  sync(bindings: KeyBindings): void {
    if (bindings === this.bindings) return;
    this.stop();
    this.bindings = bindings;
    for (const [action, slots] of this.slots) {
      const keys = bindings[action].map((code) => this.keyButton(action, code));
      if (keys.length < MAX_KEYS) keys.push(this.keyButton(action, null));
      slots.replaceChildren(...keys);
    }
    this.resetButton.disabled = isDefaultKeys(bindings);
  }

  private keyButton(action: KeyAction, code: string | null): HTMLButtonElement {
    const label = code === null ? '+' : keyLabel(code);
    const node = button(code === null ? 'key-slot add' : 'key-slot', label, () => {});
    const says = code === null ? `Add a key for ${action}` : `Change ${label} for ${action}`;
    node.setAttribute('aria-label', says);
    node.title = says;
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
    const { action, code } = waiting;
    this.hint.textContent =
      code === null
        ? `press another key for ${action} · esc cancels`
        : `press a new key for ${action} · backspace removes ${keyLabel(code)} · esc cancels`;
    this.slots.get(action)?.parentElement?.after(this.hint);
    this.hint.scrollIntoView({ block: 'nearest' });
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
    this.hint.textContent = IDLE_HINT;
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
      else this.hint.textContent = `${waiting.action} needs a key: press a new one · esc cancels`;
    } else {
      const refused = refusal(e);
      if (refused) {
        this.hint.textContent = `${refused} · press another, or esc`;
        return;
      }
      const result = bindKey(bindings, waiting.action, e.code, waiting.code);
      if ('onlyKeyOf' in result) {
        const other = result.onlyKeyOf;
        this.hint.textContent = `${keyLabel(e.code)} is the only key for ${other}: add another there first`;
        return;
      }
      // Some browsers click a focused button as Space is let go.
      swallowKeyUp(e.code);
      this.finish(waiting, result.bindings, e.code);
      if (result.movedFrom) {
        this.hint.textContent = `${keyLabel(e.code)} moved from ${result.movedFrom} to ${waiting.action}`;
      }
    }
  };

  /** Stops waiting, applies `next`, and puts the focus back on the key `code` (null: the +). */
  private finish({ action, release }: Waiting, next: KeyBindings, code: string | null): void {
    this.stop();
    if (next !== this.bindings) this.onChange(next);
    if (release) return;
    const index = code === null ? -1 : next[action].indexOf(code);
    const nodes = this.slots.get(action)?.querySelectorAll('button');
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
