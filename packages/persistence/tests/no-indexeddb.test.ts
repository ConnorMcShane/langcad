// Runs without fake-indexeddb, so the global indexedDB is absent, as in a browser that refuses storage.
import { describe, expect, it } from 'vitest';
import { createIndexedDbRepository } from '../src/index';

describe('browser without IndexedDB', () => {
  it('reports UNAVAILABLE as a typed result, without throwing', async () => {
    expect(typeof indexedDB).toBe('undefined');
    const r = await createIndexedDbRepository({ dbName: 'never-created' });
    expect(!r.ok && r.error.code).toBe('UNAVAILABLE');
  });
});
