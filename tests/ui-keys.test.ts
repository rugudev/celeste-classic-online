import { describe, expect, it } from 'vitest';
import { BTN_DASH, BTN_JUMP, DEFAULT_BINDINGS } from '../src/engine/input.ts';
import {
  DEFAULT_KEYS,
  KEY_ACTIONS,
  bindKey,
  buttonMap,
  isDefaultKeys,
  keyLabel,
  onlyShownKeys,
  parseKeys,
  refusal,
  shortcutFor,
  unbindKey,
  type KeyBindings,
} from '../src/ui/keys.ts';

function bound(result: ReturnType<typeof bindKey>): KeyBindings {
  if ('onlyKeyOf' in result) throw new Error(`refused: only key of ${result.onlyKeyOf}`);
  return result.bindings;
}

describe('the defaults', () => {
  it('are the engine’s', () => {
    expect(DEFAULT_KEYS.jump).toEqual(['KeyZ', 'KeyC', 'KeyN']);
    expect(buttonMap(DEFAULT_KEYS)).toEqual(DEFAULT_BINDINGS);
    expect(isDefaultKeys(DEFAULT_KEYS)).toBe(true);
  });
});

describe('bindKey', () => {
  it('replaces a key in its place, or adds one', () => {
    expect(bound(bindKey(DEFAULT_KEYS, 'jump', 'Space', 'KeyC')).jump).toEqual([
      'KeyZ',
      'Space',
      'KeyN',
    ]);
    const added = bound(bindKey({ ...DEFAULT_KEYS, dash: ['KeyX'] }, 'dash', 'Space'));
    expect(added.dash).toEqual(['KeyX', 'Space']);
    expect(isDefaultKeys(added)).toBe(false);
  });

  it('moves a key from the action that had it', () => {
    const result = bindKey(DEFAULT_KEYS, 'jump', 'KeyX', 'KeyZ');
    expect(result).toMatchObject({ movedFrom: 'dash' });
    const keys = bound(result);
    expect(keys.dash).toEqual(['KeyV']);
    expect(buttonMap(keys)).toMatchObject({ KeyX: BTN_JUMP, KeyV: BTN_DASH });
  });

  it('will not take the only key another action has', () => {
    expect(bindKey(DEFAULT_KEYS, 'jump', 'ArrowUp', 'KeyZ')).toEqual({ onlyKeyOf: 'up' });
  });

  it('changes nothing for a key the action already has, or past the most it can hold', () => {
    expect(bound(bindKey(DEFAULT_KEYS, 'jump', 'KeyC', 'KeyZ'))).toBe(DEFAULT_KEYS);
    expect(bound(bindKey(DEFAULT_KEYS, 'jump', 'KeyX'))).toBe(DEFAULT_KEYS);
    expect(bound(bindKey(DEFAULT_KEYS, 'left', 'KeyA'))).toBe(DEFAULT_KEYS);
  });
});

describe('unbindKey', () => {
  it('removes a key, but never the last', () => {
    expect(unbindKey(DEFAULT_KEYS, 'dash', 'KeyX')?.dash).toEqual(['KeyV']);
    expect(unbindKey(DEFAULT_KEYS, 'left', 'ArrowLeft')).toBeNull();
  });
});

describe('onlyShownKeys', () => {
  it('drops the keys past those the settings have room for', () => {
    const shown = onlyShownKeys(DEFAULT_KEYS, 'jump');
    expect(shown).toEqual({ ...DEFAULT_KEYS, jump: ['KeyZ', 'KeyC'] });
    expect(onlyShownKeys(shown, 'jump')).toBe(shown);
    // N, no longer shown, can then be put in a slot.
    expect(bound(bindKey(shown, 'jump', 'KeyN', 'KeyZ')).jump).toEqual(['KeyN', 'KeyC']);
  });
});

describe('refusal', () => {
  it('refuses the shortcuts by what the key types, on any layout', () => {
    expect(refusal({ code: 'KeyM', key: 'm' })).toContain('mutes');
    expect(refusal({ code: 'Semicolon', key: 'M' })).toContain('mutes'); // AZERTY
    expect(refusal({ code: 'KeyT', key: 't' })).toContain('chat');
    expect(refusal({ code: 'NumpadDivide', key: '/' })).toContain('chat');
    expect(refusal({ code: 'KeyM', key: ',' })).toBeNull(); // AZERTY
  });

  it('refuses keys the menus and the browser need', () => {
    for (const code of ['Escape', 'Tab', 'Backspace', 'ControlLeft', 'MetaLeft', 'F5', '']) {
      expect(refusal({ code, key: code })).not.toBeNull();
    }
  });

  it('allows every default, and the usual others', () => {
    for (const code of [...Object.keys(DEFAULT_BINDINGS), 'Space', 'ShiftLeft', 'Numpad4']) {
      expect(refusal({ code, key: '' })).toBeNull();
    }
  });

  it('knows the shortcuts', () => {
    expect(['m', 'T', '/', 'x'].map(shortcutFor)).toEqual(['mute', 'chat', 'chat', null]);
  });
});

describe('parseKeys', () => {
  it('goes back to the defaults for anything that is not bindings', () => {
    for (const bad of [null, undefined, 'KeyZ', 7, [], {}]) {
      expect(parseKeys(bad)).toEqual(DEFAULT_KEYS);
    }
  });

  it('fills in actions that are missing, empty or unusable', () => {
    const keys = parseKeys({ jump: ['Space'], dash: [], left: 'KeyA', right: ['Escape', 4, 'Hm'] });
    expect(keys).toEqual({ ...DEFAULT_KEYS, jump: ['Space'] });
  });

  it('drops keys past the most an action can hold', () => {
    const keys = parseKeys({ ...DEFAULT_KEYS, left: ['KeyA', 'ArrowLeft'] });
    expect(keys).toEqual({ ...DEFAULT_KEYS, left: ['KeyA'] });
  });

  it('keeps a repeated key once, for the first action with it', () => {
    const keys = parseKeys({ ...DEFAULT_KEYS, jump: ['KeyX', 'KeyX'], dash: ['KeyX', 'KeyV'] });
    expect(keys.jump).toEqual(['KeyX']);
    expect(keys.dash).toEqual(['KeyV']);
  });

  it('does not fill in a default that is in use', () => {
    expect(parseKeys({ jump: ['KeyX'] }).dash).toEqual(['KeyV']);
    // Right's only default is taken, so there is nothing to give it.
    expect(parseKeys({ left: ['ArrowRight'] })).toEqual(DEFAULT_KEYS);
  });

  it('always gives every action a key, and no key two actions', () => {
    const codes = [...Object.keys(DEFAULT_BINDINGS), 'Space', 'Escape', ''];
    for (let seed = 0; seed < 300; seed++) {
      const saved = Object.fromEntries(
        KEY_ACTIONS.map((a, i) => [
          a,
          [0, 1, 2, 3].slice(seed % 4).map((n) => codes[(seed * (i + 3) + n * 5) % codes.length]),
        ]),
      );
      const all = KEY_ACTIONS.map((a) => parseKeys(saved)[a]);
      expect(all.every((keys) => keys.length > 0)).toBe(true);
      expect(new Set(all.flat()).size).toBe(all.flat().length);
    }
  });
});

describe('keyLabel', () => {
  it('names keys as on a US keyboard when the layout is unknown', () => {
    const codes = ['KeyZ', 'Digit7', 'ArrowLeft', 'Space', 'ShiftLeft', 'Numpad4', 'Semicolon'];
    expect(codes.map((c) => keyLabel(c, null))).toEqual([
      'z',
      '7',
      '←',
      'space',
      'l shift',
      'num 4',
      ';',
    ]);
  });

  it('names them as this layout types them when it is', () => {
    const azerty = new Map([['KeyQ', 'a']]);
    expect(keyLabel('KeyQ', azerty)).toBe('a');
    expect(keyLabel('Space', azerty)).toBe('space');
  });
});
