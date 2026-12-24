import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readStored, writeStored } from '../src/ui/storage.ts';
import { MemoryStorage } from './helpers/storage.ts';

let store: MemoryStorage;

beforeEach(() => {
  store = new MemoryStorage();
  (globalThis as { localStorage?: unknown }).localStorage = store;
});

afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe('storage', () => {
  it('says whether a value was written, and never throws', () => {
    expect(writeStored('k', { a: 1 })).toBe(true);
    expect(readStored('k')).toEqual({ a: 1 });
    store.broken = true;
    expect(writeStored('k', { a: 2 })).toBe(false);
    expect(readStored('k')).toBeNull();
    store.broken = false;
    expect(readStored('k')).toEqual({ a: 1 });
  });
});
