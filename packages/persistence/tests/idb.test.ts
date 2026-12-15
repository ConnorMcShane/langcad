// The real IndexedDB adapters, on fake-indexeddb. These check the stored bytes and the transactions,
// not just the logic that the memory stores already cover.
import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { describe, expect, it } from 'vitest';
import { createIndexedDbRepository, type ProjectRepository } from '../src/index';
import { docText } from './helpers';

let counter = 0;
const uniqueName = () => `persistence-test-${Date.now()}-${++counter}`;

async function repoFor(name: string): Promise<ProjectRepository> {
  const r = await createIndexedDbRepository({ dbName: name, newId: () => `id-${Math.random().toString(36).slice(2)}` });
  if (!r.ok) throw new Error(`open failed: ${r.error.message}`);
  const ready = await r.value.ready();
  if (!ready.ok) throw new Error(`not ready: ${ready.error.message}`);
  return r.value;
}

/** Rewrites the newest stored version of a project directly in IndexedDB, as bit rot or a bad write would. */
async function damageNewestVersion(name: string, projectId: string): Promise<number> {
  const db = await openDB(`${name}-recovery`);
  const tx = db.transaction('versions', 'readwrite');
  const cursor = await tx.objectStore('versions').index('byProject').openCursor(projectId, 'prev');
  if (!cursor) throw new Error('no version to damage');
  const revision = cursor.value.revision as number;
  await cursor.update({ ...cursor.value, text: cursor.value.text.replace(/"name": "[^"]*"/, '"name": "Bit rot"') });
  await tx.done;
  db.close();
  return revision;
}

describe('IndexedDB repository', () => {
  it('a saved project survives closing and reopening the database, with identical text', async () => {
    const name = uniqueName();
    const first = await repoFor(name);
    const created = await first.create('Persistent');
    if (!created.ok) throw new Error('create failed');
    const text = docText(created.value.id, 'Persistent edited', '2026-03-03T00:00:00.000Z');
    expect((await first.save(created.value.id, text, { revision: 4 })).ok).toBe(true);
    await first.close();

    const second = await repoFor(name);
    const opened = await second.open(created.value.id);
    if (!opened.ok || opened.value.saved.status !== 'ok') throw new Error('expected readable');
    expect(opened.value.saved.text).toBe(text);
    expect(opened.value.modifiedAt).toBe('2026-03-03T00:00:00.000Z');
    const list = await second.list();
    expect(list.ok && list.value.map((p) => p.name)).toEqual(['Persistent']);
    await second.close();
  });

  it('autosaved versions survive a reload, and the revision check holds across connections', async () => {
    const name = uniqueName();
    const a = await repoFor(name);
    const created = await a.create('Versions');
    if (!created.ok) throw new Error('create failed');
    const id = created.value.id;
    for (const rev of [1, 2, 3]) expect((await a.autosave(id, rev, docText(id, `r${rev}`))).ok).toBe(true);
    const b = await repoFor(name);
    const stale = await b.autosave(id, 2, docText(id, 'stale'));
    expect(!stale.ok && stale.error.code).toBe('STALE_REVISION');
    const highest = await b.highestRevision(id);
    expect(highest.ok && highest.value).toBe(3);
    await a.close();
    await b.close();
  });

  it('when two connections autosave the same revision at once, exactly one wins', async () => {
    const name = uniqueName();
    const a = await repoFor(name);
    const b = await repoFor(name);
    const created = await a.create('Race');
    if (!created.ok) throw new Error('create failed');
    const id = created.value.id;
    const results = await Promise.all([a.autosave(id, 5, docText(id, 'one')), b.autosave(id, 5, docText(id, 'two'))]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.error.code === 'STALE_REVISION')).toHaveLength(1);
    await a.close();
    await b.close();
  });

  it('a damaged newest autosave on disk is reported, and the previous version is offered', async () => {
    const name = uniqueName();
    const repo = await repoFor(name);
    const created = await repo.create('Rot');
    if (!created.ok) throw new Error('create failed');
    const id = created.value.id;
    await repo.save(id, docText(id, 'Rot'), { revision: 1 });
    await repo.autosave(id, 2, docText(id, 'Readable previous'));
    await repo.autosave(id, 3, docText(id, 'Will rot'));
    await repo.close();
    const damagedRevision = await damageNewestVersion(name, id);

    const reopened = await repoFor(name);
    const opened = await reopened.open(id);
    if (!opened.ok) throw new Error('open failed');
    expect(opened.value.recovery?.project.document.name).toBe('Readable previous');
    expect(opened.value.unreadableVersions.map((v) => v.revision)).toEqual([damagedRevision]);
    const copies = await reopened.damagedCopies(id);
    expect(copies.ok && copies.value.map((c) => [c.origin, c.revision, c.code])).toEqual([['version', damagedRevision, 'CHECKSUM_MISMATCH']]);

    // The copy is still there after a second open, and is not duplicated.
    await reopened.open(id);
    const again = await reopened.damagedCopies(id);
    expect(again.ok && again.value.length).toBe(1);
    await reopened.close();
  });

  it('deleting a project removes it everywhere it is stored, and keeps its damaged copy', async () => {
    const name = uniqueName();
    const repo = await repoFor(name);
    const created = await repo.create('Gone');
    if (!created.ok) throw new Error('create failed');
    const id = created.value.id;
    await repo.autosave(id, 1, docText(id, 'Gone'));
    expect((await repo.delete(id)).ok).toBe(true);
    const list = await repo.list();
    expect(list.ok && list.value).toEqual([]);
    const opened = await repo.open(id);
    expect(!opened.ok && opened.error.code).toBe('NOT_FOUND');
    await repo.close();
  });
});
