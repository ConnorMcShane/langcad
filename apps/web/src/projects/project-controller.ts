// The project controller: connects the modelling controller's document to a ProjectSession from @cad/persistence.
// Plain TypeScript with no React. The UI, the keyboard shortcuts, the page lifecycle and any assistant call the same
// methods, so each action exists once.
//
// What it guarantees:
//   - Opening another project first saves, keeps or discards the current one, after asking. Nothing is dropped silently.
//   - A project's document is loaded before autosave is attached to it, and autosave is detached before another
//     project's document is loaded, so one project's edits can never be written into another.
//   - Undo history starts fresh in an opened project (the modelling controller's loadProject).
//   - Operations run one at a time, in order (a save never overlaps a switch).
//   - Leaving the page: leaveRisk() writes the journal first, so the browser warns only when work is really at risk.
//
// Status words (top bar): "Saved", "Saving", "Unsaved changes kept on this computer", "Not protected: ...",
// "Read-only: open in another tab". The words are decided in messages.ts (statusView).

import { serializeProject } from '@cad/document';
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
  type AutosaveState,
  type Clock,
  type OpenedProject,
  type Outcome,
  type PersistenceStatus,
  type ProjectRepository,
  type RecoveryCandidate,
  type RecoveryNotice,
  type SaveResult,
  type StorageManagerLike,
  type WriterLocks,
} from '@cad/persistence';
import type { ModellingController } from '../modelling/modelling-controller';
import { copyNameFor, countWords, projectFileName, UNTITLED_NAME, validName } from './format';
import { notProtectedReason, operationMessage, statusView } from './messages';
import type { ProjectMode, StatusView } from './status';

/** Where the user is going when a question about the current project is answered. */
export type Target = { readonly kind: 'open'; readonly id: string } | { readonly kind: 'new' } | { readonly kind: 'file'; readonly text: string };

export type DialogState =
  | null
  | { readonly kind: 'open' }
  | { readonly kind: 'recovery' }
  /** Asked before switching away from unsaved work. `protection` says whether the work is kept or at risk. */
  | { readonly kind: 'unsaved'; readonly target: Target; readonly protection: 'kept' | 'unprotected' }
  /** HISTORY_UNAVAILABLE: the previous version cannot be kept. The user saves anyway, or not. */
  | { readonly kind: 'history'; readonly target: Target | null }
  | { readonly kind: 'delete'; readonly id: string; readonly name: string; readonly current: boolean; readonly back: 'open' | null };

export type NoticeAction = 'retry' | 'make-copy' | 'download' | 'new' | 'open' | 'review-copies';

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
  /** Unsaved copies offered for the open project. */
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
  readonly modelling: Pick<ModellingController, 'edit' | 'loadProject' | 'preview' | 'discardPreview' | 'documentSource' | 'getState' | 'settled'>;
  /** Opens the project database. Recovery notices are passed to onNotice. */
  readonly createRepository: (onNotice: (notice: RecoveryNotice) => void) => Promise<Outcome<ProjectRepository>>;
  readonly locks: WriterLocks | null;
  readonly clock: Clock;
  /** The id of the project that was open, kept across reloads. */
  readonly lastProject: { get(): string | null; set(id: string): void; clear(): void };
  readonly storage?: StorageManagerLike;
  /** Starts a file download. */
  readonly download: (filename: string, text: string) => void;
  /** Connects the page's leave and hide events to an autosave controller. Returns the function that removes them. */
  readonly bindLifecycle?: (controller: AutosaveController) => () => void;
  /** Extension for project files. Defaults to the configured one. */
  readonly fileExtension?: string;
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

export class ProjectController {
  readonly store: ProjectStore;

  private repo: ProjectRepository | null = null;
  private current: Open | null = null;
  /** The document revision the saved project file matches. Dirty when the document's revision differs. */
  private baseline = -1;
  /** The checksum of the saved project file, so that copies of saved content are not offered. */
  private savedChecksum: string | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private started: Promise<void> | null = null;
  private noticeSeq = 0;
  private pendingTarget: Target | null = null;
  private persistenceRequested = false;
  /** The notice shown while autosave is failing, so that it is not repeated on every retry. */
  private failureNoticeId: number | null = null;
  /** Why the project is not protected in modes other than writer. */
  private reason: string | null = null;
  private readonly fileExtension: string;
  private unsubscribeDocument: (() => void) | null = null;

  constructor(private readonly deps: ProjectDeps) {
    this.fileExtension = deps.fileExtension ?? PROJECT_FILE_EXTENSION;
    this.store = createStoreFor(this.initialState());
    this.unsubscribeDocument = deps.modelling.documentSource().subscribe(() => this.refresh());
  }

  // ---------- reads ----------

  get state(): ProjectState {
    return this.store.getState();
  }

  /** True when the document differs from the saved project file (or no file is saved). */
  isDirty(): boolean {
    return this.deps.modelling.documentSource().revision !== this.baseline;
  }

  /**
   * For the page's leave events: true only when unsaved work would be lost. Writes the journal first, so a session
   * whose autosave is stored elsewhere does not warn.
   */
  leaveRisk(): boolean {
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
    this.started ??= this.run(() => this.boot());
    return this.started;
  }

  private async boot(): Promise<void> {
    this.patch({ mode: 'starting' });
    const created = await this.deps.createRepository((n) => this.onRecoveryNotice(n));
    if (!created.ok) return await this.enterUnprotected(this.storageReason(created.error), created.error.code === 'UNAVAILABLE' ? [] : ['retry']);
    this.repo = created.value;
    const ready = await this.repo.ready();
    if (!ready.ok) return await this.enterUnprotected(this.storageReason(ready.error), ['retry']);
    this.patch({ storageAvailable: true });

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
    }
    // The browser can lose the last-project key when it dies (localStorage is written lazily). The newest project that
    // has unsaved copies is then opened, so that the work is offered, not hidden behind a new untitled project.
    const withCopies = await this.newestWithCopies();
    if (withCopies) {
      const r = await this.activate(withCopies);
      if (r.ok) return;
    }
    const fresh = await this.createNew();
    if (!fresh.ok) await this.enterUnprotected(this.storageReason(fresh.error), ['retry']);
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
      if (await this.askBeforeSwitch({ kind: 'open', id })) return;
      await this.switchTo({ kind: 'open', id });
    });
  }

  /** Imports a project file as a new project and opens it. Asks first when the current project has unsaved changes. */
  importFile(text: string): Promise<void> {
    return this.run(async () => {
      const parsed = readProjectText(text);
      if (!parsed.ok) {
        this.notify('error', operationMessage(parsed.error), []);
        return;
      }
      if (await this.askBeforeSwitch({ kind: 'file', text })) return;
      await this.switchTo({ kind: 'file', text });
    });
  }

  /** Explicit save of the open project. Asks about HISTORY_UNAVAILABLE rather than failing silently. */
  save(): Promise<boolean> {
    return this.run(() => this.saveNow(false));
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

  /** Deletes a project and its unsaved copies. The open project is replaced by another project, or by a new one. */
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
        await cur.session.close();
        this.current = null;
        this.deps.lastProject.clear();
        this.patch({ projectId: null, copies: [], previewCopyId: null, dirty: false });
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

  /** Shows the unsaved copies of the open project (the recovery list). */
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
      const loaded = await this.deps.modelling.loadProject(copy.text);
      if (!loaded.ok) return { ok: false, message: loaded.message };
      if (cur.controller === null) {
        // A blocked project has no autosave until a copy is restored, so the copy is kept from now on.
        await this.attach(cur);
        this.patch({ mode: 'writer' });
      }
      this.patch({ dialog: null });
      this.notify('info', `Restored the unsaved copy from ${new Date(copy.savedAt).toLocaleString()}. Save to keep it as the project file.`, []);
      this.refresh();
      return { ok: true };
    });
  }

  /** Keeps the saved version and removes the unsaved copies. Only the user asks for this. */
  keepSavedVersion(): Promise<ProjectResult> {
    return this.run(async (): Promise<ProjectResult> => {
      const cur = this.current;
      if (!cur || !cur.session.writable || !this.repo) return { ok: false, message: 'Only the tab that holds the project can remove copies.' };
      const token = cur.session.writeToken!;
      const copies = this.state.copies;
      this.endPreviewNow();
      for (const copy of copies) {
        const r = await this.repo.discardCopy(token, copy.id);
        if (!r.ok) return { ok: false, message: operationMessage(r.error) };
      }
      const saved = cur.opened.saved;
      if (saved.status === 'ok' && this.isDirty()) {
        await this.deps.modelling.settled();
        await this.deps.modelling.loadProject(saved.text);
        this.baseline = this.deps.modelling.documentSource().revision;
      }
      this.patch({ dialog: null, copies: [] });
      this.notify('info', countWords(copies.length, 'unsaved copy was', 'unsaved copies were') + ' removed. The saved version is open.', []);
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
        this.downloadFileNow();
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
  downloadFile(): void {
    this.downloadFileNow();
  }

  /** Asks the autosave of the open project to try again after a failure. */
  retry(): Promise<void> {
    return this.run(async () => {
      if (this.current?.controller) await this.current.controller.flush();
      else if (this.current === null && this.repo === null) await this.start();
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
    this.patch({ dialog: null });
  }

  dismissNotice(id: number): void {
    this.patch({ notices: this.state.notices.filter((n) => n.id !== id) });
  }

  /** Releases the document, the session and the page hooks. The modelling controller is disposed by its owner. */
  async dispose(): Promise<void> {
    this.unsubscribeDocument?.();
    this.unsubscribeDocument = null;
    await this.run(() => this.closeCurrent());
  }

  // ---------- internals: operations ----------

  private run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(async () => {
      this.patch({ busy: true });
      try {
        return await fn();
      } finally {
        this.patch({ busy: false });
        this.refresh();
      }
    });
    this.queue = next.catch(() => undefined);
    return next;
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
    const revisionBefore = this.deps.modelling.documentSource().revision;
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
    await this.afterSave(cur, result.value, revisionBefore);
    this.refresh();
    return true;
  }

  private async afterSave(cur: Open, saved: SaveResult, revisionBefore: number): Promise<void> {
    this.baseline = revisionBefore;
    const text = this.currentText();
    const parsed = readProjectText(text);
    this.savedChecksum = parsed.ok ? parsed.value.checksum : null;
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
   * Asks before leaving unsaved work. Returns true when a question is shown (the caller stops), false when the
   * current project is saved, or there is nothing to switch away from.
   */
  private async askBeforeSwitch(target: Target): Promise<boolean> {
    if (!this.isDirty() || (this.current === null && this.state.mode === 'starting')) return false;
    const cur = this.current;
    // The journal is written first, so an edit made less than half a second ago is still counted as kept.
    if (cur?.controller) cur.controller.journalNow();
    const kept = cur?.controller !== null && cur?.controller !== undefined && cur.controller.exitRisk() !== 'unprotected';
    this.pendingTarget = target;
    this.patch({ dialog: { kind: 'unsaved', target, protection: kept ? 'kept' : 'unprotected' } });
    return true;
  }

  /** Closes the current project and opens the target. Returns false when the switch did not happen. */
  private async switchTo(target: Target): Promise<boolean> {
    const id = await this.resolveTarget(target);
    if (!id.ok) {
      this.notify('error', operationMessage(id.error), ['new']);
      return false;
    }
    const closed = await this.closeCurrent();
    if (!closed.ok) {
      this.notify('error', `${operationMessage(closed.error)} The open project was not changed.`, ['download']);
      return false;
    }
    const opened = await this.activate(id.value);
    if (!opened.ok) {
      await this.enterUnprotected(this.storageReason(opened.error), ['new', 'retry']);
      this.notify('error', operationMessage(opened.error), ['new', 'retry']);
      return false;
    }
    // The Open list has done its job once the project it chose is open.
    if (this.state.dialog?.kind === 'open') this.patch({ dialog: null });
    return true;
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
   */
  private async activate(id: string): Promise<Outcome<void>> {
    const repo = this.repo;
    if (!repo) return failure('UNAVAILABLE', 'browser storage is not available');
    const session = await ProjectSession.open({ repository: repo, projectId: id, locks: this.deps.locks, clock: this.deps.clock });
    if (!session.ok) return session;
    const opened = session.value.opened;
    const saved = opened.saved;
    const text = saved.status === 'ok' ? saved.text : this.blankText(id, opened.name);
    const loaded = await this.deps.modelling.loadProject(text);
    if (!loaded.ok) {
      await session.value.close();
      return failure('CORRUPT', loaded.message);
    }
    this.baseline = this.deps.modelling.documentSource().revision;
    this.savedChecksum = saved.status === 'ok' ? saved.project.checksum : null;
    this.endPreviewNow();
    const cur: Open = { id, session: session.value, opened, controller: null, unbind: null, unsubscribe: null };
    this.current = cur;
    this.deps.lastProject.set(id);
    this.reason = null;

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
    }
    const copies = opened.copies;
    this.patch({ projectId: id, copies, previewCopyId: null });
    if (copies.length > 0 && session.value.writable) this.patch({ dialog: { kind: 'recovery' } });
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
    const attached = await cur.session.attach(this.deps.modelling.documentSource(), {
      onNotice: (n) => {
        if (n.kind === 'reclaimed') this.notify('warn', `Browser storage was full, so ${countWords(n.removed, 'older autosave was', 'older autosaves were')} removed to keep your work.`, []);
      },
    });
    if (!attached.ok) {
      this.reason = notProtectedReason(attached.error);
      this.patch({ mode: 'unprotected' });
      this.notify('error', operationMessage(attached.error), []);
      return;
    }
    cur.controller = attached.value;
    cur.unbind = this.deps.bindLifecycle?.(attached.value) ?? null;
    cur.unsubscribe = attached.value.subscribe((state) => {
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
  }

  /** Closes the open project. The session flushes its autosave; a failure leaves the project open. */
  private async closeCurrent(): Promise<Outcome<void>> {
    const cur = this.current;
    if (!cur) return ok(undefined);
    const closed = await cur.session.close();
    if (!closed.ok) return closed;
    cur.unbind?.();
    cur.unsubscribe?.();
    this.current = null;
    this.patch({ copies: [], previewCopyId: null });
    return ok(undefined);
  }

  /** Runs an operation on a project held by this tab's writer session. Refused when another tab holds it. */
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

  private async enterUnprotected(reason: string, actions: NoticeAction[]): Promise<void> {
    this.current = null;
    this.reason = reason;
    const text = this.blankText(this.deps.modelling.getState().document.id ?? 'untitled', UNTITLED_NAME);
    const loaded = await this.deps.modelling.loadProject(text);
    if (loaded.ok) this.baseline = this.deps.modelling.documentSource().revision;
    this.refresh();
    this.patch({ mode: 'unprotected', projectId: null, copies: [], previewCopyId: null, storageAvailable: false, dialog: null });
    this.notify('error', `Not protected: ${reason}. Edits stay in this tab until you download the project file.`, [...actions, 'download']);
    this.refresh();
  }

  // ---------- internals: state ----------

  private endPreviewNow(): void {
    if (this.state.previewCopyId !== null) {
      this.deps.modelling.discardPreview();
      this.patch({ previewCopyId: null });
    }
  }

  private downloadFileNow(): void {
    const text = this.currentText();
    const parsed = readProjectText(text);
    const name = parsed.ok ? parsed.value.document.name : UNTITLED_NAME;
    this.deps.download(projectFileName(name, this.fileExtension), text);
  }

  private currentText(): string {
    return this.deps.modelling.documentSource().serialize(this.nowIso());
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
    const status = statusView({
      mode,
      dirty,
      saving: this.state.saving,
      autosaveFailure: failure,
      autosaveStored: autosave?.status === 'saved',
      reason: this.reason,
    });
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
