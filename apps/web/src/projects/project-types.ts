// What the project controller shows, takes and answers.

import {
  AutosaveController,
  type Clock,
  type Outcome,
  type PersistenceStatus,
  type ProjectRepository,
  type ProjectVersionInfo,
  type RecoveryCandidate,
  type RecoveryNotice,
  type StorageManagerLike,
  type WriterLocks,
} from '@cad/persistence';
import type { ModellingController } from '../modelling/modelling-types';
import type { ProjectMode, StatusView } from './status';

/** Where the user is going when a question about the current project is answered. */
export type Target = { readonly kind: 'open'; readonly id: string } | { readonly kind: 'new' } | { readonly kind: 'file'; readonly text: string };

export type DialogState =
  | null
  | { readonly kind: 'open' }
  | { readonly kind: 'recovery' }
  /** The saved versions this project still keeps, newest first. `versions` is null while they load. */
  | { readonly kind: 'versions'; readonly versions: readonly ProjectVersionInfo[] | null; readonly error: string | null }
  /** Asked before switching away from unsaved work. `protection` says whether the work is kept or at risk. */
  | { readonly kind: 'unsaved'; readonly target: Target; readonly protection: 'kept' | 'unprotected' }
  /** HISTORY_UNAVAILABLE: the previous version cannot be kept. The user saves anyway, or not. */
  | { readonly kind: 'history'; readonly target: Target | null }
  | { readonly kind: 'delete'; readonly id: string; readonly name: string; readonly current: boolean; readonly back: 'open' | null }
  /** Deleting one unsaved copy, with its time in the question. */
  | { readonly kind: 'delete-copy'; readonly copyId: string; readonly name: string; readonly savedAt: string }
  /** An unfinished sketch has work that is not in the document. Asked before a switch drops it. */
  | { readonly kind: 'sketch'; readonly target: Target };

export type NoticeAction = 'retry' | 'make-copy' | 'download' | 'new' | 'open' | 'review-copies' | 'edit-here';

export interface Notice {
  readonly id: number;
  readonly tone: 'info' | 'warn' | 'error';
  readonly text: string;
  readonly actions: readonly NoticeAction[];
}

export interface ProjectRow {
  readonly id: string;
  readonly name: string;
  readonly modifiedAt: string;
  /** Unsaved copies kept for this project. Null while they are being counted. */
  readonly unsavedCopies: number | null;
}

export interface ProjectState {
  readonly mode: ProjectMode;
  readonly projectId: string | null;
  /** True when the document differs from the saved project. */
  readonly dirty: boolean;
  readonly status: StatusView;
  readonly saving: boolean;
  /** Any operation is running. */
  readonly busy: boolean;
  /** True while the project database is taking a while to open (not yet an error). */
  readonly slow: boolean;
  /** When the saved file was last written (its record's time), or null when there is none. */
  readonly savedAt: string | null;
  /** Unsaved copies kept for the open project, seen or not. */
  readonly copies: readonly RecoveryCandidate[];
  /** The copy whose model is shown in the viewport as a preview, or null. */
  readonly previewCopyId: string | null;
  readonly dialog: DialogState;
  readonly notices: readonly Notice[];
  readonly list: { readonly loading: boolean; readonly rows: readonly ProjectRow[]; readonly error: string | null };
  readonly persistence: PersistenceStatus | 'unknown';
  /** Plain reason the project is not protected, for the banner. Null when protected. */
  readonly reason: string | null;
  /** True when the browser's project storage could be opened. */
  readonly storageAvailable: boolean;
}

export type ProjectResult = { readonly ok: true } | { readonly ok: false; readonly message: string };

/** What the controller needs from the outside world. The browser and the tests supply each piece. */
export interface ProjectDeps {
  readonly modelling: Pick<ModellingController, 'edit' | 'loadProject' | 'preview' | 'discardPreview' | 'documentSource' | 'getState' | 'settled' | 'hold' | 'deferChanges'>;
  /** Opens the project database. Recovery notices are passed to onNotice. */
  readonly createRepository: (onNotice: (notice: RecoveryNotice) => void) => Promise<Outcome<ProjectRepository>>;
  readonly locks: WriterLocks | null;
  readonly clock: Clock;
  /** The id of the project that was open, kept across reloads. */
  readonly lastProject: { get(): string | null; set(id: string): void; clear(): void };
  /** Which unsaved copies the user has already seen, so they are not offered again at start. Kept across reloads. */
  readonly seen?: { has(key: string): boolean; add(key: string): void };
  readonly storage?: StorageManagerLike;
  /** Starts a file download. */
  readonly download: (filename: string, text: string) => void;
  /**
   * The sketch in progress, if any. Its work is not in the document until it is finished, so a switch, a new project
   * or a reload would drop it: the user is asked first.
   */
  readonly sketch?: { unfinished(): boolean; finish(): Promise<boolean>; discard(): void; settled?(): Promise<void> };
  /** Connects the page's leave and hide events to an autosave controller. Returns the function that removes them. */
  readonly bindLifecycle?: (controller: AutosaveController) => () => void;
  /** Extension for project files. Defaults to the configured one. */
  readonly fileExtension?: string;
  /** The synchronous journal limit, in characters. Defaults to JOURNAL_ON_CHANGE_LIMIT_CHARS. */
  readonly journalLimit?: number;
}
