// Storage fault injection for the end-to-end tests. A pass-through wrapper around the recovery store: with no fault set,
// every call reaches the real store. Tests set a fault code (for example QUOTA_EXCEEDED) through the debug hook, to
// see how the app reports a full or failing browser storage. Not used by the user's workflow.
import { PersistenceError, type RecoveryStore, type StorageErrorCode } from '@cad/persistence';

/** Recovery writes that a fault can make fail. Reads always pass through. */
const WRITES = new Set<string>(['addVersion', 'prune', 'deleteVersion', 'deleteVersions', 'deleteSessionVersions', 'addDamaged']);

/**
 * The fault to inject. `remaining` counts the writes that fail; null means every write fails until the fault is cleared.
 * Only development builds use this (see runtime.ts).
 */
export const storageFaults: { code: StorageErrorCode | null; remaining: number | null } = { code: null, remaining: null };

export function wrapRecoveryForFaults(store: RecoveryStore): RecoveryStore {
  return new Proxy(store, {
    get(target, prop) {
      const value: unknown = Reflect.get(target, prop, target);
      if (typeof value !== 'function') return value;
      if (WRITES.has(String(prop))) {
        return (...args: unknown[]) => {
          const code = storageFaults.code;
          if (code !== null) {
            if (storageFaults.remaining !== null) {
              storageFaults.remaining--;
              if (storageFaults.remaining <= 0) storageFaults.code = null;
            }
            throw new PersistenceError(code, `storage fault set for a test: ${code}`);
          }
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      }
      return (value as (...a: unknown[]) => unknown).bind(target);
    },
  });
}

/**
 * A test seam for slow opening: milliseconds the project database waits before it opens. An end-to-end test sets
 * `globalThis.__e2eOpenDelayMs` in an init script. Only development builds read it (see runtime.ts).
 */
export function openDelayMs(): number {
  const value = Number((globalThis as { __e2eOpenDelayMs?: unknown }).__e2eOpenDelayMs);
  return Number.isFinite(value) && value > 0 ? value : 0;
}
