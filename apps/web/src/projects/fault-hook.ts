// Storage fault injection for the end-to-end tests. A pass-through wrapper around the recovery store: with no fault set,
// every call reaches the real store. Tests set a fault code (for example QUOTA_EXCEEDED) through the debug hook, to
// see how the app reports a full or failing browser storage. Not used by the user's workflow.
import { PersistenceError, type RecoveryStore, type StorageErrorCode } from '@cad/persistence';

/** Recovery writes that a fault can make fail. Reads always pass through. */
const WRITES = new Set<string>(['addVersion', 'prune', 'deleteVersion', 'deleteVersions', 'deleteSessionVersions', 'addDamaged']);

export const storageFaults: { code: StorageErrorCode | null } = { code: null };

export function wrapRecoveryForFaults(store: RecoveryStore): RecoveryStore {
  return new Proxy(store, {
    get(target, prop) {
      const value: unknown = Reflect.get(target, prop, target);
      if (typeof value !== 'function') return value;
      if (WRITES.has(String(prop))) {
        return (...args: unknown[]) => {
          const code = storageFaults.code;
          if (code !== null) throw new PersistenceError(code, `storage fault set for a test: ${code}`);
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      }
      return (value as (...a: unknown[]) => unknown).bind(target);
    },
  });
}
