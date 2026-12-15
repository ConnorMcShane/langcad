// Recovery storage: autosaved versions and damaged copies. This is the persistence layer's own
// database, separate from the document package's project database.
//
// Rules every implementation keeps:
//   - A version is identified by its session. A revision orders versions only within one session:
//     addVersion refuses a revision not above the session's own newest stored revision ('stale').
//     Revisions of different sessions are never compared.
//   - A version whose checksum is already stored for the project is not stored again ('duplicate'):
//     the same content is then stored elsewhere already.
//   - addVersion adds and prunes in ONE transaction. Pruning keeps the newest `keep` versions of the
//     project, ordered by the order they were stored (not by revision or clock). On a quota retry
//     (`reclaim`) it keeps RECLAIM_KEEP. A failure rolls back and every version stays.
//   - Damaged copies are never deleted by this package.

import type { StorageErrorCode } from './result';

/** Versions kept after a reclaim: the new one plus the one before it. */
export const RECLAIM_KEEP = 2;

export interface VersionRecord {
  readonly projectId: string;
  /** The writer session that stored it. */
  readonly sessionId: string;
  /** Revision within that session. */
  readonly revision: number;
  /** Checksum of the document. Identical content has identical checksums. */
  readonly checksum: string;
  readonly savedAt: string;
  readonly text: string;
  /**
   * 'autosave' (or absent): unsaved work from a writer session, offered on open while it differs from the saved file.
   * 'file': the content of a saved file that a save replaced, or the creation content. It is kept so that no
   * stored content is lost, but it is history: it is never offered as an unsaved copy, and it is not stale-checked.
   */
  readonly origin?: 'autosave' | 'file';
}

export interface StoredVersion extends VersionRecord {
  /** Store order, oldest first. Assigned by the store. */
  readonly seq: number;
}

export type AddResult = { readonly stored: true; readonly pruned: number } | { readonly stored: false; readonly reason: 'stale' | 'duplicate' };

export interface DamagedRecord {
  readonly projectId: string;
  /** 'project' is the saved record; 'version' is an autosaved version; 'journal' is a journal slot. */
  readonly origin: 'project' | 'version' | 'journal';
  readonly revision: number | null;
  readonly savedAt: string;
  readonly text: string;
  /** SHA-256 of the text. Identical copies are kept once. */
  readonly digest: string;
  readonly code: StorageErrorCode;
  readonly message: string;
  readonly capturedAt: string;
}

export interface RecoveryStore {
  addVersion(rec: VersionRecord, keep: number, reclaim: boolean): Promise<AddResult>;
  /** Every version of a project, oldest first. */
  versions(projectId: string): Promise<StoredVersion[]>;
  /** Every project id that has at least one stored version. */
  versionProjectIds(): Promise<string[]>;
  /** Removes one session's versions of a project. Damaged copies stay. Returns how many were removed. */
  deleteSessionVersions(projectId: string, sessionId: string): Promise<number>;
  /** Removes every version of a project (explicit delete). Damaged copies stay. */
  deleteVersions(projectId: string): Promise<void>;
  /** Keeps a damaged copy. Returns false when an identical copy is already kept for the project. */
  addDamaged(rec: DamagedRecord): Promise<boolean>;
  damaged(projectId?: string): Promise<DamagedRecord[]>;
  close(): Promise<void>;
}

/** The shared rule for a new version against the stored ones of its project. Used by both stores. */
export function decideAdd(existing: readonly StoredVersion[], rec: VersionRecord): 'duplicate' | 'stale' | 'add' {
  if (existing.some((v) => v.checksum === rec.checksum)) return 'duplicate';
  // Only autosaves are ordered by revision. A file copy is not new work of its session.
  if (rec.origin !== 'file' && existing.some((v) => v.sessionId === rec.sessionId && v.revision >= rec.revision)) return 'stale';
  return 'add';
}

/**
 * The seqs to drop for a project after an add, oldest first. Autosaves keep the newest `limit`. File copies
 * (replaced saved content) keep only the newest one, so the content the last save replaced is always there.
 */
export function seqsToPrune(existing: readonly StoredVersion[], limit: number): number[] {
  const byAge = (a: StoredVersion, b: StoredVersion) => a.seq - b.seq;
  const autosaves = existing.filter((v) => v.origin !== 'file').sort(byAge);
  const files = existing.filter((v) => v.origin === 'file').sort(byAge);
  const dropAutosaves = autosaves.slice(0, Math.max(0, autosaves.length - limit));
  const dropFiles = files.slice(0, Math.max(0, files.length - FILE_COPIES_KEPT));
  return [...dropAutosaves, ...dropFiles].map((v) => v.seq).sort((a, b) => a - b);
}

/** File copies kept per project: the newest replaced file. */
export const FILE_COPIES_KEPT = 1;
