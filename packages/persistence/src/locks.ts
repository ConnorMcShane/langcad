// Single-writer lock per project, so the second tab on a project is read-only. Built on Web Locks.
// A lock held by a tab that closes or crashes is released by the browser, so nothing is left stale.
//
// The interface is here so the session logic is tested with an in-memory lock. A missing Web Locks
// API is reported as UNAVAILABLE, and the session then opens read-only rather than guessing.

import { PersistenceError } from './result';

export interface WriterLease {
  release(): void;
}

export interface WriterLocks {
  /** Resolves with a lease, or null when another tab holds the lock. Rejects with UNAVAILABLE if locks do not exist. */
  acquire(key: string): Promise<WriterLease | null>;
}

interface LockManagerLike {
  request(name: string, options: { ifAvailable: true }, callback: (lock: unknown) => Promise<void> | void): Promise<unknown>;
}

export class WebWriterLocks implements WriterLocks {
  constructor(private readonly manager: LockManagerLike) {}

  acquire(key: string): Promise<WriterLease | null> {
    return new Promise<WriterLease | null>((resolve, reject) => {
      this.manager
        .request(key, { ifAvailable: true }, (lock) => {
          if (lock === null || lock === undefined) {
            resolve(null);
            return undefined;
          }
          // Returning a pending promise keeps the lock until release() resolves it.
          return new Promise<void>((release) => {
            resolve({ release });
          });
        })
        .catch((err: unknown) => reject(new PersistenceError('UNAVAILABLE', `web locks failed: ${String(err)}`)));
    });
  }
}

/** Web Locks from the browser, or null when the API is missing. */
export function browserWriterLocks(): WriterLocks | null {
  const manager = (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator?.locks;
  return manager ? new WebWriterLocks(manager) : null;
}
