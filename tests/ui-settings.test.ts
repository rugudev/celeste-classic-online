import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GHOST_COLOURS } from '../src/ghosts/render.ts';
import { loadSettings, saveSettings, suggestName } from '../src/ui/settings.ts';
import { MAX_NAME_LENGTH } from '../src/net/protocol.ts';
import { CODE_LENGTH } from '../src/net/transport.ts';
import { MemoryStorage } from './helpers/storage.ts';

const KEY = 'celeste-online.settings';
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
