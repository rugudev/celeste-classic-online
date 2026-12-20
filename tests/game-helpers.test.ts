import { describe, expect, it } from 'vitest';
import { foreachLive } from '../src/game/helpers.ts';

describe('foreachLive, like PICO-8 foreach', () => {
  it('visits items added during the loop', () => {
    const list = [1, 2];
    const seen: number[] = [];
    foreachLive(list, (v) => {
      seen.push(v);
      if (v === 1) list.push(3);
    });
    expect(seen).toEqual([1, 2, 3]);
  });

  it('does not skip the next item when the current one is deleted', () => {
    const list = [1, 2, 3];
    const seen: number[] = [];
    foreachLive(list, (v) => {
      seen.push(v);
      list.splice(list.indexOf(v), 1);
    });
    expect(seen).toEqual([1, 2, 3]);
    expect(list).toEqual([]);
  });

  it('does nothing for an empty list', () => {
    let calls = 0;
    foreachLive([], () => calls++);
    expect(calls).toBe(0);
  });
});
