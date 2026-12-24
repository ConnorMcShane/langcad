// P7-04: a database made by the version 1 schema (main before imports) upgrades to version 2 without losing a record,
// and the upgrade can run again without harm. The version 1 schema below is main's constructor, copied as it was.

import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { describe, expect, it } from 'vitest';
import { IndexedDbProjectStore } from '../src/storage/indexeddb';
import { sha256HexBytes } from '../src/core/sha256';

let counter = 0;

/** Creates the version 1 database exactly as main's IndexedDbProjectStore constructor did, and fills it. */
async function makeVersionOneDatabase(name: string): Promise<void> {
  const db = await openDB(name, 1, {
    upgrade(d) {
      d.createObjectStore('projects', { keyPath: 'id' });
      d.createObjectStore('autosave', { keyPath: 'projectId' });
      const snaps = d.createObjectStore('snapshots', { keyPath: 'seq', autoIncrement: true });
      snaps.createIndex('byProject', 'projectId');
    },
  });
  await db.put('projects', { id: 'a', name: 'Alpha', updatedAt: '2026-01-01', text: '{"v":1}', savedRevision: 3, savedChecksum: 'c1' });
  await db.put('projects', { id: 'b', name: 'Beta', updatedAt: '2026-01-02', text: '{"v":2}' });
  await db.put('autosave', { projectId: 'a', revision: 4, savedAt: '2026-01-03', text: '{"auto":true}' });
  await db.add('snapshots', { projectId: 'a', label: 'before cut', savedAt: '2026-01-01', text: '{"snap":1}' });
  db.close();
}

describe('IndexedDB upgrade from version 1 to version 2', () => {
  it('keeps every project, autosave and snapshot, and adds the blob store', async () => {
    const name = `upgrade-${++counter}`;
    await makeVersionOneDatabase(name);
    const store = new IndexedDbProjectStore(name);
    expect(await store.loadProject('a')).toEqual({ id: 'a', name: 'Alpha', updatedAt: '2026-01-01', text: '{"v":1}', savedRevision: 3, savedChecksum: 'c1' });
    expect((await store.listProjects()).map((p) => p.id)).toEqual(['a', 'b']);
    expect(await store.getAutosave('a')).toEqual({ projectId: 'a', revision: 4, savedAt: '2026-01-03', text: '{"auto":true}' });
    const snaps = await store.listSnapshots('a');
    expect(snaps.map((s) => s.label)).toEqual(['before cut']);
    expect((await store.getSnapshot('a', snaps[0]!.seq))?.text).toBe('{"snap":1}');

    const bytes = new TextEncoder().encode('solid x');
    expect(await store.putBlob(sha256HexBytes(bytes), bytes)).toBe(true);
    expect(await store.listBlobs()).toEqual([{ sha256: sha256HexBytes(bytes), bytes: bytes.byteLength }]);
  });

  it('a second open of the upgraded database changes nothing', async () => {
    const name = `upgrade-${++counter}`;
    await makeVersionOneDatabase(name);
    const first = new IndexedDbProjectStore(name);
    await first.putBlob('d'.repeat(64), new Uint8Array([1, 2, 3]));
    const second = new IndexedDbProjectStore(name);
    expect((await second.listProjects()).map((p) => p.id)).toEqual(['a', 'b']);
    expect(await second.listBlobs()).toEqual([{ sha256: 'd'.repeat(64), bytes: 3 }]);
    expect(await second.getBlob('d'.repeat(64))).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('a blob stored twice is kept once, and a delete removes it', async () => {
    const name = `upgrade-${++counter}`;
    const store = new IndexedDbProjectStore(name);
    const bytes = new Uint8Array([9, 9]);
    expect(await store.putBlob('e'.repeat(64), bytes)).toBe(true);
    expect(await store.putBlob('e'.repeat(64), bytes)).toBe(false);
    expect(await store.listBlobs()).toHaveLength(1);
    await store.deleteBlob('e'.repeat(64));
    expect(await store.getBlob('e'.repeat(64))).toBeUndefined();
  });
});
