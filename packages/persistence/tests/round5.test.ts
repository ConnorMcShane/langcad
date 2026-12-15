// Fifth review round. A save over a file whose previous version cannot be kept as history is refused by default,
// with its own code and nothing written. replaceWithoutHistory saves anyway and says the previous version was not
// kept. A save never fails only because the recovery database is broken. A writer's open applies the limit on other
// sessions' copies too, with the same order and reporting.
import { describe, expect, it } from 'vitest';
import { OTHER_SESSION_COPIES_LIMIT } from '../src/recovery-store';
import { StoreProjectRepository, type RecoveryNotice, type ProjectRepository } from '../src/repository';
import { ProjectSession } from '../src/session';
import { createMemoryRepository, FakeClock, MemoryWriterLocks, type MemoryRepositoryHandle } from '../src/testing';
import { readProjectText } from '../src/validate';
import { issueWriteToken } from '../src/token';
import { docText, ProjectSource, writerFor } from './helpers';

const at = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString();

async function make(h: MemoryRepositoryHandle, name = 'Part'): Promise<string> {
  const created = await h.repository.create(name);
  if (!created.ok) throw new Error('setup failed');
  return created.value.id;
}

/**
 * A project whose saved file is 'Saved1'. The creation content ('Part') is its first history copy, which the
 * save of 'Saved1' finds already kept. So 'Saved1' itself has no history copy yet.
 */
async function withSavedFile(h: MemoryRepositoryHandle) {
  const id = await make(h);
  const { session, token } = await writerFor(h, id);
  const saved = await h.repository.save(token, docText(id, 'Saved1'), 1);
  if (!saved.ok) throw new Error(`setup save failed: ${saved.error.message}`);
  return { id, session, token };
}

/** The document name stored in the saved file. */
async function savedName(h: MemoryRepositoryHandle, id: string): Promise<string | undefined> {
  const rec = await h.projects.loadProject(id);
  const parsed = readProjectText(rec?.text ?? '');
  return parsed.ok ? parsed.value.document.name : undefined;
}

describe('a save whose previous version cannot be kept', () => {
  it('is refused by default with HISTORY_UNAVAILABLE, and nothing is written', async () => {
    const h = createMemoryRepository();
    const { id, session, token } = await withSavedFile(h);
    const projectBefore = await h.projects.loadProject(id);
    const versionsBefore = await h.recovery.versions(id);
    h.faulty.failWith = 'QUOTA_EXCEEDED';

    const refused = await h.repository.save(token, docText(id, 'New'), 2);
    expect(!refused.ok && refused.error.code).toBe('HISTORY_UNAVAILABLE');
    expect(await h.projects.loadProject(id)).toEqual(projectBefore);
    expect(await h.recovery.versions(id)).toEqual(versionsBefore);
    await session.close();
  });

  it('with replaceWithoutHistory, writes the file and reports that the previous version was not kept', async () => {
    const h = createMemoryRepository();
    const { id, session, token } = await withSavedFile(h);
    const versionsBefore = await h.recovery.versions(id);
    h.faulty.failWith = 'QUOTA_EXCEEDED';

    const saved = await h.repository.save(token, docText(id, 'New'), 2, { replaceWithoutHistory: true });
    expect(saved.ok).toBe(true);
    if (saved.ok) expect(saved.value.previousVersion).toBe('not-kept');
    expect(await savedName(h, id)).toBe('New');
    expect(await h.recovery.versions(id)).toEqual(versionsBefore);
    await session.close();
  });

  it('with room, keeps the previous version as a history copy: previousVersion is kept', async () => {
    const h = createMemoryRepository();
    const { id, session, token } = await withSavedFile(h);
    const saved = await h.repository.save(token, docText(id, 'New'), 2);
    expect(saved.ok).toBe(true);
    if (saved.ok) expect(saved.value.previousVersion).toBe('kept');
    const history = (await h.recovery.versions(id)).filter((v) => v.origin === 'file');
    const savedOne = readProjectText(docText(id, 'Saved1'));
    expect(savedOne.ok && history.some((v) => savedOne.ok && v.checksum === savedOne.value.checksum)).toBe(true);
    await session.close();
  });

  it('succeeds by default when the previous content is already kept as a history copy, even with no room', async () => {
    const h = createMemoryRepository();
    const id = await make(h, 'Part');
    const { session, token } = await writerFor(h, id);
    // The creation content ('Part') is already the history copy of the file, so replacing it needs no new copy.
    h.faulty.failWith = 'QUOTA_EXCEEDED';
    const saved = await h.repository.save(token, docText(id, 'Saved1'), 1);
    expect(saved.ok).toBe(true);
    if (saved.ok) expect(saved.value.previousVersion).toBe('already-stored');
    await session.close();
  });

  it('an autosave with the same content does not count as history: the save is still refused by default', async () => {
    const h = createMemoryRepository();
    const { id, session, token } = await withSavedFile(h);
    // Another session autosaves the content that the next save would replace. Its own pruning may remove it later,
    // so it does not keep the previous version: a history copy is still needed.
    const elsewhere = issueWriteToken(id, 'elsewhere');
    expect((await h.repository.autosave(elsewhere, 1, docText(id, 'Saved1'))).ok).toBe(true);
    h.faulty.failWith = 'QUOTA_EXCEEDED';
    const refused = await h.repository.save(token, docText(id, 'New'), 2);
    expect(!refused.ok && refused.error.code).toBe('HISTORY_UNAVAILABLE');
    expect(await savedName(h, id)).toBe('Saved1');
    await session.close();
  });
});

describe('the recovery database broken: a save still works', () => {
  it('a writer opened while the recovery database is unavailable saves with replaceWithoutHistory, and is refused by default', async () => {
    const h = createMemoryRepository();
    const { id, session } = await withSavedFile(h);
    await session.close();

    // Unavailable from here on, for reads and writes alike.
    h.faulty.unavailable = true;
    const opened = await ProjectSession.open({ repository: h.repository, projectId: id, locks: new MemoryWriterLocks(), clock: new FakeClock() });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const writer = opened.value;
    expect(writer.mode.kind).toBe('writer');
    expect(writer.opened.notes.join(' ')).toMatch(/recovery database is unavailable/);

    const src = new ProjectSource(id);
    expect((await writer.attach(src, {})).ok).toBe(true);
    src.change('New');

    // 'Saved1' has no history copy, and the database cannot take one: refused by default, nothing written.
    const refused = await writer.save();
    expect(!refused.ok && refused.error.code).toBe('HISTORY_UNAVAILABLE');
    expect(await savedName(h, id)).toBe('Saved1');

    // The explicit override saves, and reports that the previous version was not kept.
    const overridden = await writer.save({ replaceWithoutHistory: true });
    expect(overridden.ok).toBe(true);
    if (overridden.ok) expect(overridden.value.previousVersion).toBe('not-kept');
    expect(await savedName(h, id)).toBe('New');
    await writer.close();
  });

  it('a repository save with the override succeeds when the recovery database is unavailable', async () => {
    const h = createMemoryRepository();
    const { id, session, token } = await withSavedFile(h);
    h.faulty.unavailable = true;
    const saved = await h.repository.save(token, docText(id, 'New'), 2, { replaceWithoutHistory: true });
    expect(saved.ok).toBe(true);
    expect(await savedName(h, id)).toBe('New');
    await session.close();
  });
});

describe("a writer's open applies the limit on other sessions' copies", () => {
  it('removes the oldest copies beyond the limit, reports them with their times, and keeps the rest', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    // Twelve other sessions stored with a limit far above the real one, as if nothing had been applied yet.
    const lenient = { keep: 5, reclaim: false, othersLimit: 1000 };
    for (let i = 0; i < OTHER_SESSION_COPIES_LIMIT + 2; i++) {
      const sessionId = `o${String(i).padStart(2, '0')}`;
      const rec = {
        projectId: id,
        sessionId,
        revision: 1,
        checksum: `${i}`.padStart(64, '0'),
        savedAt: at(i),
        text: docText(id, `O${i}`, at(i)),
        origin: 'autosave' as const,
      };
      expect((await h.recovery.addVersion(rec, { ...lenient, writerSession: sessionId })).stored).toBe(true);
    }

    const notices: RecoveryNotice[] = [];
    const repo: ProjectRepository = new StoreProjectRepository({
      projects: h.projects,
      recovery: h.faulty,
      journal: h.journalFault,
      now: () => '2026-02-01T00:00:00.000Z',
      newId: () => `x${Math.random()}`,
      onNotice: (n) => notices.push(n),
    });
    const opened = await ProjectSession.open({ repository: repo, projectId: id, locks: new MemoryWriterLocks(), clock: new FakeClock() });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;

    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ kind: 'other-copies-removed', reason: 'cap' });
    const removed = notices[0]?.removed ?? [];
    expect(removed.map((r) => r.sessionId)).toEqual(['o00', 'o01']);
    expect(removed[0]?.savedAt).toBe(at(0));
    const others = (await h.recovery.versions(id)).filter((v) => v.origin !== 'file');
    expect(others).toHaveLength(OTHER_SESSION_COPIES_LIMIT);
    await opened.value.close();
  });
});
