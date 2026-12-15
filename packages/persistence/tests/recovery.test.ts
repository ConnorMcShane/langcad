import { describe, expect, it } from 'vitest';
import { VERSIONS_PER_PROJECT } from '../src/limits';
import { createMemoryRepository, type MemoryRepositoryHandle } from '../src/testing';
import { docText } from './helpers';

async function make(h: MemoryRepositoryHandle, name = 'Part'): Promise<string> {
  const created = await h.repository.create(name);
  if (!created.ok) throw new Error(`setup failed: ${created.error.message}`);
  return created.value.id;
}

/** Autosaves a version whose name is `name` at effective revision `rev`. */
async function autosaveNamed(h: MemoryRepositoryHandle, id: string, rev: number, name: string): Promise<void> {
  const r = await h.repository.autosave(id, rev, docText(id, name, `2026-01-01T00:00:${String(rev).padStart(2, '0')}.000Z`));
  if (!r.ok) throw new Error(`autosave ${rev} failed: ${r.error.message}`);
}

/** Replaces the text of the newest stored version with one whose checksum no longer matches. */
async function corruptNewest(h: MemoryRepositoryHandle, id: string): Promise<number> {
  const newest = (await h.recovery.versionsNewestFirst(id))[0];
  if (!newest) throw new Error('no versions to corrupt');
  const tampered = newest.text.replace(/"name": "[^"]*"/, '"name": "Damaged on disk"');
  const list = (h.recovery as unknown as { versions: { projectId: string; revision: number; text: string }[] }).versions;
  const hit = list.find((v) => v.projectId === id && v.revision === newest.revision);
  if (!hit) throw new Error('version not found');
  hit.text = tampered;
  return newest.revision;
}

describe('autosaved versions', () => {
  it('keeps only the newest few versions per project, newest first', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    for (let rev = 1; rev <= VERSIONS_PER_PROJECT + 3; rev++) await autosaveNamed(h, id, rev, `r${rev}`);
    const versions = await h.recovery.versionsNewestFirst(id);
    expect(versions.map((v) => v.revision)).toEqual([8, 7, 6, 5, 4]);
  });

  it('refuses an autosave whose revision is not above the stored one, and writes nothing', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    await autosaveNamed(h, id, 5, 'five');
    const stale = await h.repository.autosave(id, 4, docText(id, 'four'));
    expect(!stale.ok && stale.error.code).toBe('STALE_REVISION');
    const same = await h.repository.autosave(id, 5, docText(id, 'again'));
    expect(!same.ok && same.error.code).toBe('STALE_REVISION');
    expect((await h.recovery.versionsNewestFirst(id)).map((v) => v.revision)).toEqual([5]);
  });

  it('refuses an unreadable autosave before writing it, so the newest good version stays', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    await autosaveNamed(h, id, 1, 'good');
    const bad = await h.repository.autosave(id, 2, '{"half a write');
    expect(!bad.ok && bad.error.code).toBe('MALFORMED');
    expect((await h.recovery.versionsNewestFirst(id)).map((v) => v.revision)).toEqual([1]);
  });

  it('on quota, prunes to the newest version and retries once', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    await autosaveNamed(h, id, 1, 'one');
    await autosaveNamed(h, id, 2, 'two');
    h.faulty.failWith = 'QUOTA_EXCEEDED';
    h.faulty.failNext = 1;
    await autosaveNamed(h, id, 3, 'three');
    expect((await h.recovery.versionsNewestFirst(id)).map((v) => v.revision)).toEqual([3, 2]);
  });

  it('reports QUOTA_EXCEEDED when the retry after pruning also fails', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    await autosaveNamed(h, id, 1, 'one');
    h.faulty.failWith = 'QUOTA_EXCEEDED';
    const r = await h.repository.autosave(id, 2, docText(id, 'two'));
    expect(!r.ok && r.error.code).toBe('QUOTA_EXCEEDED');
    expect((await h.recovery.versionsNewestFirst(id)).map((v) => v.revision)).toEqual([1]);
  });
});

describe('opening a project with recovery', () => {
  it('offers the newest autosave when it differs from the saved file and is newer', async () => {
    const h = createMemoryRepository();
    const id = await make(h, 'Saved name');
    const saved = docText(id, 'Saved name');
    await h.repository.save(id, saved, { revision: 2 });
    await autosaveNamed(h, id, 3, 'Unsaved edit');
    const opened = await h.repository.open(id);
    if (!opened.ok) throw new Error('open failed');
    expect(opened.value.recovery?.revision).toBe(3);
    expect(opened.value.recovery?.project.document.name).toBe('Unsaved edit');
    expect(opened.value.notes.join(' ')).toContain('Recovery available');
    expect(opened.value.saved.status === 'ok' && opened.value.saved.text).toBe(saved);
  });

  it('offers nothing when the newest autosave matches the saved file', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const text = docText(id, 'Same');
    await autosaveNamed(h, id, 1, 'Same');
    await h.repository.save(id, text, { revision: 1 });
    const opened = await h.repository.open(id);
    if (!opened.ok) throw new Error('open failed');
    expect(opened.value.recovery).toBeNull();
  });

  it('does not offer an autosave older than the last explicit save', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    await autosaveNamed(h, id, 1, 'Older autosave');
    await h.repository.save(id, docText(id, 'Explicit save'), { revision: 5 });
    const opened = await h.repository.open(id);
    if (!opened.ok) throw new Error('open failed');
    expect(opened.value.recovery).toBeNull();
  });

  it('when the newest autosave is corrupt, offers the previous readable one and says what happened', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    await h.repository.save(id, docText(id, 'Saved'), { revision: 1 });
    await autosaveNamed(h, id, 2, 'Readable previous');
    await autosaveNamed(h, id, 3, 'Newest, will be damaged');
    const bad = await corruptNewest(h, id);

    const opened = await h.repository.open(id);
    if (!opened.ok) throw new Error('open failed');
    expect(opened.value.recovery?.revision).toBe(2);
    expect(opened.value.recovery?.project.document.name).toBe('Readable previous');
    expect(opened.value.unreadableVersions.map((v) => v.revision)).toEqual([bad]);
    expect(opened.value.notes[0]).toContain(`Autosave revision ${bad}`);
    expect(opened.value.notes[0]).toContain('CHECKSUM_MISMATCH');
    expect(opened.value.notes.join(' ')).toContain('Offering the previous autosave, revision 2');

    const copies = await h.repository.damagedCopies(id);
    if (!copies.ok) throw new Error('expected copies');
    expect(copies.value.map((c) => [c.origin, c.revision])).toEqual([['version', bad]]);
  });

  it('keeps the damaged copy through later autosaves, and never deletes it', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    await autosaveNamed(h, id, 1, 'first');
    await autosaveNamed(h, id, 2, 'second');
    await corruptNewest(h, id);
    await h.repository.open(id);
    await autosaveNamed(h, id, 3, 'third');
    await autosaveNamed(h, id, 4, 'fourth');
    const copies = await h.repository.damagedCopies(id);
    expect(copies.ok && copies.value.map((c) => c.revision)).toEqual([2]);
    const again = await h.repository.open(id);
    expect(again.ok && again.value.unreadableVersions.length).toBe(0);
    expect(copies.ok && copies.value.length).toBe(1);
  });

  it('when the saved file is unreadable, still offers the newest readable autosave', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    await autosaveNamed(h, id, 1, 'Rescue me');
    const corrupt = docText(id, 'Broken').replace('"Broken"', '"Edited"');
    await h.projects.saveProject({ id, name: 'Part', updatedAt: 'x', text: corrupt });

    const opened = await h.repository.open(id);
    if (!opened.ok) throw new Error('open failed');
    expect(opened.value.saved.status).toBe('unreadable');
    expect(opened.value.recovery?.project.document.name).toBe('Rescue me');
    expect(opened.value.notes.join(' ')).toContain('could not be read');
    expect((await h.projects.loadProject(id))?.text).toBe(corrupt);
  });

  it('says so when nothing readable exists at all', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    await h.projects.saveProject({ id, name: 'Part', updatedAt: 'x', text: '{"nope":' });
    const opened = await h.repository.open(id);
    if (!opened.ok) throw new Error('open failed');
    expect(opened.value.recovery).toBeNull();
    expect(opened.value.notes).toContain('No autosave exists for this project.');
  });

  it('counts an explicit save toward the highest revision, so later autosaves stay above it', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    await autosaveNamed(h, id, 2, 'a');
    await h.repository.save(id, docText(id, 'b'), { revision: 9 });
    const highest = await h.repository.highestRevision(id);
    expect(highest.ok && highest.value).toBe(9);
  });
});
