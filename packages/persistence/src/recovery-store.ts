// Recovery storage: autosaved versions, damaged copies and per-project metadata. This is the
// persistence layer's own database, separate from the document package's project database, so the
// document package's schema version is not touched.
//
// Rules every implementation keeps:
//   - addVersion refuses a revision that is not above the project's highest stored revision (the
//     check and the write are one step).
//   - Pruning keeps the newest `keep` versions of a project and never touches other projects.
//   - Damaged copies are never deleted by this package: not by pruning, not by a later autosave,
//     not by a save, and not by deleteProject. They are the only copy of unreadable data.

import type { StorageErrorCode } from './result';

export interface VersionRecord {
  readonly projectId: string;
  /** Effective revision: rises across sessions and across explicit saves. */
  readonly revision: number;
  readonly savedAt: string;
  readonly text: string;
}

export interface DamagedRecord {
  readonly projectId: string;
  /** 'project' is the saved record; 'version' is an autosaved version. */
  readonly origin: 'project' | 'version';
  readonly revision: number | null;
  readonly savedAt: string;
  readonly text: string;
  /** SHA-256 of the text. Identical copies are kept once. */
  readonly digest: string;
  readonly code: StorageErrorCode;
  readonly message: string;
  readonly capturedAt: string;
}

export interface ProjectMeta {
  readonly projectId: string;
  /** Effective revision of the last explicit save, or null when the project was never saved by a session. */
  readonly savedRevision: number | null;
  readonly savedChecksum: string | null;
}

export interface RecoveryStore {
  /** Returns false, and writes nothing, when `rec.revision` is not above the project's highest stored revision. */
  addVersion(rec: VersionRecord, keep: number): Promise<boolean>;
  /** Newest first. */
  versionsNewestFirst(projectId: string): Promise<VersionRecord[]>;
  /** Highest version revision stored for a project, or null when there are none. */
  highestVersionRevision(projectId: string): Promise<number | null>;
  /** Drops all but the newest `keep` versions of the project. Returns how many were removed. */
  pruneVersions(projectId: string, keep: number): Promise<number>;
  /** Keeps a damaged copy. Returns false when an identical copy is already kept for the project. */
  addDamaged(rec: DamagedRecord): Promise<boolean>;
  damaged(projectId?: string): Promise<DamagedRecord[]>;
  getMeta(projectId: string): Promise<ProjectMeta | undefined>;
  setMeta(meta: ProjectMeta): Promise<void>;
  /** Removes versions and metadata. Damaged copies stay, by design. */
  deleteProject(projectId: string): Promise<void>;
  close(): Promise<void>;
}
