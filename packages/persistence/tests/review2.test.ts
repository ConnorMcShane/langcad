// Second review round: a failed close must not lose edits (B1); a journal that cannot be recovered
// must not stop the writer from opening (B2); plus the smaller items: journal results, ready() cleanup,
// reclaim reporting and timing bounds.
import { describe, expect, it } from 'vitest';
import { AutosaveController, DEFAULT_AUTOSAVE } from '../src/autosave';
import { StorageJournal, type JournalEntry } from '../src/journal';
import { ProjectSession } from '../src/session';
import { createMemoryRepository, FakeClock, MemoryWriterLocks, type MemoryRepositoryHandle } from '../src/testing';
import { writerLockKey } from '../src/session';
import { ProjectSource, settle, docText } from './helpers';
import { readProjectText } from '../src/validate';
import { VERSIONS_PER_PROJECT } from '../src/limits';

async function make(h: MemoryRepositoryHandle, name = 'Part'): Promise<string> {
  const created = await h.repository.create(name);
  if (!created.ok) throw new Error(`setup failed: ${created.error.message}`);
  return created.value.id;
}

async function openWriter(h: MemoryRepositoryHandle, id: string, locks = new MemoryWriterLocks()): Promise<ProjectSession> {
  const s = await ProjectSession.open({ repository: h.repository, projectId: id, locks, clock: new FakeClock() });
  if (!s.ok) throw new Error(`open failed: ${s.error.message}`);
  return s.value;
}

function journalEntry(id: string, revision: number, name: string): JournalEntry {
  const text = docText(id, name);
  const checksum = readProjectText(text).ok ? (readProjectText(text) as { ok: true; value: { checksum: string } }).value.checksum : 'bad';
  return { projectId: id, revision, checksum, savedAt: '2026-01-01T00:00:00.000Z', text };
}

describe('B1: a failed close keeps the edits protected', () => {
  it('a failed flush then close writes the journal first, so the edit is recovered on reopen', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const session = await openWriter(h, id);
    const src = new ProjectSource(id);
    const attached = await session.attach(src, {});
    if (!attached.ok) throw new Error('attach failed');
    h.faulty.failWith = 'UNKNOWN';
    src.change('EDIT');
    const closed = await session.close();
    expect(closed.ok).toBe(true);
    h.faulty.failWith = null;

    const reopened = await openWriter(h, id);
    expect(reopened.opened.recovery?.project.document.name).toBe('EDIT');
    await reopened.close();
  });

  it('when the journal also fails, close returns the failure, stays open, keeps the token, and says the edits are unprotected', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const locks = new MemoryWriterLocks();
    const session = await openWriter(h, id, locks);
    const src = new ProjectSource(id);
    const attached = await session.attach(src, {});
    if (!attached.ok) throw new Error('attach failed');
    h.faulty.failWith = 'UNKNOWN';
    src.change('x'.repeat(1_100_000)); // over the 1 MiB journal limit, so the journal refuses it
    const closed = await session.close();
    expect(closed).toMatchObject({ ok: false, error: { code: 'TOO_LARGE' } });
    expect(session.writeToken?.valid).toBe(true);
    expect(locks.held.has(writerLockKey(id))).toBe(true);
    expect(attached.value.exitRisk()).toBe('unprotected');
    expect(attached.value.current.status).toBe('failed');
    h.faulty.failWith = null;
    // Retrying once storage works protects the edits and lets the session close.
    expect((await session.close()).ok).toBe(true);
    expect(locks.held.has(writerLockKey(id))).toBe(false);
  });

  it('exitRisk is never safe while the document has unsaved changes, even after the controller is disposed', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const session = await openWriter(h, id);
    const src = new ProjectSource(id);
    const attached = await session.attach(src, {});
    if (!attached.ok) throw new Error('attach failed');
    src.change('unsaved');
    await attached.value.dispose();
    expect(attached.value.exitRisk()).not.toBe('safe');
  });

  it('after a discard, the edits are gone from the journal, the lock is released, and nothing is journaled on leaving', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const locks = new MemoryWriterLocks();
    const session = await openWriter(h, id, locks);
    const src = new ProjectSource(id);
    const attached = await session.attach(src, {});
    if (!attached.ok) throw new Error('attach failed');
    h.faulty.failWith = 'UNKNOWN';
    src.change('to discard');
    await session.close(); // journal protects it, so close succeeds; discard is the explicit path
    h.faulty.failWith = null;
    const again = await openWriter(h, id, locks);
    const src2 = new ProjectSource(id);
    const a2 = await again.attach(src2, {});
    if (!a2.ok) throw new Error('attach failed');
    src2.change('edit to discard');
    h.faulty.failWith = 'UNKNOWN';
    expect((await again.discardUnsaved()).ok).toBe(true);
    h.faulty.failWith = null;
    expect(locks.held.has(writerLockKey(id))).toBe(false);
    expect(h.journal.read(id)).toEqual({ kind: 'none' });
    expect(a2.value.journalNow()).toBe('nothing');
    expect(a2.value.exitRisk()).toBe('unprotected');
  });

  it('unsavedText returns a valid project envelope holding the current document, for export', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const session = await openWriter(h, id);
    const src = new ProjectSource(id);
    await session.attach(src, {});
    src.change('exportable');
    const text = session.unsavedText();
    expect(text).not.toBeNull();
    expect(JSON.parse(text!).document.name).toBe('exportable');
    await session.close();
  });
});

describe('B2: a journal that cannot be recovered does not stop the writer', () => {
  it('under quota, the writer still opens; the journal content is offered for recovery with a typed warning; the slot is kept', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const { repository } = h;
    const first = await repository.autosave((await openWriter(h, id)).writeToken!, 1, docText(id, 'A1'));
    expect(first.ok).toBe(true);
    h.journal.write(journalEntry(id, 5, 'J5'));
    h.faulty.failWith = 'QUOTA_EXCEEDED';
    const session = await openWriter(h, id);
    expect(session.mode.kind).toBe('writer');
    expect(session.opened.recovery?.project.document.name).toBe('J5');
    expect(session.opened.journal).toMatchObject({ state: 'pending', code: 'QUOTA_EXCEEDED' });
    expect(h.journal.read(id).kind).toBe('entry');
    h.faulty.failWith = null;
    await session.close();
  });

  it('while the entry is pending, a later journal write does not overwrite it', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    h.journal.write(journalEntry(id, 5, 'J5'));
    h.faulty.failWith = 'QUOTA_EXCEEDED';
    const session = await openWriter(h, id);
    const src = new ProjectSource(id);
    const attached = await session.attach(src, {});
    if (!attached.ok) throw new Error('attach failed');
    src.change('NEWER');
    expect(attached.value.journalNow()).toBe('storage-full');
    const slot = h.journal.read(id);
    expect(slot).toMatchObject({ kind: 'entry', entry: { revision: 5 } });
    h.faulty.failWith = null;
    await session.close();
  });

  it('once storage works again, the pending entry is moved into recovery and the slot is cleared', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    h.journal.write(journalEntry(id, 5, 'J5'));
    h.faulty.failWith = 'QUOTA_EXCEEDED';
    const session = await openWriter(h, id);
    h.faulty.failWith = null;
    await session.close();
    const later = await openWriter(h, id);
    expect(h.journal.read(id)).toEqual({ kind: 'none' });
    expect(later.opened.journal).toEqual({ state: 'recovered' });
    const versions = await h.recovery.versionsNewestFirst(id);
    expect(versions.map((v) => v.revision)).toContain(5);
    await later.close();
  });

  it('an autosave retries a pending entry first, so the entry is moved into recovery and never dropped', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    h.journal.write(journalEntry(id, 5, 'J5'));
    // The first two writes fail: the normal move and the reclaim retry. Then storage works again.
    h.faulty.failWith = 'QUOTA_EXCEEDED';
    h.faulty.failNext = 2;
    const session = await openWriter(h, id);
    expect(session.opened.journal).toMatchObject({ state: 'pending', code: 'QUOTA_EXCEEDED' });
    const token = session.writeToken!;
    const result = await h.repository.autosave(token, 9, docText(id, 'A9'));
    expect(result.ok).toBe(true);
    const revisions = (await h.recovery.versionsNewestFirst(id)).map((v) => v.revision);
    expect(revisions).toEqual(expect.arrayContaining([5, 9]));
    expect(h.journal.read(id)).toEqual({ kind: 'none' });
  });
});

describe('journal results and cleanup', () => {
  it('separates "over the size limit" (too-large) from "storage is full or refused" (storage-full)', () => {
    const small = new StorageJournal(
      {
        getItem: () => null,
        setItem: () => {
          throw new Error('QuotaExceededError');
        },
        removeItem: () => undefined,
      },
      (id) => `k.${id}`,
    );
    expect(small.write(journalEntry('p', 1, 'quota'))).toBe('storage-full');
    const h = createMemoryRepository();
    const id = '1';
    const tooBig = new StorageJournal({ getItem: () => null, setItem: () => undefined, removeItem: () => undefined }, (x) => x, 100);
    expect(tooBig.write(journalEntry(id, 1, 'x'.repeat(500)))).toBe('too-large');
    void h;
  });

  it('ready() clears slots for projects that no longer exist and slots no newer than the stored data, and keeps newer work', async () => {
    const h = createMemoryRepository();
    const gone = 'gone';
    const old = await make(h, 'Old');
    const newer = await make(h, 'Newer');
    await h.repository.autosave((await openWriter(h, old)).writeToken!, 3, docText(old, 'Old3'));
    h.journal.write(journalEntry(gone, 2, 'orphan'));
    h.journal.write(journalEntry(old, 2, 'stale'));
    h.journal.write(journalEntry(newer, 7, 'newer work'));
    expect((await h.repository.ready()).ok).toBe(true);
    expect(h.journal.read(gone)).toEqual({ kind: 'none' });
    expect(h.journal.read(old)).toEqual({ kind: 'none' });
    expect(h.journal.read(newer).kind).toBe('entry');
  });
});

describe('reclaim is reported, and timing is clamped', () => {
  it('a quota reclaim reports how many older versions it removed', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const token = (await openWriter(h, id)).writeToken!;
    for (let r = 1; r <= VERSIONS_PER_PROJECT; r++) await h.repository.autosave(token, r, docText(id, `v${r}`));
    h.faulty.failWith = 'QUOTA_EXCEEDED';
    h.faulty.onlyWhenReclaimFalse = true;
    const result = await h.repository.autosave(token, VERSIONS_PER_PROJECT + 1, docText(id, 'v6'));
    expect(result).toMatchObject({ ok: true, value: { reclaimed: VERSIONS_PER_PROJECT + 1 - 2 } });
    h.faulty.failWith = null;
    h.faulty.onlyWhenReclaimFalse = false;
  });

  it('debounce and max delay are clamped to sensible bounds', () => {
    const base = { source: new ProjectSource('x'), sink: { write: async () => ({ ok: true as const, value: undefined }) }, clock: new FakeClock(), revisionBase: 0 };
    expect(new AutosaveController({ ...base, debounceMs: 0, maxDelayMs: 1e9 }).timing).toEqual({ debounceMs: 50, maxDelayMs: 30_000 });
    expect(new AutosaveController({ ...base, debounceMs: 800, maxDelayMs: 100 }).timing).toEqual({ debounceMs: 800, maxDelayMs: 800 });
    expect(new AutosaveController({ ...base }).timing).toEqual({ debounceMs: DEFAULT_AUTOSAVE.debounceMs, maxDelayMs: DEFAULT_AUTOSAVE.maxDelayMs });
  });
});

void settle;
