// Third review round: revisions order work only within one writer session. Ported from the V7, V5b,
// V3b and V4reopen probes. These fail against the revision-only model and pass once sessions are kept apart.
import { parseProject } from '@cad/document';
import { describe, expect, it } from 'vitest';
import { serializeProject } from '@cad/document';
import type { JournalEntry } from '../src/journal';
import { emptyDocument, StoreProjectRepository, type ProjectRepository } from '../src/repository';
import { ProjectSession } from '../src/session';
import { issueWriteToken } from '../src/token';
import { createMemoryRepository, FakeClock, MemoryWriterLocks, type MemoryRepositoryHandle } from '../src/testing';
import { ProjectSource } from './helpers';

const EARLY = '2026-01-01T00:00:00.000Z';
const T = (id: string, name: string, savedAt = EARLY) => serializeProject({ ...emptyDocument(id, name), name }, savedAt);

/** A clock that reads a realistic 2026 time. FakeClock starts at zero, which would order everything as 1970. */
function realClock(): FakeClock {
  const c = new FakeClock();
  c.advance(Date.UTC(2026, 1, 1));
  return c;
}

function entry(id: string, sessionId: string, revision: number, name: string): JournalEntry {
  return { projectId: id, sessionId, revision, checksum: JSON.parse(T(id, name)).checksum, savedAt: EARLY, text: T(id, name) };
}

async function make(h: MemoryRepositoryHandle): Promise<string> {
  const created = await h.repository.create('Part');
  if (!created.ok) throw new Error('setup failed');
  return created.value.id;
}

/** A session that autosaved revisions 1..n under its own id, as a writer tab does. */
async function seedDeadSession(h: MemoryRepositoryHandle, id: string, sessionId: string, n: number, prefix: string): Promise<void> {
  const token = issueWriteToken(id, sessionId);
  for (let r = 1; r <= n; r++) {
    const stored = await h.repository.autosave(token, r, T(id, `${prefix}${r}`));
    if (!stored.ok) throw new Error(`seed failed at ${r}: ${stored.error.message}`);
  }
}

async function openWriter(repo: ProjectRepository, id: string, locks = new MemoryWriterLocks()): Promise<ProjectSession> {
  const s = await ProjectSession.open({ repository: repo, projectId: id, locks, clock: realClock() });
  if (!s.ok) throw new Error(`open failed: ${s.error.message}`);
  return s.value;
}

/** A second repository over the same stores: another tab, or the same tab after a reload. */
function otherTab(h: MemoryRepositoryHandle): ProjectRepository {
  return new StoreProjectRepository({
    projects: h.projects,
    recovery: h.recovery,
    journal: h.journal,
    now: () => '2026-02-01T00:00:00.000Z',
    newId: () => `x${Math.random()}`,
  });
}

describe('revisions order work only within one writer session', () => {
  it('V7: the latest typing is offered first; an older session\'s unmoved entry follows it', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    await seedDeadSession(h, id, 'dead-a', 10, 'A');
    h.journal.write(entry(id, 'dead-a', 12, 'X-unsaved-from-A'));
    h.faulty.failWith = 'QUOTA_EXCEEDED';
    h.faulty.failNext = 0;
    const b = await openWriter(h.repository, id);
    const src = new ProjectSource(id);
    const attached = await b.attach(src, {});
    if (!attached.ok) throw new Error('attach failed');
    src.change('Y-user-saved');
    expect((await b.save()).ok).toBe(true);
    h.faulty.failWith = null;
    src.change('Z-user-typed');
    expect((await attached.value.flush()).status).toBe('saved');
    await b.close();

    const c = await openWriter(otherTab(h), id);
    expect(c.opened.saved.status === 'ok' && c.opened.saved.project.document.name).toBe('Y-user-saved');
    expect(c.opened.recovery?.project.document.name).toBe('Z-user-typed');
    expect(c.opened.copies.slice(0, 2).map((x) => x.project.document.name)).toEqual(['Z-user-typed', 'X-unsaved-from-A']);
    await c.close();
  });

  it('V5b: ready() in another tab keeps a pending entry from a dead session', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    await seedDeadSession(h, id, 'dead-a', 10, 'A');
    h.journal.write(entry(id, 'dead-a', 12, 'X-unsaved-from-A'));
    h.faulty.failWith = 'QUOTA_EXCEEDED';
    h.faulty.failNext = 0;
    const b = await openWriter(h.repository, id);
    const src = new ProjectSource(id);
    await b.attach(src, {});
    src.change('Y-user-saved');
    await b.save();
    h.faulty.failWith = null;
    expect(h.journal.read(id, 'dead-a').kind).toBe('entry');
    expect((await otherTab(h).ready()).ok).toBe(true);
    expect(h.journal.read(id, 'dead-a')).toMatchObject({ kind: 'entry', entry: { revision: 12 } });
    await b.close();
  });

  it('V3b: a pending entry from a dead session moves once storage works; the next autosave is saved, not stale', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    await seedDeadSession(h, id, 'dead-a', 10, 'A');
    h.journal.write(entry(id, 'dead-a', 12, 'X-unsaved-from-A'));
    h.faulty.failWith = 'QUOTA_EXCEEDED';
    h.faulty.failNext = 0;
    const b = await openWriter(h.repository, id);
    const src = new ProjectSource(id);
    const attached = await b.attach(src, {});
    if (!attached.ok) throw new Error('attach failed');
    h.faulty.failWith = null;
    src.change('Z-user');
    const state = await attached.value.flush();
    expect(state.status).toBe('saved');
    const names = (await h.recovery.versions(id)).map((v) => parseProject(v.text).document.name);
    expect(names).toEqual(expect.arrayContaining(['X-unsaved-from-A', 'Z-user']));
    expect(h.journal.read(id, 'dead-a')).toEqual({ kind: 'none' });
    expect(attached.value.exitRisk()).toBe('safe');
    await b.close();
  });

  it('V4reopen: an explicit save does not hide an unsaved copy from another session', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    await seedDeadSession(h, id, 'dead-a', 10, 'A');
    h.journal.write(entry(id, 'dead-a', 12, 'X-unsaved-from-A'));
    h.faulty.failWith = 'QUOTA_EXCEEDED';
    h.faulty.failNext = 0;
    const b = await openWriter(h.repository, id);
    const src = new ProjectSource(id);
    await b.attach(src, {});
    src.change('Y-user-saved');
    expect((await b.save()).ok).toBe(true);
    h.faulty.failWith = null;
    await b.close();

    const c = await openWriter(otherTab(h), id);
    expect(c.opened.saved.status === 'ok' && c.opened.saved.project.document.name).toBe('Y-user-saved');
    expect(c.opened.copies.map((x) => x.project.document.name)).toContain('X-unsaved-from-A');
    expect(c.opened.recovery?.project.document.name).toBe('X-unsaved-from-A');
    await c.close();
  });
});
