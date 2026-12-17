import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GHOST_COLOURS } from '../src/ghosts/render.ts';
import {
  DEFAULT_PREFERENCES,
  loadSettings,
  toggleSound,
  isSilent,
  saveSettings,
  suggestName,
} from '../src/ui/settings.ts';
import { MAX_NAME_LENGTH } from '../src/net/protocol.ts';
import { CODE_LENGTH } from '../src/net/transport.ts';
import { MemoryStorage } from './helpers/storage.ts';

const KEY = 'celeste-classic-online.settings';
let store: MemoryStorage;

beforeEach(() => {
  store = new MemoryStorage();
  (globalThis as { localStorage?: unknown }).localStorage = store;
});

afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe('settings', () => {
  it('remembers the room a host last opened, so its share links keep working', () => {
    const settings = loadSettings();
    expect(settings.room).toBe('');

    settings.room = 'k7qf2';
    settings.name = 'rugu';
    saveSettings(settings);

    const reloaded = loadSettings();
    // Stored as typed, read back as a code: upper case, no stray whitespace.
    expect(reloaded.room).toBe('K7QF2');
    expect(reloaded.room).toHaveLength(CODE_LENGTH);
    expect(reloaded.name).toBe('rugu');
  });

  it('forgets a stored room that is not a usable code', () => {
    for (const bad of ['', 'ABC', 'TOOMANYCHARS', 'ABC!?', 42, null]) {
      store.write(KEY, JSON.stringify({ name: 'rugu', colour: 1, muted: false, room: bad }));
      expect(loadSettings().room).toBe('');
    }
  });

  it('assigns a random ghost colour when starting with empty storage', () => {
    const spy = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    try {
      expect(loadSettings().colour).toBe(Math.floor(0.5 * GHOST_COLOURS.length));
    } finally {
      spy.mockRestore();
    }
  });

  it('survives a store that throws, and still suggests a usable name', () => {
    store.broken = true;
    const settings = loadSettings();
    expect(settings.room).toBe('');
    // Must not throw: nothing here is worth stopping the game over.
    saveSettings({ ...settings, room: 'K7QF2' });
    expect(suggestName().length).toBeLessThanOrEqual(MAX_NAME_LENGTH);
  });
});

describe('preferences', () => {
  it('starts from the defaults on a first visit', () => {
    const settings = loadSettings();
    expect(settings).toMatchObject(DEFAULT_PREFERENCES);
  });

  it('remembers every preference across a reload', () => {
    const settings = loadSettings();
    saveSettings({
      ...settings,
      muted: true,
      volume: 0.35,
      showGhosts: false,
      showNames: false,
      dashEffects: false,
      roomHints: false,
    });
    expect(loadSettings()).toMatchObject({
      muted: true,
      volume: 0.35,
      showGhosts: false,
      showNames: false,
      dashEffects: false,
      roomHints: false,
    });
  });

  it('keeps settings saved before preferences existed, adding the defaults', () => {
    store.write(KEY, JSON.stringify({ name: 'rugu', colour: 2, muted: true, room: 'K7QF2' }));
    const settings = loadSettings();
    expect(settings).toMatchObject({ name: 'rugu', colour: 2, muted: true, room: 'K7QF2' });
    expect(settings.volume).toBe(1);
    expect(settings.showGhosts).toBe(true);
    expect(settings.roomHints).toBe(true);
  });

  it('replaces stored values that are out of range or the wrong type', () => {
    store.write(
      KEY,
      JSON.stringify({
        volume: 7,
        showGhosts: 'yes',
        showNames: 0,
        dashEffects: null,
        roomHints: 1,
      }),
    );
    const settings = loadSettings();
    expect(settings.volume).toBe(1);
    expect(settings.showGhosts).toBe(true);
    expect(settings.showNames).toBe(true);
    expect(settings.dashEffects).toBe(true);
    expect(settings.roomHints).toBe(true);

    store.write(KEY, JSON.stringify({ volume: -1 }));
    expect(loadSettings().volume).toBe(0);
  });
});

it.each([true, false])('restores sound at zero volume with muted=%s', (muted) => {
  const prefs = { ...DEFAULT_PREFERENCES, muted, volume: 0 };
  expect(isSilent(prefs)).toBe(true);
  expect({ ...prefs, ...toggleSound(prefs) }).toMatchObject({ muted: false, volume: 1 });
});
it('keeps a nonzero volume through mute and unmute', () => {
  const prefs = { ...DEFAULT_PREFERENCES, volume: 0.35 };
  const muted = { ...prefs, ...toggleSound(prefs) };
  expect(isSilent(muted)).toBe(true);
  expect({ ...muted, ...toggleSound(muted) }).toEqual(prefs);
});
