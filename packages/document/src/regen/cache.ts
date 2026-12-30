// Bounded result cache and kernel token ledger.
//
// Tokens are reference counted by holders. A token is released to the kernel only when no holder
// retains it and the ledger has flushed it. Holders are: the bounded cache, the committed run,
// the viewport (last valid run), and the current run. Each holder retains on acquire and releases
// on drop, so a token outlives every holder that still shows it.

import type { GeometryKernel, ShapeToken } from '../contracts/kernel';

/** A least-recently-used map with a fixed capacity. `onEvict` runs for every removed value. */
export class LruCache<K, V> {
  private readonly map = new Map<K, V>();
  private capacity: number;
  private readonly onEvict: (value: V) => void;

  constructor(capacity: number, onEvict: (value: V) => void) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError('cache capacity must be a positive integer');
    this.capacity = capacity;
    this.onEvict = onEvict;
  }

  get size(): number {
    return this.map.size;
  }

  /** Another capacity. With a smaller one, the oldest values go at once. */
  resize(capacity: number): void {
    if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError('cache capacity must be a positive integer');
    this.capacity = capacity;
    this.trim();
  }

  has(key: K): boolean {
    return this.map.has(key);
  }

  /** Returns the value and marks it most recently used. */
  get(key: K): V | undefined {
    if (!this.map.has(key)) return undefined;
    const v = this.map.get(key)!;
    this.map.delete(key);
    this.map.set(key, v);
    return v;
  }

  set(key: K, value: V): void {
    if (this.map.has(key)) {
      const old = this.map.get(key)!;
      this.map.delete(key);
      if (old !== value) this.onEvict(old);
    }
    this.map.set(key, value);
    this.trim();
  }

  private trim(): void {
    while (this.map.size > this.capacity) {
      const oldestKey = this.map.keys().next().value as K;
      const oldest = this.map.get(oldestKey)!;
      this.map.delete(oldestKey);
      this.onEvict(oldest);
    }
  }

  clear(): void {
    const values = [...this.map.values()];
    this.map.clear();
    for (const v of values) this.onEvict(v);
  }

  keys(): K[] {
    return [...this.map.keys()];
  }
}

/** Reference counts for kernel tokens. Releases are deferred to `flush`. */
export class TokenLedger {
  private readonly refs = new Map<ShapeToken, number>();
  private readonly orphans = new Set<ShapeToken>();

  retain(tokens: Iterable<ShapeToken>): void {
    for (const t of tokens) {
      this.refs.set(t, (this.refs.get(t) ?? 0) + 1);
      this.orphans.delete(t);
    }
  }

  release(tokens: Iterable<ShapeToken>): void {
    for (const t of tokens) {
      const n = (this.refs.get(t) ?? 0) - 1;
      if (n > 0) {
        this.refs.set(t, n);
      } else {
        this.refs.delete(t);
        this.orphans.add(t);
      }
    }
  }

  /** A token that no holder took, such as an intermediate result. It is freed at the next flush. */
  orphan(token: ShapeToken): void {
    if (!this.refs.has(token)) this.orphans.add(token);
  }

  isHeld(token: ShapeToken): boolean {
    return this.refs.has(token);
  }

  /** Tokens currently held by at least one holder. */
  get held(): number {
    return this.refs.size;
  }

  /** Tokens waiting for release to the kernel. */
  get pending(): number {
    return this.orphans.size;
  }

  /**
   * Releases every orphaned token that is still unheld. A failed release does not stop the rest:
   * every token is attempted once, and the failures are returned with the count freed.
   */
  async flush(kernel: GeometryKernel): Promise<{ freed: number; failed: { token: ShapeToken; error: unknown }[] }> {
    const todo = [...this.orphans].filter((t) => !this.refs.has(t));
    this.orphans.clear();
    const failed: { token: ShapeToken; error: unknown }[] = [];
    let freed = 0;
    for (const t of todo) {
      try {
        await kernel.release(t);
        freed++;
      } catch (error) {
        failed.push({ token: t, error });
      }
    }
    return { freed, failed };
  }

  /**
   * Forgets every token without releasing it. Used when the kernel session that issued the tokens
   * is gone: the tokens are stale, and must not be released into a different session.
   * `isLive` names the tokens that belong to a session still running. Those are not stale: they become
   * orphans, so the next flush releases them into their own session.
   */
  abandon(isLive?: (token: ShapeToken) => boolean): number {
    const n = this.refs.size + this.orphans.size;
    const live = isLive ? [...this.refs.keys(), ...this.orphans].filter(isLive) : [];
    this.refs.clear();
    this.orphans.clear();
    for (const t of live) this.orphans.add(t);
    return n;
  }
}
