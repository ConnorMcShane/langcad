import { MemoryProjectStore, type ProjectStore } from '@cad/document';
import { MemoryJournal, type JournalEntry, type JournalListing, type JournalSlot, type JournalStore } from '../journal';
import { MemoryRecoveryStore } from '../recovery-memory';
import { decideAdd, type AddResult, type DamagedRecord, type PruneResult, type PrunePolicy, type RecoveryStore, type StoredVersion, type VersionRecord } from '../recovery-store';
import { StoreProjectRepository, type ProjectRepository, type RepositoryOptions } from '../repository';
import { PersistenceError, type StorageErrorCode } from '../result';
import type { WriterLease, WriterLocks } from '../locks';

/** In-memory writer locks. Set `unavailable` to act as a browser without Web Locks. */
export class MemoryWriterLocks implements WriterLocks {
  readonly held = new Set<string>();
  unavailable = false;

  async acquire(key: string): Promise<WriterLease | null> {
    if (this.unavailable) throw new PersistenceError('UNAVAILABLE', 'no Web Locks in this test');
    if (this.held.has(key)) return null;
    this.held.add(key);
    let released = false;
    return {
      release: () => {
        if (!released) this.held.delete(key);
        released = true;
      },
    };
  }
}

/**
 * Wraps a RecoveryStore and makes its writes fail on request. Set `failWith` to a code to make the
 * writes throw a PersistenceError with that code. Set it to null to restore them. Reads pass through.
 * `failNext` limits the failure to the next N writes. `onlyWhenReclaimFalse` fails only the ordinary
 * add, so the reclaim retry can be tested on its own.
 */
export class FaultyRecoveryStore implements RecoveryStore {
  failWith: StorageErrorCode | null = null;
  failNext = 0;
  onlyWhenReclaimFalse = false;
  /** When set, every call, reads included, fails as an unavailable database would. */
  unavailable = false;

  constructor(private readonly inner: RecoveryStore) {}

  private gate(): void {
    if (this.unavailable) throw new PersistenceError('UNAVAILABLE', 'the recovery database is unavailable in this test');
  }

  async prune(projectId: string, policy: PrunePolicy): Promise<PruneResult> {
    this.gate();
    this.check();
    return this.inner.prune(projectId, policy);
  }

  private check(applies = true): void {
    if (this.failWith === null || !applies) return;
    const code = this.failWith;
    if (this.failNext > 0) {
      this.failNext--;
      if (this.failNext === 0) this.failWith = null;
    }
    throw new PersistenceError(code, `injected ${code}`, code === 'UNKNOWN');
  }

  async addVersion(rec: VersionRecord, policy: PrunePolicy): Promise<AddResult> {
    this.gate();
    // A duplicate or stale add writes nothing in a real store, so it cannot fail for lack of room.
    const writes = decideAdd(await this.inner.versions(rec.projectId), rec) === 'add';
    if (writes) this.check(!(this.onlyWhenReclaimFalse && policy.reclaim));
    return this.inner.addVersion(rec, policy);
  }

  async deleteVersion(projectId: string, seq: number): Promise<boolean> {
    this.gate();
    this.check();
    return this.inner.deleteVersion(projectId, seq);
  }
  versions(projectId: string): Promise<StoredVersion[]> {
    this.gate();
    return this.inner.versions(projectId);
  }
  versionProjectIds(): Promise<string[]> {
    this.gate();
    return this.inner.versionProjectIds();
  }
  async deleteSessionVersions(projectId: string, sessionId: string): Promise<number> {
    this.gate();
    this.check();
    return this.inner.deleteSessionVersions(projectId, sessionId);
  }
  async deleteVersions(projectId: string): Promise<void> {
    this.gate();
    this.check();
    return this.inner.deleteVersions(projectId);
  }
  async addDamaged(rec: DamagedRecord): Promise<boolean> {
    this.gate();
    this.check();
    return this.inner.addDamaged(rec);
  }
  damaged(projectId?: string): Promise<DamagedRecord[]> {
    this.gate();
    return this.inner.damaged(projectId);
  }
  close(): Promise<void> {
    return this.inner.close();
  }
}

/**
 * Wraps a JournalStore and makes its writes report 'storage-full' while `failWrites` is set, as a full
 * localStorage does. Reads and clears pass through.
 */
export class FaultyJournal implements JournalStore {
  failWrites = false;

  constructor(private readonly inner: JournalStore) {}

  read(projectId: string, sessionId: string): JournalSlot {
    return this.inner.read(projectId, sessionId);
  }
  write(entry: JournalEntry): 'written' | 'kept' | 'too-large' | 'storage-full' | 'refused' {
    if (this.failWrites) return 'storage-full';
    return this.inner.write(entry);
  }
  clear(projectId: string, sessionId: string): void {
    this.inner.clear(projectId, sessionId);
  }
  list(): JournalListing[] {
    return this.inner.list();
  }
}

export interface MemoryRepositoryHandle {
  readonly repository: ProjectRepository;
  readonly projects: ProjectStore;
  /** The raw in-memory recovery store, for inspection. */
  readonly recovery: MemoryRecoveryStore;
  /** Wraps `recovery`: set failWith to make recovery writes fail. The repository uses this one. */
  readonly faulty: FaultyRecoveryStore;
  /** The raw in-memory journal, for inspection and seeding. */
  readonly journal: MemoryJournal;
  /** Wraps `journal`: set failWrites to make journal writes report storage-full. The repository uses this one. */
  readonly journalFault: FaultyJournal;
}

/** A repository over in-memory stores, with deterministic ids and timestamps. */
export function createMemoryRepository(
  options: { maxBytes?: number; keepVersions?: number; otherCopiesLimit?: number; onNotice?: RepositoryOptions['onNotice']; keepFiles?: RepositoryOptions['keepFiles'] } = {},
): MemoryRepositoryHandle {
  const projects = new MemoryProjectStore();
  const recovery = new MemoryRecoveryStore();
  const faulty = new FaultyRecoveryStore(recovery);
  const journal = new MemoryJournal();
  const journalFault = new FaultyJournal(journal);
  let seconds = 0;
  let ids = 0;
  return {
    projects,
    recovery,
    faulty,
    journal,
    journalFault,
    repository: new StoreProjectRepository({
      projects,
      recovery: faulty,
      journal: journalFault,
      now: () => new Date(Date.UTC(2026, 0, 1) + seconds++ * 1000).toISOString(),
      newId: () => `p${++ids}`,
      maxBytes: options.maxBytes,
      keepVersions: options.keepVersions,
      otherCopiesLimit: options.otherCopiesLimit,
      onNotice: options.onNotice,
      keepFiles: options.keepFiles,
    }),
  };
}
