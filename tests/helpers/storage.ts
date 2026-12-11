/** The smallest thing that behaves like `localStorage`, plus a way to break it. */
export class MemoryStorage {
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
    if (this.broken) throw new Error('storage unavailable');
    this.items.delete(key);
  }

  write(key: string, value: string): void {
    this.items.set(key, value);
  }
}
