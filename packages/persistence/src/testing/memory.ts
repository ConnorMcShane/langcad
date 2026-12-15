import { MemoryProjectStore, type ProjectStore } from '@cad/document';
import { MemoryRecoveryStore } from '../recovery-memory';
import type { DamagedRecord, ProjectMeta, RecoveryStore, VersionRecord } from '../recovery-store';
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
 * Wraps a RecoveryStore and makes its writes fail on request. Set `failWith` to a code to make
 * addVersion, addDamaged and setMeta throw a PersistenceError with that code. Set it to null to
 * restore them. Reads always pass through.
 */
export class FaultyRecoveryStore implements RecoveryStore {
  failWith: StorageErrorCode | null = null;
  /** Make only the next N writes fail, then recover. */
  failNext = 0;

  constructor(private readonly inner: RecoveryStore) {}

  private check(): void {
    if (this.failWith === null) return;
    const code = this.failWith;
    if (this.failNext > 0) {
      this.failNext--;
      if (this.failNext === 0) this.failWith = null;
    }
    throw new PersistenceError(code, `injected ${code}`, code === 'UNKNOWN');
  }

  async addVersion(rec: VersionRecord, keep: number): Promise<boolean> {
    this.check();
    return this.inner.addVersion(rec, keep);
  }
  versionsNewestFirst(projectId: string): Promise<VersionRecord[]> {
    return this.inner.versionsNewestFirst(projectId);
  }
  highestVersionRevision(projectId: string): Promise<number | null> {
    return this.inner.highestVersionRevision(projectId);
  }
  async pruneVersions(projectId: string, keep: number): Promise<number> {
    return this.inner.pruneVersions(projectId, keep);
  }
  async addDamaged(rec: DamagedRecord): Promise<boolean> {
    this.check();
    return this.inner.addDamaged(rec);
  }
  damaged(projectId?: string): Promise<DamagedRecord[]> {
    return this.inner.damaged(projectId);
  }
  getMeta(projectId: string): Promise<ProjectMeta | undefined> {
    return this.inner.getMeta(projectId);
  }
  async setMeta(meta: ProjectMeta): Promise<void> {
    this.check();
    return this.inner.setMeta(meta);
  }
  deleteProject(projectId: string): Promise<void> {
    return this.inner.deleteProject(projectId);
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
  /** Advances the timestamps used by the repository, one second per call. */
  tick(): void;
}

/** A repository over in-memory stores, with deterministic ids and timestamps. */
export function createMemoryRepository(options: { maxBytes?: number; keepVersions?: number } = {}): MemoryRepositoryHandle {
  const projects = new MemoryProjectStore();
  const recovery = new MemoryRecoveryStore();
  const faulty = new FaultyRecoveryStore(recovery);
  let seconds = 0;
  let ids = 0;
  const handle: MemoryRepositoryHandle = {
    projects,
    recovery,
    faulty,
    tick: () => {
      seconds++;
    },
    repository: new StoreProjectRepository({
      projects,
      recovery: faulty,
      now: () => new Date(Date.UTC(2026, 0, 1) + seconds * 1000).toISOString(),
      newId: () => `p${++ids}`,
      maxBytes: options.maxBytes,
      keepVersions: options.keepVersions,
    }),
  };
  return handle;
}
