import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { IndexedDbProjectStore } from '../src/storage/indexeddb';

let counter = 0;
let store: IndexedDbProjectStore;

beforeEach(() => {
  // A fresh database for each test, so state never leaks between tests.
  store = new IndexedDbProjectStore(`test-db-${++counter}`);
});

describe('IndexedDB project store', () => {
  it('saves, loads, lists and deletes projects', async () => {
    await store.saveProject({ id: 'a', name: 'Alpha', updatedAt: '2026-01-01', text: '{"x":1}' });
    await store.saveProject({ id: 'b', name: 'Beta', updatedAt: '2026-01-02', text: '{}' });
    expect(await store.loadProject('a')).toEqual({ id: 'a', name: 'Alpha', updatedAt: '2026-01-01', text: '{"x":1}' });
    expect((await store.listProjects()).map((p) => p.id)).toEqual(['a', 'b']);
    await store.deleteProject('a');
    expect(await store.loadProject('a')).toBeUndefined();
  });

  it('duplicates a project under a free id, and refuses a taken one', async () => {
    await store.saveProject({ id: 'a', name: 'Alpha', updatedAt: 'x', text: 'body' });
    await store.saveProject({ id: 'b', name: 'Beta', updatedAt: 'x', text: 'other' });
    expect(await store.duplicateProject('a', 'b', 'Copy', 'y')).toBe(false);
    expect(await store.duplicateProject('a', 'c', 'Copy', 'y')).toBe(true);
    expect(await store.loadProject('c')).toEqual({ id: 'c', name: 'Copy', updatedAt: 'y', text: 'body' });
  });

  it('autosave never replaces a newer revision with an older one', async () => {
    expect(await store.putAutosave({ projectId: 'p', revision: 5, savedAt: 'b', text: 'new' })).toBe(true);
    expect(await store.putAutosave({ projectId: 'p', revision: 4, savedAt: 'a', text: 'old' })).toBe(false);
    expect((await store.getAutosave('p'))!.text).toBe('new');
    expect(await store.putAutosave({ projectId: 'p', revision: 6, savedAt: 'c', text: 'newer' })).toBe(true);
    expect((await store.getAutosave('p'))!.revision).toBe(6);
    await store.clearAutosave('p');
    expect(await store.getAutosave('p')).toBeUndefined();
  });

  it('concurrent autosaves keep the highest revision', async () => {
    await Promise.all([1, 3, 2, 5, 4].map((r) => store.putAutosave({ projectId: 'p', revision: r, savedAt: 'now', text: `r${r}` })));
    expect((await store.getAutosave('p'))!.revision).toBe(5);
  });

  it('snapshots get distinct keys, list in order, and are read back by key', async () => {
    const first = await store.addSnapshot('p', 'before tweak', 't1', 'one');
    const second = await store.addSnapshot('p', 'after tweak', 't2', 'two');
    expect(second.seq).toBeGreaterThan(first.seq);
    expect((await store.listSnapshots('p')).map((s) => s.label)).toEqual(['before tweak', 'after tweak']);
    expect(await store.getSnapshot('p', second.seq)).toMatchObject({ text: 'two', label: 'after tweak' });
    expect(await store.getSnapshot('other', second.seq)).toBeUndefined();
  });

  it('deleting a project removes its autosave and snapshots, and leaves other projects alone', async () => {
    await store.saveProject({ id: 'p', name: 'P', updatedAt: 'x', text: 'x' });
    await store.putAutosave({ projectId: 'p', revision: 1, savedAt: 'x', text: 'x' });
    await store.addSnapshot('p', 'v1', 'x', 'x');
    await store.addSnapshot('q', 'keep', 'x', 'x');
    await store.deleteProject('p');
    expect(await store.getAutosave('p')).toBeUndefined();
    expect(await store.listSnapshots('p')).toEqual([]);
    expect((await store.listSnapshots('q')).map((s) => s.label)).toEqual(['keep']);
  });
});
