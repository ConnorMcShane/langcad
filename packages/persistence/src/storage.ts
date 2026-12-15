// Storage requests with typed results: persistent storage (so the browser does not evict the
// project under pressure) and the space estimate. Both take the storage manager as a parameter, so
// tests pass a fake.
import { attempt, ok, type Outcome } from './result';

export interface StorageManagerLike {
  persisted?(): Promise<boolean>;
  persist?(): Promise<boolean>;
  estimate?(): Promise<{ usage?: number; quota?: number }>;
}

/** granted: the browser will keep the data. denied: it may still evict it. unsupported: no API. */
export type PersistenceStatus = 'granted' | 'denied' | 'unsupported';

export function browserStorageManager(): StorageManagerLike | undefined {
  return (globalThis as { navigator?: { storage?: StorageManagerLike } }).navigator?.storage;
}

/**
 * Asks the browser to make this origin's storage persistent. Call it after a user action, because
 * some browsers ask the user. Returns the status; "denied" is a normal answer, not an error.
 */
export async function requestPersistentStorage(manager: StorageManagerLike | undefined = browserStorageManager()): Promise<Outcome<PersistenceStatus>> {
  if (!manager || typeof manager.persist !== 'function') return ok('unsupported');
  return attempt(async () => {
    if (typeof manager.persisted === 'function' && (await manager.persisted())) return 'granted';
    return (await manager.persist!()) ? 'granted' : 'denied';
  });
}

/** Bytes used and quota for this origin, or null where the browser does not say. */
export async function storageEstimate(manager: StorageManagerLike | undefined = browserStorageManager()): Promise<Outcome<{ usage: number; quota: number } | null>> {
  if (!manager || typeof manager.estimate !== 'function') return ok(null);
  return attempt(async () => {
    const e = await manager.estimate!();
    if (typeof e.usage !== 'number' || typeof e.quota !== 'number') return null;
    return { usage: e.usage, quota: e.quota };
  });
}
