import { MemoryProjectStore, type ProjectStore } from '@cad/document';
import { MemoryJournal } from '../journal';
import { MemoryRecoveryStore } from '../recovery-memory';
import type { AddResult, DamagedRecord, RecoveryStore, VersionRecord } from '../recovery-store';
import { StoreProjectRepository, type ProjectRepository } from '../repository';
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

  constructor(private readonly inner: RecoveryStore) {}

  private check(applies = true): void {
    if (this.failWith === null || !applies) return;
    const code = this.failWith;
    if (this.failNext > 0) {
      this.failNext--;
      if (this.failNext === 0) this.failWith = null;
    }
    throw new PersistenceError(code, `injected ${code}`, code === 'UNKNOWN');
  }

  async addVersion(rec: VersionRecord, keep: number, reclaim: boolean): Promise<AddResult> {
    this.check(!(this.onlyWhenReclaimFalse && reclaim));
    return this.inner.addVersion(rec, keep, reclaim);
  }
  versionsNewestFirst(projectId: string): Promise<VersionRecord[]> {
    return this.inner.versionsNewestFirst(projectId);
  }
  highestVersionRevision(projectId: string): Promise<number | null> {
    return this.inner.highestVersionRevision(projectId);
  }
  versionProjectIds(): Promise<string[]> {
    return this.inner.versionProjectIds();
  }
  async addDamaged(rec: DamagedRecord): Promise<boolean> {
    this.check();
    return this.inner.addDamaged(rec);
  }
  damaged(projectId?: string): Promise<DamagedRecord[]> {
    return this.inner.damaged(projectId);
  }
  async deleteVersions(projectId: string): Promise<void> {
    this.check();
    return this.inner.deleteVersions(projectId);
  }
  close(): Promise<void> {
    return this.inner.close();
  }
}

export interface MemoryRepositoryHandle {
  readonly repository: ProjectRepository;
  readonly projects: ProjectStore;
  readonly recovery: MemoryRecoveryStore;
  readonly faulty: FaultyRecoveryStore;
  readonly journal: MemoryJournal;
}

/** A repository over in-memory stores, with deterministic ids and timestamps. */
export function createMemoryRepository(options: { maxBytes?: number; keepVersions?: number } = {}): MemoryRepositoryHandle {
  const projects = new MemoryProjectStore();
  const recovery = new MemoryRecoveryStore();
  const faulty = new FaultyRecoveryStore(recovery);
  const journal = new MemoryJournal();
  let seconds = 0;
  let ids = 0;
  return {
    projects,
    recovery,
    faulty,
    journal,
    repository: new StoreProjectRepository({
      projects,
      recovery: faulty,
      journal,
      now: () => new Date(Date.UTC(2026, 0, 1) + seconds++ * 1000).toISOString(),
      newId: () => `p${++ids}`,
      maxBytes: options.maxBytes,
      keepVersions: options.keepVersions,
    }),
  };
}
