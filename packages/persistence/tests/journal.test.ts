// The localStorage journal: a synchronous copy of unsaved edits, one slot per writer session and project.
import { describe, expect, it } from 'vitest';
import { MemoryJournal, localStorageJournal, type JournalEntry } from '../src/journal';
import { createMemoryRepository, type MemoryRepositoryHandle } from '../src/testing';
import { docText, writerFor, autosaves } from './helpers';
import { readProjectText } from '../src/validate';

async function make(h: MemoryRepositoryHandle, name = 'Part'): Promise<string> {
  const created = await h.repository.create(name);
  if (!created.ok) throw new Error(`setup failed: ${created.error.message}`);
  return created.value.id;
}

function entryFor(projectId: string, sessionId: string, revision: number, name: string): JournalEntry {
  const text = docText(projectId, name);
  const parsed = readProjectText(text);
  if (!parsed.ok) throw new Error('fixture is not a valid project');
  return { projectId, sessionId, revision, checksum: parsed.value.checksum, savedAt: 'x', text };
}

describe('journal slot rules', () => {
  it('never replaces a newer entry of the same session with an older one', () => {
    const j = new MemoryJournal();
    expect(j.write(entryFor('p', 's1', 5, 'five'))).toBe('written');
    expect(j.write(entryFor('p', 's1', 4, 'four'))).toBe('kept');
    expect(j.write(entryFor('p', 's1', 5, 'again'))).toBe('kept');
    const slot = j.read('p', 's1');
    expect(slot.kind === 'entry' && slot.entry.revision).toBe(5);
  });

  it('one session never replaces or blocks another session\'s slot', () => {
    const j = new MemoryJournal();
    expect(j.write(entryFor('p', 'dead', 12, 'old session'))).toBe('written');
    expect(j.write(entryFor('p', 'live', 1, 'live session'))).toBe('written');
    expect(j.read('p', 'dead')).toMatchObject({ kind: 'entry', entry: { revision: 12 } });
    expect(j.read('p', 'live')).toMatchObject({ kind: 'entry', entry: { revision: 1 } });
  });

  it('refuses an entry bigger than the limit as too-large, and keeps the older one', () => {
    const j = new MemoryJournal({ maxBytes: 1000 });
    expect(j.write(entryFor('p', 's1', 1, 'small'))).toBe('written');
    expect(j.write(entryFor('p', 's1', 2, 'x'.repeat(2000)))).toBe('too-large');
    expect(j.read('p', 's1')).toMatchObject({ kind: 'entry', entry: { revision: 1 } });
  });

  it('localStorage holds one slot per project and session, under the configured key prefix, and lists them', () => {
    const store = new Map<string, string>();
    const fake = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
      keys: () => [...store.keys()],
    };
    const j = localStorageJournal(fake)!;
    expect(j.write(entryFor('p1', 'a1', 3, 'a'))).toBe('written');
    expect(j.write(entryFor('p2', 'b1', 9, 'b'))).toBe('written');
    expect([...store.keys()].sort()).toEqual([expect.stringMatching(/\.journal\.p1\.a1$/), expect.stringMatching(/\.journal\.p2\.b1$/)]);
    expect(j.list().map((x) => [x.projectId, x.sessionId]).sort()).toEqual([
      ['p1', 'a1'],
      ['p2', 'b1'],
    ]);
    j.clear('p1', 'a1');
    expect(j.read('p1', 'a1')).toEqual({ kind: 'none' });
    expect(j.read('p2', 'b1')).toMatchObject({ kind: 'entry' });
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
    expect(localStorageJournal(fake)!.write(entryFor('p', 's1', 1, 'x'))).toBe('storage-full');
  });

  it('a corrupt slot is reported as unreadable, not as empty', () => {
    const store = new Map<string, string>([['sketch-studio-3d.journal.p.s1', '{not json']]);
    const fake = { getItem: (k: string) => store.get(k) ?? null, setItem: () => undefined, removeItem: () => undefined };
    const j = localStorageJournal(fake)!;
    expect(j.read('p', 's1')).toMatchObject({ kind: 'unreadable', raw: '{not json' });
  });
});

describe('journal through the repository', () => {
  it('writes the current unsaved state synchronously, into the writer session\'s own slot', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const { token } = await writerFor(h, id);
    expect(h.repository.writeJournal(token, 4, docText(id, 'typed, not saved'))).toBe('written');
    expect(h.journal.read(id, token.sessionId)).toMatchObject({ kind: 'entry', entry: { revision: 4, sessionId: token.sessionId } });
  });

  it('a missing token is refused with a typed result, and nothing is written', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    expect(h.repository.writeJournal(undefined as never, 4, docText(id, 'x'))).toBe('refused');
    expect(h.journal.list()).toEqual([]);
  });

  it('on open by the writer, a journal entry whose content is not stored is moved into recovery and cleared', async () => {
    const h = createMemoryRepository();
    const id = await make(h, 'Saved');
    await h.repository.save((await writerFor(h, id)).token, docText(id, 'Saved'), 2);
    const { token } = await writerFor(h, id);
    // A dead session left its entry behind after this writer opened.
    h.journal.write(journalEntry(id, 'dead', 3, 'Journaled edit'));
    const opened = await h.repository.open(id, token);
    if (!opened.ok) throw new Error('open failed');
    expect(opened.value.recovery?.project.document.name).toBe('Journaled edit');
    expect(opened.value.recovery?.revision).toBe(3);
    expect(opened.value.journal).toEqual({ state: 'recovered' });
    expect(h.journal.list()).toEqual([]);
  });

  it('a read-only open leaves the journal where it is, and offers its content', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const { token } = await writerFor(h, id);
    h.repository.writeJournal(token, 3, docText(id, 'Journaled edit'));
    const opened = await h.repository.open(id);
    if (!opened.ok) throw new Error('open failed');
    expect(opened.value.recovery?.project.document.name).toBe('Journaled edit');
    expect(h.journal.read(id, token.sessionId)).toMatchObject({ kind: 'entry' });
  });

  it('a journal whose content is already stored is cleared without a second copy', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const { token } = await writerFor(h, id);
    await h.repository.autosave(token, 7, docText(id, 'Autosaved'));
    h.repository.writeJournal(token, 7, docText(id, 'Autosaved'));
    const opened = await h.repository.open(id, token);
    if (!opened.ok) throw new Error('open failed');
    // The autosave is the offer. The journal holds the same content, so it adds no second copy.
    expect(opened.value.recovery?.revision).toBe(7);
    expect(await autosaves(h, id)).toHaveLength(1);
    expect(h.journal.list()).toEqual([]);
  });

  it('an unreadable journal slot is kept as a damaged copy and cleared, never silently dropped', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const { token } = await writerFor(h, id);
    h.journal.writeRaw(id, 'dead', '{"half');
    await h.repository.open(id, token);
    expect(h.journal.read(id, 'dead')).toEqual({ kind: 'none' });
    const copies = await h.repository.damagedCopies(id);
    expect(copies.ok && copies.value.map((c) => [c.origin, c.text])).toEqual([['journal', '{"half']]);
  });
});

function journalEntry(id: string, sessionId: string, revision: number, name: string): JournalEntry {
  return entryFor(id, sessionId, revision, name);
}
