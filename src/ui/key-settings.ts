/**
 * The keyboard controls in the settings: each action's keys, with the climber
 * standing on them and making the move over and over. Click a key, then press
 * the one to have instead. Our own code (MIT).
 */

import { button, el, releaseOnClick } from './dom.ts';
import {
  ACTION_NAMES,
  DEFAULT_KEYS,
  bindKey,
  isDefaultKeys,
  keyLabel,
  keySlots,
  onlyShownKeys,
  refusal,
  unbindKey,
  type KeyAction,
  type KeyBindings,
} from './keys.ts';
import { blitPreviewFrame, type SettingsPreviewBank } from './settings-preview.ts';

const ROWS: readonly (readonly KeyAction[])[] = [
  ['left', 'up', 'down', 'right'],
  ['jump', 'dash'],
];

const IDLE_NOTE = 'click a key to change it';
/** The game's own speed. */
const FRAME_MS = 1000 / 30;
/** Screen pixels to one of the game's. */
const SCALE = 3;

interface Move {
  readonly canvas: HTMLCanvasElement;
  readonly keys: HTMLElement;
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
  private readonly moves = new Map<KeyAction, Move>();
  private readonly resetButton = button('tiny', 'RESET', () => {
    this.stop();
    this.onChange(DEFAULT_KEYS);
  });
  /** What to do next, or why a key was refused. */
  private readonly note = el('p', 'key-note', IDLE_NOTE);
  private bindings: KeyBindings | null = null;
  private waiting: Waiting | null = null;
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

    this.note.setAttribute('aria-live', 'polite');
    const rows = ROWS.map((row) => this.buildRow(row));
    rows[rows.length - 1].append(this.note);
    this.root.append(heading, ...rows);

    // The climbers move only while they can be seen.
    new IntersectionObserver((entries) => {
      if (entries[entries.length - 1].isIntersecting) this.play();
      else {
        clearInterval(this.timer);
        this.stop();
      }
    }).observe(this.root);
  }

  private buildRow(actions: readonly KeyAction[]): HTMLElement {
    const row = el('div', 'key-row');
    for (const action of actions) {
      const move = el('div', `key-move ${action}`);
      move.setAttribute('role', 'group');
      move.setAttribute('aria-label', ACTION_NAMES[action]);
      const canvas = el('canvas');
      const keys = el('div', 'key-caps');
      move.append(canvas, keys, el('span', 'key-name', ACTION_NAMES[action]));
      this.moves.set(action, { canvas, keys });
      row.append(move);
    }
    return row;
  }

  sync(bindings: KeyBindings): void {
    if (bindings === this.bindings) return;
    this.stop();
    this.bindings = bindings;
    for (const [action, { keys }] of this.moves) {
      const codes = onlyShownKeys(bindings, action)[action];
      const nodes = codes.map((code) => this.keyButton(action, code));
      // The spot stays, for the climber to land on.
      if (nodes.length < keySlots(action)) nodes.push(this.keyButton(action, null));
      keys.replaceChildren(...nodes);
    }
    this.resetButton.disabled = isDefaultKeys(bindings);
  }

  private play(): void {
    clearInterval(this.timer);
    this.paint(null);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let tick = 0;
    this.timer = setInterval(() => this.paint(tick++), FRAME_MS);
  }

  /** Paints a frame of every move, or for null the one that shows it best. */
  private paint(tick: number | null): void {
    if (!this.previews) return;
    for (const [action, { canvas }] of this.moves) {
      const { frames, width, height, still } = this.previews.move(action);
      canvas.style.width = `${width * SCALE}px`;
      blitPreviewFrame(canvas, frames[(tick ?? still) % frames.length], width, height);
    }
  }

  private keyButton(action: KeyAction, code: string | null): HTMLButtonElement {
    const label = code === null ? '+' : keyLabel(code);
    const node = button(code === null ? 'key-cap add' : 'key-cap', undefined, () => {});
    // "l shift" takes two lines, to fit a key the size of the others.
    node.append(...label.split(' ').map((word) => el('span', undefined, word)));
    node.classList.toggle('long', label.length > 1);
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

  private say(note: string): void {
    this.note.textContent = note;
    this.note.classList.toggle('busy', note !== IDLE_NOTE);
  }

  private wait(waiting: Waiting): void {
    this.waiting = waiting;
    waiting.node.classList.add('waiting');
    const { action, code } = waiting;
    this.say(
      code === null
        ? `press another key for ${ACTION_NAMES[action]} · esc cancels`
        : `press a new key for ${ACTION_NAMES[action]} · esc cancels`,
    );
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
    this.say(IDLE_NOTE);
  }

  private readonly onClick = (e: MouseEvent): void => {
    if (!(e.target instanceof Node && this.root.contains(e.target))) this.stop();
  };

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    const { waiting } = this;
    // The settings were closed under it: the key is not for us.
    if (!waiting || !this.bindings || this.root.getClientRects().length === 0) {
      this.stop();
      return;
    }
    const modifier = e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta';
    // A browser shortcut, which the game ignores too.
    if (!modifier && (e.ctrlKey || e.altKey || e.metaKey)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat) return;
    const bindings = onlyShownKeys(this.bindings, waiting.action);

    if (e.key === 'Escape') this.finish(waiting, this.bindings, waiting.code);
    else if (e.code === 'Backspace' || e.code === 'Delete') {
      if (waiting.code === null) return;
      const next = unbindKey(bindings, waiting.action, waiting.code);
      if (next) this.finish(waiting, next, null);
      else this.say('it needs a key: press a new one · esc cancels');
    } else {
      const refused = refusal(e);
      if (refused) {
        this.say(`${refused} · press another, or esc`);
        return;
      }
      const result = bindKey(bindings, waiting.action, e.code, waiting.code);
      if ('onlyKeyOf' in result) {
        const other = ACTION_NAMES[result.onlyKeyOf];
        this.say(`${keyLabel(e.code)} is the only key for ${other}: change that first`);
        return;
      }
      // Some browsers click a focused button as Space is let go.
      swallowKeyUp(e.code);
      this.finish(waiting, result.bindings, e.code);
      if (result.movedFrom) {
        this.say(`${keyLabel(e.code)} moved here from ${ACTION_NAMES[result.movedFrom]}`);
      }
    }
  };

  /** Stops waiting, applies `next`, and puts the focus back on the key `code` (null: the +). */
  private finish({ action, release }: Waiting, next: KeyBindings, code: string | null): void {
    this.stop();
    if (next !== this.bindings) this.onChange(next);
    if (release) return;
    const index = code === null ? -1 : next[action].indexOf(code);
    const nodes = this.moves.get(action)?.keys.querySelectorAll('button');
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
