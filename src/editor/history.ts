/** Undo and redo. Our own code (MIT). */

const LIMIT = 200;

export class History<T> {
  private readonly past: T[] = [];
  private readonly future: T[] = [];

  /** Keeps `before`, the state an edit is about to change: pass a copy. */
  push(before: T): void {
    this.past.push(before);
    if (this.past.length > LIMIT) this.past.shift();
    this.future.length = 0;
  }

  /** The state before `now`, which redo then returns to. Null if there is none. */
  undo(now: T): T | null {
    return History.step(this.past, this.future, now);
  }

  redo(now: T): T | null {
    return History.step(this.future, this.past, now);
  }

  clear(): void {
    this.past.length = 0;
    this.future.length = 0;
  }

  private static step<T>(from: T[], to: T[], now: T): T | null {
    const state = from.pop();
    if (state === undefined) return null;
    to.push(now);
    return state;
  }
}
