// Undo and redo with immer patches. Every edit, from the UI or from the AI assistant, is a
// transaction: a recipe applied to a draft. The transaction stores forward and inverse
// patches, so undo and redo never need per-command inverse code.
//
// The AI assistant uses the same path. A whole tool-call batch is one transaction with
// origin 'ai', so one undo reverts the whole batch. preview() runs a recipe without
// touching history, so the UI can show the proposed change and the regenerated result
// before the user commits it.

import { applyPatches, type Draft, enablePatches, produceWithPatches, type Patch } from 'immer';

enablePatches();

export type TransactionOrigin = 'user' | 'ai';

export interface Transaction {
  readonly label: string;
  readonly origin: TransactionOrigin;
  readonly forward: readonly Patch[];
  readonly inverse: readonly Patch[];
}

export interface Preview<T> {
  readonly next: T;
  readonly transaction: Transaction;
}

export class DocumentHistory<T extends object> {
  private current: T;
  private past: Transaction[] = [];
  private future: Transaction[] = [];
  private readonly limit: number;

  constructor(initial: T, limit = 200) {
    this.current = initial;
    this.limit = limit;
  }

  get doc(): T {
    return this.current;
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** Applies a recipe and records it. Returns null if nothing changed. */
  transact(label: string, origin: TransactionOrigin, recipe: (draft: Draft<T>) => void): Transaction | null {
    const pv = this.preview(label, origin, recipe);
    if (!pv) return null;
    this.current = pv.next;
    this.past.push(pv.transaction);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
    return pv.transaction;
  }

  /** Computes the result of a recipe without committing it. Null if nothing changed. */
  preview(label: string, origin: TransactionOrigin, recipe: (draft: Draft<T>) => void): Preview<T> | null {
    const [next, forward, inverse] = produceWithPatches(this.current, recipe);
    if (forward.length === 0) return null;
    return { next, transaction: { label, origin, forward, inverse } };
  }

  /** Applies a previewed transaction as a single step. */
  commit(pv: Preview<T>): void {
    if (pv.transaction.forward.length === 0) return;
    this.current = pv.next;
    this.past.push(pv.transaction);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }

  undo(): Transaction | null {
    const t = this.past.pop();
    if (!t) return null;
    this.current = applyPatches(this.current, t.inverse as Patch[]);
    this.future.push(t);
    return t;
  }

  redo(): Transaction | null {
    const t = this.future.pop();
    if (!t) return null;
    this.current = applyPatches(this.current, t.forward as Patch[]);
    this.past.push(t);
    return t;
  }

  /** Labels of the undo stack, oldest first. */
  history(): readonly string[] {
    return this.past.map((t) => `${t.origin}: ${t.label}`);
  }
}
