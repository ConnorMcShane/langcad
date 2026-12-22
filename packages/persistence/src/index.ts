// Public surface of @cad/persistence. Headless: no React, no DOM types in the signatures, and no
// kernel. The save and open UI uses ProjectRepository, ProjectSession and requestPersistentStorage.
// Writes need a WriteToken, which only a writer ProjectSession issues (see ProjectSession.writeToken).
//
// Stored data is the document package's project envelope only. Never kernel tokens, triangle
// indices or meshes.

export { PersistenceError, failure, ok, toPersistenceError, type Outcome, type StorageErrorCode } from './result';
export { PROJECT_FILE_EXTENSION, MAX_PROJECT_BYTES, VERSIONS_PER_PROJECT, MAX_NAME_LENGTH, OPEN_TIMEOUT_MS } from './limits';
export { readProjectText, type ValidProject } from './validate';
export { checkName, safeFileStem } from './names';

export {
  type ProjectRepository,
  type ProjectSummaryInfo,
  type ProjectVersionInfo,
  type OpenedProject,
  type JournalReport,
  type SavedState,
  type RecoveryCandidate,
  type RecoveryNotice,
  type SaveOptions,
  type SaveResult,
  type PreviousVersion,
  type ExportedFile,
  StoreProjectRepository,
  createIndexedDbRepository,
  emptyDocument,
  newProjectId,
  type RepositoryOptions,
} from './repository';

export {
  type RecoveryStore,
  type VersionRecord,
  type StoredVersion,
  type AddResult,
  type DamagedRecord,
  type PrunePolicy,
  type RemovedCopy,
  RECLAIM_KEEP,
  FILE_COPIES_KEPT,
  OTHER_SESSION_COPIES_LIMIT,
  type PruneResult,
} from './recovery-store';
export { openRecoveryDatabase, IndexedDbRecoveryStore } from './recovery-idb';

export { type JournalStore, type JournalEntry, type JournalSlot, type JournalListing, type JournalWrite, JOURNAL_MAX_BYTES, localStorageJournal, StorageJournal } from './journal';

export {
  AutosaveController,
  bindPageLifecycle,
  DEFAULT_AUTOSAVE,
  type AutosaveState,
  type AutosaveSink,
  type AutosaveOptions,
  type AutosaveListener,
  type DocumentSource,
  type ExitRisk,
} from './autosave';
export { systemClock, type Clock, type TimerId } from './clock';

export { ProjectSession, writerLockKey, type SessionMode, type ReadOnlyReason, type OpenSessionOptions, type AttachOptions } from './session';
export { type WriteToken, newSessionId } from './token';
export { WebWriterLocks, browserWriterLocks, type WriterLease, type WriterLocks } from './locks';

export { requestPersistentStorage, storageEstimate, browserStorageManager, type PersistenceStatus, type StorageManagerLike } from './storage';
