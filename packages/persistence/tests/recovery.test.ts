import { describe, expect, it } from 'vitest';
import { VERSIONS_PER_PROJECT } from '../src/limits';
import { createMemoryRepository, type MemoryRepositoryHandle } from '../src/testing';
import { docText, writerFor, autosaves } from './helpers';
import type { WriteToken } from '../src/token';

async function make(h: MemoryRepositoryHandle, name = 'Part'): Promise<string> {
  const created = await h.repository.create(name);
  if (!created.ok) throw new Error(`setup failed: ${created.error.message}`);
  return created.value.id;
}

async function writer(h: MemoryRepositoryHandle, id: string): Promise<WriteToken> {
  return (await writerFor(h, id)).token;
}

/** Autosaves a version whose name is `name` at effective revision `rev`. */
async function autosaveNamed(h: MemoryRepositoryHandle, token: WriteToken, rev: number, name: string): Promise<void> {
  const r = await h.repository.autosave(token, rev, docText(token.projectId, name, `2026-01-01T00:00:${String(rev).padStart(2, '0')}.000Z`));
  if (!r.ok) throw new Error(`autosave ${rev} failed: ${r.error.message}`);
}

/** Revisions of a project's versions, newest stored first. */
async function revisionsNewestFirst(h: MemoryRepositoryHandle, id: string): Promise<number[]> {
  return (await autosaves(h, id)).map((v) => v.revision).reverse();
}

/** Replaces the text of the newest stored version with one whose checksum no longer matches. */
async function corruptNewest(h: MemoryRepositoryHandle, id: string): Promise<number> {
  const newest = (await autosaves(h, id)).at(-1);
  if (!newest) throw new Error('no versions to corrupt');
  h.recovery.tamper(id, newest.seq, (t) => t.replace(/"name": "[^"]*"/, '"name": "Damaged on disk"'));
  return newest.revision;
}

describe('autosaved versions', () => {
  it('keeps only the newest few versions per project, newest first', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const t = await writer(h, id);
    for (let rev = 1; rev <= VERSIONS_PER_PROJECT + 3; rev++) await autosaveNamed(h, t, rev, `r${rev}`);
    expect(await revisionsNewestFirst(h, id)).toEqual([8, 7, 6, 5, 4]);
  });

  it('refuses an autosave whose revision is not above the stored one, and writes nothing', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const t = await writer(h, id);
    await autosaveNamed(h, t, 5, 'five');
    const stale = await h.repository.autosave(t, 4, docText(id, 'four'));
    expect(!stale.ok && stale.error.code).toBe('STALE_REVISION');
    const same = await h.repository.autosave(t, 5, docText(id, 'again'));
    expect(!same.ok && same.error.code).toBe('STALE_REVISION');
    expect((await revisionsNewestFirst(h, id))).toEqual([5]);
  });

  it('refuses an unreadable autosave before writing it, so the newest good version stays', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const t = await writer(h, id);
    await autosaveNamed(h, t, 1, 'good');
    const bad = await h.repository.autosave(t, 2, '{"half a write');
    expect(!bad.ok && bad.error.code).toBe('MALFORMED');
    expect((await revisionsNewestFirst(h, id))).toEqual([1]);
  });

  it('a failed autosave never leaves fewer readable versions than before (the failure rolls back)', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const t = await writer(h, id);
    for (const rev of [1, 2, 3, 4, 5]) await autosaveNamed(h, t, rev, `v${rev}`);
    const before = await autosaves(h, id);
    h.faulty.failWith = 'QUOTA_EXCEEDED';
    const r = await h.repository.autosave(t, 6, docText(id, 'v6'));
    expect(!r.ok && r.error.code).toBe('QUOTA_EXCEEDED');
    expect(await autosaves(h, id)).toEqual(before);
  });

  it('on quota, makes room in the same transaction as the new version: the new one is stored, older ones may go', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const t = await writer(h, id);
    for (const rev of [1, 2, 3, 4, 5]) await autosaveNamed(h, t, rev, `v${rev}`);
    h.faulty.failWith = 'QUOTA_EXCEEDED';
    h.faulty.onlyWhenReclaimFalse = true;
    const r = await h.repository.autosave(t, 6, docText(id, 'v6'));
    expect(r.ok).toBe(true);
    const kept = (await revisionsNewestFirst(h, id));
    expect(kept[0]).toBe(6);
    expect(kept.length).toBeLessThanOrEqual(2);
  });

  it('reports QUOTA_EXCEEDED when even making room fails, and the readable versions are untouched', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const t = await writer(h, id);
    await autosaveNamed(h, t, 1, 'one');
    await autosaveNamed(h, t, 2, 'two');
    h.faulty.failWith = 'QUOTA_EXCEEDED';
    const r = await h.repository.autosave(t, 3, docText(id, 'three'));
    expect(!r.ok && r.error.code).toBe('QUOTA_EXCEEDED');
    expect((await revisionsNewestFirst(h, id))).toEqual([2, 1]);
  });
});

describe('opening a project with recovery', () => {
  it('offers the newest autosave when it differs from the saved file and is newer', async () => {
    const h = createMemoryRepository();
    const id = await make(h, 'Saved name');
    const t = await writer(h, id);
    const saved = docText(id, 'Saved name');
    await h.repository.save(t, saved, 2);
    await autosaveNamed(h, t, 3, 'Unsaved edit');
    const opened = await h.repository.open(id);
    if (!opened.ok) throw new Error('open failed');
    expect(opened.value.recovery?.revision).toBe(3);
    expect(opened.value.recovery?.project.document.name).toBe('Unsaved edit');
    expect(opened.value.notes.join(' ')).toContain('unsaved copy');
    expect(opened.value.saved.status === 'ok' && opened.value.saved.text).toBe(saved);
  });

  it('offers nothing when the newest autosave matches the saved file', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const t = await writer(h, id);
    await autosaveNamed(h, t, 1, 'Same');
    await h.repository.save(t, docText(id, 'Same'), 1);
    const opened = await h.repository.open(id);
    if (!opened.ok) throw new Error('open failed');
    expect(opened.value.recovery).toBeNull();
  });

  it('does not offer an autosave older than the last explicit save', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const t = await writer(h, id);
    await autosaveNamed(h, t, 1, 'Older autosave');
    await h.repository.save(t, docText(id, 'Explicit save'), 5);
    const opened = await h.repository.open(id);
    if (!opened.ok) throw new Error('open failed');
    expect(opened.value.recovery).toBeNull();
  });

  it('when the newest autosave is corrupt, offers the previous readable one and says what happened', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const t = await writer(h, id);
    await h.repository.save(t, docText(id, 'Saved'), 1);
    await autosaveNamed(h, t, 2, 'Readable previous');
    await autosaveNamed(h, t, 3, 'Newest, will be damaged');
    const bad = await corruptNewest(h, id);

    const opened = await h.repository.open(id);
    if (!opened.ok) throw new Error('open failed');
    expect(opened.value.recovery?.revision).toBe(2);
    expect(opened.value.recovery?.project.document.name).toBe('Readable previous');
    expect(opened.value.unreadableVersions.map((v) => v.revision)).toEqual([bad]);
    expect(opened.value.notes.join(' ')).toContain(`Autosave revision ${bad}`);
    expect(opened.value.notes.join(' ')).toContain('CHECKSUM_MISMATCH');
    expect(opened.value.copies.map((c) => c.revision)).toEqual([2]);

    const copies = await h.repository.damagedCopies(id);
    if (!copies.ok) throw new Error('expected copies');
    expect(copies.value.map((c) => [c.origin, c.revision])).toEqual([['version', bad]]);
  });

  it('keeps the damaged copy through later autosaves, and never deletes it', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const t = await writer(h, id);
    await autosaveNamed(h, t, 1, 'first');
    await autosaveNamed(h, t, 2, 'second');
    await corruptNewest(h, id);
    await h.repository.open(id);
    await autosaveNamed(h, t, 3, 'third');
    await autosaveNamed(h, t, 4, 'fourth');
    const copies = await h.repository.damagedCopies(id);
    expect(copies.ok && copies.value.map((c) => c.revision)).toEqual([2]);
    // The damaged version is still stored, so each open reports it. The damaged copy itself is kept once.
    const again = await h.repository.open(id);
    expect(again.ok && again.value.unreadableVersions.length).toBe(1);
    const damaged = await h.repository.damagedCopies(id);
    expect(damaged.ok && damaged.value.length).toBe(1);
  });

  it('when the saved file is unreadable, still offers the newest readable autosave', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const t = await writer(h, id);
    await autosaveNamed(h, t, 1, 'Rescue me');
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
    expect(opened.value.notes).toContain('No readable unsaved copy exists for this project.');
  });

  it('an explicit save counts as this session\'s newest work, so a later save at a lower revision is refused', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const t = await writer(h, id);
    expect((await h.repository.save(t, docText(id, 'b'), 9)).ok).toBe(true);
    const older = await h.repository.save(t, docText(id, 'c'), 8);
    expect(!older.ok && older.error.code).toBe('STALE_REVISION');
    expect((await h.repository.save(t, docText(id, 'd'), 9)).ok).toBe(true);
  });
});
