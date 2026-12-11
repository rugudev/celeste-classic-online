import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { loadSettings, saveSettings, suggestName } from '../src/ui/settings.ts';
import { MAX_NAME_LENGTH } from '../src/net/protocol.ts';
import { CODE_LENGTH } from '../src/net/transport.ts';

/** The smallest thing that behaves like `localStorage`, plus a way to break it. */
class MemoryStorage {
  private items = new Map<string, string>();
  /** When set, every call throws - as it does in private browsing. */
  broken = false;

  getItem(key: string): string | null {
    if (this.broken) throw new Error('storage unavailable');
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.broken) throw new Error('quota exceeded');
    this.items.set(key, value);
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
  write(key: string, value: string): void {
    this.items.set(key, value);
  }
  read(key: string): string | null {
    return this.items.get(key) ?? null;
  }
}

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

  it('survives a store that throws, and still suggests a usable name', () => {
    store.broken = true;
    const settings = loadSettings();
    expect(settings.room).toBe('');
    // Must not throw: nothing here is worth stopping the game over.
    saveSettings({ ...settings, room: 'K7QF2' });
    expect(suggestName().length).toBeLessThanOrEqual(MAX_NAME_LENGTH);
  });
});
