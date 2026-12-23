import { describe, expect, it } from 'vitest';
import { History } from '../src/editor/history.ts';

describe("the editor's undo", () => {
  it('goes back and forward through the states, and stops at each end', () => {
    const history = new History<string>();
    history.push('a');
    history.push('b');
    expect(history.undo('c')).toBe('b');
    expect(history.undo('b')).toBe('a');
    expect(history.undo('a')).toBeNull();
    expect(history.redo('a')).toBe('b');
    expect(history.redo('b')).toBe('c');
    expect(history.redo('c')).toBeNull();
  });

  it('drops what could be redone once something new is done', () => {
    const history = new History<string>();
    history.push('a');
    history.undo('b');
    history.push('a');
    expect(history.redo('c')).toBeNull();
  });
});
