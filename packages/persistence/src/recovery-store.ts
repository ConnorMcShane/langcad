// Recovery storage: autosaved versions and damaged copies. This is the persistence layer's own
// database, separate from the document package's project database. The saved revision and checksum
// live in the project record itself (see ProjectRecord in @cad/document), so one write covers both.
//
// Rules every implementation keeps:
//   - addVersion checks the revision and writes in one step. A revision not above the highest stored
//     one is refused and nothing is written.
//   - addVersion adds the new version and prunes in ONE transaction. Either both happen or neither
//     does. Pruning keeps the newest `keep` versions normally, and `RECLAIM_KEEP` when `reclaim` is
//     set (the retry after a quota failure). A failed write leaves every readable version in place.
//   - Damaged copies are never deleted by this package: not by pruning, not by a later autosave,
//     not by a save, and not by deleting a project. They are the only copy of unreadable data.

import type { StorageErrorCode } from './result';

/** Versions kept after a reclaim: the new one plus the one before it. */
export const RECLAIM_KEEP = 2;

export interface VersionRecord {
  readonly projectId: string;
  /** Effective revision: rises across sessions and explicit saves. */
  readonly revision: number;
  readonly savedAt: string;
  readonly text: string;
}

export interface DamagedRecord {
  readonly projectId: string;
  /** 'project' is the saved record; 'version' is an autosaved version; 'journal' is a localStorage slot. */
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

/** `stored` is false when the revision was not above the stored one, and nothing was written. `pruned` counts versions removed in the same step. */
export interface AddResult {
  readonly stored: boolean;
  readonly pruned: number;
}

export interface RecoveryStore {
  addVersion(rec: VersionRecord, keep: number, reclaim: boolean): Promise<AddResult>;
  /** Newest first. */
  versionsNewestFirst(projectId: string): Promise<VersionRecord[]>;
  /** Highest version revision stored for a project, or null when there are none. */
  highestVersionRevision(projectId: string): Promise<number | null>;
  /** Every project id that has at least one stored version. */
  versionProjectIds(): Promise<string[]>;
  /** Keeps a damaged copy. Returns false when an identical copy is already kept for the project. */
  addDamaged(rec: DamagedRecord): Promise<boolean>;
  damaged(projectId?: string): Promise<DamagedRecord[]>;
  /** Removes the project's versions. Damaged copies stay. */
  deleteVersions(projectId: string): Promise<void>;
  close(): Promise<void>;
}
