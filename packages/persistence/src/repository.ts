// The project repository. The interface is what the UI and tests use. StoreProjectRepository builds
// it from the document package's ProjectStore (projects, via IndexedDbProjectStore), a RecoveryStore
// (autosaved versions and damaged copies), and an optional journal (localStorage).
//
// Model:
//   - Each writer session has its own id. Versions and journal entries carry it, with a revision that
//     orders work only within that session. Revisions of different sessions are never compared.
//   - Writes need a WriteToken, issued only to a writer session. Without a live token for the project,
//     a write is refused with READ_ONLY.
//   - A copy of unsaved work is cleared only when (a) the same content (checksum) is stored elsewhere
//     (the saved file, or a version), (b) its own session has superseded it with newer stored work, or
//     (c) the user discards it. Never because of a revision number or a time.
//   - Opening lists every unsaved copy that differs from the saved file, newest first.
//   - ready() and read-only opens delete nothing that could be the only copy of some work.

import { serializeProject, serializeProjectFile, withIrHistory, importSourceHashes, MAX_EXPORT_BLOB_BYTES, sha256HexBytes, type ExportBlob, type ModelDocument, DOCUMENT_FORMAT, SCHEMA_VERSION, sha256Hex, type ProjectStore, type ProjectSummary } from '@cad/document';
import { IndexedDbProjectStore } from '@cad/document/indexeddb';
import { utf8ByteLength } from './bytes';
import { localStorageJournal, type JournalEntry, type JournalStore, type JournalWrite } from './journal';
import { checkName, safeFileStem } from './names';
import { MAX_EXPORT_FILE_BYTES, MAX_IMPORT_BYTES, MAX_PROJECT_BYTES, OPEN_TIMEOUT_MS, PROJECT_FILE_EXTENSION, VERSIONS_PER_PROJECT } from './limits';
import { openRecoveryDatabase } from './recovery-idb';
import type { AddResult, DamagedRecord, PrunePolicy, RecoveryStore, RemovedCopy, StoredVersion, VersionRecord } from './recovery-store';
import { attempt, failure, ok, PersistenceError, toPersistenceError, withDeadline, type Outcome, type StorageErrorCode } from './result';
import { writeRefusal, type WriteToken } from './token';
import { readProjectText, type ValidProject } from './validate';

/** One stored version, as the history list shows it. */
export interface ProjectVersionInfo {
  readonly seq: number;
  readonly savedAt: string;
  readonly origin: 'autosave' | 'file';
}

/**
 * The IR history after a save: the IR the save replaces joins the front of the earlier ones, unless the model's IR did not change.
 * A save from a model outside the IR's scope keeps the earlier IR texts, since the last IR is still a revision of the model.
 */
export function irHistoryAfterSave(previous: { readonly geometryIr?: string; readonly irHistory?: readonly string[] }, nextIr: string | undefined): string[] {
  const earlier = [...(previous.irHistory ?? [])];
  if (previous.geometryIr === undefined || previous.geometryIr === nextIr) return earlier;
  return [previous.geometryIr, ...earlier];
}

export interface ProjectSummaryInfo {
  readonly id: string;
  readonly name: string;
  /** savedAt of the last explicit save, as an ISO timestamp. */
  readonly modifiedAt: string;
  /** UTF-8 size of the stored envelope. */
  readonly sizeBytes: number;
}

export type SavedState = { readonly status: 'ok'; readonly text: string; readonly project: ValidProject } | { readonly status: 'unreadable'; readonly error: PersistenceError };

/** An unsaved copy of work. Its id is stable for the copy: 'v<seq>' for a stored version, 'j:<sessionId>' for a journal slot. */
export interface RecoveryCandidate {
  readonly id: string;
  readonly source: 'version' | 'journal';
  readonly sessionId: string;
  readonly revision: number;
  readonly savedAt: string;
  readonly checksum: string;
  readonly text: string;
  readonly project: ValidProject;
  /** Plain-language reason, shown with the copy. */
  readonly reason: string;
}

/** State of the journal slots found when the writer opened the project. */
export type JournalReport =
  | { readonly state: 'none' }
  | { readonly state: 'recovered' }
  /** Some slots could not be moved into recovery yet. They stay where they are and are offered; the next open or autosave retries them. */
  | { readonly state: 'pending'; readonly code: StorageErrorCode; readonly message: string; readonly slots: number };

export interface OpenedProject {
  readonly id: string;
  readonly name: string;
  readonly modifiedAt: string;
  readonly saved: SavedState;
  /**
   * Every unsaved copy that differs from the saved file, newest first (by savedAt, then session, then
   * revision). Copies of work superseded by a later explicit save of the same session are not listed.
   * Ordering is for display: clocks can reorder it, and never change what is kept.
   */
  readonly copies: readonly RecoveryCandidate[];
  /** The first of `copies`: the newest unsaved work, if any. */
  readonly recovery: RecoveryCandidate | null;
  /** Autosaved versions that could not be read. Each is kept as a damaged copy. */
  readonly unreadableVersions: readonly { readonly revision: number; readonly savedAt: string; readonly error: PersistenceError }[];
  /** Plain-language account of what was found and what was done. */
  readonly notes: readonly string[];
  /** What happened to the journal slots on this open (writer only). */
  readonly journal: JournalReport;
}

export interface ExportedFile {
  readonly filename: string;
  readonly text: string;
}

export interface StoredFile {
  readonly sha256: string;
  readonly bytes: number;
  /** False when these bytes were already stored under this hash. */
  readonly stored: boolean;
}

export interface ProjectRepository {
  ready(): Promise<Outcome<void>>;
  create(name: string, document?: ModelDocument): Promise<Outcome<ProjectSummaryInfo>>;
  list(): Promise<Outcome<ProjectSummaryInfo[]>>;
  /** Reads a project. With the writer's token, the journal slots are settled first (moved or cleared). */
  open(id: string, token?: WriteToken): Promise<Outcome<OpenedProject>>;
  /** Explicit save. `revision` is the session's revision the text corresponds to. */
  save(token: WriteToken, text: string, revision: number, options?: SaveOptions): Promise<Outcome<SaveResult>>;
  rename(token: WriteToken, name: string): Promise<Outcome<ProjectSummaryInfo>>;
  duplicate(id: string, name?: string): Promise<Outcome<ProjectSummaryInfo>>;
  /** Stored versions of a project that can be read, newest first. The text stays inside the repository. */
  versionHistory(id: string): Promise<Outcome<ProjectVersionInfo[]>>;
  /** Makes a new project from one stored version. The original is not changed. */
  restoreVersion(id: string, seq: number): Promise<Outcome<ProjectSummaryInfo>>;
  /** The earlier IR texts kept in the saved file, newest first. Empty when none. */
  irHistory(id: string): Promise<Outcome<string[]>>;
  delete(token: WriteToken): Promise<Outcome<void>>;
  /** Exports a project. A project with imports carries the imported files' bytes (format version 2). */
  exportFile(id: string): Promise<Outcome<ExportedFile>>;
  /**
   * The export text for a project text: the text itself when there are no imports, otherwise the same text with the
   * imported files' bytes (format version 2). Use it for a download of the open model, which may be unsaved.
   */
  exportText(text: string): Promise<Outcome<string>>;
  /** Imports a project file. Its imported files are written to the file store first, each checked by hash. */
  importFile(text: string, options?: { readonly name?: string }): Promise<Outcome<ProjectSummaryInfo>>;
  /**
   * Stores an imported file's bytes under their SHA-256. Written once: the same bytes are not stored twice. Until a save
   * refers to them, a sweep does not remove them.
   */
  storeFile(token: WriteToken, bytes: Uint8Array): Promise<Outcome<StoredFile>>;
  /** The bytes of an imported file. NOT_FOUND when the file store does not hold this hash. */
  readFile(sha256: string): Promise<Outcome<Uint8Array>>;
  /**
   * Stores an autosaved version of this session. `duplicate` is true when the same content was stored already.
   * `reclaimed` counts older versions removed to make room after a quota failure.
   */
  autosave(token: WriteToken, revision: number, text: string): Promise<Outcome<{ readonly reclaimed: number; readonly duplicate: boolean }>>;
  /** Synchronous journal write of this session's slot, for a page that is leaving. Never throws. */
  writeJournal(token: WriteToken, revision: number, text: string): JournalWrite;
  /** The user discards this session's unsaved work: its journal slot and its unsaved versions. */
  discardUnsaved(token: WriteToken): Promise<Outcome<void>>;
  /**
   * The user discards one offered copy by its id (RecoveryCandidate.id), including a copy of another session.
   * Requires the writer's token. Returns NOT_FOUND when no such copy is stored.
   */
  discardCopy(token: WriteToken, copyId: string): Promise<Outcome<void>>;
  damagedCopies(projectId?: string): Promise<Outcome<DamagedRecord[]>>;
  close(): Promise<void>;
}

/**
 * Told to the user when a write removed copies of another session to make room: they were over the per-project
 * limit, or quota reclaim removed them. The removed copies carry their times.
 */
export interface RecoveryNotice {
  readonly kind: 'other-copies-removed';
  readonly projectId: string;
  readonly reason: 'cap' | 'reclaim';
  readonly removed: readonly RemovedCopy[];
}

/** Options for an explicit save. */
export interface SaveOptions {
  /**
   * Save even when the previous version cannot be kept as history (no room, or the recovery database is
   * unavailable). The result then says the previous version was not kept. Not needed when that content is
   * already stored somewhere in the project.
   */
  readonly replaceWithoutHistory?: boolean;
}

/** What happened to the content that the save replaced. */
export type PreviousVersion =
  /** Nothing was replaced: the saved file had the same content, or there was no readable file. */
  | 'none'
  /** The replaced content was kept as a history copy (or as a damaged copy). */
  | 'kept'
  /** The replaced content already exists as a stored copy, so no history copy was needed. */
  | 'already-stored'
  /** The user chose replaceWithoutHistory, and the replaced content could not be kept. */
  | 'not-kept';

export interface SaveResult extends ProjectSummaryInfo {
  readonly previousVersion: PreviousVersion;
}

export interface RepositoryOptions {
  readonly projects: ProjectStore;
  /** Called after a write removed another session's copies. Never called for this session's own pruning. */
  readonly onNotice?: (notice: RecoveryNotice) => void;
  readonly recovery: RecoveryStore;
  /** Null when the browser has no localStorage: the journal is then unavailable, and reported as such. */
  readonly journal?: JournalStore | null;
  /** ISO timestamp for savedAt and updatedAt. */
  readonly now: () => string;
  /** Returns a new opaque id for a project. */
  readonly newId: () => string;
  readonly maxBytes?: number;
  readonly keepVersions?: number;
  /**
   * The limit on other sessions' copies per project. Unset in production, which uses OTHER_SESSION_COPIES_LIMIT.
   * Only the test harness sets it, so the cap can be reached by a short random sequence.
   */
  readonly otherCopiesLimit?: number;
  readonly openTimeoutMs?: number;
}

function describeError(error: PersistenceError): string {
  return `${error.code}: ${error.message}`;
}

function isQuota(err: unknown): boolean {
  return toPersistenceError(err).code === 'QUOTA_EXCEEDED';
}

/**
 * The canonical order in which journal slots are moved: savedAt, then checksum, then session id. The stored kept
 * set does not depend on this order, but a fixed order keeps stores identical across runs.
 */
function compareSlots(a: { sessionId: string; slot: { kind: string; entry?: { savedAt: string; checksum: string }; raw?: string } }, b: typeof a): number {
  const key = (x: typeof a): [string, string] => (x.slot.kind === 'entry' && x.slot.entry ? [x.slot.entry.savedAt, x.slot.entry.checksum] : ['', x.slot.raw ?? '']);
  const [sa, ca] = key(a);
  const [sb, cb] = key(b);
  if (sa !== sb) return sa < sb ? -1 : 1;
  if (ca !== cb) return ca < cb ? -1 : 1;
  return a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0;
}

/** Orders copies for display: newest savedAt first, then session id, then revision (newest first). */
function compareCopies(a: RecoveryCandidate, b: RecoveryCandidate): number {
  if (a.savedAt !== b.savedAt) return a.savedAt < b.savedAt ? 1 : -1;
  if (a.sessionId !== b.sessionId) return a.sessionId < b.sessionId ? -1 : 1;
  return b.revision - a.revision;
}

export class StoreProjectRepository implements ProjectRepository {
  /** Hashes stored by this session and not yet referred to by a save or autosave. A sweep never removes them. */
  private readonly pending = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();
  private readonly maxBytes: number;
  private readonly keep: number;
  private readonly openTimeoutMs: number;

  constructor(private readonly opts: RepositoryOptions) {
    this.maxBytes = opts.maxBytes ?? MAX_PROJECT_BYTES;
    this.keep = opts.keepVersions ?? VERSIONS_PER_PROJECT;
    this.openTimeoutMs = opts.openTimeoutMs ?? OPEN_TIMEOUT_MS;
  }

  /** Runs write operations one at a time, in order. */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  async ready(): Promise<Outcome<void>> {
    return attempt(async () => {
      const projects = await withDeadline(this.opts.projects.listProjects(), this.openTimeoutMs, 'opening the project database');
      await this.cleanJournal(new Set(projects.map((p) => p.id)));
    });
  }

  async create(name: string, document?: ModelDocument): Promise<Outcome<ProjectSummaryInfo>> {
    const checked = checkName(name);
    if (!checked.ok) return checked;
    return this.exclusive(async () => {
      const id = this.opts.newId();
      const savedAt = this.opts.now();
      const doc: ModelDocument = document ? { ...document, id, name: checked.value } : emptyDocument(id, checked.value);
      return this.writeNewProject(id, checked.value, serializeProject(doc, savedAt), savedAt);
    });
  }

  async list(): Promise<Outcome<ProjectSummaryInfo[]>> {
    return attempt(async () => {
      const summaries: ProjectSummary[] = await this.opts.projects.listProjects();
      const out: ProjectSummaryInfo[] = [];
      for (const s of summaries) {
        const rec = await this.opts.projects.loadProject(s.id);
        out.push({ id: s.id, name: s.name, modifiedAt: s.updatedAt, sizeBytes: rec ? utf8ByteLength(rec.text) : 0 });
      }
      return out;
    });
  }

  async open(id: string, token?: WriteToken): Promise<Outcome<OpenedProject>> {
    return attempt(() => this.openInternal(id, token));
  }

  private async openInternal(id: string, token?: WriteToken): Promise<OpenedProject> {
    const notes: string[] = [];
    let journal: JournalReport = { state: 'none' };
    // A writer first settles the journal, so the copies below include what could be moved.
    if (token !== undefined && writeRefusal(token, id) === null) journal = await this.settleJournal(id, notes, token.sessionId);

    // The writer applies the limits before listing copies, so the list shows what is kept.
    if (token !== undefined && writeRefusal(token, id) === null) await this.enforceLimits(id, token.sessionId, notes);

    const rec = await this.opts.projects.loadProject(id);
    if (!rec) throw new PersistenceError('NOT_FOUND', `no project with id ${id}`);

    const saved = readProjectText(rec.text, this.maxBytes);
    let savedState: SavedState;
    if (saved.ok) {
      savedState = { status: 'ok', text: rec.text, project: saved.value };
    } else {
      savedState = { status: 'unreadable', error: saved.error };
      const kept = await this.tryKeepDamaged({ projectId: id, origin: 'project', revision: null, savedAt: rec.updatedAt, text: rec.text, error: saved.error });
      notes.push(
        kept
          ? `The saved project could not be read (${describeError(saved.error)}). A copy was kept and nothing was overwritten.`
          : `The saved project could not be read (${describeError(saved.error)}), and a copy could not be kept. Nothing was overwritten.`,
      );
    }
    const savedChecksum = saved.ok ? saved.value.checksum : null;

    // A broken recovery database does not stop the project from opening: the saved file is still shown.
    const stored = await this.storedVersions(id);
    if (stored === null) notes.push('The unsaved copies could not be read (the recovery database is unavailable). Saving still works.');
    const unreadableVersions: { revision: number; savedAt: string; error: PersistenceError }[] = [];
    const found: RecoveryCandidate[] = [];
    for (const v of stored ?? []) {
      const parsed = readProjectText(v.text, this.maxBytes);
      if (!parsed.ok) {
        unreadableVersions.push({ revision: v.revision, savedAt: v.savedAt, error: parsed.error });
        const kept = await this.tryKeepDamaged({ projectId: id, origin: 'version', revision: v.revision, savedAt: v.savedAt, text: v.text, error: parsed.error });
        notes.push(`Autosave revision ${v.revision} (${v.savedAt}) could not be read (${describeError(parsed.error)}). ${kept ? 'It was kept as a damaged copy.' : 'A copy could not be kept.'}`);
        continue;
      }
      // File copies are history: kept for recovery, never offered as unsaved work.
      if (v.origin !== 'file') found.push(candidate('version', `v${v.seq}`, v, parsed.value));
    }
    const storedChecksums = new Set((stored ?? []).map((v) => v.checksum));
    for (const item of this.opts.journal?.list() ?? []) {
      if (item.projectId !== id || item.slot.kind !== 'entry') continue;
      const e = item.slot.entry;
      const parsed = readProjectText(e.text, this.maxBytes);
      if (!parsed.ok || parsed.value.checksum !== e.checksum || storedChecksums.has(e.checksum)) continue;
      found.push(candidate('journal', `j:${e.sessionId}`, e, parsed.value));
    }

    // Copies of the saved content are not unsaved. Copies superseded by this session's own later save are not offered.
    const offered = found.filter((c) => {
      if (c.checksum === savedChecksum) return false;
      if (rec.savedSessionId !== undefined && c.sessionId === rec.savedSessionId && rec.savedRevision !== undefined && c.revision <= rec.savedRevision) return false;
      return true;
    });
    offered.sort(compareCopies);
    const copies: RecoveryCandidate[] = [];
    const seen = new Set<string>();
    for (const c of offered) {
      if (seen.has(c.checksum)) continue;
      seen.add(c.checksum);
      copies.push(c);
    }
    if (copies.length > 0) notes.push(`${copies.length} unsaved ${copies.length === 1 ? 'copy' : 'copies'} found, newest first.`);
    if (!saved.ok && copies.length === 0) notes.push('No readable unsaved copy exists for this project.');

    return { id, name: rec.name, modifiedAt: rec.updatedAt, saved: savedState, copies, recovery: copies[0] ?? null, unreadableVersions, notes, journal };
  }

  /**
   * Settles the journal slots of a project, for a writer. Each slot is one of:
   *   - unreadable, or its checksum does not match: kept as a damaged copy, then cleared (left in place if
   *     the copy cannot be kept);
   *   - stored elsewhere (its checksum is the saved file or a version): cleared;
   *   - otherwise moved into recovery. Stored, duplicate or stale (its session already stored newer work)
   *     all clear the slot. A storage failure keeps the slot and counts it as pending.
   * Slots are visited in session-id order, so the result does not depend on clocks.
   */
  private async settleJournal(id: string, notes: string[], writerSession: string): Promise<JournalReport> {
    const journal = this.opts.journal;
    if (!journal) return { state: 'none' };
    const rec = await this.opts.projects.loadProject(id);
    if (!rec) return { state: 'none' };
    const saved = readProjectText(rec.text, this.maxBytes);
    // Unreadable recovery means nothing is known to be stored elsewhere: the entries stay pending, and are offered.
    const stored = (await this.storedVersions(id)) ?? [];
    const slots = journal.list().filter((item) => item.projectId === id).sort(compareSlots);
    let pending = 0;
    let lastError: PersistenceError | null = null;
    let recovered = false;
    for (const item of slots) {
      if (item.slot.kind === 'none') continue;
      try {
        const parsedEntry = item.slot.kind === 'entry' ? readProjectText(item.slot.entry.text, this.maxBytes) : null;
        if (item.slot.kind === 'unreadable' || parsedEntry === null || !parsedEntry.ok || parsedEntry.value.checksum !== item.slot.entry.checksum) {
          const raw = item.slot.kind === 'unreadable' ? item.slot.raw : item.slot.entry.text;
          const error =
            parsedEntry === null
              ? new PersistenceError('MALFORMED', 'the journal slot is not readable')
              : parsedEntry.ok
                ? new PersistenceError('CHECKSUM_MISMATCH', 'the journal checksum does not match its document')
                : parsedEntry.error;
          const kept = await this.tryKeepDamaged({
            projectId: id,
            origin: 'journal',
            revision: item.slot.kind === 'entry' ? item.slot.entry.revision : null,
            savedAt: item.slot.kind === 'entry' ? item.slot.entry.savedAt : '',
            text: raw,
            error,
          });
          if (kept) {
            journal.clear(id, item.sessionId);
            notes.push(`A journal entry from session ${item.sessionId} could not be read (${describeError(error)}). It was kept as a damaged copy.`);
          } else {
            pending++;
            lastError = error;
          }
          continue;
        }
        const e = item.slot.entry;
        if (this.storedElsewhere(e, saved.ok ? saved.value.checksum : null, stored)) {
          journal.clear(id, item.sessionId);
          continue;
        }
        const moved = await this.moveEntry(id, e, writerSession);
        if (!moved.ok) {
          pending++;
          lastError = moved.error;
          notes.push(`Unsaved edits from session ${item.sessionId} (revision ${e.revision}) could not be stored yet (${describeError(moved.error)}). They stay in the journal and are offered.`);
          continue;
        }
        journal.clear(id, item.sessionId);
        if (moved.value.stored) {
          recovered = true;
          notes.push(`Recovered unsaved edits from session ${item.sessionId} (revision ${e.revision}) out of the journal.`);
        }
      } catch (err) {
        pending++;
        lastError = toPersistenceError(err);
      }
    }
    if (pending > 0 && lastError !== null) return { state: 'pending', code: lastError.code, message: lastError.message, slots: pending };
    return recovered ? { state: 'recovered' } : { state: 'none' };
  }

  /** Stores a journal entry as a version, on behalf of `writerSession` ('' when there is no writer). */
  private async moveEntry(id: string, e: JournalEntry, writerSession: string): Promise<Outcome<AddResult>> {
    const stored = await this.storeVersion({ projectId: id, sessionId: e.sessionId, revision: e.revision, checksum: e.checksum, savedAt: e.savedAt, text: e.text, origin: 'autosave' }, writerSession);
    return stored.ok ? ok(stored.value.result) : stored;
  }

  private policy(writerSession: string, reclaim: boolean): PrunePolicy {
    return { writerSession, keep: this.keep, reclaim, othersLimit: this.opts.otherCopiesLimit };
  }

  /** Every stored version of a project, or null when the recovery database cannot be read. Never throws. */
  private async storedVersions(id: string): Promise<StoredVersion[] | null> {
    try {
      return await this.opts.recovery.versions(id);
    } catch {
      return null;
    }
  }

  /**
   * Applies the prune rules when a writer opens: the limit on other sessions' copies, and the file-copy limit,
   * reported the same way as a write. Best-effort: a failure is noted, and the writer still opens.
   */
  private async enforceLimits(id: string, writerSession: string, notes: string[]): Promise<void> {
    try {
      const r = await this.opts.recovery.prune(id, this.policy(writerSession, false));
      if (r.removedOthers.length > 0 && r.removedOthersReason !== null) {
        this.opts.onNotice?.({ kind: 'other-copies-removed', projectId: id, reason: r.removedOthersReason, removed: r.removedOthers });
      }
    } catch (err) {
      notes.push(`The stored copies could not be checked for the limit (${describeError(toPersistenceError(err))}). Saving still works.`);
    }
  }

  /**
   * Stores one version for `writerSession`. On quota, retries with reclaim, which prunes in the same step.
   * `reclaimed` is true when the retry was needed. Removed copies of other sessions are reported via onNotice.
   */
  private async storeVersion(record: VersionRecord, writerSession: string): Promise<Outcome<{ result: AddResult; reclaimed: boolean }>> {
    const policy = (reclaim: boolean): PrunePolicy => this.policy(writerSession, reclaim);
    let result: AddResult;
    let reclaimed = false;
    try {
      result = await this.opts.recovery.addVersion(record, policy(false));
    } catch (err) {
      if (!isQuota(err)) {
        const first = toPersistenceError(err);
        return failure(first.code, first.message, first.retryable);
      }
      try {
        result = await this.opts.recovery.addVersion(record, policy(true));
        reclaimed = true;
      } catch (second) {
        const e2 = toPersistenceError(second);
        return failure(e2.code, e2.message, e2.retryable);
      }
    }
    if (result.stored && result.removedOthers.length > 0 && result.removedOthersReason !== null) {
      this.opts.onNotice?.({ kind: 'other-copies-removed', projectId: record.projectId, reason: result.removedOthersReason, removed: result.removedOthers });
    }
    return ok({ result, reclaimed });
  }

  /**
   * True when an entry's content is safely stored: it is the saved file, or a file copy (history of the saved
   * file), or this entry's own session has stored that content. Another session's copy does not count: that
   * session's own pruning may remove it.
   */
  private storedElsewhere(e: { sessionId: string; checksum: string }, savedChecksum: string | null, stored: readonly StoredVersion[]): boolean {
    if (savedChecksum === e.checksum) return true;
    return stored.some((v) => v.checksum === e.checksum && (v.origin === 'file' || v.sessionId === e.sessionId));
  }

  /**
   * Clears only what is safe to clear without a token: a slot whose content is stored elsewhere (the saved
   * file or a version), and an orphan slot (its project is gone), which is first copied into recovery.
   * Nothing is deleted from recovery here.
   */
  private async cleanJournal(live: Set<string>): Promise<void> {
    const journal = this.opts.journal;
    if (!journal) return;
    for (const item of [...journal.list()].sort(compareSlots)) {
      const { projectId, sessionId, slot } = item;
      if (slot.kind === 'none') continue;
      if (!live.has(projectId)) {
        try {
          if (slot.kind === 'unreadable') {
            if (await this.tryKeepDamaged({ projectId, origin: 'journal', revision: null, savedAt: '', text: slot.raw, error: new PersistenceError('MALFORMED', 'the journal entry is not readable') })) journal.clear(projectId, sessionId);
            continue;
          }
          const parsed = readProjectText(slot.entry.text, this.maxBytes);
          if (!parsed.ok || parsed.value.checksum !== slot.entry.checksum) {
            const error = parsed.ok ? new PersistenceError('CHECKSUM_MISMATCH', 'the journal checksum does not match') : parsed.error;
            if (await this.tryKeepDamaged({ projectId, origin: 'journal', revision: slot.entry.revision, savedAt: slot.entry.savedAt, text: slot.entry.text, error })) journal.clear(projectId, sessionId);
            continue;
          }
          const moved = await this.moveEntry(projectId, slot.entry, '');
          if (moved.ok) journal.clear(projectId, sessionId);
        } catch {
          // Storage refused the copy, so the slot stays where it is.
        }
        continue;
      }
      if (slot.kind !== 'entry') continue;
      const rec = await this.opts.projects.loadProject(projectId);
      const saved = rec ? readProjectText(rec.text, this.maxBytes) : null;
      if (saved?.ok && saved.value.checksum === slot.entry.checksum) {
        journal.clear(projectId, sessionId);
        continue;
      }
      const versions = (await this.storedVersions(projectId)) ?? [];
      if (this.storedElsewhere(slot.entry, saved?.ok ? saved.value.checksum : null, versions)) journal.clear(projectId, sessionId);
    }
  }

  async save(token: WriteToken, text: string, revision: number, options: SaveOptions = {}): Promise<Outcome<SaveResult>> {
    const refused = writeRefusal(token);
    if (refused) return { ok: false, error: refused };
    const id = token.projectId;
    const parsed = readProjectText(text, this.maxBytes);
    if (!parsed.ok) return parsed;
    return this.exclusive(() =>
      attempt(async () => {
        const existing = await this.opts.projects.loadProject(id);
        if (!existing) throw new PersistenceError('NOT_FOUND', `no project with id ${id}`);
        // Revisions are compared only within the session that made the last save.
        if (existing.savedSessionId === token.sessionId && existing.savedRevision !== undefined && revision < existing.savedRevision) {
          throw new PersistenceError('STALE_REVISION', `save revision ${revision} is older than this session's last save (${existing.savedRevision})`);
        }
        // This session's own autosaves are newer work than an explicit save at a lower revision. If the recovery
        // database cannot be read, the check cannot run; the newer autosaves stay stored either way, so the save proceeds.
        const stored = await this.storedVersions(id);
        if (stored?.some((v) => v.sessionId === token.sessionId && v.revision > revision)) {
          throw new PersistenceError('STALE_REVISION', `save revision ${revision} is older than this session's stored autosave`);
        }
        const current = readProjectText(existing.text, this.maxBytes);
        const hadImports = current.ok && importSourceHashes(current.value.document).length > 0;
        let previousVersion: PreviousVersion = 'none';
        if (!current.ok) {
          if (current.error.code === 'NEWER_FORMAT') throw current.error;
          // Keep the unreadable record before it is replaced. If it cannot be kept, the save is refused unless the user chose otherwise.
          const kept = await this.tryKeepDamaged({ projectId: id, origin: 'project', revision: null, savedAt: existing.updatedAt, text: existing.text, error: current.error });
          previousVersion = this.previousOutcome(kept, options);
        } else if (current.value.checksum !== parsed.value.checksum) {
          // A readable file that this save replaces is kept as a 'file' copy, so no save from any session drops
          // content silently. It is history, not offered on open.
          const replaced = await this.keepReplaced(id, existing, current.value.checksum, token.sessionId, stored);
          previousVersion = replaced === 'stored' ? 'kept' : replaced === 'already-stored' ? 'already-stored' : this.previousOutcome(false, options);
        }
        const savedAt = parsed.value.savedAt ?? this.opts.now();
        // The model's earlier IR texts: a save that changes the model keeps the IR text it replaces, newest first.
        const storedText = current.ok ? withIrHistory(text, irHistoryAfterSave(current.value, parsed.value.geometryIr)) : text;
        // One write: the text, the revision, the checksum and the session together.
        await this.opts.projects.saveProject({
          id,
          name: existing.name,
          updatedAt: savedAt,
          text: storedText,
          savedRevision: revision,
          savedChecksum: parsed.value.checksum,
          savedSessionId: token.sessionId,
        });
        this.clearAfterSave(id, token.sessionId, revision, parsed.value.checksum);
        this.releasePending(text);
        // A save that may have dropped an imported file leaves that file unreferenced: the sweep removes it if nothing else holds it.
        if (hadImports) await this.sweepBlobsQuietly();
        return { ...summaryOf(id, existing.name, savedAt, text), previousVersion };
      }),
    );
  }

  /**
   * Stores the file copy of the replaced content. 'already-stored' when identical history is already kept: a file
   * copy with that content. An autosave with the same content does not count, because its own session's pruning
   * may remove it, and then the replaced file would be lost. 'failed' when it could not be stored.
   */
  private async keepReplaced(
    id: string,
    existing: { updatedAt: string; savedSessionId?: string; savedRevision?: number; text: string },
    checksum: string,
    writerSession: string,
    stored: readonly StoredVersion[] | null,
  ): Promise<'stored' | 'already-stored' | 'failed'> {
    if (stored?.some((v) => v.origin === 'file' && v.checksum === checksum)) return 'already-stored';
    const replaced = await this.storeVersion(
      {
        projectId: id,
        sessionId: existing.savedSessionId ?? '',
        revision: existing.savedRevision ?? 0,
        checksum,
        savedAt: existing.updatedAt,
        text: existing.text,
        origin: 'file',
      },
      writerSession,
    );
    if (!replaced.ok) return 'failed';
    // A duplicate file copy means identical history is already kept; a stale result cannot happen for file copies.
    return replaced.value.result.stored ? 'stored' : 'already-stored';
  }

  /**
   * What a save reports when the replaced content could not be kept as history. Refused by default, with nothing
   * written; accepted, and reported as not kept, when the user asked for replaceWithoutHistory.
   */
  private previousOutcome(kept: boolean, options: SaveOptions): PreviousVersion {
    if (kept) return 'kept';
    if (options.replaceWithoutHistory) return 'not-kept';
    throw new PersistenceError(
      'HISTORY_UNAVAILABLE',
      'The previous version cannot be kept as history (there is no room, or the recovery database is unavailable), so nothing was saved. Save anyway?',
    );
  }

  /** After an explicit save: clears journal slots whose content is now the saved file, and this session's slots the save supersedes. */
  private clearAfterSave(id: string, sessionId: string, revision: number, checksum: string): void {
    const journal = this.opts.journal;
    if (!journal) return;
    for (const item of journal.list()) {
      if (item.projectId !== id || item.slot.kind !== 'entry') continue;
      const e = item.slot.entry;
      if (e.checksum === checksum || (item.sessionId === sessionId && e.revision <= revision)) journal.clear(id, item.sessionId);
    }
  }

  async rename(token: WriteToken, name: string): Promise<Outcome<ProjectSummaryInfo>> {
    const refused = writeRefusal(token);
    if (refused) return { ok: false, error: refused };
    const checked = checkName(name);
    if (!checked.ok) return checked;
    const id = token.projectId;
    return this.exclusive(() =>
      attempt(async () => {
        const existing = await this.opts.projects.loadProject(id);
        if (!existing) throw new PersistenceError('NOT_FOUND', `no project with id ${id}`);
        await this.opts.projects.saveProject({ ...existing, name: checked.value });
        return summaryOf(id, checked.value, existing.updatedAt, existing.text);
      }),
    );
  }

  async duplicate(id: string, name?: string): Promise<Outcome<ProjectSummaryInfo>> {
    return this.exclusive(async () => {
      const existing = await this.opts.projects.loadProject(id);
      if (!existing) return failure<ProjectSummaryInfo>('NOT_FOUND', `no project with id ${id}`);
      const source = readProjectText(existing.text, this.maxBytes);
      if (!source.ok) return failure<ProjectSummaryInfo>(source.error.code, `cannot duplicate: ${source.error.message}`);
      const copyName = checkName(name ?? `${existing.name} (copy)`);
      if (!copyName.ok) return copyName;
      const newId = this.opts.newId();
      const savedAt = this.opts.now();
      const text = serializeProject({ ...source.value.document, id: newId, name: copyName.value }, savedAt);
      return this.writeNewProject(newId, copyName.value, text, savedAt);
    });
  }

  async versionHistory(id: string): Promise<Outcome<ProjectVersionInfo[]>> {
    const stored = await this.opts.recovery.versions(id).catch(() => null);
    if (stored === null) return failure('UNAVAILABLE', 'the saved versions could not be read');
    const readable = stored
      .filter((v) => readProjectText(v.text, this.maxBytes).ok)
      .map((v) => ({ seq: v.seq, savedAt: v.savedAt, origin: v.origin === 'file' ? ('file' as const) : ('autosave' as const) }))
      .sort((a, b) => (a.savedAt < b.savedAt ? 1 : a.savedAt > b.savedAt ? -1 : b.seq - a.seq));
    return ok(readable);
  }

  async irHistory(id: string): Promise<Outcome<string[]>> {
    const existing = await this.opts.projects.loadProject(id);
    if (!existing) return failure('NOT_FOUND', `no project with id ${id}`);
    const parsed = readProjectText(existing.text, this.maxBytes);
    if (!parsed.ok) return failure(parsed.error.code, `cannot read the history: ${parsed.error.message}`);
    return ok([...(parsed.value.irHistory ?? [])]);
  }

  async restoreVersion(id: string, seq: number): Promise<Outcome<ProjectSummaryInfo>> {
    return this.exclusive(async () => {
      const existing = await this.opts.projects.loadProject(id);
      if (!existing) return failure<ProjectSummaryInfo>('NOT_FOUND', `no project with id ${id}`);
      const stored = await this.opts.recovery.versions(id).catch(() => null);
      if (stored === null) return failure<ProjectSummaryInfo>('UNAVAILABLE', 'the saved versions could not be read');
      const version = stored.find((v) => v.seq === seq);
      if (!version) return failure<ProjectSummaryInfo>('NOT_FOUND', 'that version is no longer kept');
      const source = readProjectText(version.text, this.maxBytes);
      if (!source.ok) return failure<ProjectSummaryInfo>(source.error.code, `cannot restore: ${source.error.message}`);
      const when = version.savedAt.slice(0, 16).replace('T', ' ');
      const restoredName = checkName(`${existing.name} (version ${when})`);
      if (!restoredName.ok) return restoredName;
      const newId = this.opts.newId();
      const savedAt = this.opts.now();
      const text = serializeProject({ ...source.value.document, id: newId, name: restoredName.value }, savedAt);
      return this.writeNewProject(newId, restoredName.value, text, savedAt);
    });
  }

  async delete(token: WriteToken): Promise<Outcome<void>> {
    const refused = writeRefusal(token);
    if (refused) return { ok: false, error: refused };
    const id = token.projectId;
    return this.exclusive(() =>
      attempt(async () => {
        // The project goes first. Its unsaved copies and journal slots are removed only after that succeeds, so a
        // failure in between leaves the copies offered, never a project that is gone with its work still unsaved.
        // Damaged copies stay.
        await this.opts.projects.deleteProject(id);
        try {
          await this.opts.recovery.deleteVersions(id);
          for (const item of this.opts.journal?.list() ?? []) if (item.projectId === id) this.opts.journal?.clear(id, item.sessionId);
        } catch (err) {
          // The project is already gone. Say so, and say what is left, rather than reporting a failed delete.
          const reason = toPersistenceError(err);
          throw new PersistenceError(reason.code, `the project was deleted, but its unsaved copies could not be removed (${reason.message})`, reason.retryable);
        }
        await this.sweepBlobsQuietly();
      }),
    );
  }

  async exportFile(id: string): Promise<Outcome<ExportedFile>> {
    return attempt(async () => {
      const rec = await this.opts.projects.loadProject(id);
      if (!rec) throw new PersistenceError('NOT_FOUND', `no project with id ${id}`);
      const text = await this.exportTextOrThrow(rec.text);
      return { filename: `${safeFileStem(rec.name)}${PROJECT_FILE_EXTENSION}`, text };
    });
  }

  async exportText(text: string): Promise<Outcome<string>> {
    return attempt(() => this.exportTextOrThrow(text));
  }

  /** Builds the export text, or throws the reason in words. */
  private async exportTextOrThrow(text: string): Promise<string> {
    const readable = readProjectText(text, this.maxBytes);
    if (!readable.ok) throw readable.error;
    const sources = importSourceHashes(readable.value.document);
    // No imports: the file is the text, exactly as before.
    if (sources.length === 0) return text;
    const blobs: ExportBlob[] = [];
    let total = 0;
    for (const sha256 of sources) {
      const bytes = await this.opts.projects.getBlob(sha256);
      if (!bytes) {
        throw new PersistenceError('NOT_FOUND', `an imported file of this project (${sha256.slice(0, 12)}) is not in this browser's file store, so the project cannot be exported. Import that file again.`);
      }
      total += bytes.byteLength;
      if (total > MAX_EXPORT_BLOB_BYTES) throw new PersistenceError('TOO_LARGE', `the imported files total ${total} bytes, over the ${MAX_EXPORT_BLOB_BYTES} byte limit`);
      blobs.push({ sha256, bytes });
    }
    const out = serializeProjectFile(readable.value.document, readable.value.savedAt ?? this.opts.now(), blobs);
    const size = utf8ByteLength(out);
    if (size > MAX_EXPORT_FILE_BYTES) throw new PersistenceError('TOO_LARGE', `the exported file is ${size} bytes, over the ${MAX_EXPORT_FILE_BYTES} byte limit`);
    return out;
  }

  async storeFile(token: WriteToken, bytes: Uint8Array): Promise<Outcome<StoredFile>> {
    const refused = writeRefusal(token);
    if (refused) return { ok: false, error: refused };
    if (bytes.byteLength > MAX_IMPORT_BYTES) {
      return failure('TOO_LARGE', `the file is ${bytes.byteLength} bytes, over the ${MAX_IMPORT_BYTES} byte limit`);
    }
    return this.exclusive(() =>
      attempt(async () => {
        const sha256 = sha256HexBytes(bytes);
        const stored = await this.opts.projects.putBlob(sha256, bytes);
        this.pending.add(sha256);
        return { sha256, bytes: bytes.byteLength, stored };
      }),
    );
  }

  async readFile(sha256: string): Promise<Outcome<Uint8Array>> {
    return attempt(async () => {
      const bytes = await this.opts.projects.getBlob(sha256);
      if (!bytes) throw new PersistenceError('NOT_FOUND', `the file ${sha256.slice(0, 12)} is not in this browser's file store`);
      return bytes;
    });
  }

  /** Removes the pending mark of every file that a saved or autosaved text refers to. */
  private releasePending(text: string): void {
    for (const h of [...this.pending]) if (text.includes(h)) this.pending.delete(h);
  }

  /**
   * Removes every imported file that no stored text refers to: project records, autosaves, snapshots, recovery copies
   * and damaged copies. A file is kept while any of them holds its hash, and while this session has not yet saved it.
   * A removal only ever leaves an unreferenced file behind; it never removes a referenced one.
   */
  private async sweepBlobs(): Promise<void> {
    const blobs = await this.opts.projects.listBlobs();
    if (blobs.length === 0) return;
    const texts: string[] = [];
    for (const p of await this.opts.projects.listProjects()) {
      const rec = await this.opts.projects.loadProject(p.id);
      if (rec) texts.push(rec.text);
      const auto = await this.opts.projects.getAutosave(p.id);
      if (auto) texts.push(auto.text);
      for (const s of await this.opts.projects.listSnapshots(p.id)) {
        const snap = await this.opts.projects.getSnapshot(p.id, s.seq);
        if (snap) texts.push(snap.text);
      }
    }
    for (const id of await this.opts.recovery.versionProjectIds()) {
      for (const v of await this.opts.recovery.versions(id)) texts.push(v.text);
    }
    for (const d of await this.opts.recovery.damaged()) texts.push(d.text);
    for (const b of blobs) {
      if (this.pending.has(b.sha256)) continue;
      if (texts.some((t) => t.includes(b.sha256))) continue;
      await this.opts.projects.deleteBlob(b.sha256);
    }
  }

  /** The sweep after a write has already succeeded. A failed sweep leaves an unreferenced file, which is harmless. */
  private async sweepBlobsQuietly(): Promise<void> {
    try {
      await this.sweepBlobs();
    } catch {
      // Left for the next sweep.
    }
  }

  async importFile(text: string, options: { readonly name?: string } = {}): Promise<Outcome<ProjectSummaryInfo>> {
    const parsed = readProjectText(text, this.maxBytes);
    if (!parsed.ok) return parsed;
    const name = checkName(options.name ?? parsed.value.document.name ?? 'Imported project');
    if (!name.ok) return name;
    return this.exclusive(async () => {
      // The imported files go to the file store first; each was checked against its hash when the file was read.
      for (const blob of parsed.value.blobs) {
        await this.opts.projects.putBlob(blob.sha256, blob.bytes);
        this.pending.add(blob.sha256);
      }
      const id = this.opts.newId();
      const savedAt = this.opts.now();
      // The file's IR text is kept as it is, so the open-time check sees what the file carried.
      const text = serializeProject({ ...parsed.value.document, id, name: name.value }, savedAt, parsed.value.geometryIr);
      const written = await this.writeNewProject(id, name.value, text, savedAt);
      if (written.ok) this.releasePending(text);
      return written;
    });
  }

  async autosave(token: WriteToken, revision: number, text: string): Promise<Outcome<{ readonly reclaimed: number; readonly duplicate: boolean }>> {
    const refused = writeRefusal(token);
    if (refused) return { ok: false, error: refused };
    const id = token.projectId;
    const parsed = readProjectText(text, this.maxBytes);
    if (!parsed.ok) return parsed;
    return this.exclusive(() =>
      attempt(async () => {
        // Other sessions' pending slots are settled first: moved if they can be, and only then cleared.
        await this.settleJournal(id, [], token.sessionId);
        if (!(await this.opts.projects.loadProject(id))) throw new PersistenceError('NOT_FOUND', `no project with id ${id}`);
        const record: VersionRecord = {
          projectId: id,
          sessionId: token.sessionId,
          revision,
          checksum: parsed.value.checksum,
          savedAt: parsed.value.savedAt ?? this.opts.now(),
          text,
        };
        // Out of room, the retry prunes in the same transaction as the add, so a failure rolls back.
        const stored = await this.storeVersion(record, token.sessionId);
        if (!stored.ok) throw stored.error;
        const { result } = stored.value;
        const reclaimed = stored.value.reclaimed && result.stored ? result.pruned : 0;
        if (!result.stored && result.reason === 'stale') {
          throw new PersistenceError('STALE_REVISION', `autosave revision ${revision} is not above this session's stored revision`);
        }
        // The content is stored (or already was): this session's older slot is superseded.
        const own = this.opts.journal?.read(id, token.sessionId);
        if (own?.kind === 'entry' && own.entry.revision <= revision) this.opts.journal?.clear(id, token.sessionId);
        this.releasePending(text);
        return { reclaimed, duplicate: !result.stored };
      }),
    );
  }

  writeJournal(token: WriteToken, revision: number, text: string): JournalWrite {
    if (writeRefusal(token) !== null) return 'refused';
    const journal = this.opts.journal;
    if (!journal) return 'unsupported';
    const parsed = readProjectText(text, this.maxBytes);
    if (!parsed.ok) return 'refused';
    const entry: JournalEntry = {
      projectId: token.projectId,
      sessionId: token.sessionId,
      revision,
      checksum: parsed.value.checksum,
      savedAt: parsed.value.savedAt ?? this.opts.now(),
      text,
    };
    return journal.write(entry);
  }

  async discardCopy(token: WriteToken, copyId: string): Promise<Outcome<void>> {
    const refused = writeRefusal(token);
    if (refused) return { ok: false, error: refused };
    const id = token.projectId;
    return this.exclusive(() =>
      attempt(async () => {
        const version = /^v(\d+)$/.exec(copyId);
        if (version) {
          if (!(await this.opts.recovery.deleteVersion(id, Number(version[1])))) throw new PersistenceError('NOT_FOUND', `no unsaved copy ${copyId}`);
          await this.sweepBlobsQuietly();
          return;
        }
        const journalCopy = /^j:(.+)$/.exec(copyId);
        const slot = journalCopy && this.opts.journal ? this.opts.journal.read(id, journalCopy[1] ?? '') : null;
        if (!journalCopy || !slot || slot.kind !== 'entry') throw new PersistenceError('NOT_FOUND', `no unsaved copy ${copyId}`);
        this.opts.journal?.clear(id, journalCopy[1] ?? '');
      }),
    );
  }

  async discardUnsaved(token: WriteToken): Promise<Outcome<void>> {
    const refused = writeRefusal(token);
    if (refused) return { ok: false, error: refused };
    const id = token.projectId;
    return this.exclusive(() =>
      attempt(async () => {
        await this.opts.recovery.deleteSessionVersions(id, token.sessionId);
        this.opts.journal?.clear(id, token.sessionId);
        await this.sweepBlobsQuietly();
      }),
    );
  }

  async damagedCopies(projectId?: string): Promise<Outcome<DamagedRecord[]>> {
    return attempt(() => this.opts.recovery.damaged(projectId));
  }

  async close(): Promise<void> {
    await this.queue.catch(() => undefined);
    await this.opts.recovery.close();
    const closable = this.opts.projects as { close?: () => Promise<void> };
    if (typeof closable.close === 'function') await closable.close();
  }

  // ---------- internals ----------

  /** Like keepDamaged, but reports failure instead of throwing. Used on open, where the writer must still open. */
  private async tryKeepDamaged(args: Parameters<StoreProjectRepository['keepDamaged']>[0]): Promise<boolean> {
    try {
      await this.keepDamaged(args);
      return true;
    } catch {
      return false;
    }
  }

  private async writeNewProject(id: string, name: string, text: string, savedAt: string): Promise<Outcome<ProjectSummaryInfo>> {
    const size = utf8ByteLength(text);
    if (size > this.maxBytes) return failure('TOO_LARGE', `the project is ${size} bytes, over the ${this.maxBytes} byte limit`);
    return attempt(async () => {
      await this.opts.projects.saveProject({ id, name, updatedAt: savedAt, text });
      // The creation content is kept as a file copy, so its later replacement by a save needs no new room.
      // Best effort: if the copy cannot be stored now, the first save that replaces it is refused instead.
      const parsed = readProjectText(text, this.maxBytes);
      if (parsed.ok) {
        await this.storeVersion({ projectId: id, sessionId: '', revision: 0, checksum: parsed.value.checksum, savedAt, text, origin: 'file' }, '').catch(() => undefined);
      }
      return summaryOf(id, name, savedAt, text);
    });
  }

  /** Keeps an unreadable record before it is replaced or left behind. A failure here is an error, never silently skipped. */
  private async keepDamaged(args: {
    projectId: string;
    origin: 'project' | 'version' | 'journal';
    revision: number | null;
    savedAt: string;
    text: string;
    error: PersistenceError;
  }): Promise<void> {
    await this.opts.recovery.addDamaged({
      projectId: args.projectId,
      origin: args.origin,
      revision: args.revision,
      savedAt: args.savedAt,
      text: args.text,
      digest: sha256Hex(args.text),
      code: args.error.code,
      message: args.error.message,
      capturedAt: this.opts.now(),
    });
  }
}

function candidate(source: 'version' | 'journal', id: string, v: { sessionId: string; revision: number; savedAt: string; text: string }, project: ValidProject): RecoveryCandidate {
  const where = source === 'version' ? `autosave revision ${v.revision}` : `journal revision ${v.revision}`;
  return {
    id,
    source,
    sessionId: v.sessionId,
    revision: v.revision,
    savedAt: v.savedAt,
    checksum: project.checksum,
    text: v.text,
    project,
    reason: `${where} from session ${v.sessionId}, saved ${v.savedAt}, differs from the saved file`,
  };
}

function summaryOf(id: string, name: string, modifiedAt: string, text: string): ProjectSummaryInfo {
  return { id, name, modifiedAt, sizeBytes: utf8ByteLength(text) };
}

/** A new, empty model. Its text is checked by the same rules as any other project. */
export function emptyDocument(id: string, name: string): ModelDocument {
  return {
    format: DOCUMENT_FORMAT,
    schemaVersion: SCHEMA_VERSION,
    id,
    name,
    displayLengthUnit: 'mm',
    parameters: [],
    features: [],
    rollbackFeatureId: null,
    bodies: [],
    configurations: [],
    activeConfigurationId: 'default',
    components: [],
  };
}

/** A random id. randomUUID needs a secure context, so a getRandomValues fallback covers plain http. */
export function newProjectId(): string {
  const c = globalThis.crypto;
  if (typeof c.randomUUID === 'function') return c.randomUUID();
  const bytes = c.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Opens the repository over IndexedDB: projects in the document package's database, recovery in
 * "<dbName>-recovery", and the journal in localStorage when the browser has it.
 * Failures come back as typed results, including UNAVAILABLE in private mode.
 */
export async function createIndexedDbRepository(
  options: {
    dbName?: string;
    now?: () => string;
    newId?: () => string;
    journal?: JournalStore | null;
    openTimeoutMs?: number;
    /** Test seam: wraps the recovery store, for example to inject storage faults. Not used by the app. */
    wrapRecovery?: (store: RecoveryStore) => RecoveryStore;
    /** Told when another session's unsaved copies were removed at the limit or by quota reclaim. */
    onNotice?: RepositoryOptions['onNotice'];
  } = {},
): Promise<Outcome<ProjectRepository>> {
  const dbName = options.dbName ?? 'sketch-studio';
  if (typeof indexedDB === 'undefined') return failure('UNAVAILABLE', 'IndexedDB is not available in this context');
  return attempt(async () => {
    const projects = new IndexedDbProjectStore(dbName);
    let recovery: RecoveryStore;
    try {
      // Probing at once attaches a handler to the store's open promise, so a refused open is never unhandled.
      await withDeadline(projects.listProjects(), options.openTimeoutMs ?? OPEN_TIMEOUT_MS, 'opening the project database');
      recovery = await openRecoveryDatabase(dbName);
    } catch (err) {
      await projects.close().catch(() => undefined);
      throw toPersistenceError(err);
    }
    return new StoreProjectRepository({
      projects,
      recovery: options.wrapRecovery ? options.wrapRecovery(recovery) : recovery,
      journal: options.journal === undefined ? localStorageJournal() : options.journal,
      now: options.now ?? (() => new Date().toISOString()),
      newId: options.newId ?? newProjectId,
      openTimeoutMs: options.openTimeoutMs,
      onNotice: options.onNotice,
    });
  });
}

