import { describe, it, expect, beforeEach } from 'vitest';
import {
  Input,
  BTN_LEFT,
  BTN_RIGHT,
  BTN_JUMP,
  BTN_DASH,
  BUTTON_COUNT,
} from '../src/engine/input.ts';

let input: Input;
beforeEach(() => {
  input = new Input();
});

/** Advances n ticks, returning the ticks (1-based) on which btnp fired. */
function ticksWhereBtnp(button: number, n: number): number[] {
  const fired: number[] = [];
  for (let i = 1; i <= n; i++) {
    input.update();
    if (input.btnp(button)) fired.push(i);
  }
  return fired;
}

describe('btn', () => {
  it('is false before anything is pressed', () => {
    input.update();
    for (let i = 0; i < BUTTON_COUNT; i++) expect(input.btn(i)).toBe(false);
  });

  it('reports a held button after the next tick', () => {
    input.setHeld(BTN_LEFT, true);
    expect(input.btn(BTN_LEFT)).toBe(false); // not sampled yet
    input.update();
    expect(input.btn(BTN_LEFT)).toBe(true);
  });

  it('latches state so a tap between ticks is still seen', () => {
    // Key down and up inside one tick: the tick samples whatever is current,
    // which is why game code reads input only on tick boundaries.
    input.setHeld(BTN_JUMP, true);
    input.update();
    expect(input.btn(BTN_JUMP)).toBe(true);
    input.setHeld(BTN_JUMP, false);
    input.update();
    expect(input.btn(BTN_JUMP)).toBe(false);
  });

  it('tracks buttons independently', () => {
    input.setHeld(BTN_LEFT, true);
    input.setHeld(BTN_DASH, true);
    input.update();
    expect(input.btn(BTN_LEFT)).toBe(true);
    expect(input.btn(BTN_RIGHT)).toBe(false);
    expect(input.btn(BTN_DASH)).toBe(true);
  });
});

describe('btnBits', () => {
  it('packs held buttons into a bitmask', () => {
    input.update();
    expect(input.btnBits()).toBe(0);
    input.setHeld(BTN_LEFT, true); // bit 0
    input.setHeld(BTN_DASH, true); // bit 5
    input.update();
    expect(input.btnBits()).toBe(0b100001);
  });
});

describe('btnp', () => {
  it('fires on the tick the button goes down', () => {
    input.setHeld(BTN_JUMP, true);
    input.update();
    expect(input.btnp(BTN_JUMP)).toBe(true);
  });

  it('does not fire again while simply held', () => {
    input.setHeld(BTN_JUMP, true);
    input.update();
    for (let i = 0; i < 10; i++) {
      input.update();
      expect(input.btnp(BTN_JUMP)).toBe(false);
    }
  });

  it('auto-repeats after 15 frames, then every 4', () => {
    input.setHeld(BTN_RIGHT, true);
    // PICO-8 fires on frame 1, then 16, 20, 24, 28...
    expect(ticksWhereBtnp(BTN_RIGHT, 30)).toEqual([1, 16, 20, 24, 28]);
  });

  it('restarts the repeat cycle after a release', () => {
    input.setHeld(BTN_RIGHT, true);
    for (let i = 0; i < 20; i++) input.update();
    input.setHeld(BTN_RIGHT, false);
    input.update();
    expect(input.btnp(BTN_RIGHT)).toBe(false);
    expect(input.heldFrames(BTN_RIGHT)).toBe(0);

    input.setHeld(BTN_RIGHT, true);
    expect(ticksWhereBtnp(BTN_RIGHT, 17)).toEqual([1, 16]);
  });

  it('fires again on a re-press one tick after release', () => {
    input.setHeld(BTN_JUMP, true);
    input.update();
    input.setHeld(BTN_JUMP, false);
    input.update();
    input.setHeld(BTN_JUMP, true);
    input.update();
    expect(input.btnp(BTN_JUMP)).toBe(true);
  });
});

describe('heldFrames', () => {
  it('counts consecutive ticks held and resets on release', () => {
    input.setHeld(BTN_LEFT, true);
    input.update();
    expect(input.heldFrames(BTN_LEFT)).toBe(1);
    input.update();
    input.update();
    expect(input.heldFrames(BTN_LEFT)).toBe(3);
    input.setHeld(BTN_LEFT, false);
    input.update();
    expect(input.heldFrames(BTN_LEFT)).toBe(0);
  });
});

describe('setHeld', () => {
  it('ignores out of range buttons', () => {
    expect(() => input.setHeld(-1, true)).not.toThrow();
    expect(() => input.setHeld(99, true)).not.toThrow();
    input.update();
    expect(input.btnBits()).toBe(0);
  });
});

describe('attach', () => {
  /** A minimal EventTarget stand-in, so these run without a DOM. */
  function makeTarget(): EventTarget & { fire: (type: string, code: string) => void } {
    const listeners = new Map<string, Set<EventListener>>();
    const target = {
      addEventListener(type: string, fn: EventListener): void {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)?.add(fn);
      },
      removeEventListener(type: string, fn: EventListener): void {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(): boolean {
        return true;
      },
      fire(type: string, code: string): void {
        const event = { code, repeat: false, preventDefault: () => {} };
        // Cast: this stands in for a KeyboardEvent with only the fields the
        // handler reads, which keeps these tests free of a DOM.
        for (const fn of listeners.get(type) ?? []) fn(event as unknown as Event);
      },
    };
    return target as unknown as EventTarget & { fire: (type: string, code: string) => void };
  }

  it('maps the default bindings', () => {
    const target = makeTarget();
    input.attach(target);
    target.fire('keydown', 'ArrowLeft');
    target.fire('keydown', 'KeyZ');
    target.fire('keydown', 'KeyX');
    input.update();
    expect(input.btn(BTN_LEFT)).toBe(true);
    expect(input.btn(BTN_JUMP)).toBe(true);
    expect(input.btn(BTN_DASH)).toBe(true);
  });

  it('accepts C for jump and V for dash as the cart does', () => {
    const target = makeTarget();
    input.attach(target);
    target.fire('keydown', 'KeyC');
    target.fire('keydown', 'KeyV');
    input.update();
    expect(input.btn(BTN_JUMP)).toBe(true);
    expect(input.btn(BTN_DASH)).toBe(true);
  });

  it('releases on keyup', () => {
    const target = makeTarget();
    input.attach(target);
    target.fire('keydown', 'ArrowRight');
    input.update();
    target.fire('keyup', 'ArrowRight');
    input.update();
    expect(input.btn(BTN_RIGHT)).toBe(false);
  });

  it('releases everything when focus is lost', () => {
    const target = makeTarget();
    input.attach(target);
    target.fire('keydown', 'ArrowRight');
    target.fire('keydown', 'KeyZ');
    input.update();
    expect(input.btnBits()).not.toBe(0);
    target.fire('blur', '');
    input.update();
    expect(input.btnBits()).toBe(0);
  });

  it('ignores unbound keys', () => {
    const target = makeTarget();
    input.attach(target);
    target.fire('keydown', 'KeyQ');
    input.update();
    expect(input.btnBits()).toBe(0);
  });

  it('stops listening after the disposer runs', () => {
    const target = makeTarget();
    const detach = input.attach(target);
    detach();
    target.fire('keydown', 'ArrowLeft');
    input.update();
    expect(input.btn(BTN_LEFT)).toBe(false);
  });

  it('ignores key events targeting text inputs so typing in the lobby UI works', () => {
    const listeners = new Map<string, Set<EventListener>>();
    const target = {
      addEventListener(type: string, fn: EventListener): void {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)?.add(fn);
      },
      removeEventListener(type: string, fn: EventListener): void {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(): boolean {
        return true;
      },
    } as unknown as EventTarget;

    input.attach(target);
    let prevented = false;
    const event = {
      code: 'KeyZ',
      repeat: false,
      target: { tagName: 'INPUT' },
      preventDefault: () => {
        prevented = true;
      },
    };
    for (const fn of listeners.get('keydown') ?? []) fn(event as unknown as Event);
    input.update();

    expect(input.btn(BTN_JUMP)).toBe(false);
    expect(prevented).toBe(false);
  });

  it('clears held buttons when reset() is called', () => {
    input.setHeld(BTN_RIGHT, true);
    input.update();
    expect(input.btn(BTN_RIGHT)).toBe(true);
    input.reset();
    input.update();
    expect(input.btn(BTN_RIGHT)).toBe(false);
  });
});
