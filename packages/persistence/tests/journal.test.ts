// The localStorage journal: a synchronous copy of unsaved edits, written when the page is leaving.
import { describe, expect, it } from 'vitest';
import { MemoryJournal, localStorageJournal, type JournalEntry } from '../src/journal';
import { createMemoryRepository, type MemoryRepositoryHandle } from '../src/testing';
import { docText, writerFor } from './helpers';

async function make(h: MemoryRepositoryHandle, name = 'Part'): Promise<string> {
  const created = await h.repository.create(name);
  if (!created.ok) throw new Error(`setup failed: ${created.error.message}`);
  return created.value.id;
}

function entryFor(projectId: string, revision: number, name: string): JournalEntry {
  const text = docText(projectId, name);
  return { projectId, revision, checksum: 'unused-by-the-store', savedAt: 'x', text };
}

describe('journal slot rules', () => {
  it('never replaces a newer entry with an older one', () => {
    const j = new MemoryJournal();
    expect(j.write(entryFor('p', 5, 'five'))).toBe('written');
    expect(j.write(entryFor('p', 4, 'four'))).toBe('kept');
    expect(j.write(entryFor('p', 5, 'again'))).toBe('kept');
    const slot = j.read('p');
    expect(slot.kind === 'entry' && slot.entry.revision).toBe(5);
  });

  it('refuses an entry bigger than the limit, and keeps the older one', () => {
    const j = new MemoryJournal({ maxBytes: 1000 });
    expect(j.write(entryFor('p', 1, 'small'))).toBe('written');
    expect(j.write(entryFor('p', 2, 'x'.repeat(2000)))).toBe('too-large');
    expect(j.read('p')).toMatchObject({ kind: 'entry', entry: { revision: 1 } });
  });

  it('localStorage holds one slot per project, under the configured key prefix', () => {
    const store = new Map<string, string>();
    const fake = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
      keys: () => [...store.keys()],
    };
    const j = localStorageJournal(fake)!;
    expect(j.write(entryFor('p1', 3, 'a'))).toBe('written');
    expect(j.write(entryFor('p2', 9, 'b'))).toBe('written');
    expect([...store.keys()].sort()).toEqual([expect.stringMatching(/\.journal\.p1$/), expect.stringMatching(/\.journal\.p2$/)]);
    j.clear('p1');
    expect(j.read('p1')).toEqual({ kind: 'none' });
    expect(j.read('p2')).toMatchObject({ kind: 'entry' });
  });

  it('reports a quota failure as storage-full instead of throwing', () => {
    const fake = {
      getItem: () => null,
      setItem: () => {
        throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
      },
      removeItem: () => undefined,
      keys: () => [],
    };
    expect(localStorageJournal(fake)!.write(entryFor('p', 1, 'x'))).toBe('storage-full');
  });

  it('a corrupt slot is reported as unreadable, not as empty', () => {
    const store = new Map<string, string>([[`${'sketch-studio-3d'}.journal.p`, '{not json']]);
    const fake = { getItem: (k: string) => store.get(k) ?? null, setItem: () => undefined, removeItem: () => undefined };
    const j = localStorageJournal(fake)!;
    expect(j.read('p')).toMatchObject({ kind: 'unreadable', raw: '{not json' });
  });
});

describe('journal through the repository', () => {
  it('writes the current unsaved state synchronously, with the token of the writer', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const { token } = await writerFor(h, id);
    expect(h.repository.writeJournal(token, 4, docText(id, 'typed, not saved'))).toBe('written');
    const slot = h.journal.read(id);
    expect(slot).toMatchObject({ kind: 'entry', entry: { revision: 4 } });
  });

  it('a read-only caller cannot write the journal (no token)', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    // A missing token is refused with a typed result, and nothing is written.
    expect(h.repository.writeJournal(undefined as never, 4, docText(id, 'x'))).toBe('refused');
    expect(h.journal.read(id)).toEqual({ kind: 'none' });
  });

  it('on open by the writer, a journal newer than everything stored is moved into recovery and cleared', async () => {
    const h = createMemoryRepository();
    const id = await make(h, 'Saved');
    await h.repository.save((await writerFor(h, id)).token, docText(id, 'Saved'), 2);
    const { token } = await writerFor(h, id);
    h.repository.writeJournal(token, 3, docText(id, 'Journaled edit'));
    const opened = await h.repository.open(id, token);
    if (!opened.ok) throw new Error('open failed');
    expect(opened.value.recovery?.project.document.name).toBe('Journaled edit');
    expect(opened.value.recovery?.revision).toBe(3);
    expect(h.journal.read(id)).toEqual({ kind: 'none' });
  });

  it('a read-only open leaves the journal where it is', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const { token } = await writerFor(h, id);
    h.repository.writeJournal(token, 3, docText(id, 'Journaled edit'));
    const opened = await h.repository.open(id);
    if (!opened.ok) throw new Error('open failed');
    expect(opened.value.recovery).toBeNull();
    expect(h.journal.read(id)).toMatchObject({ kind: 'entry' });
  });

  it('a journal that is not newer than what is stored is cleared without being offered', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const { token } = await writerFor(h, id);
    await h.repository.autosave(token, 7, docText(id, 'Autosaved'));
    h.repository.writeJournal(token, 7, docText(id, 'Autosaved'));
    const opened = await h.repository.open(id, token);
    if (!opened.ok) throw new Error('open failed');
    // The autosave is newer than the saved file, so it is the offer. The journal adds no second copy.
    expect(opened.value.recovery?.revision).toBe(7);
    expect(await h.recovery.versionsNewestFirst(id)).toHaveLength(1);
    expect(h.journal.read(id)).toEqual({ kind: 'none' });
  });

  it('an unreadable journal is kept as a damaged copy and cleared, never silently dropped', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const { token } = await writerFor(h, id);
    h.journal.writeRaw(id, '{"half');
    await h.repository.open(id, token);
    expect(h.journal.read(id)).toEqual({ kind: 'none' });
    const copies = await h.repository.damagedCopies(id);
    expect(copies.ok && copies.value.map((c) => [c.origin, c.text])).toEqual([['journal', '{"half']]);
  });
});
