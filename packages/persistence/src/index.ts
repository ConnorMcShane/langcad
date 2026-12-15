// Public surface of @cad/persistence. Headless: no React, no DOM types in the signatures, and no
// kernel. The save and open UI uses ProjectRepository, ProjectSession and requestPersistentStorage.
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
  type OpenedProject,
  type SavedState,
  type RecoveryCandidate,
  type ExportedFile,
  StoreProjectRepository,
  createIndexedDbRepository,
  emptyDocument,
  type RepositoryOptions,
} from './repository';

export { type RecoveryStore, type VersionRecord, type DamagedRecord, type ProjectMeta } from './recovery-store';
export { openRecoveryDatabase, IndexedDbRecoveryStore } from './recovery-idb';

export { AutosaveController, bindPageLifecycle, DEFAULT_AUTOSAVE, type AutosaveState, type AutosaveSink, type AutosaveOptions, type AutosaveListener, type DocumentSource } from './autosave';
export { systemClock, type Clock, type TimerId } from './clock';

export { ProjectSession, writerLockKey, type SessionMode, type ReadOnlyReason, type OpenSessionOptions } from './session';
export { WebWriterLocks, browserWriterLocks, type WriterLease, type WriterLocks } from './locks';

export { requestPersistentStorage, storageEstimate, browserStorageManager, type PersistenceStatus, type StorageManagerLike } from './storage';
