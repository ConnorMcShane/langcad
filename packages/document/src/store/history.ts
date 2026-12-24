// Undo and redo with immer patches. Every edit, from the UI or from the AI assistant, is a
// transaction: a recipe applied to a draft. The transaction stores forward and inverse patches,
// so undo and redo never need per-command inverse code.
//
// A whole AI tool-call batch is one transaction with origin 'ai', so one undo reverts it all.
// preview() computes a recipe without touching history. A preview remembers the document it was
// computed from (its base). Committing a preview whose base is no longer current is refused, so a
// stale proposal cannot silently overwrite a newer edit.

import { applyPatches, type Draft, enablePatches, produceWithPatches, type Patch } from 'immer';
import { EditError } from '../core/diagnostics';

enablePatches();

export type TransactionOrigin = 'user' | 'ai';

export interface Transaction {
  readonly label: string;
  readonly origin: TransactionOrigin;
  readonly forward: readonly Patch[];
  readonly inverse: readonly Patch[];
}

export interface Preview<T> {
  readonly base: T;
  readonly next: T;
  readonly transaction: Transaction;
}

export class DocumentHistory<T extends object> {
  private current: T;
  private past: Transaction[] = [];
  private future: Transaction[] = [];
  private readonly limit: number;

  constructor(initial: T, limit = 200) {
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError('history limit must be a positive integer');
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
    this.commit(pv);
    return pv.transaction;
  }

  /** Records a step that leaves the state as it is, for a change that is kept beside it. Undo and redo give it back like any other. */
  mark(label: string, origin: TransactionOrigin): Transaction {
    const t: Transaction = { label, origin, forward: [], inverse: [] };
    this.past.push(t);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
    return t;
  }

  /** Computes the result of a recipe without committing it. Null if nothing changed. */
  preview(label: string, origin: TransactionOrigin, recipe: (draft: Draft<T>) => void): Preview<T> | null {
    const [next, forward, inverse] = produceWithPatches(this.current, recipe);
    if (forward.length === 0) return null;
    return { base: this.current, next, transaction: { label, origin, forward, inverse } };
  }

  /** Applies a previewed transaction as a single step. Refuses a preview whose base is stale. */
  commit(pv: Preview<T>): void {
    if (pv.base !== this.current) throw new EditError('STALE_PREVIEW', 'the document changed after this preview was made');
    if (pv.transaction.forward.length === 0) return;
    this.current = pv.next;
    this.past.push(pv.transaction);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }

  /**
   * Replaces the current state without recording a step: undo and redo are unchanged. Only for values that the regeneration
   * derives from the document (solved sketch positions), which a later solve reproduces anyway.
   */
  replaceCurrent(next: T): void {
    this.current = next;
  }

  /**
   * Rewrites the result of the last transaction as one step: the document it stores becomes `recipe` applied to the state
   * before it, so one undo still returns to that state. Refuses (false) when the given transaction is no longer the last.
   */
  amendLast(transaction: Transaction, recipe: (draft: Draft<T>) => void): boolean {
    const last = this.past[this.past.length - 1];
    if (!last || last !== transaction) return false;
    const base = applyPatches(this.current, last.inverse as Patch[]);
    const [next, forward, inverse] = produceWithPatches(base, recipe);
    if (forward.length === 0) return false;
    this.past[this.past.length - 1] = { ...last, forward, inverse };
    this.current = next;
    return true;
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
