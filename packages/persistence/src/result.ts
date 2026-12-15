// Typed results. Every public persistence operation returns an Outcome instead of throwing, so the
// UI and the autosave controller get a reason they can show and a flag that says whether a retry
// can help. Raw browser exceptions are mapped once, here, in toPersistenceError.

export type StorageErrorCode =
  /** IndexedDB or Web Locks is missing or refused (private mode, storage disabled). */
  | 'UNAVAILABLE'
  /** An upgrade or open is waiting for another tab to close its connection. */
  | 'BLOCKED'
  /** The browser refused a write for lack of space. */
  | 'QUOTA_EXCEEDED'
  | 'NOT_FOUND'
  | 'INVALID_NAME'
  /** Bigger than the size limit. */
  | 'TOO_LARGE'
  /** Not JSON, not a project, or a document that fails structural checks. */
  | 'MALFORMED'
  /** Written by a newer build (newer envelope or schema). Never downgraded or overwritten. */
  | 'NEWER_FORMAT'
  /** The envelope checksum does not match the document. */
  | 'CHECKSUM_MISMATCH'
  /** A stored record exists but cannot be read. */
  | 'CORRUPT'
  /** Another tab holds the writer lock, or coordination is unavailable. */
  | 'READ_ONLY'
  /** A write would replace a newer recovery revision with an older one. */
  | 'STALE_REVISION'
  /**
   * Saving over a file with different content needs its previous version kept as history, and there is no room
   * or the recovery database is unavailable. Nothing was written. Save again with replaceWithoutHistory to save anyway.
   */
  | 'HISTORY_UNAVAILABLE'
  | 'UNKNOWN';

export class PersistenceError extends Error {
  readonly code: StorageErrorCode;
  /** True when trying again later may succeed without the user doing anything. */
  readonly retryable: boolean;

  constructor(code: StorageErrorCode, message: string, retryable = false) {
    super(message);
    this.name = 'PersistenceError';
    this.code = code;
    this.retryable = retryable;
  }
}

export type Outcome<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: PersistenceError };

export function ok<T>(value: T): Outcome<T> {
  return { ok: true, value };
}

export function failure<T = never>(code: StorageErrorCode, message: string, retryable = false): Outcome<T> {
  return { ok: false, error: new PersistenceError(code, message, retryable) };
}

/** Maps a thrown browser or library error to a typed error. Unknown errors are retryable. */
export function toPersistenceError(err: unknown): PersistenceError {
  if (err instanceof PersistenceError) return err;
  const name = typeof err === 'object' && err !== null && 'name' in err ? String((err as { name: unknown }).name) : '';
  const message = err instanceof Error ? err.message : String(err);
  switch (name) {
    case 'QuotaExceededError':
      return new PersistenceError('QUOTA_EXCEEDED', `the browser has no room left to save: ${message}`);
    case 'InvalidStateError':
    case 'SecurityError':
      return new PersistenceError('UNAVAILABLE', `browser storage is unavailable (private mode or disabled): ${message}`);
    case 'VersionError':
      return new PersistenceError('NEWER_FORMAT', `the stored database is from a newer build: ${message}`);
    default:
      return new PersistenceError('UNKNOWN', message || 'unknown storage error', true);
  }
}

/** Runs an operation and turns any exception into a typed failure. */
export async function attempt<T>(operation: () => Promise<T>): Promise<Outcome<T>> {
  try {
    return ok(await operation());
  } catch (err) {
    return { ok: false, error: toPersistenceError(err) };
  }
}

/** Rejects with BLOCKED if the promise has not settled within `ms`. */
export function withDeadline<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new PersistenceError('BLOCKED', `${what} did not finish in ${ms} ms; another tab may hold the database`, true)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}
