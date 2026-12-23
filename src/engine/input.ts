/**
 * Keyboard input with PICO-8's `btn`/`btnp` semantics.
 *
 * Key events arrive whenever the browser feels like it, but the simulation
 * runs at a fixed 30 Hz, so raw key state is latched and only sampled by
 * `update()`, once per simulation tick. Everything the game sees is therefore
 * tick-aligned, which is what makes recorded input replay deterministically.
 */

export const BTN_LEFT = 0;
export const BTN_RIGHT = 1;
export const BTN_UP = 2;
export const BTN_DOWN = 3;
/** PICO-8's "O" button: jump in Celeste. */
export const BTN_JUMP = 4;
/** PICO-8's "X" button: dash in Celeste. */
export const BTN_DASH = 5;

export const BUTTON_COUNT = 6;

/** Frames a button must be held before `btnp` starts auto-repeating. */
const REPEAT_DELAY = 15;
/** Frames between auto-repeats once it starts. */
const REPEAT_INTERVAL = 4;

/** Default bindings: arrows to move, Z/C to jump, X/V to dash. Players can change them (ui/keys.ts). */
export const DEFAULT_BINDINGS: Readonly<Record<string, number>> = {
  ArrowLeft: BTN_LEFT,
  ArrowRight: BTN_RIGHT,
  ArrowUp: BTN_UP,
  ArrowDown: BTN_DOWN,
  KeyZ: BTN_JUMP,
  KeyC: BTN_JUMP,
  KeyN: BTN_JUMP,
  KeyX: BTN_DASH,
  KeyV: BTN_DASH,
  // No KeyM: M toggles mute (see main.ts), so it must not also dash.
};

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: unknown; isContentEditable?: unknown };
  if (el.isContentEditable === true) return true;
  if (typeof el.tagName !== 'string') return false;
  const tag = el.tagName.toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/**
 * Whether a key works the button or link that has the focus. That is then all
 * it does, whatever it is bound to: the menus stay usable from the keyboard
 * with jump on Space or Enter.
 */
function pressesControl(e: KeyboardEvent): boolean {
  if (e.code !== 'Space' && e.code !== 'Enter' && e.code !== 'NumpadEnter') return false;
  if (!e.target || typeof e.target !== 'object') return false;
  const el = e.target as { tagName?: unknown; getAttribute?: (name: string) => string | null };
  return el.tagName === 'BUTTON' || el.tagName === 'A' || el.getAttribute?.('role') === 'button';
}

export class Input {
  private bindings: Record<string, number>;
  /** Raw key state, written by events at any time. */
  private readonly held = new Uint8Array(BUTTON_COUNT);
  /** Button state as of the current tick. */
  private readonly cur = new Uint8Array(BUTTON_COUNT);
  /** How many consecutive ticks each button has been held. */
  private readonly holdFrames = new Int32Array(BUTTON_COUNT);
  /** Whether `btnp` fires for each button this tick. */
  private readonly pressed = new Uint8Array(BUTTON_COUNT);

  constructor(bindings: Record<string, number> = DEFAULT_BINDINGS) {
    this.bindings = { ...bindings };
  }

  /** Changes the keys, at once. Any held down are let go. */
  setBindings(bindings: Readonly<Record<string, number>>): void {
    this.bindings = { ...bindings };
    this.held.fill(0);
  }

  /** Whether a key is one of the game's controls. */
  isBound(code: string): boolean {
    return this.bindings[code] !== undefined;
  }

  /** Releases all held keys, e.g. when switching between overlay and gameplay. */
  reset(): void {
    this.held.fill(0);
    this.cur.fill(0);
    this.holdFrames.fill(0);
    this.pressed.fill(0);
  }

  /** Starts listening. Returns a disposer. */
  attach(target: EventTarget = window): () => void {
    const onKeyDown = (e: Event): void => {
      const key = e as KeyboardEvent;
      if (key.ctrlKey || key.metaKey || key.altKey) return;
      if (isEditableTarget(key.target) || pressesControl(key)) return;
      const button = this.bindings[key.code];
      if (button === undefined) return;
      // Stop the arrow keys scrolling the page out from under the canvas.
      key.preventDefault();
      if (key.repeat) return; // the engine does its own repeat, in ticks
      this.held[button] = 1;
    };
    const onKeyUp = (e: Event): void => {
      const key = e as KeyboardEvent;
      if (isEditableTarget(key.target)) return;
      const button = this.bindings[key.code];
      if (button === undefined) return;
      if (!pressesControl(key)) key.preventDefault();
      this.held[button] = 0;
    };
    // Losing focus mid-keypress would otherwise leave a button stuck down.
    const onBlur = (): void => {
      this.held.fill(0);
    };

    target.addEventListener('keydown', onKeyDown);
    target.addEventListener('keyup', onKeyUp);
    target.addEventListener('blur', onBlur);
    return () => {
      target.removeEventListener('keydown', onKeyDown);
      target.removeEventListener('keyup', onKeyUp);
      target.removeEventListener('blur', onBlur);
    };
  }

  /** Sets raw state directly, for tests and for replaying recorded input. */
  setHeld(button: number, down: boolean): void {
    if (button < 0 || button >= BUTTON_COUNT) return;
    this.held[button] = down ? 1 : 0;
  }

  /** Samples the raw key state. Call exactly once per simulation tick. */
  update(): void {
    for (let i = 0; i < BUTTON_COUNT; i++) {
      this.cur[i] = this.held[i];
      if (this.cur[i]) {
        this.holdFrames[i]++;
      } else {
        this.holdFrames[i] = 0;
      }

      const frames = this.holdFrames[i];
      const repeating =
        frames > REPEAT_DELAY && (frames - REPEAT_DELAY - 1) % REPEAT_INTERVAL === 0;
      this.pressed[i] = frames === 1 || repeating ? 1 : 0;
    }
  }

  /** True while the button is held, as of the current tick. */
  btn(button: number): boolean {
    return this.cur[button] === 1;
  }

  /** True on the tick the button goes down, then again on auto-repeat. */
  btnp(button: number): boolean {
    return this.pressed[button] === 1;
  }

  /** All held buttons as a bitmask, like PICO-8's `btn()` with no argument. */
  btnBits(): number {
    let bits = 0;
    for (let i = 0; i < BUTTON_COUNT; i++) if (this.cur[i]) bits |= 1 << i;
    return bits;
  }

  /** How many ticks a button has been held; 0 when it is up. */
  heldFrames(button: number): number {
    return this.holdFrames[button];
  }
}
