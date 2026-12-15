// Fourth review round: pruning is per session. A dead session's newest unsaved copy survives every later
// autosave of a live session, the per-project cap on other sessions is reported, an explicit discard removes
// exactly one offered copy with a token, and the kept set does not depend on the order entries arrive in.
import { describe, expect, it } from 'vitest';
import { serializeProject } from '@cad/document';
import { emptyDocument, StoreProjectRepository, type ProjectRepository, type RecoveryNotice } from '../src/repository';
import { OTHER_SESSION_COPIES_LIMIT, versionsToPrune, type StoredVersion } from '../src/recovery-store';
import { ProjectSession } from '../src/session';
import { issueWriteToken } from '../src/token';
import { createMemoryRepository, MemoryWriterLocks, FakeClock, type MemoryRepositoryHandle } from '../src/testing';
import { writerFor } from './helpers';

const T = (id: string, name: string, savedAt: string) => serializeProject({ ...emptyDocument(id, name), name }, savedAt);

/** savedAt values that increase with `i`, so that the canonical order is the order of `i`. */
const at = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString();

function realClock(): FakeClock {
  const c = new FakeClock();
  c.advance(Date.UTC(2026, 1, 1));
  return c;
}

async function make(h: MemoryRepositoryHandle): Promise<string> {
  const created = await h.repository.create('Part');
  if (!created.ok) throw new Error('setup failed');
  return created.value.id;
}

/** A session that autosaved revisions 1..n and then stopped, as a tab does when it crashes. */
async function crashedSession(h: MemoryRepositoryHandle, id: string, sessionId: string, n: number, prefix: string): Promise<void> {
  const token = issueWriteToken(id, sessionId);
  for (let r = 1; r <= n; r++) {
    const stored = await h.repository.autosave(token, r, T(id, `${prefix}${r}`, at(r)));
    if (!stored.ok) throw new Error(`seed failed at ${r}: ${stored.error.message}`);
  }
}

function otherTab(h: MemoryRepositoryHandle, onNotice?: (n: RecoveryNotice) => void): ProjectRepository {
  return new StoreProjectRepository({
    projects: h.projects,
    recovery: h.recovery,
    journal: h.journal,
    now: () => '2026-02-01T00:00:00.000Z',
    newId: () => `x${Math.random()}`,
    onNotice,
  });
}

async function openOffers(repo: ProjectRepository, id: string) {
  const s = await ProjectSession.open({ repository: repo, projectId: id, locks: new MemoryWriterLocks(), clock: realClock() });
  if (!s.ok) throw new Error(`open failed: ${s.error.message}`);
  return s.value;
}

describe('a dead session keeps its newest unsaved copy until the user acts', () => {
  it('crash with unsaved work, reopen, ignore the offer, 50 autosaves, close, reopen: the copy is still offered', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    await crashedSession(h, id, 'dead-a', 10, 'A');

    // Reopen as a new writer and ignore the offer entirely.
    const live = await openOffers(h.repository, id);
    expect(live.opened.copies.map((c) => c.project.document.name)).toContain('A10');
    const token = live.writeToken;
    if (token === null) throw new Error('expected a writer session');

    // The live session autosaves 50 times: its own pruning must not reach the dead session's copy.
    for (let r = 1; r <= 50; r++) {
      const stored = await h.repository.autosave(token, r, T(id, `L${r}`, at(100 + r)));
      expect(stored.ok).toBe(true);
    }
    await live.close();

    const again = await openOffers(otherTab(h), id);
    expect(again.opened.copies.map((c) => c.project.document.name)).toContain('A10');
    await again.close();
  });

  it('a live session\'s 50 autosaves leave the newest copy of each dead session in place', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    await crashedSession(h, id, 'dead-a', 1, 'A');
    await crashedSession(h, id, 'dead-b', 1, 'B');
    const { session, token } = await writerFor(h, id);
    for (let r = 1; r <= 50; r++) expect((await h.repository.autosave(token, r, T(id, `L${r}`, at(200 + r)))).ok).toBe(true);
    await session.close();
    const names = (await openOffers(otherTab(h), id)).opened.copies.map((c) => c.project.document.name);
    expect(names).toEqual(expect.arrayContaining(['A1', 'B1']));
  });
});

describe('discardCopy removes exactly one offered copy, and needs the writer token', () => {
  it('discards only the chosen copy of another session', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    await crashedSession(h, id, 'dead-a', 3, 'A');
    await crashedSession(h, id, 'dead-b', 2, 'B');
    const { session, token } = await writerFor(h, id);
    const before = await openOffers(otherTab(h), id);
    const offered = before.opened.copies;
    await before.close();
    const pick = offered.find((c) => c.project.document.name === 'A3');
    if (!pick) throw new Error('A3 should be offered');

    const removed = await h.repository.discardCopy(token, pick.id);
    expect(removed.ok).toBe(true);

    const after = (await openOffers(otherTab(h), id)).opened.copies.map((c) => c.project.document.name);
    expect(after).not.toContain('A3');
    expect(after).toContain('B2');
    await session.close();
  });

  it('refuses a discard without a live writer token, and leaves the copy in place', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    await crashedSession(h, id, 'dead-a', 1, 'A');
    const before = await openOffers(otherTab(h), id);
    const pick = before.opened.copies[0];
    await before.close();
    if (!pick) throw new Error('expected an offer');

    const refused = await otherTab(h).discardCopy(null as never, pick.id);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error.code).toBe('READ_ONLY');
    expect((await h.recovery.versions(id)).length).toBeGreaterThan(0);
  });

  it('reports NOT_FOUND for an id that is not an offered copy of this project', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const { session, token } = await writerFor(h, id);
    const r = await h.repository.discardCopy(token, 'v999999');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('NOT_FOUND');
    await session.close();
  });
});

describe('the cap on other sessions\' copies is reported with the removed copy\'s time', () => {
  it('an eleventh other session removes the oldest copy and says so through onNotice', async () => {
    const h = createMemoryRepository();
    const id = await make(h);
    const notices: RecoveryNotice[] = [];
    const repo = otherTab(h, (n) => notices.push(n));
    // Eleven sessions other than the writer: one more than the limit, so the oldest must go.
    for (let i = 0; i <= OTHER_SESSION_COPIES_LIMIT; i++) {
      const token = issueWriteToken(id, `s${String(i).padStart(2, '0')}`);
      expect((await repo.autosave(token, 1, T(id, `S${i}`, at(i)))).ok).toBe(true);
    }
    expect(notices).toHaveLength(0);
    // The writer's own autosave is what triggers the check: it is not one of the others.
    const writer = issueWriteToken(id, 'live');
    expect((await repo.autosave(writer, 1, T(id, 'L1', at(50)))).ok).toBe(true);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ kind: 'other-copies-removed', reason: 'cap' });
    expect(notices[0]?.removed).toEqual([expect.objectContaining({ sessionId: 's00', savedAt: at(0) })]);
    const others = (await h.recovery.versions(id)).filter((v) => v.origin !== 'file' && v.sessionId !== 'live');
    expect(others).toHaveLength(OTHER_SESSION_COPIES_LIMIT);
    expect(others.map((v) => v.sessionId)).not.toContain('s00');
  });
});

describe('the kept set does not depend on the order entries arrive in', () => {
  function copy(i: number, seq: number): StoredVersion {
    return {
      projectId: 'p',
      sessionId: `s${i % 13}`,
      revision: i % 3,
      checksum: `c${i % 4}`,
      savedAt: at(i % 7),
      text: '',
      origin: 'autosave',
      seq,
    };
  }

  it('the same stored copies in any order prune the same seqs and report the same removals', () => {
    const existing = Array.from({ length: 30 }, (_, i) => copy(i, i + 1));
    const policy = { writerSession: 'writer', keep: 5, reclaim: false };
    const expected = versionsToPrune(existing, policy);
    for (let k = 0; k < 20; k++) {
      const shuffled = [...existing].sort((a, b) => ((a.seq * (k + 7)) % 31) - ((b.seq * (k + 7)) % 31));
      const got = versionsToPrune(shuffled, policy);
      expect(got.seqs).toEqual(expected.seqs);
      expect(got.removedOthers).toEqual(expected.removedOthers);
      expect(got.removedOthersReason).toEqual(expected.removedOthersReason);
    }
    expect(expected.removedOthersReason).toBe('cap');
  });
});
