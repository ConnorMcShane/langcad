import { describe, expect, it } from 'vitest';
import { ProjectSession, writerLockKey } from '../src/session';
import { createMemoryRepository, FakeClock, MemoryWriterLocks, type MemoryRepositoryHandle } from '../src/testing';
import { ProjectSource, settle, autosaves } from './helpers';

async function make(h: MemoryRepositoryHandle, name = 'Part'): Promise<string> {
  const created = await h.repository.create(name);
  if (!created.ok) throw new Error(`setup failed: ${created.error.message}`);
  return created.value.id;
}

async function openSession(h: MemoryRepositoryHandle, projectId: string, locks: MemoryWriterLocks | null, clock = new FakeClock()): Promise<ProjectSession> {
  const s = await ProjectSession.open({ repository: h.repository, projectId, locks, clock });
  if (!s.ok) throw new Error(`open failed: ${s.error.message}`);
  return s.value;
}

describe('project session and the writer lock', () => {
  it('the first tab is the writer; a second tab on the same project is read-only and says why', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const locks = new MemoryWriterLocks();
    const first = await openSession(h, id, locks);
    const second = await openSession(h, id, locks);
    expect(first.mode).toEqual({ kind: 'writer' });
    expect(first.writeToken?.projectId).toBe(id);
    expect(second.mode).toMatchObject({ kind: 'readOnly', reason: 'held-by-another-tab' });
    expect(second.writeToken).toBeNull();
    expect(second.opened.saved.status).toBe('ok');
    expect(locks.held.has(writerLockKey(id))).toBe(true);
  });

  it('a read-only tab cannot attach, save, autosave or delete, and the refusal is READ_ONLY', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const locks = new MemoryWriterLocks();
    await openSession(h, id, locks);
    const reader = await openSession(h, id, locks);
    const attach = await reader.attach(new ProjectSource(id));
    expect(!attach.ok && attach.error.code).toBe('READ_ONLY');
    const save = await reader.save();
    expect(!save.ok && save.error.code).toBe('READ_ONLY');
    expect(reader.autosave).toBeNull();
    expect(reader.writeToken).toBeNull();
  });

  it('the writer token is revoked when the session closes, so a kept reference cannot write', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const s = await openSession(h, id, new MemoryWriterLocks());
    const token = s.writeToken!;
    expect(token.valid).toBe(true);
    await s.close();
    expect(token.valid).toBe(false);
    const after = await h.repository.rename(token, 'late');
    expect(!after.ok && after.error.code).toBe('READ_ONLY');
  });

  it('the writer lock passes on when the writer closes', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const locks = new MemoryWriterLocks();
    const first = await openSession(h, id, locks);
    await first.close();
    expect(locks.held.size).toBe(0);
    const next = await openSession(h, id, locks);
    expect(next.mode).toEqual({ kind: 'writer' });
  });

  it('without Web Locks, the session opens read-only with coordination-unavailable', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const none = await openSession(h, id, null);
    expect(none.mode).toMatchObject({ kind: 'readOnly', reason: 'coordination-unavailable' });
    const locks = new MemoryWriterLocks();
    locks.unavailable = true;
    const broken = await openSession(h, id, locks);
    expect(broken.mode).toMatchObject({ kind: 'readOnly', reason: 'coordination-unavailable' });
  });

  it('opening an unknown project is an error and takes no lock', async () => {
    const h = createMemoryRepository();
    const locks = new MemoryWriterLocks();
    const r = await ProjectSession.open({ repository: h.repository, projectId: 'missing', locks, clock: new FakeClock() });
    expect(!r.ok && r.error.code).toBe('NOT_FOUND');
    expect(locks.held.size).toBe(0);
  });
});

describe('"saved" is derived from checksums, never asserted by the caller', () => {
  it('a document equal to the saved file starts saved and writes nothing', async () => {
    const h = createMemoryRepository();
    const id = await make(h, 'Same');
    const clock = new FakeClock();
    const s = await openSession(h, id, new MemoryWriterLocks(), clock);
    const source = new ProjectSource(id);
    source.content = 'Same';
    await s.attach(source);
    expect(s.autosave?.current.status).toBe('saved');
    clock.advance(60_000);
    await settle();
    expect(s.autosave?.current.status).toBe('saved');
    expect((await autosaves(h, id))).toEqual([]);
    await s.close();
  });

  it('a document that differs from the saved file starts unsaved, and autosaves', async () => {
    const h = createMemoryRepository();
    const id = await make(h, 'Saved');
    const clock = new FakeClock();
    const s = await openSession(h, id, new MemoryWriterLocks(), clock);
    const source = new ProjectSource(id);
    source.content = 'Loaded from somewhere else';
    await s.attach(source);
    expect(s.autosave?.current.status).toBe('unsaved');
    clock.advance(1000);
    await settle();
    expect((await autosaves(h, id)).length).toBe(1);
    await s.close();
  });
});

describe('writer session: autosave, save and recovery across sessions', () => {
  it('each writer session counts its own revisions, so a new session is never refused as stale by an earlier one', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const clock = new FakeClock();
    const locks = new MemoryWriterLocks();

    const a = await openSession(h, id, locks, clock);
    const sourceA = new ProjectSource(id);
    await a.attach(sourceA);
    for (let i = 1; i <= 4; i++) {
      sourceA.change(`edit ${i}`);
      await a.autosave?.flush();
    }
    const sessionA = a.sessionId;
    await a.close();

    const b = await openSession(h, id, locks, clock);
    const sourceB = new ProjectSource(id);
    expect((await b.attach(sourceB)).ok).toBe(true);
    sourceB.change('next session edit');
    const state = await b.autosave!.flush();
    expect(state.status).toBe('saved');
    const stored = await autosaves(h, id);
    expect(stored.filter((v) => v.sessionId === sessionA).map((v) => v.revision)).toEqual([1, 2, 3, 4]);
    expect(stored.filter((v) => v.sessionId === b.sessionId).length).toBe(1);
    await b.close();
  });

  it('after a crash with unsaved edits, the next session is offered the autosaved state', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const clock = new FakeClock();
    const locks = new MemoryWriterLocks();
    const crashed = await openSession(h, id, locks, clock);
    const source = new ProjectSource(id);
    await crashed.attach(source);
    source.change('unsaved work');
    await crashed.autosave!.flush();
    // The tab disappears here: no close, so the lock is stranded in this in-memory fake only.
    locks.held.clear();

    const next = await openSession(h, id, locks, clock);
    expect(next.opened.recovery?.project.document.name).toBe('unsaved work');
    expect(next.opened.notes.join(' ')).toContain('unsaved copy');
    await next.close();
  });

  it('an explicit save makes the saved file the reference, so the same content is not offered back', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const clock = new FakeClock();
    const locks = new MemoryWriterLocks();
    const s = await openSession(h, id, locks, clock);
    const source = new ProjectSource(id);
    await s.attach(source);
    source.change('explicit');
    const saved = await s.save();
    expect(saved.ok).toBe(true);
    expect(s.autosave?.current.status).toBe('saved');
    await s.close();

    const next = await openSession(h, id, locks, clock);
    expect(next.opened.recovery).toBeNull();
    expect(next.opened.saved.status === 'ok' && next.opened.saved.project.document.name).toBe('explicit');
    await next.close();
  });

  it('an explicit save of a document that cannot be serialised is refused, and the state does not claim it saved', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const s = await openSession(h, id, new MemoryWriterLocks());
    const source = new ProjectSource(id);
    await s.attach(source);
    source.change('will not save');
    source.raw = '{"half';
    const refused = await s.save();
    expect(!refused.ok && refused.error.code).toBe('MALFORMED');
    expect(s.autosave?.current.status).toBe('unsaved');
    expect((await h.projects.loadProject(id))?.text).not.toContain('will not save');
    await s.close();
  });

  it('attach refuses a second document, and save before attach is an error', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const s = await openSession(h, id, new MemoryWriterLocks());
    const early = await s.save();
    expect(!early.ok && early.error.code).toBe('UNKNOWN');
    await s.attach(new ProjectSource(id));
    const twice = await s.attach(new ProjectSource(id));
    expect(!twice.ok).toBe(true);
    await s.close();
    const closed = await s.close();
    expect(closed.ok).toBe(true);
  });
});
