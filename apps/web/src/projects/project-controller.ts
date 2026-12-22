// The project controller: connects the modelling controller's document to a ProjectSession from @cad/persistence.
// Plain TypeScript with no React. The UI, the keyboard shortcuts, the page lifecycle and any assistant call the same
// methods, so each action exists once.
//
// What it guarantees:
//   - Opening another project first saves, keeps or discards the current one, after asking. Nothing is dropped silently.
//   - While a switch runs, the document is held: edits are refused until the target is shown. If the target cannot be
//     opened, the project that was open comes back exactly as it was, still protected.
//   - A project's document is loaded before autosave is attached to it, and autosave is detached before another
//     project's document is loaded, so one project's edits can never be written into another.
//   - Undo history starts fresh in an opened project (the modelling controller's loadProject).
//   - Operations run one at a time, in order (a save never overlaps a switch).
//   - "Saved" is shown only when the model equals the stored file. The stored checksum is read back after each save.
//   - Choosing a version never deletes another copy. Copies are deleted one at a time, by the user.
//   - Each change of a small document is written to the synchronous journal at once (JOURNAL_ON_CHANGE_LIMIT_CHARS).
//   - Leaving the page: leaveRisk() writes the journal first, so the browser warns only when work is really at risk.
//
// Status words (top bar): "Saved", "Saving", "Unsaved changes kept on this computer", "Not protected: ...",
// "Read-only: open in another tab", "Still opening". The words are decided in messages.ts (statusView).

import { serializeProject, type ModelDocument } from '@cad/document';
import { PROJECT_FILE_EXTENSION } from '@cad/config';
import {
  AutosaveController,
  checkName,
  emptyDocument,
  failure,
  ok,
  PersistenceError,
  ProjectSession,
  readProjectText,
  requestPersistentStorage,
  writerLockKey,
  type AutosaveState,
  type Clock,
  type OpenedProject,
  type Outcome,
  type PersistenceStatus,
  type ProjectRepository,
  type ProjectVersionInfo,
  type RecoveryCandidate,
  type RecoveryNotice,
  type SaveResult,
  type StorageManagerLike,
  type TimerId,
  type WriterLease,
  type WriterLocks,
} from '@cad/persistence';
import type { ImportBlobStore } from '../modelling/import-blobs';
import type { DocumentHold, ModellingController, OpResult } from '../modelling/modelling-controller';
import { irTextOf, storedIrMatches } from '../modelling/ir-serializer';
import { promoteIrEditToDocument } from '../modelling/ir-promotion';
import type { CadGeometryProgram } from '@cad/geometry-ir';
import { copyNameFor, countWords, projectFileName, UNTITLED_NAME, validName } from './format';
import { notProtectedReason, operationMessage, statusView } from './messages';
import type { ProjectMode, StatusView } from './status';
import { copiesToPrompt } from './recovery-prompt';

/** Where the user is going when a question about the current project is answered. */
export type Target = { readonly kind: 'open'; readonly id: string } | { readonly kind: 'new' } | { readonly kind: 'file'; readonly text: string };

export type DialogState =
  | null
  | { readonly kind: 'open' }
  | { readonly kind: 'recovery' }
  /** The saved versions this project still keeps, newest first. `versions` is null while they load. */
  | { readonly kind: 'versions'; readonly versions: readonly ProjectVersionInfo[] | null; readonly irRevisions: number; readonly error: string | null }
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

/**
 * Edits made to a document while it is held are refused. The synchronous journal is written after each change of a
 * document up to this size, in characters. Measured in the browser (P2-03b): serialising and writing 10 KB costs under
 * 0.1 ms, 100 KB about 0.3 ms, 1 MB about 3 ms. 256 KB keeps each change under about 1 ms. Above it, autosave's timer
 * (at most 3 s) is the only copy.
 */
export const JOURNAL_ON_CHANGE_LIMIT_CHARS = 256 * 1024;

/** How long a start may take before it is said to be slow. */
const SLOW_OPEN_MS = 2000;
/** Delays between automatic tries of a blocked database: a late open recovers without a click. */
const BOOT_RETRY_MS = [3000, 6000, 12000, 30000];
/** How often a reading tab checks whether the writing tab has closed. */
const WRITER_WATCH_MS = 2000;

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

/** An open project: its session, and (for the writer) the autosave controller attached to the document. */
interface Open {
  readonly id: string;
  readonly session: ProjectSession;
  readonly opened: OpenedProject;
  controller: AutosaveController | null;
  unbind: (() => void) | null;
  unsubscribe: (() => void) | null;
}

const INITIAL_LIST = { loading: false, rows: [] as ProjectRow[], error: null };

/** The reason the document is held during a switch. Shown to the user in the refusal. */
const SWITCH_HOLD = 'switching projects';

/** Mentions the copy that was kept as seen: a key that survives reloads. */
function seenKey(projectId: string, copyId: string): string {
  return `${projectId}:${copyId}`;
}

/** The timestamp given to the model text when only its checksum is compared. The checksum does not read it. */
const CHECKSUM_TIMESTAMP = '1970-01-01T00:00:00.000Z';

export class ProjectController {
  readonly store: ProjectStore;

  private repo: ProjectRepository | null = null;
  private current: Open | null = null;
  /** The document revision the saved project file matches. Dirty when the document's revision differs. */
  private baseline = -1;
  /** The checksum of the saved project file, so that copies of saved content are not offered. Null when there is no file to compare. */
  private savedChecksum: string | null = null;
  /** The last model text checksummed by modelChecksum, and its checksum (see there). */
  private checksumMemo: { readonly text: string; readonly checksum: string } | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private started: Promise<void> | null = null;
  private noticeSeq = 0;
  private pendingTarget: Target | null = null;
  private persistenceRequested = false;
  /** The notice shown while autosave is failing, so that it is not repeated on every retry. */
  private failureNoticeId: number | null = null;
  /** Work typed into the unprotected document, kept until storage works and it can be saved as its own project. */
  private unprotectedWork: string | null = null;
  /** Why the project is not protected in modes other than writer. */
  private reason: string | null = null;
  private readonly fileExtension: string;
  private readonly journalLimit: number;
  private readonly seen: { has(key: string): boolean; add(key: string): void };
  private unsubscribeDocument: (() => void) | null = null;
  /** The document hold while a switch runs or its question is open. */
  private hold: DocumentHold | null = null;
  /** True from the start of a switch until it has finished (or been undone). */
  private switching = false;
  private slowTimer: TimerId | null = null;
  private bootRetryTimer: TimerId | null = null;
  private bootAttempts = 0;
  private watchTimer: TimerId | null = null;

  constructor(private readonly deps: ProjectDeps) {
    this.fileExtension = deps.fileExtension ?? PROJECT_FILE_EXTENSION;
    this.journalLimit = deps.journalLimit ?? JOURNAL_ON_CHANGE_LIMIT_CHARS;
    const seen = new Set<string>();
    this.seen = deps.seen ?? { has: (key) => seen.has(key), add: (key) => void seen.add(key) };
    this.store = createStoreFor(this.initialState());
    this.unsubscribeDocument = deps.modelling.documentSource().subscribe(() => this.refresh());
  }

  // ---------- reads ----------

  get state(): ProjectState {
    return this.store.getState();
  }

  /** True when the page would lose work if it closed: an unfinished sketch with work in it (not in the document yet). */
  private sketchUnfinished(): boolean {
    return this.deps.sketch?.unfinished() ?? false;
  }

  /**
   * True when the model differs from the saved state: the saved file as opened (solved, and migrated if it was an older
   * version) or as last saved. Content decides, not the revision: an edit undone back to that state is saved again, and
   * opening, solving and migrating are not edits. With no file to compare with, a moved revision counts.
   */
  isDirty(): boolean {
    const revision = this.deps.modelling.documentSource().revision;
    // Before any project is opened there is no baseline. A blank document still at its starting revision has nothing
    // to lose, so a reload while the project is still opening does not prompt.
    if (this.baseline === -1 && this.savedChecksum === null && revision === 0) return false;
    if (this.savedChecksum === null) return revision !== this.baseline;
    return !this.matchesSavedFile();
  }

  /** True when the model serialises to the checksum of the saved state (or there is no state to compare). */
  matchesSavedFile(): boolean {
    if (this.savedChecksum === null) return true;
    return this.modelChecksum() === this.savedChecksum;
  }

  /**
   * For the page's leave events: true only when unsaved work would be lost. Writes the journal first, so a session
   * whose autosave is stored elsewhere does not warn.
   */
  leaveRisk(): boolean {
    if (this.sketchUnfinished()) return true;
    const cur = this.current;
    if (cur?.controller) {
      cur.controller.journalNow();
      return cur.controller.exitRisk() === 'unprotected';
    }
    return this.isDirty();
  }

  // ---------- boot ----------

  /** Opens the last project, or a new one on the first visit. Calling it again does nothing. */
  start(): Promise<void> {
    if (this.started === null) {
      let opened: () => void = () => undefined;
      // Changes made while the project opens wait for it: the opened project replaces the document, so an edit made
      // earlier would be lost. They run on the project once it is open (or on the unprotected document, if it is not).
      this.deps.modelling.deferChanges(new Promise<void>((resolve) => (opened = resolve)));
      this.started = this.run(() => this.boot()).finally(() => opened());
    }
    return this.started;
  }

  private async boot(): Promise<void> {
    // Work typed into the unprotected document (after a failed start) is kept, and never replaced by a load.
    if (this.current === null && this.state.mode === 'unprotected' && this.isDirty()) this.unprotectedWork = this.currentText();
    this.patch({ mode: 'starting', slow: false });
    this.clearBootRetry();
    this.slowTimer = this.deps.clock.setTimer(() => {
      this.slowTimer = null;
      if (this.state.mode === 'starting') this.patch({ slow: true });
      this.refresh();
    }, SLOW_OPEN_MS);
    const created = await this.deps.createRepository((n) => this.onRecoveryNotice(n));
    this.endSlow();
    if (!created.ok) return await this.bootFailed(created.error);
    this.repo = created.value;
    const ready = await this.repo.ready();
    if (!ready.ok) {
      this.repo = null;
      return await this.bootFailed(ready.error);
    }
    this.patch({ storageAvailable: true });
    this.bootAttempts = 0;

    if (this.unprotectedWork !== null) {
      // The work made while unprotected becomes its own project, with its own copy. The saved project is not loaded over it.
      const work = this.unprotectedWork;
      const made = await this.resolveTarget({ kind: 'file', text: work });
      if (!made.ok) return void (await this.enterUnprotected(this.storageReason(made.error), ['retry'], true));
      const shown = await this.activate(made.value);
      if (!shown.ok) return void (await this.enterUnprotected(this.storageReason(shown.error), ['retry'], true));
      this.unprotectedWork = null;
      const name = this.deps.modelling.getState().document.name;
      this.notify(
        'info',
        `The work you made while the project could not be opened is kept as its own project, "${name}", with its own copy. Your earlier project is still under Open.`,
        ['open'],
      );
      return;
    }

    let missing = false;
    const last = this.deps.lastProject.get();
    if (last) {
      const r = await this.activate(last);
      if (r.ok) return;
      if (r.error.code !== 'NOT_FOUND') {
        await this.enterUnprotected(`this project could not be opened (${r.error.message})`, ['retry', 'new']);
        this.notify('error', operationMessage(r.error), ['retry', 'new']);
        return;
      }
      this.deps.lastProject.clear();
      missing = true;
    }
    // The browser can lose the last-project key when it dies (localStorage is written lazily). The newest project that
    // has unsaved copies is then opened, so that the work is offered, not hidden behind a new untitled project.
    const withCopies = await this.newestWithCopies();
    if (withCopies) {
      const r = await this.activate(withCopies);
      if (r.ok) return;
    }
    const fresh = await this.createNew();
    if (!fresh.ok) return void (await this.enterUnprotected(this.storageReason(fresh.error), ['retry']));
    if (missing) {
      this.notify(
        'warn',
        'The project you had open is no longer in this browser’s storage. It may have been deleted in another tab. A new untitled project was started.',
        ['open'],
      );
    }
  }

  /** A start that failed: a blocked database is tried again by itself; a denied one waits for Retry. */
  private async bootFailed(error: PersistenceError): Promise<void> {
    await this.enterUnprotected(this.storageReason(error), ['retry']);
    if (error.code === 'BLOCKED') this.scheduleBootRetry();
  }

  private scheduleBootRetry(): void {
    const delay = BOOT_RETRY_MS[Math.min(this.bootAttempts, BOOT_RETRY_MS.length - 1)]!;
    this.bootAttempts++;
    this.bootRetryTimer = this.deps.clock.setTimer(() => {
      this.bootRetryTimer = null;
      if (this.repo === null && this.state.mode === 'unprotected' && this.current === null) void this.restartBoot();
    }, delay);
  }

  private clearBootRetry(): void {
    if (this.bootRetryTimer !== null) this.deps.clock.clearTimer(this.bootRetryTimer);
    this.bootRetryTimer = null;
  }

  private endSlow(): void {
    if (this.slowTimer !== null) this.deps.clock.clearTimer(this.slowTimer);
    this.slowTimer = null;
    if (this.state.slow) this.patch({ slow: false });
  }

  /** Runs the start again. Only when the previous start has finished (and failed). */
  private restartBoot(): Promise<void> {
    this.started = null;
    return this.start();
  }

  /** The newest project that has unsaved copies, or null. Read only: nothing is changed in storage. */
  private async newestWithCopies(): Promise<string | null> {
    const repo = this.repo;
    if (!repo) return null;
    const listed = await repo.list();
    if (!listed.ok) return null;
    const newest = listed.value.slice().sort((a, b) => (a.modifiedAt < b.modifiedAt ? 1 : a.modifiedAt > b.modifiedAt ? -1 : 0));
    for (const project of newest) {
      const opened = await repo.open(project.id);
      if (opened.ok && opened.value.copies.length > 0) return project.id;
    }
    return null;
  }

  // ---------- commands: the project ----------

  /** New project. Asks first when the current project has unsaved changes. */
  newProject(): Promise<void> {
    return this.run(async () => {
      if (await this.askAboutSketch({ kind: 'new' })) return;
      if (this.refusedByOpenDialog()) return;
      if (await this.askBeforeSwitch({ kind: 'new' })) return;
      await this.switchTo({ kind: 'new' });
    });
  }

  /** Opens a project by id. Asks first when the current project has unsaved changes. */
  openProject(id: string): Promise<void> {
    return this.run(async () => {
      if (this.current?.id === id) {
        this.patch({ dialog: null });
        return;
      }
      if (await this.askAboutSketch({ kind: 'open', id })) return;
      if (this.refusedByOpenDialog()) return;
      if (await this.askBeforeSwitch({ kind: 'open', id })) return;
      await this.switchTo({ kind: 'open', id });
    });
  }

  /** Imports a project file as a new project and opens it. Asks first when the current project has unsaved changes. */
  importFile(text: string): Promise<void> {
    return this.run(async () => {
      const unsafe = unsafeKeyIn(text);
      if (unsafe !== null) {
        this.notify('error', `This file cannot be opened: it has a key that is not allowed ("${unsafe}"). Nothing was changed.`, []);
        return;
      }
      const parsed = readProjectText(text);
      if (!parsed.ok) {
        this.notify('error', operationMessage(parsed.error), []);
        return;
      }
      if (await this.askAboutSketch({ kind: 'file', text })) return;
      if (this.refusedByOpenDialog()) return;
      if (await this.askBeforeSwitch({ kind: 'file', text })) return;
      await this.switchTo({ kind: 'file', text });
    });
  }

  /** Explicit save of the open project. Asks about HISTORY_UNAVAILABLE rather than failing silently. */
  save(): Promise<boolean> {
    return this.run(async () => {
      // A sketch finish started just before the save (Finish, then Ctrl+S) is not in the document until it ends.
      // Saving first would store the model without the sketch and leave the project unsaved.
      await this.deps.sketch?.settled?.();
      return this.saveNow(false);
    });
  }

  /** Saves even though the previous version cannot be kept as history (answer to the HISTORY_UNAVAILABLE question). */
  saveAnyway(): Promise<boolean> {
    return this.run(async () => {
      const ok = await this.saveNow(true);
      if (ok) {
        const target = this.pendingTarget;
        this.pendingTarget = null;
        this.patch({ dialog: null });
        if (target) await this.switchTo(target);
      }
      return ok;
    });
  }

  /** Makes a copy of the current document as a new project, and opens the copy. The original keeps its own state. */
  makeCopy(): Promise<boolean> {
    return this.run(async () => {
      const repo = this.repo;
      if (!repo) return false;
      const name = copyNameFor(this.deps.modelling.getState().document.name);
      const text = this.currentText();
      const parsed = readProjectText(text);
      if (!parsed.ok) {
        this.notify('error', operationMessage(parsed.error), []);
        return false;
      }
      const created = await repo.create(name, parsed.value.document);
      if (!created.ok) {
        this.notify('error', operationMessage(created.error), created.error.code === 'QUOTA_EXCEEDED' ? ['download'] : []);
        return false;
      }
      const closed = await this.closeCurrent();
      if (!closed.ok) {
        this.notify('error', `The copy "${name}" was made, but the open project could not be closed (${closed.error.message}). Open the copy from the project menu.`, []);
        return false;
      }
      const opened = await this.activate(created.value.id);
      if (!opened.ok) {
        this.notify('error', `The copy "${name}" was made but could not be opened: ${operationMessage(opened.error)}`, ['open']);
        return false;
      }
      this.notify('info', `Made a copy: ${name}.`, []);
      return true;
    });
  }

  /** Renames the open project. The new name is part of the document, so it is saved with the next save. */
  async renameCurrent(raw: string): Promise<ProjectResult> {
    const checked = validName(raw);
    if (!checked.ok) return { ok: false, message: operationMessage(checked.error) };
    const done = await this.deps.modelling.edit('Rename project', (doc) => ({ ...doc, name: checked.value }));
    return done ? { ok: true } : { ok: false, message: 'The name could not be changed.' };
  }

  /** Renames any project. The open one is renamed as its document; a closed one is rewritten with the new name. */
  renameProject(id: string, raw: string): Promise<ProjectResult> {
    return this.run(async (): Promise<ProjectResult> => {
      if (this.current?.id === id) return this.renameCurrent(raw);
      const checked = validName(raw);
      if (!checked.ok) return { ok: false, message: operationMessage(checked.error) };
      const result = await this.withWriter(id, async (session) => {
        const info = session.opened;
        if (info.saved.status !== 'ok') return failure('CORRUPT', 'this project cannot be read, so it cannot be renamed');
        const repo = this.repo!;
        const token = session.writeToken!;
        const text = serializeProject({ ...info.saved.project.document, name: checked.value }, this.nowIso());
        const saved = await repo.save(token, text, 0);
        if (!saved.ok) return saved;
        return repo.rename(token, checked.value);
      });
      await this.refreshList();
      if (!result.ok) return { ok: false, message: operationMessage(result.error) };
      return { ok: true };
    });
  }

  /** Asks for confirmation before a project is deleted. */
  askDelete(id: string, back: 'open' | null = null): void {
    const row = this.state.list.rows.find((r) => r.id === id);
    const current = this.current?.id === id;
    const name = current ? this.deps.modelling.getState().document.name : (row?.name ?? 'this project');
    this.patch({ dialog: { kind: 'delete', id, name, current, back } });
  }

  /**
   * Deletes a project. The project record goes first; its unsaved copies go only after that succeeds (the repository
   * does this). The open project is replaced by another project, or by a new one.
   */
  deleteProject(id: string): Promise<boolean> {
    return this.run(async () => {
      const repo = this.repo;
      if (!repo) return false;
      let deleted = true;
      if (this.current?.id === id) {
        const cur = this.current;
        const token = cur.session.writeToken;
        if (!token) return false;
        const r = await repo.delete(token);
        if (!r.ok) {
          this.notify('error', operationMessage(r.error), []);
          return false;
        }
        // The project is gone: stop its autosave, so nothing is written back into it, then release the session.
        cur.controller?.discard();
        cur.unbind?.();
        cur.unsubscribe?.();
        this.clearWatch();
        await cur.session.close();
        this.current = null;
        this.deps.lastProject.clear();
        this.patch({ projectId: null, copies: [], previewCopyId: null, dirty: false, savedAt: null });
        this.patch({ dialog: null });
        const next = await this.nextProjectAfterDelete(id);
        if (next) await this.switchTo({ kind: 'open', id: next });
        else await this.createNew();
      } else {
        const r = await this.withWriter(id, async (session) => repo.delete(session.writeToken!));
        if (!r.ok) {
          deleted = false;
          this.notify('error', operationMessage(r.error), []);
        }
        // Back to the Open list when the question came from it.
        const back = this.state.dialog?.kind === 'delete' ? this.state.dialog.back : null;
        this.patch({ dialog: back === 'open' ? { kind: 'open' } : null });
      }
      await this.refreshList();
      return deleted;
    });
  }

  // ---------- commands: unsaved copies ----------

  /** Shows the unsaved copies of the open project (the recovery list), seen or not. */
  openRecovery(): void {
    if (this.state.copies.length === 0) return;
    if (this.state.mode !== 'writer' && this.state.mode !== 'blocked') {
      this.notify('info', 'The unsaved copies are kept by the other tab. Close that tab to review them here.', []);
      return;
    }
    this.patch({ dialog: { kind: 'recovery' } });
  }

  /** Restores a copy into the document. Nothing is discarded: the copy stays until the user chooses otherwise. */
  restoreCopy(copyId: string): Promise<ProjectResult> {
    return this.run(async (): Promise<ProjectResult> => {
      const copy = this.state.copies.find((c) => c.id === copyId);
      const cur = this.current;
      if (!copy || !cur) return { ok: false, message: 'That copy is no longer kept.' };
      if (!cur.session.writable) return { ok: false, message: operationMessage(new PersistenceError('READ_ONLY', 'read-only')) };
      this.endPreviewNow();
      await this.deps.modelling.settled();
      const loaded = await this.load(copy.text);
      if (!loaded.ok) return { ok: false, message: loaded.message };
      if (cur.controller === null) {
        // A blocked project has no autosave until a copy is restored, so the copy is kept from now on.
        await this.attach(cur);
        this.patch({ mode: 'writer' });
      }
      this.markSeen(cur.id, this.state.copies);
      this.patch({ dialog: null });
      this.notify('info', `Restored the unsaved copy from ${new Date(copy.savedAt).toLocaleString()}. Save to keep it as the project file.`, []);
      this.refresh();
      return { ok: true };
    });
  }

  /**
   * Keeps the saved version: the stored file is read now and opened. No copy is removed. The copies are marked as seen,
   * so they are not offered again at start; they stay in the project menu's list until the user deletes them.
   */
  keepSavedVersion(): Promise<ProjectResult> {
    return this.run(async (): Promise<ProjectResult> => {
      const cur = this.current;
      if (!cur || !cur.session.writable || !this.repo) return { ok: false, message: 'Only the tab that holds the project can open its saved version.' };
      this.endPreviewNow();
      const stored = await this.repo.open(cur.id);
      if (!stored.ok) return { ok: false, message: operationMessage(stored.error) };
      const saved = stored.value.saved;
      if (saved.status !== 'ok') return { ok: false, message: 'The saved file cannot be read, so it cannot be opened here.' };
      await this.deps.modelling.settled();
      const loaded = await this.load(saved.text);
      if (!loaded.ok) return { ok: false, message: loaded.message };
      // The saved state is the file as it opens (solved, and migrated from an older version): see openedChecksum.
      this.savedChecksum = this.openedChecksum();
      this.baseline = this.deps.modelling.documentSource().revision;
      this.patch({ savedAt: stored.value.modifiedAt, dialog: null });
      this.markSeen(cur.id, this.state.copies);
      const count = this.state.copies.length;
      this.notify(
        'info',
        count > 0
          ? `The saved version is open. ${countWords(count, 'unsaved copy is', 'unsaved copies are')} kept on this computer. Review them from the project menu.`
          : 'The saved version is open.',
        count > 0 ? ['review-copies'] : [],
      );
      this.refresh();
      return { ok: true };
    });
  }

  /** Asks for confirmation before one unsaved copy is deleted. */
  askDeleteCopy(copyId: string): void {
    const copy = this.state.copies.find((c) => c.id === copyId);
    if (!copy) return;
    this.patch({ dialog: { kind: 'delete-copy', copyId, name: copy.project.document.name, savedAt: copy.savedAt } });
  }

  /** Deletes one unsaved copy. The others are kept. */
  deleteCopy(copyId: string): Promise<ProjectResult> {
    return this.run(async (): Promise<ProjectResult> => {
      const cur = this.current;
      const repo = this.repo;
      if (!cur || !repo || !cur.session.writeToken) return { ok: false, message: 'Only the tab that holds the project can delete its copies.' };
      const r = await repo.discardCopy(cur.session.writeToken, copyId);
      if (!r.ok) {
        this.patch({ dialog: { kind: 'recovery' } });
        this.notify('error', operationMessage(r.error), []);
        return { ok: false, message: operationMessage(r.error) };
      }
      const after = await repo.open(cur.id);
      const copies = after.ok ? after.value.copies : this.state.copies.filter((c) => c.id !== copyId);
      this.patch({ copies, dialog: copies.length > 0 ? { kind: 'recovery' } : null });
      this.notify('info', 'The unsaved copy was deleted. The others are kept.', []);
      this.refresh();
      return { ok: true };
    });
  }

  /** Decides later: the saved version opens and the copies stay where they are, offered again from the project menu. */
  decideLater(): void {
    const count = this.state.copies.length;
    this.endPreview();
    this.patch({ dialog: null });
    if (count > 0) this.notify('info', `${countWords(count, 'unsaved copy is', 'unsaved copies are')} kept on this computer. Review them from the project menu.`, ['review-copies']);
  }

  /** Shows a copy's model in the viewport, without restoring it. */
  previewCopy(copyId: string): Promise<void> {
    return this.run(async () => {
      const copy = this.state.copies.find((c) => c.id === copyId);
      if (!copy) return;
      this.endPreviewNow();
      const shown = await this.deps.modelling.preview('Show unsaved copy', () => copy.project.document);
      if (shown.status === 'refused') {
        this.notify('error', shown.message, []);
        return;
      }
      this.patch({ previewCopyId: copyId });
    });
  }

  endPreview(): void {
    this.endPreviewNow();
    this.refresh();
  }

  /** Answers the question asked before a switch. */
  resolveUnsaved(choice: 'save' | 'keep' | 'discard' | 'download' | 'cancel'): Promise<void> {
    return this.run(async () => {
      const dialog = this.state.dialog;
      if (!dialog || dialog.kind !== 'unsaved') return;
      const target = dialog.target;
      if (choice === 'cancel') {
        this.pendingTarget = null;
        this.patch({ dialog: null });
        return;
      }
      if (choice === 'download') {
        await this.downloadFileNow();
        return;
      }
      if (choice === 'save') {
        this.pendingTarget = target;
        const ok = await this.saveNow(false);
        if (ok) {
          this.pendingTarget = null;
          this.patch({ dialog: null });
          await this.switchTo(target);
        }
        return;
      }
      // keep: the changes stay in recovery. discard: the user has been told the changes are at risk and chose to drop them.
      this.pendingTarget = null;
      if (choice === 'discard') {
        const cur = this.current;
        if (cur?.session.writable) await cur.session.discardUnsaved();
        else if (cur?.controller) cur.controller.discard();
      }
      this.patch({ dialog: null });
      await this.switchTo(target);
      if (choice === 'keep') this.notify('info', 'The unsaved changes are kept on this computer. Open the project again to review them.', []);
    });
  }

  /** Starts a download of the current document as a project file (saved or not). */
  downloadFile(): Promise<void> {
    return this.downloadFileNow();
  }

  /** Asks the autosave of the open project to try again after a failure. A failed start is started again. */
  retry(): Promise<void> {
    if (this.repo === null && this.current === null && this.state.mode === 'unprotected') return this.restartBoot();
    return this.run(async () => {
      if (this.current?.controller) await this.current.controller.flush();
      this.refresh();
    });
  }

  /** Writes the pending autosave of the open project now. The page's hide event does the same through the lifecycle hook. */
  flushAutosave(): Promise<void> {
    return this.run(async () => {
      if (this.current?.controller) await this.current.controller.flush();
      this.refresh();
    });
  }

  /** Lists the projects for the Open dialog, and counts each one's unsaved copies. */
  listProjects(): Promise<void> {
    return this.refreshList();
  }

  openDialog(): void {
    this.patch({ dialog: { kind: 'open' } });
    void this.refreshList();
  }

  /** Lists the saved versions this project keeps. Each one can be opened as a new project. */
  openVersionHistory(): void {
    const id = this.current?.id;
    if (!id || !this.repo) {
      this.notify('warn', 'Open a project to see its version history.', []);
      return;
    }
    this.patch({ dialog: { kind: 'versions', versions: null, irRevisions: 0, error: null } });
    const repo = this.repo;
    void Promise.all([repo.versionHistory(id), repo.irHistory(id)]).then(([r, ir]) => {
      if (this.state.dialog?.kind !== 'versions') return;
      const error = !r.ok ? r.error.message : !ir.ok ? ir.error.message : null;
      this.patch({ dialog: { kind: 'versions', versions: r.ok ? r.value : [], irRevisions: ir.ok ? ir.value.length : 0, error } });
    });
  }

  /**
   * Opens an earlier model revision (index 0 is the newest) as a new project. The IR wins: the supported changes between the
   * current model and that revision are applied to the current document, the same rule as opening a file with IR text.
   * A change the app cannot apply is refused in words, and nothing is created.
   */
  async restoreIrRevision(index: number): Promise<boolean> {
    const id = this.current?.id;
    if (!id || !this.repo) return false;
    const dialogError = (message: string) =>
      this.patch({ dialog: { kind: 'versions', versions: this.state.dialog?.kind === 'versions' ? this.state.dialog.versions : [], irRevisions: this.state.dialog?.kind === 'versions' ? this.state.dialog.irRevisions : 0, error: message } });
    const history = await this.repo.irHistory(id);
    if (!history.ok) {
      dialogError(history.error.message);
      return false;
    }
    const earlier = history.value[index];
    const modelling = this.deps.modelling;
    const state = modelling.getState();
    const base = irTextOf(state);
    if (earlier === undefined || base === undefined) {
      dialogError("This model can't be read as IR, so this earlier revision can't be restored.");
      return false;
    }
    let restored: ModelDocument;
    try {
      const edited = { ...(JSON.parse(earlier) as CadGeometryProgram), modelId: state.document.id };
      restored = promoteIrEditToDocument(JSON.parse(base) as CadGeometryProgram, edited, state.document);
    } catch (cause) {
      dialogError(`This earlier revision has a change the app cannot restore. ${cause instanceof Error ? cause.message : ''}`.trim());
      return false;
    }
    const name = `${state.document.name} (restored)`;
    const created = await this.repo.create(name, restored);
    if (!created.ok) {
      dialogError(created.error.message);
      return false;
    }
    this.closeDialog();
    return this.switchTo({ kind: 'open', id: created.value.id });
  }

  /** Opens one kept version as a new project. The project it came from is not changed. */
  async restoreVersion(seq: number): Promise<boolean> {
    const id = this.current?.id;
    if (!id || !this.repo) return false;
    const r = await this.repo.restoreVersion(id, seq);
    if (!r.ok) {
      this.patch({ dialog: { kind: 'versions', versions: this.state.dialog?.kind === 'versions' ? this.state.dialog.versions : [], irRevisions: this.state.dialog?.kind === 'versions' ? this.state.dialog.irRevisions : 0, error: r.error.message } });
      return false;
    }
    this.closeDialog();
    return this.switchTo({ kind: 'open', id: r.value.id });
  }

  closeDialog(): void {
    const dialog = this.state.dialog;
    if (dialog?.kind === 'recovery') {
      this.decideLater();
      return;
    }
    if (dialog?.kind === 'unsaved' || dialog?.kind === 'history') this.pendingTarget = null;
    if (dialog?.kind === 'delete' && dialog.back === 'open') {
      this.patch({ dialog: { kind: 'open' } });
      return;
    }
    if (dialog?.kind === 'delete-copy') {
      this.patch({ dialog: this.state.copies.length > 0 ? { kind: 'recovery' } : null });
      return;
    }
    this.patch({ dialog: null });
    this.releaseHoldIfIdle();
  }

  /**
   * A reading tab whose writing tab has closed takes the project over. The newest saved version is read from storage
   * now, so this tab never shows an older copy of it.
   */
  editHere(): Promise<ProjectResult> {
    return this.run(async (): Promise<ProjectResult> => {
      const cur = this.current;
      if (!cur || cur.session.writable) return { ok: false, message: 'This project is already open for editing here.' };
      const id = cur.id;
      const closed = await this.closeCurrent();
      if (!closed.ok) return { ok: false, message: operationMessage(closed.error) };
      const opened = await this.activate(id);
      if (!opened.ok) {
        await this.enterUnprotected(this.storageReason(opened.error), ['new', 'retry']);
        this.notify('error', operationMessage(opened.error), ['new', 'retry']);
        return { ok: false, message: operationMessage(opened.error) };
      }
      if (this.state.mode !== 'writer') return { ok: false, message: 'The project is still open in another tab.' };
      this.notify('info', 'This tab now edits the project. The newest saved version is open.', []);
      return { ok: true };
    });
  }

  /** Recomputes the status words. Called when something outside the project layer changes, such as a sketch. */
  refreshStatus(): void {
    this.refresh();
  }

  dismissNotice(id: number): void {
    this.patch({ notices: this.state.notices.filter((n) => n.id !== id) });
  }

  /** Releases the document, the session and the page hooks. The modelling controller is disposed by its owner. */
  async dispose(): Promise<void> {
    this.unsubscribeDocument?.();
    this.unsubscribeDocument = null;
    this.endSlow();
    this.clearBootRetry();
    this.clearWatch();
    await this.run(() => this.closeCurrent());
  }

  // ---------- internals: operations ----------

  private run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(async () => {
      this.patch({ busy: true });
      try {
        return await fn();
      } finally {
        this.releaseHoldIfIdle();
        this.patch({ busy: false });
        this.refresh();
      }
    });
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** True when a feature dialog has a preview open. The switch is refused then, rather than discarding its preview. */
  private refusedByOpenDialog(): boolean {
    if (this.deps.modelling.getState().preview === null) return false;
    this.notify('warn', 'Finish or cancel the open dialog before switching projects. Nothing was changed.', []);
    return true;
  }

  /** Holds the document: edits are refused until the hold is released. A second call while held does nothing. */
  private async holdDocument(): Promise<void> {
    if (this.hold !== null) return;
    this.hold = await this.deps.modelling.hold(SWITCH_HOLD);
  }

  /** Releases the hold, unless a switch is running or its question is open. */
  private releaseHoldIfIdle(): void {
    if (this.switching || this.state.dialog?.kind === 'unsaved') return;
    const hold = this.hold;
    this.hold = null;
    hold?.release();
    // An IR check that waited for the hold runs now, when edits are allowed again.
    const waiting = this.irCheckWaiting;
    this.irCheckWaiting = null;
    if (waiting !== null) void this.checkStoredIr(waiting);
  }

  /** The file text whose IR check waits for the document hold to end (edits are refused while it is held). */
  private irCheckWaiting: string | null = null;

  /** Loads a project's text into the document. While held, only the holder's load is allowed. */
  private load(text: string): Promise<OpResult> {
    const pending = this.hold !== null ? this.hold.load(text) : this.deps.modelling.loadProject(text);
    return pending.then((result) => {
      if (result.ok) {
        if (this.hold === null) void this.checkStoredIr(text);
        else this.irCheckWaiting = text;
      }
      return result;
    });
  }

  /**
   * ADR-016, first slice: a file that carries IR text is checked against the model the load rebuilt. A difference is said in
   * words. The model shown stays the document's; the check never changes it. Skipped when the model changed meanwhile.
   */
  /**
   * ADR-016: a file that carries IR text is checked against the model the load rebuilt. When they differ, the IR wins where
   * it can be promoted: its supported changes (extrusion depths and radii, one added circular cut) become one undoable edit,
   * and the project shows unsaved changes until the user saves. Anything else is said in words and the model is kept.
   */
  private async checkStoredIr(text: string): Promise<void> {
    const stored = readProjectText(text);
    if (!stored.ok || stored.value.geometryIr === undefined) return;
    const revision = this.deps.modelling.documentSource().revision;
    await this.deps.modelling.settled();
    if (this.deps.modelling.documentSource().revision !== revision) return;
    const state = this.deps.modelling.getState();
    const verdict = storedIrMatches(stored.value.geometryIr, state);
    if (verdict !== false) return;
    const current = irTextOf(state);
    if (current === undefined) return;
    const base = JSON.parse(current) as CadGeometryProgram;
    // The file's model id names the project it came from. An imported copy has a new id, so the IR is read against this one.
    const edited = { ...(JSON.parse(stored.value.geometryIr) as CadGeometryProgram), modelId: state.document.id };
    let promoted: ModelDocument | null = null;
    try {
      promoted = promoteIrEditToDocument(base, edited, state.document);
    } catch {
      promoted = null;
    }
    const applied = promoted !== null && (await this.deps.modelling.edit('Update the model from the IR text in this file', () => promoted!));
    if (applied) {
      // IR-first saves: the file is written from the IR the user now sees, so it matches the model shown.
      const saved = await this.save();
      this.notify('info', saved ? 'The model was updated from the IR text saved with this project, and the project was saved.' : 'The model was updated from the IR text saved with this project. Save to keep the change.', []);
      return;
    }
    const warning = 'The IR text saved with this project no longer matches the model rebuilt from it, and it has a change the app cannot apply. The model shown is the one in the file.';
    if (!this.state.notices.some((n) => n.text === warning)) this.notify('warn', warning, []);
  }

  /** Saves the open project. Returns true when the save succeeded. */
  private async saveNow(replaceWithoutHistory: boolean): Promise<boolean> {
    const cur = this.current;
    if (!cur || !this.repo) {
      this.notify('error', 'There is no saved project to save into. Download the project file to keep your work.', ['download']);
      return false;
    }
    if (!cur.session.writable || !cur.controller) {
      this.notify('error', operationMessage(new PersistenceError('READ_ONLY', 'read-only')), ['make-copy']);
      return false;
    }
    this.patch({ saving: true });
    this.refresh();
    const result = await cur.session.save(replaceWithoutHistory ? { replaceWithoutHistory: true } : {});
    this.patch({ saving: false });
    if (!result.ok) {
      if (result.error.code === 'HISTORY_UNAVAILABLE') {
        this.patch({ dialog: { kind: 'history', target: this.pendingTarget } });
        this.refresh();
        return false;
      }
      this.notify('error', operationMessage(result.error), result.error.code === 'QUOTA_EXCEEDED' ? ['download'] : []);
      this.refresh();
      return false;
    }
    await this.afterSave(cur, result.value);
    this.refresh();
    return true;
  }

  /**
   * After a save: the stored file is read back, and its checksum becomes the base for "Saved". When the model is not
   * the same as the file (an edit landed while saving), the project is dirty, and autosave keeps the difference.
   */
  private async afterSave(cur: Open, saved: SaveResult): Promise<void> {
    const stored = await this.repo!.open(cur.id);
    if (stored.ok && stored.value.saved.status === 'ok') {
      this.savedChecksum = stored.value.saved.project.checksum;
      this.patch({ savedAt: stored.value.modifiedAt });
      this.baseline = this.matchesSavedFile() ? this.deps.modelling.documentSource().revision : -1;
    } else {
      // The stored file could not be read back: nothing is known to match, so the project stays unsaved.
      this.savedChecksum = null;
      this.baseline = -1;
    }
    // The record keeps the name the file was saved with. The document's name is the one the user sees.
    const docName = this.deps.modelling.getState().document.name;
    if (saved.name !== docName && cur.session.writeToken) {
      const renamed = await this.repo!.rename(cur.session.writeToken, docName);
      if (!renamed.ok) this.notify('warn', `The project is saved, but its name in the list could not be updated (${renamed.error.message}).`, []);
    }
    if (this.savedChecksum !== null) this.patch({ copies: this.state.copies.filter((c) => c.checksum !== this.savedChecksum) });
    if (saved.previousVersion === 'not-kept') {
      this.notify('warn', 'Saved. The previous version was not kept, because there was no room for it.', []);
    }
    if (!this.persistenceRequested) {
      this.persistenceRequested = true;
      const status = await requestPersistentStorage(this.deps.storage);
      this.patch({ persistence: status.ok ? status.value : 'unknown' });
    }
  }

  /**
   * Asks before a switch drops an unfinished sketch. Returns true when the question is shown (the caller stops).
   * The question offers finishing the sketch (one undo step, then the switch goes on), discarding it, or cancelling.
   */
  private async askAboutSketch(target: Target): Promise<boolean> {
    if (!this.sketchUnfinished()) return false;
    this.pendingTarget = target;
    this.patch({ dialog: { kind: 'sketch', target } });
    return true;
  }

  /** Answers the sketch question: finish or discard the sketch, then carry on with the switch that was asked for. */
  resolveSketch(choice: 'finish' | 'discard' | 'cancel'): Promise<void> {
    return this.run(async () => {
      const dialog = this.state.dialog;
      if (!dialog || dialog.kind !== 'sketch') return;
      const target = dialog.target;
      if (choice === 'cancel') {
        this.pendingTarget = null;
        this.patch({ dialog: null });
        return;
      }
      if (choice === 'finish') {
        const finished = (await this.deps.sketch?.finish()) ?? true;
        if (!finished) {
          this.notify('error', 'The sketch could not be finished, so nothing was switched. Fix the sketch, or discard it.', []);
          this.patch({ dialog: null });
          return;
        }
      } else {
        this.deps.sketch?.discard();
      }
      this.patch({ dialog: null });
      this.pendingTarget = null;
      if (await this.askBeforeSwitch(target)) return;
      await this.switchTo(target);
    });
  }

  /**
   * Asks before leaving unsaved work. Returns true when a question is shown (the caller stops), false when the
   * current project is saved, or there is nothing to switch away from. While the question is open, edits are held.
   */
  private async askBeforeSwitch(target: Target): Promise<boolean> {
    if (!this.isDirty() || (this.current === null && this.state.mode === 'starting')) return false;
    const cur = this.current;
    // The journal is written first, so an edit made less than half a second ago is still counted as kept.
    if (cur?.controller) cur.controller.journalNow();
    const kept = cur?.controller !== null && cur?.controller !== undefined && cur.controller.exitRisk() !== 'unprotected';
    this.pendingTarget = target;
    await this.holdDocument();
    this.patch({ dialog: { kind: 'unsaved', target, protection: kept ? 'kept' : 'unprotected' } });
    return true;
  }

  /**
   * Closes the current project and opens the target. The document is held from the start until the target is shown.
   * If the target cannot be opened, the project that was open is opened again with its text as it was.
   * Returns false when the switch did not happen.
   */
  private async switchTo(target: Target): Promise<boolean> {
    this.switching = true;
    try {
      await this.holdDocument();
      const id = await this.resolveTarget(target);
      if (!id.ok) {
        this.notify('error', operationMessage(id.error), ['new']);
        return false;
      }
      const previous = this.current;
      const previousText = previous ? this.currentText() : null;
      const previousDirty = this.isDirty();
      const closed = await this.closeCurrent();
      if (!closed.ok) {
        this.notify('error', `${operationMessage(closed.error)} The open project was not changed.`, ['download']);
        return false;
      }
      const opened = await this.activate(id.value);
      if (opened.ok) {
        // The Open list has done its job once the project it chose is open.
        if (this.state.dialog?.kind === 'open') this.patch({ dialog: null });
        return true;
      }
      // The target did not open. Nothing of the target was loaded, so the document still holds what was open before.
      if (previous) {
        const back = await this.activate(previous.id, previousText !== null ? { text: previousText, dirty: previousDirty } : undefined);
        if (back.ok) {
          this.notify('error', `${operationMessage(opened.error)} The project you had open is back, unchanged.`, ['new']);
          return false;
        }
        await this.enterUnprotected(this.storageReason(back.error), ['new', 'retry'], true);
        this.notify('error', `${operationMessage(opened.error)} The project you had open could not be reopened either, so it is not protected. Your work is still on this screen: download the project file.`, ['new', 'retry']);
        return false;
      }
      await this.enterUnprotected(this.storageReason(opened.error), ['new', 'retry']);
      this.notify('error', operationMessage(opened.error), ['new', 'retry']);
      return false;
    } finally {
      this.switching = false;
    }
  }

  private async resolveTarget(target: Target): Promise<Outcome<string>> {
    const repo = this.repo;
    if (!repo) return failure('UNAVAILABLE', 'browser storage is not available');
    if (target.kind === 'open') return ok(target.id);
    if (target.kind === 'new') {
      const created = await repo.create(UNTITLED_NAME);
      return created.ok ? ok(created.value.id) : created;
    }
    const imported = await repo.importFile(target.text);
    return imported.ok ? ok(imported.value.id) : imported;
  }

  private async createNew(): Promise<Outcome<void>> {
    const r = await this.switchTo({ kind: 'new' });
    return r ? ok(undefined) : failure('UNKNOWN', 'a new project could not be made');
  }

  /**
   * Opens a project for this tab: loads its saved version into the document, then attaches autosave (writer only).
   * A damaged saved file is not loaded or attached: the project is blocked until the user restores a copy or leaves.
   * `restore` puts back text that differs from the saved file (the project that was open before a failed switch).
   */
  private async activate(id: string, restore?: { readonly text: string; readonly dirty: boolean }): Promise<Outcome<void>> {
    const repo = this.repo;
    if (!repo) return failure('UNAVAILABLE', 'browser storage is not available');
    const session = await ProjectSession.open({ repository: repo, projectId: id, locks: this.deps.locks, clock: this.deps.clock });
    if (!session.ok) return session;
    const opened = session.value.opened;
    const saved = opened.saved;
    const text = saved.status === 'ok' ? saved.text : this.blankText(id, opened.name);
    const loaded = await this.load(text);
    if (!loaded.ok) {
      await session.value.close();
      return failure('CORRUPT', loaded.message);
    }
    this.baseline = this.deps.modelling.documentSource().revision;
    // The saved state is the file as it opens: a stored shape that is not solved, or an older format, is solved and
    // migrated by the load, and that is not an unsaved change (INT-37).
    this.savedChecksum = saved.status === 'ok' ? this.openedChecksum() : null;
    if (restore?.dirty) {
      // The text differs from the saved file, so the baseline stays: the project is dirty, and autosave keeps it.
      const back = await this.load(restore.text);
      if (!back.ok) {
        await session.value.close();
        return failure('CORRUPT', back.message);
      }
    }
    this.endPreviewNow();
    const cur: Open = { id, session: session.value, opened, controller: null, unbind: null, unsubscribe: null };
    this.current = cur;
    this.deps.lastProject.set(id);
    this.reason = null;
    this.patch({ savedAt: saved.status === 'ok' ? opened.modifiedAt : null });

    if (saved.status !== 'ok') {
      const newer = saved.error.code === 'NEWER_FORMAT';
      this.reason = newer ? 'this project was saved by a newer version of the app' : 'the saved file cannot be read';
      // A dialog the user opened while the switch ran stays open: only the recovery panel is set here.
      this.patch({ mode: 'blocked', projectId: id, copies: opened.copies, previewCopyId: null });
      const text = newer
        ? 'This project was saved by a newer version of the app, so it cannot be opened here. Nothing was changed.'
        : `This project cannot be read: its saved file is damaged. ${opened.notes.some((n) => n.includes('could not be kept')) ? 'A copy of the damaged file could not be kept.' : 'A copy of the damaged file was kept, and nothing was overwritten.'}`;
      this.notify('error', text, newer || opened.copies.length === 0 ? ['open', 'new'] : ['open']);
      if (session.value.writable && opened.copies.length > 0) this.patch({ dialog: { kind: 'recovery' } });
      this.refresh();
      return ok(undefined);
    }

    if (session.value.writable) {
      await this.attach(cur);
      this.patch({ mode: 'writer' });
    } else {
      this.patch({ mode: 'readOnly' });
      this.reason = 'this project is open in another tab';
      this.armWriterWatch(id);
    }
    const copies = opened.copies;
    this.patch({ projectId: id, copies, previewCopyId: null });
    // Copies the user has already seen are not offered again at start; the project menu still lists them.
    // Only a copy newer than the saved file is a reason to ask; the menu still lists them all (recovery-prompt.ts).
    const prompt = copiesToPrompt(copies, opened.modifiedAt, (c) => this.seen.has(seenKey(id, c.id)));
    if (prompt.length > 0 && session.value.writable) this.patch({ dialog: { kind: 'recovery' } });
    if (opened.journal.state === 'pending') {
      this.notify('warn', 'Some unsaved edits could not be moved into recovery yet. They are kept, and offered next time.', []);
    }
    if (saved.status === 'ok' && opened.notes.some((n) => n.includes('could not be kept'))) {
      this.notify('warn', 'A copy of an unreadable autosave could not be kept.', []);
    }
    this.refresh();
    return ok(undefined);
  }

  private async attach(cur: Open): Promise<void> {
    const source = this.deps.modelling.documentSource();
    const attached = await cur.session.attach(source, {
      onNotice: (n) => {
        if (n.kind === 'reclaimed') this.notify('warn', `Browser storage was full, so ${countWords(n.removed, 'older autosave was', 'older autosaves were')} removed to keep your work.`, []);
      },
      // The state the file opened in: a plain open is saved, so autosave writes nothing and no journal copy is made (INT-37).
      ...(this.savedChecksum !== null ? { openedChecksum: this.savedChecksum } : {}),
    });
    if (!attached.ok) {
      this.reason = notProtectedReason(attached.error);
      this.patch({ mode: 'unprotected' });
      this.notify('error', operationMessage(attached.error), []);
      return;
    }
    cur.controller = attached.value;
    cur.unbind = this.deps.bindLifecycle?.(attached.value) ?? null;
    // Each change of a small document goes to the synchronous journal at once, so closing or crashing a tab loses at most that change. A whole-browser kill can still lose the last edits, because browsers flush their storage lazily: the autosave bound of 3 s is the most the app can promise.
    const unjournal = source.subscribe(() => {
      const controller = cur.controller;
      if (controller && this.deps.modelling.documentSource().serialize(this.nowIso()).length <= this.journalLimit) controller.journalNow();
    });
    const unstate = attached.value.subscribe((state) => {
      // One message while autosave is failing, with a way forward; it goes when autosave recovers.
      if (state.status === 'failed' && this.failureNoticeId === null) {
        this.failureNoticeId = this.noticeSeq + 1;
        this.notify('error', `${notProtectedReason(state.reason)[0]?.toUpperCase()}${notProtectedReason(state.reason).slice(1)}. Your work is still on this screen. Free space, try again, or download the project file.`, ['retry', 'download']);
      } else if (state.status !== 'failed' && this.failureNoticeId !== null) {
        const id = this.failureNoticeId;
        this.failureNoticeId = null;
        this.patch({ notices: this.state.notices.filter((n) => n.id !== id) });
      }
      this.refresh();
    });
    cur.unsubscribe = () => {
      unjournal();
      unstate();
    };
  }

  /** Closes the open project. The session flushes its autosave; a failure leaves the project open. */
  private async closeCurrent(): Promise<Outcome<void>> {
    const cur = this.current;
    if (!cur) return ok(undefined);
    const closed = await cur.session.close();
    if (!closed.ok) return closed;
    cur.unbind?.();
    cur.unsubscribe?.();
    this.clearWatch();
    this.current = null;
    this.patch({ copies: [], previewCopyId: null });
    return ok(undefined);
  }

  /** Reading tab: checks now and then whether the writing tab has closed. When it has, the user is offered Edit here. */
  private armWriterWatch(id: string): void {
    this.clearWatch();
    if (!this.deps.locks) return;
    this.watchTimer = this.deps.clock.setTimer(() => {
      this.watchTimer = null;
      void this.checkWriterGone(id);
    }, WRITER_WATCH_MS);
  }

  private async checkWriterGone(id: string): Promise<void> {
    const cur = this.current;
    if (!cur || cur.id !== id || cur.session.writable || this.state.mode !== 'readOnly' || !this.deps.locks) return;
    let lease: WriterLease | null = null;
    try {
      lease = await this.deps.locks.acquire(writerLockKey(id));
    } catch {
      lease = null;
    }
    if (lease) {
      lease.release();
      this.notify('info', 'The other tab closed this project. Edit here to take it over: the newest saved version opens in this tab.', ['edit-here']);
      return;
    }
    this.armWriterWatch(id);
  }

  private clearWatch(): void {
    if (this.watchTimer !== null) this.deps.clock.clearTimer(this.watchTimer);
    this.watchTimer = null;
  }

  /** Runs an operation on a project held by this tab's writer session. Refused when another tab holds it. */
  /**
   * The file store the modelling layer keeps imported files in (P7-04). Keeping a file needs this tab to hold the open
   * project, and the refusal says so in words. Reading needs only the store.
   */
  importBlobStore(): ImportBlobStore {
    return {
      store: async (bytes) => {
        const repo = this.repo;
        if (!repo) throw new Error('Browser storage is not available, so the file cannot be kept.');
        const token = this.current?.session.writeToken;
        if (!token) throw new Error('This tab does not hold the project, so the file cannot be kept. Open the project in this tab first.');
        const stored = await repo.storeFile(token, bytes);
        if (!stored.ok) throw new Error(stored.error.message);
        return stored.value.sha256;
      },
      read: async (sha256) => {
        const repo = this.repo;
        if (!repo) return undefined;
        const bytes = await repo.readFile(sha256);
        return bytes.ok ? bytes.value : undefined;
      },
    };
  }

  private async withWriter<T>(id: string, fn: (session: ProjectSession) => Promise<Outcome<T>>): Promise<Outcome<T>> {
    const repo = this.repo;
    if (!repo) return failure('UNAVAILABLE', 'browser storage is not available');
    const session = await ProjectSession.open({ repository: repo, projectId: id, locks: this.deps.locks, clock: this.deps.clock });
    if (!session.ok) return session;
    try {
      if (!session.value.writable) return failure('READ_ONLY', 'this project is open in another tab');
      return await fn(session.value);
    } finally {
      await session.value.close();
    }
  }

  private async nextProjectAfterDelete(deleted: string): Promise<string | null> {
    const repo = this.repo;
    if (!repo) return null;
    const listed = await repo.list();
    if (!listed.ok) return null;
    const others = listed.value.filter((p) => p.id !== deleted).sort((a, b) => (a.modifiedAt < b.modifiedAt ? 1 : -1));
    return others[0]?.id ?? null;
  }

  private async refreshList(): Promise<void> {
    const repo = this.repo;
    if (!repo) {
      this.patch({ list: { loading: false, rows: [], error: 'Browser storage is not available, so projects cannot be listed.' } });
      return;
    }
    this.patch({ list: { ...INITIAL_LIST, loading: true } });
    const listed = await repo.list();
    if (!listed.ok) {
      this.patch({ list: { loading: false, rows: [], error: operationMessage(listed.error) } });
      return;
    }
    const rows: ProjectRow[] = listed.value
      .slice()
      .sort((a, b) => (a.modifiedAt < b.modifiedAt ? 1 : a.modifiedAt > b.modifiedAt ? -1 : 0))
      .map((p) => ({ id: p.id, name: p.name, modifiedAt: p.modifiedAt, unsavedCopies: null }));
    this.patch({ list: { loading: false, rows, error: null } });
    // The count of unsaved copies comes from a read of each project. It fills in as it is read.
    for (const row of rows) {
      const opened = await repo.open(row.id);
      const count = opened.ok ? opened.value.copies.length : 0;
      const current = this.state.list.rows;
      if (!current.some((r) => r.id === row.id)) continue;
      this.patch({
        list: { ...this.state.list, rows: current.map((r) => (r.id === row.id ? { ...r, unsavedCopies: count } : r)) },
      });
    }
  }

  private onRecoveryNotice(n: RecoveryNotice): void {
    const count = n.removed.length;
    const why = n.reason === 'cap' ? 'there are more than ten unsaved copies from other sessions' : 'browser storage was full';
    this.notify('warn', `${countWords(count, 'older unsaved copy was', 'older unsaved copies were')} removed, because ${why}. The newest are kept.`, []);
  }

  /**
   * The project is not protected: the reason is shown. The document is replaced by a blank one, unless `keepDocument`
   * is set: then what is on screen stays (used when a switch failed and the previous project is not reopened).
   */
  private async enterUnprotected(reason: string, actions: NoticeAction[], keepDocument = false): Promise<void> {
    this.current = null;
    this.reason = reason;
    // Work typed into the document is never replaced by a blank one.
    if (!keepDocument && !this.isDirty()) {
      const text = this.blankText(this.deps.modelling.getState().document.id ?? 'untitled', UNTITLED_NAME);
      const loaded = await this.load(text);
      if (loaded.ok) this.baseline = this.deps.modelling.documentSource().revision;
      this.savedChecksum = null;
    } else {
      this.savedChecksum = null;
    }
    this.refresh();
    this.patch({ mode: 'unprotected', projectId: null, copies: [], previewCopyId: null, storageAvailable: false, dialog: null, savedAt: null });
    this.notify('error', `Not protected: ${reason}. Edits stay in this tab until you download the project file.`, [...actions, 'download']);
    this.refresh();
  }

  private markSeen(projectId: string, copies: readonly RecoveryCandidate[]): void {
    for (const copy of copies) this.seen.add(seenKey(projectId, copy.id));
  }

  // ---------- internals: state ----------

  private endPreviewNow(): void {
    if (this.state.previewCopyId !== null) {
      this.deps.modelling.discardPreview();
      this.patch({ previewCopyId: null });
    }
  }

  /**
   * Downloads the open model. A model with imported files is exported with their bytes (the repository builds it), so
   * the file opens elsewhere with its parts. When that cannot be built, the download is refused in words.
   */
  private async downloadFileNow(): Promise<void> {
    const text = this.currentText();
    const parsed = readProjectText(text);
    const name = parsed.ok ? parsed.value.document.name : UNTITLED_NAME;
    const repo = this.repo;
    if (!repo) {
      this.deps.download(projectFileName(name, this.fileExtension), text);
      return;
    }
    const out = await repo.exportText(text);
    if (!out.ok) {
      this.notify('error', operationMessage(out.error), []);
      return;
    }
    this.deps.download(projectFileName(name, this.fileExtension), out.value);
  }

  private currentText(): string {
    return this.deps.modelling.documentSource().serialize(this.nowIso());
  }

  /**
   * The checksum of what the model shows now: the canonical checksum that the saved file carries. The checksum is a function
   * of the document alone, so the serialised text (with a fixed timestamp) is the key: an unchanged model is not parsed and
   * checksummed again. Equal text is the same document, so the remembered checksum can never be stale.
   */
  private modelChecksum(): string {
    const text = this.deps.modelling.documentSource().serialize(CHECKSUM_TIMESTAMP);
    if (this.checksumMemo === null || this.checksumMemo.text !== text) {
      const parsed = readProjectText(text);
      this.checksumMemo = { text, checksum: parsed.ok ? parsed.value.checksum : '' };
    }
    return this.checksumMemo.checksum;
  }

  /**
   * The saved state of a file as it has just been opened: the checksum of the model the load produced. The load solves the
   * sketches and migrates older versions, so this can differ from the file's own checksum without any change by the user.
   */
  private openedChecksum(): string {
    return this.modelChecksum();
  }

  private nowIso(): string {
    return new Date(this.deps.clock.now()).toISOString();
  }

  private blankText(id: string, name: string): string {
    return serializeProject(emptyDocument(id, checkName(name).ok ? name : UNTITLED_NAME), this.nowIso());
  }

  private storageReason(error: PersistenceError): string {
    return notProtectedReason(error);
  }

  private notify(tone: Notice['tone'], text: string, actions: readonly NoticeAction[]): void {
    const notice: Notice = { id: ++this.noticeSeq, tone, text, actions };
    this.patch({ notices: [...this.state.notices, notice].slice(-4) });
  }

  private patch(partial: Partial<ProjectState>): void {
    this.store.setState(partial);
  }

  /** Recomputes what the UI shows from the document, the autosave state and the mode. Cheap; called on every change. */
  private refresh(): void {
    const cur = this.current;
    const dirty = this.isDirty();
    const autosave: AutosaveState | null = cur?.controller?.current ?? null;
    const mode = this.state.mode;
    const failure = autosave?.status === 'failed' ? autosave.reason : null;
    const computed = statusView({
      mode,
      dirty,
      saving: this.state.saving,
      slow: this.state.slow,
      autosaveFailure: failure,
      autosaveStored: autosave?.status === 'saved',
      reason: this.reason,
    });
    // A changed sketch is not in the saved file: plain "Saved" would say otherwise.
    const status = computed.kind === 'saved' && this.sketchUnfinished() ? { ...computed, text: 'Saved, except the open sketch' } : computed;
    const reason = mode === 'writer' || mode === 'starting' ? (failure ? notProtectedReason(failure) : null) : this.reason;
    const dirtyChanged = dirty !== this.state.dirty;
    const statusChanged = status.text !== this.state.status.text || status.kind !== this.state.status.kind;
    const reasonChanged = reason !== this.state.reason;
    if (dirtyChanged || statusChanged || reasonChanged) this.patch({ dirty, status, reason });
  }

  private initialState(): ProjectState {
    return {
      mode: 'starting',
      projectId: null,
      dirty: false,
      status: { kind: 'starting', text: 'Opening' },
      saving: false,
      busy: false,
      slow: false,
      savedAt: null,
      copies: [],
      previewCopyId: null,
      dialog: null,
      notices: [],
      list: INITIAL_LIST,
      persistence: 'unknown',
      reason: null,
      storageAvailable: false,
    };
  }
}

/**
 * The first key in a project file that must never be used: __proto__, constructor or prototype. Such a key could
 * change the objects the app builds from the file. Null when the text has none (or is not JSON, which the reader reports).
 */
export function unsafeKeyIn(text: string): string | null {
  let found: string | null = null;
  try {
    JSON.parse(text, (key, value: unknown) => {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        found = key;
        throw new Error('unsafe key');
      }
      return value;
    });
  } catch {
    // A text that is not JSON, or the reviver's stop: found says which key.
  }
  return found;
}

/** A small store with the same surface the UI reads: getState, setState and subscribe. */
function createStoreFor(initial: ProjectState) {
  let state = initial;
  const listeners = new Set<(s: ProjectState, prev: ProjectState) => void>();
  return {
    getState: (): ProjectState => state,
    setState(partial: Partial<ProjectState>): void {
      const prev = state;
      const next = { ...state, ...partial };
      if (shallowEqual(prev, next)) return;
      state = next;
      for (const l of [...listeners]) l(next, prev);
    },
    subscribe(listener: (s: ProjectState, prev: ProjectState) => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function shallowEqual(a: ProjectState, b: ProjectState): boolean {
  const keys = Object.keys(a) as (keyof ProjectState)[];
  return keys.every((k) => Object.is(a[k], b[k]));
}

/** The store type the UI uses. */
export type ProjectStore = ReturnType<typeof createStoreFor>;
