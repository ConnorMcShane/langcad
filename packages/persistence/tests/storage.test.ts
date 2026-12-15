import { describe, expect, it } from 'vitest';
import { requestPersistentStorage, storageEstimate, type StorageManagerLike } from '../src/storage';
import { toPersistenceError, withDeadline, PersistenceError } from '../src/result';

describe('persistent storage request', () => {
  it('reports granted when the browser keeps the data, and does not ask again', async () => {
    let asked = 0;
    const manager: StorageManagerLike = {
      persisted: async () => true,
      persist: async () => {
        asked++;
        return true;
      },
    };
    expect(await requestPersistentStorage(manager)).toEqual({ ok: true, value: 'granted' });
    expect(asked).toBe(0);
  });

  it('reports denied as a normal answer, not an error', async () => {
    const manager: StorageManagerLike = { persisted: async () => false, persist: async () => false };
    expect(await requestPersistentStorage(manager)).toEqual({ ok: true, value: 'denied' });
  });

  it('reports unsupported when the API is missing', async () => {
    expect(await requestPersistentStorage({})).toEqual({ ok: true, value: 'unsupported' });
    expect(await requestPersistentStorage(undefined)).toEqual({ ok: true, value: 'unsupported' });
  });

  it('turns an exception into a typed failure', async () => {
    const manager: StorageManagerLike = {
      persisted: async () => {
        throw new Error('blocked by policy');
      },
      persist: async () => true,
    };
    const r = await requestPersistentStorage(manager);
    expect(!r.ok && r.error.code).toBe('UNKNOWN');
  });

  it('estimates usage and quota, or reports null where the browser does not say', async () => {
    expect(await storageEstimate({ estimate: async () => ({ usage: 10, quota: 100 }) })).toEqual({ ok: true, value: { usage: 10, quota: 100 } });
    expect(await storageEstimate({ estimate: async () => ({}) })).toEqual({ ok: true, value: null });
    expect(await storageEstimate({})).toEqual({ ok: true, value: null });
  });
});

describe('error mapping', () => {
  it('maps browser exception names to typed codes', () => {
    const named = (name: string) => Object.assign(new Error('msg'), { name });
    expect(toPersistenceError(named('QuotaExceededError')).code).toBe('QUOTA_EXCEEDED');
    expect(toPersistenceError(named('InvalidStateError')).code).toBe('UNAVAILABLE');
    expect(toPersistenceError(named('SecurityError')).code).toBe('UNAVAILABLE');
    expect(toPersistenceError(named('VersionError')).code).toBe('NEWER_FORMAT');
    expect(toPersistenceError(named('AbortError')).retryable).toBe(true);
    const typed = new PersistenceError('CORRUPT', 'x');
    expect(toPersistenceError(typed)).toBe(typed);
  });

  it('a deadline turns a stuck open into BLOCKED', async () => {
    await expect(withDeadline(new Promise(() => undefined), 20, 'opening')).rejects.toMatchObject({ code: 'BLOCKED', retryable: true });
    await expect(withDeadline(Promise.resolve(7), 20, 'opening')).resolves.toBe(7);
  });
});
