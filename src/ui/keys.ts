/**
 * The keyboard controls a player can change: which keys do what, and the rules
 * that keep one key from doing two things. Our own code (MIT).
 *
 * Bindings are kept as `KeyboardEvent.code`, the key's place on the keyboard,
 * so they stay put whatever the layout. The shortcuts (mute, chat) go by the
 * character typed instead, as they are named after their letter.
 */

import {
  BTN_DASH,
  BTN_DOWN,
  BTN_JUMP,
  BTN_LEFT,
  BTN_RIGHT,
  BTN_UP,
  DEFAULT_BINDINGS,
} from '../engine/input.ts';

const ACTION_BUTTONS = {
  left: BTN_LEFT,
  right: BTN_RIGHT,
  up: BTN_UP,
  down: BTN_DOWN,
  jump: BTN_JUMP,
  dash: BTN_DASH,
} as const;

export type KeyAction = keyof typeof ACTION_BUTTONS;
export const KEY_ACTIONS = Object.keys(ACTION_BUTTONS) as readonly KeyAction[];

/** What the menu calls them: up and down move nothing, they aim the dash. */
export const ACTION_NAMES: Readonly<Record<KeyAction, string>> = {
  left: 'left',
  right: 'right',
  up: 'look up',
  down: 'look down',
  jump: 'jump',
  dash: 'dash',
};

/** Each action's keys. Every action has at least one, and no key is in two. */
export type KeyBindings = Readonly<Record<KeyAction, readonly string[]>>;

/** Keys an action can have. Jump has three by default, as in the cart. */
const MAX_KEYS: Readonly<Record<KeyAction, number>> = {
  left: 1,
  right: 1,
  up: 1,
  down: 1,
  jump: 3,
  dash: 2,
};

/** Keys an action has room for in the settings. */
export function keySlots(action: KeyAction): number {
  return Math.min(MAX_KEYS[action], 2);
}

function perAction(keysOf: (action: KeyAction) => readonly string[]): KeyBindings {
  return Object.fromEntries(KEY_ACTIONS.map((a) => [a, keysOf(a)])) as Record<
    KeyAction,
    readonly string[]
  >;
}

export const DEFAULT_KEYS: KeyBindings = perAction((action) =>
  Object.keys(DEFAULT_BINDINGS).filter((code) => DEFAULT_BINDINGS[code] === ACTION_BUTTONS[action]),
);

export function actionButton(action: KeyAction): number {
  return ACTION_BUTTONS[action];
}

/** The bindings as `Input` takes them. */
export function buttonMap(bindings: KeyBindings): Record<string, number> {
  return Object.fromEntries(
    KEY_ACTIONS.flatMap((a) => bindings[a].map((code) => [code, ACTION_BUTTONS[a]])),
  );
}

export function isDefaultKeys(bindings: KeyBindings): boolean {
  return KEY_ACTIONS.every((a) => bindings[a].join() === DEFAULT_KEYS[a].join());
}

/** What a typed character does outside the game's own controls, if anything. */
export function shortcutFor(key: string): 'mute' | 'chat' | null {
  const typed = key.toLowerCase();
  if (typed === 'm') return 'mute';
  return typed === 't' || typed === '/' ? 'chat' : null;
}

/**
 * The keys an action can have. Left out: Escape (the menu), Tab (moves the
 * focus), Backspace and Delete (remove a key in the settings), Ctrl, Alt and
 * Cmd (the browser's shortcuts), Caps Lock (never reports its release on a
 * Mac) and the function keys.
 */
const BINDABLE = new RegExp(
  `^(?:${[
    'Key[A-Z]',
    'Digit\\d',
    'Numpad(?:\\d|Add|Subtract|Multiply|Divide|Decimal|Comma|Equal|Enter)',
    'Arrow(?:Left|Right|Up|Down)',
    'Shift(?:Left|Right)',
    'Space|Enter|Insert|Home|End|PageUp|PageDown',
    'Backquote|Minus|Equal|BracketLeft|BracketRight|Backslash',
    'Semicolon|Quote|Comma|Period|Slash',
    'Intl(?:Backslash|Ro|Yen)',
  ].join('|')})$`,
);

/** Why a pressed key cannot be bound to anything, or null if it can. */
export function refusal({ code, key }: Pick<KeyboardEvent, 'code' | 'key'>): string | null {
  const shortcut = shortcutFor(key);
  if (shortcut) return `${key} is taken: it ${shortcut === 'mute' ? 'mutes' : 'opens the chat'}`;
  return BINDABLE.test(code) ? null : 'that key cannot be used';
}

export type BindResult =
  | { readonly bindings: KeyBindings; readonly movedFrom: KeyAction | null }
  /** Refused: it is the only key this other action has. */
  | { readonly onlyKeyOf: KeyAction };

/**
 * Gives `action` the key `code`, in place of its key `replacing` if named. A
 * key another action has moves over, unless that would leave the other with none.
 */
export function bindKey(
  bindings: KeyBindings,
  action: KeyAction,
  code: string,
  replacing: string | null = null,
): BindResult {
  const own = bindings[action];
  if (own.includes(code)) return { bindings, movedFrom: null };
  const holder = KEY_ACTIONS.find((a) => bindings[a].includes(code)) ?? null;
  if (holder && bindings[holder].length === 1) return { onlyKeyOf: holder };

  const keys =
    replacing !== null && own.includes(replacing)
      ? own.map((c) => (c === replacing ? code : c))
      : [...own, code];
  if (keys.length > MAX_KEYS[action]) return { bindings, movedFrom: null };
  return {
    bindings: perAction((a) =>
      a === action ? keys : a === holder ? bindings[a].filter((c) => c !== code) : bindings[a],
    ),
    movedFrom: holder,
  };
}

/**
 * The bindings with only the keys of `action` that the settings show. Changing
 * its keys starts from these, so that none it still has is out of sight.
 */
export function onlyShownKeys(bindings: KeyBindings, action: KeyAction): KeyBindings {
  const slots = keySlots(action);
  if (bindings[action].length <= slots) return bindings;
  return perAction((a) => (a === action ? bindings[a].slice(0, slots) : bindings[a]));
}

/** Takes a key off an action, or null if it is the only one it has. */
export function unbindKey(
  bindings: KeyBindings,
  action: KeyAction,
  code: string,
): KeyBindings | null {
  const left = bindings[action].filter((c) => c !== code);
  if (left.length === 0) return null;
  return perAction((a) => (a === action ? left : bindings[a]));
}

/**
 * Bindings from storage. Keys that cannot be bound, or that an earlier action
 * already has, are dropped. An action left with none gets its defaults, less
 * any in use; if none are free, everything goes back to the defaults.
 */
export function parseKeys(stored: unknown): KeyBindings {
  if (typeof stored !== 'object' || stored === null) return DEFAULT_KEYS;
  const raw = stored as Partial<Record<KeyAction, unknown>>;
  const used = new Set<string>();
  const claim = (action: KeyAction, codes: readonly unknown[]): string[] => {
    const kept: string[] = [];
    for (const code of codes) {
      if (kept.length === MAX_KEYS[action]) break;
      if (typeof code !== 'string' || !BINDABLE.test(code) || used.has(code)) continue;
      used.add(code);
      kept.push(code);
    }
    return kept;
  };
  const saved = perAction((a) => {
    const codes = raw[a];
    return Array.isArray(codes) ? claim(a, codes as unknown[]) : [];
  });
  const filled = perAction((a) => (saved[a].length > 0 ? saved[a] : claim(a, DEFAULT_KEYS[a])));
  return KEY_ACTIONS.every((a) => filled[a].length > 0) ? filled : DEFAULT_KEYS;
}

// -- labels -------------------------------------------------------------------

const NAMES: Readonly<Record<string, string>> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ShiftLeft: 'l shift',
  ShiftRight: 'r shift',
  Insert: 'ins',
  PageUp: 'pgup',
  PageDown: 'pgdn',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  IntlBackslash: '\\',
  IntlRo: 'ro',
  IntlYen: 'yen',
  NumpadAdd: 'num +',
  NumpadSubtract: 'num -',
  NumpadMultiply: 'num *',
  NumpadDivide: 'num /',
  NumpadDecimal: 'num .',
  NumpadComma: 'num ,',
  NumpadEqual: 'num =',
};

type KeyLayout = Pick<ReadonlyMap<string, string>, 'get'>;

/** What each key types on this player's keyboard, where the browser will say. */
let layout: KeyLayout | null = null;

/** Asks for the keyboard's layout, for `keyLabel`. Chromium only, for now. */
export async function loadKeyLayout(): Promise<void> {
  // Not in TypeScript's DOM types, as it is not a standard yet.
  const { keyboard } = navigator as Navigator & {
    keyboard?: { getLayoutMap?(): Promise<KeyLayout> };
  };
  try {
    layout = (await keyboard?.getLayoutMap?.()) ?? null;
  } catch {
    // Not allowed in some embedded pages: US names will do.
  }
}

/** A short name for a key: what it types on this layout, or else on a US one. */
export function keyLabel(code: string, on: KeyLayout | null = layout): string {
  const typed = code.startsWith('Numpad') ? undefined : on?.get(code)?.trim();
  if (typed) return typed.toLowerCase();
  return (
    NAMES[code] ??
    code
      .replace(/^(?:Key|Digit)/, '')
      .replace(/^Numpad/, 'num ')
      .toLowerCase()
  );
}
