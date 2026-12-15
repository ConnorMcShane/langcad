// The project repository. The interface is what the UI and tests use. StoreProjectRepository builds
// it from the document package's ProjectStore (projects, via IndexedDbProjectStore), a RecoveryStore
// (autosaved versions and damaged copies), and an optional journal (localStorage).
//
// Rules:
//   - Writes to a project need a WriteToken, which only a writer ProjectSession is issued. Without a
//     live token for that project the write is refused with READ_ONLY.
//   - Only text that passes readProjectText is written. A bad write is refused, and the last good
//     record stays.
//   - A save or autosave older than the highest revision already stored is refused (STALE_REVISION).
//   - A save writes the text, revision and checksum in ONE project record write.
//   - Before a write replaces a record that cannot be read, that record is kept as a damaged copy.
//     A record from a newer build is never replaced.
//   - Deleting a project removes its recovery data first, so a failure in between leaves it whole.
//     ready() removes recovery data whose project no longer exists.
//   - Import and duplicate always create a new project id, and the document inside gets that id.
//   - Writes run one at a time through a queue inside this process. Cross-tab writes are prevented
//     by the writer lock in session.ts.

import { serializeProject, type ModelDocument, DOCUMENT_FORMAT, SCHEMA_VERSION, sha256Hex, type ProjectStore, type ProjectSummary } from '@cad/document';
import { IndexedDbProjectStore } from '@cad/document/indexeddb';
import { utf8ByteLength } from './bytes';
import { localStorageJournal, type JournalEntry, type JournalStore, type JournalWrite } from './journal';
import { checkName, safeFileStem } from './names';
import { MAX_PROJECT_BYTES, OPEN_TIMEOUT_MS, PROJECT_FILE_EXTENSION, VERSIONS_PER_PROJECT } from './limits';
import { openRecoveryDatabase } from './recovery-idb';
import type { AddResult, DamagedRecord, RecoveryStore } from './recovery-store';
import { attempt, failure, ok, PersistenceError, toPersistenceError, withDeadline, type Outcome, type StorageErrorCode } from './result';
import { writeRefusal, type WriteToken } from './token';
import { readProjectText, type ValidProject } from './validate';

export interface ProjectSummaryInfo {
  readonly id: string;
  readonly name: string;
  /** savedAt of the last explicit save, as an ISO timestamp. */
  readonly modifiedAt: string;
  /** UTF-8 size of the stored envelope. */
  readonly sizeBytes: number;
}

export type SavedState =
  | { readonly status: 'ok'; readonly text: string; readonly project: ValidProject }
  | { readonly status: 'unreadable'; readonly error: PersistenceError };

export interface RecoveryCandidate {
  readonly revision: number;
  readonly savedAt: string;
  readonly text: string;
  readonly project: ValidProject;
  /** Why this version is offered. */
  readonly reason: string;
}

/** State of the journal slot found when the writer opened the project. */
export type JournalReport =
  | { readonly state: 'none' }
  | { readonly state: 'recovered' }
  /** The journal holds edits that could not be moved into recovery. They are offered, and kept until a move succeeds. */
  | { readonly state: 'pending'; readonly code: StorageErrorCode; readonly message: string };

export interface OpenedProject {
  readonly id: string;
  readonly name: string;
  readonly modifiedAt: string;
  readonly saved: SavedState;
  /** The newest readable autosave that differs from the saved file and is newer than it, if any. */
  readonly recovery: RecoveryCandidate | null;
  /** Autosaved versions that could not be read, newest first. Each is kept as a damaged copy. */
  readonly unreadableVersions: readonly { readonly revision: number; readonly savedAt: string; readonly error: PersistenceError }[];
  /** Plain-language account of what was found and what was done. Shown to the user as it is. */
  readonly notes: readonly string[];
  /** What happened to the journal slot on this open. */
  readonly journal: JournalReport;
}

export interface ExportedFile {
  readonly filename: string;
  readonly text: string;
}

export interface ProjectRepository {
  ready(): Promise<Outcome<void>>;
  create(name: string, document?: ModelDocument): Promise<Outcome<ProjectSummaryInfo>>;
  list(): Promise<Outcome<ProjectSummaryInfo[]>>;
  /** Reads a project. With the writer's token, a journal newer than the stored data is recovered first. */
  open(id: string, token?: WriteToken): Promise<Outcome<OpenedProject>>;
  /** Explicit save. `revision` is the effective revision the text corresponds to. Refused when older than stored. */
  save(token: WriteToken, text: string, revision: number): Promise<Outcome<ProjectSummaryInfo>>;
  rename(token: WriteToken, name: string): Promise<Outcome<ProjectSummaryInfo>>;
  duplicate(id: string, name?: string): Promise<Outcome<ProjectSummaryInfo>>;
  delete(token: WriteToken): Promise<Outcome<void>>;
  exportFile(id: string): Promise<Outcome<ExportedFile>>;
  importFile(text: string, options?: { readonly name?: string }): Promise<Outcome<ProjectSummaryInfo>>;
  /** Stores an autosaved version. Refused, and nothing lost, if the text is unreadable or the revision is stale. */
  autosave(token: WriteToken, revision: number, text: string): Promise<Outcome<{ readonly reclaimed: number }>>;
  /** Discards the journal slot on the user's explicit request. Edits held only there are lost. */
  discardJournal(token: WriteToken): Promise<Outcome<void>>;
  /** Synchronous journal write for a page that is leaving. Never throws. */
  writeJournal(token: WriteToken, revision: number, text: string): JournalWrite;
  /** Highest effective revision known for a project: from its autosaves or its last explicit save. */
  highestRevision(id: string): Promise<Outcome<number>>;
  damagedCopies(projectId?: string): Promise<Outcome<DamagedRecord[]>>;
  close(): Promise<void>;
}

export interface RepositoryOptions {
  readonly projects: ProjectStore;
  readonly recovery: RecoveryStore;
  /** Null when the browser has no localStorage: the journal is then unavailable, and reported as such. */
  readonly journal?: JournalStore | null;
  /** ISO timestamp for savedAt and updatedAt. */
  readonly now: () => string;
  /** Returns a new opaque id for a project. */
  readonly newId: () => string;
  readonly maxBytes?: number;
  readonly keepVersions?: number;
  readonly openTimeoutMs?: number;
}

function describeError(error: PersistenceError): string {
  return `${error.code}: ${error.message}`;
}

export class StoreProjectRepository implements ProjectRepository {
  private queue: Promise<unknown> = Promise.resolve();
  /** Projects whose journal entry could not be moved into recovery. Such an entry is never cleared or overwritten. */
  private readonly pending = new Set<string>();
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
      // Version ids first, then project ids. A project in the first list must have existed before its
      // versions were written, so it is in the second list unless it was deleted. Nothing live is removed.
      const recoveryIds = await this.opts.recovery.versionProjectIds();
      const projects = await withDeadline(this.opts.projects.listProjects(), this.openTimeoutMs, 'opening the project database');
      const live = new Set(projects.map((p) => p.id));
      for (const id of recoveryIds) if (!live.has(id)) await this.opts.recovery.deleteVersions(id);
      await this.cleanJournal(live);
    });
  }

  async create(name: string, document?: ModelDocument): Promise<Outcome<ProjectSummaryInfo>> {
    const checked = checkName(name);
    if (!checked.ok) return checked;
    return this.exclusive(async () => {
      const id = this.opts.newId();
      const savedAt = this.opts.now();
      const doc: ModelDocument = document ? { ...document, id, name: checked.value } : emptyDocument(id, checked.value);
      const text = serializeProject(doc, savedAt);
      return this.writeNewProject(id, checked.value, text, savedAt);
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
    return attempt(async () => this.openInternal(id, token));
  }

  private async openInternal(id: string, token?: WriteToken): Promise<OpenedProject> {
    const notes: string[] = [];
    let journal: JournalReport = { state: 'none' };
    let pendingOffer: RecoveryCandidate | null = null;
    // A writer first settles its journal, so the journal's edits are in the recovery versions below.
    if (token !== undefined && writeRefusal(token, id) === null) {
      const settled = await this.recoverJournal(id, notes);
      journal = settled.report;
      pendingOffer = settled.candidate;
    }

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

    const versions = await this.opts.recovery.versionsNewestFirst(id);
    const unreadableVersions: { revision: number; savedAt: string; error: PersistenceError }[] = [];
    let recovery: RecoveryCandidate | null = null;
    const savedRevision = rec.savedRevision ?? null;

    for (const version of versions) {
      const parsed = readProjectText(version.text, this.maxBytes);
      if (!parsed.ok) {
        unreadableVersions.push({ revision: version.revision, savedAt: version.savedAt, error: parsed.error });
        const kept = await this.tryKeepDamaged({ projectId: id, origin: 'version', revision: version.revision, savedAt: version.savedAt, text: version.text, error: parsed.error });
        notes.push(`Autosave revision ${version.revision} (${version.savedAt}) could not be read (${describeError(parsed.error)}). ${kept ? 'It was kept as a damaged copy.' : 'A copy could not be kept.'}`);
        continue;
      }
      if (saved.ok && parsed.value.checksum === saved.value.checksum) {
        if (unreadableVersions.length > 0) notes.push('The saved file is intact and matches the newest readable autosave, so nothing needs recovering.');
        break;
      }
      if (saved.ok && savedRevision !== null && version.revision <= savedRevision) {
        if (unreadableVersions.length > 0) notes.push('The remaining autosaves are older than the last explicit save, so nothing needs recovering.');
        break;
      }
      const reason = saved.ok
        ? `autosave revision ${version.revision} is newer than the last save and differs from it`
        : `the saved project could not be read, and autosave revision ${version.revision} is the newest readable copy`;
      recovery = { revision: version.revision, savedAt: version.savedAt, text: version.text, project: parsed.value, reason };
      notes.push(
        unreadableVersions.length > 0
          ? `Offering the previous autosave, revision ${version.revision} from ${version.savedAt}, because ${reason}.`
          : `Recovery available: ${reason}.`,
      );
      break;
    }
    if (!saved.ok && recovery === null && unreadableVersions.length === 0) notes.push('No autosave exists for this project.');
    if (!saved.ok && recovery === null && unreadableVersions.length > 0) notes.push('No readable autosave exists for this project.');
    // A pending journal entry is newer than everything stored, so it is the offer.
    if (pendingOffer !== null) recovery = pendingOffer;

    return { id, name: rec.name, modifiedAt: rec.updatedAt, saved: savedState, recovery, unreadableVersions, notes, journal };
  }

  /**
   * Settles the journal slot for a project. An entry no newer than the stored data is cleared. An
   * unreadable or checksum-mismatched entry is kept as a damaged copy and cleared. A newer entry is
   * moved into recovery; if that fails (storage full), the slot is KEPT, its content is offered as the
   * recovery candidate, and the project is marked pending. Pending entries are never cleared or overwritten.
   * Storage errors are reported, never thrown: the writer can always open.
   */
  private async recoverJournal(id: string, notes: string[]): Promise<{ report: JournalReport; candidate: RecoveryCandidate | null }> {
    const none: { report: JournalReport; candidate: RecoveryCandidate | null } = { report: { state: 'none' }, candidate: null };
    const journal = this.opts.journal;
    if (!journal) return none;
    const slot = journal.read(id);
    if (slot.kind === 'none') {
      this.pending.delete(id);
      return none;
    }
    if (slot.kind === 'unreadable') {
      const kept = await this.tryKeepDamaged({ projectId: id, origin: 'journal', revision: null, savedAt: '', text: slot.raw, error: new PersistenceError('MALFORMED', 'the journal slot is not readable') });
      if (!kept) {
        this.pending.add(id);
        notes.push('An unreadable journal entry could not be kept as a damaged copy, so it was left in place.');
        return { report: { state: 'pending', code: 'UNKNOWN', message: 'unreadable journal entry' }, candidate: null };
      }
      journal.clear(id);
      this.pending.delete(id);
      notes.push('An unreadable journal entry was kept as a damaged copy.');
      return none;
    }
    const { entry } = slot;
    const parsed = readProjectText(entry.text, this.maxBytes);
    if (!parsed.ok || parsed.value.checksum !== entry.checksum) {
      const error = parsed.ok ? new PersistenceError('CHECKSUM_MISMATCH', 'the journal checksum does not match its document') : parsed.error;
      const kept = await this.tryKeepDamaged({ projectId: id, origin: 'journal', revision: entry.revision, savedAt: entry.savedAt, text: entry.text, error });
      if (!kept) {
        // The copy could not be stored, so the slot is not cleared. The writer still opens.
        this.pending.add(id);
        notes.push(`Journal revision ${entry.revision} could not be read, and a copy could not be kept (${describeError(error)}). It was left in place.`);
        return { report: { state: 'pending', code: error.code, message: error.message }, candidate: null };
      }
      journal.clear(id);
      this.pending.delete(id);
      notes.push(`Journal revision ${entry.revision} could not be read (${describeError(error)}). It was kept as a damaged copy.`);
      return none;
    }
    if (entry.revision <= (await this.highestStored(id))) {
      journal.clear(id);
      this.pending.delete(id);
      return none;
    }
    const moved = await this.moveJournalEntry(id, entry);
    if (moved.ok) {
      journal.clear(id);
      this.pending.delete(id);
      notes.push(`Recovered unsaved edits from the journal (revision ${entry.revision}).`);
      return { report: { state: 'recovered' }, candidate: null };
    }
    this.pending.add(id);
    notes.push(`Unsaved edits from the journal (revision ${entry.revision}) are kept, not recovered yet (${describeError(moved.error)}). They are offered now and retried later.`);
    return {
      report: { state: 'pending', code: moved.error.code, message: moved.error.message },
      candidate: {
        revision: entry.revision,
        savedAt: entry.savedAt,
        text: entry.text,
        project: parsed.value,
        reason: 'the journal holds unsaved edits that could not be stored in recovery yet',
      },
    };
  }

  /** Stores a journal entry as a recovery version. On quota, retries with reclaim, which prunes in the same step. */
  private async moveJournalEntry(id: string, entry: JournalEntry): Promise<Outcome<void>> {
    const record = { projectId: id, revision: entry.revision, savedAt: entry.savedAt, text: entry.text };
    try {
      await this.opts.recovery.addVersion(record, this.keep, false);
      return ok(undefined);
    } catch (err) {
      const first = toPersistenceError(err);
      if (first.code !== 'QUOTA_EXCEEDED') return failure(first.code, first.message, first.retryable);
    }
    try {
      await this.opts.recovery.addVersion(record, this.keep, true);
      return ok(undefined);
    } catch (err) {
      const second = toPersistenceError(err);
      return failure(second.code, second.message, second.retryable);
    }
  }

  /**
   * Ready-time cleanup. A slot for a project that no longer exists is kept as a damaged copy, then cleared
   * (nothing is dropped silently). A slot no newer than the stored data is cleared. A pending slot and a
   * slot holding newer work are left alone.
   */
  private async cleanJournal(live: Set<string>): Promise<void> {
    const journal = this.opts.journal;
    if (!journal) return;
    for (const id of journal.ids()) {
      const slot = journal.read(id);
      if (slot.kind === 'none') continue;
      if (!live.has(id)) {
        try {
          const text = slot.kind === 'entry' ? slot.entry.text : slot.raw;
          const revision = slot.kind === 'entry' ? slot.entry.revision : null;
          await this.keepDamaged({ projectId: id, origin: 'journal', revision, savedAt: '', text, error: new PersistenceError('NOT_FOUND', 'the journal entry is for a project that no longer exists') });
          journal.clear(id);
        } catch {
          // Keeping the copy failed, so the slot stays where it is.
        }
        continue;
      }
      if (slot.kind === 'entry' && !this.pending.has(id) && slot.entry.revision <= (await this.highestStored(id))) journal.clear(id);
    }
  }

  async save(token: WriteToken, text: string, revision: number): Promise<Outcome<ProjectSummaryInfo>> {
    const refused = writeRefusal(token);
    if (refused) return { ok: false, error: refused };
    const id = token.projectId;
    const parsed = readProjectText(text, this.maxBytes);
    if (!parsed.ok) return parsed;
    return this.exclusive(() =>
      attempt(async () => {
        const existing = await this.opts.projects.loadProject(id);
        if (!existing) throw new PersistenceError('NOT_FOUND', `no project with id ${id}`);
        const highest = await this.highestStored(id);
        if (revision < highest) {
          throw new PersistenceError('STALE_REVISION', `save revision ${revision} is older than the stored revision ${highest}`);
        }
        const current = readProjectText(existing.text, this.maxBytes);
        if (!current.ok) {
          if (current.error.code === 'NEWER_FORMAT') throw current.error;
          // Keep the unreadable record before it is replaced. If the copy cannot be kept, the save is refused.
          await this.keepDamaged({ projectId: id, origin: 'project', revision: null, savedAt: existing.updatedAt, text: existing.text, error: current.error });
        }
        const savedAt = parsed.value.savedAt ?? this.opts.now();
        // One write: the text, the saved revision and the checksum together.
        await this.opts.projects.saveProject({
          id,
          name: existing.name,
          updatedAt: savedAt,
          text,
          savedRevision: revision,
          savedChecksum: parsed.value.checksum,
        });
        this.clearJournalUpTo(id, revision);
        return summaryOf(id, existing.name, savedAt, text);
      }),
    );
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

  async delete(token: WriteToken): Promise<Outcome<void>> {
    const refused = writeRefusal(token);
    if (refused) return { ok: false, error: refused };
    const id = token.projectId;
    return this.exclusive(() =>
      attempt(async () => {
        // Recovery data goes first. If this fails, the project is still whole. Damaged copies stay.
        await this.opts.recovery.deleteVersions(id);
        await this.opts.projects.deleteProject(id);
        this.opts.journal?.clear(id);
      }),
    );
  }

  async exportFile(id: string): Promise<Outcome<ExportedFile>> {
    return attempt(async () => {
      const rec = await this.opts.projects.loadProject(id);
      if (!rec) throw new PersistenceError('NOT_FOUND', `no project with id ${id}`);
      const readable = readProjectText(rec.text, this.maxBytes);
      if (!readable.ok) throw readable.error;
      return { filename: `${safeFileStem(rec.name)}${PROJECT_FILE_EXTENSION}`, text: rec.text };
    });
  }

  async importFile(text: string, options: { readonly name?: string } = {}): Promise<Outcome<ProjectSummaryInfo>> {
    const parsed = readProjectText(text, this.maxBytes);
    if (!parsed.ok) return parsed;
    const name = checkName(options.name ?? parsed.value.document.name ?? 'Imported project');
    if (!name.ok) return name;
    return this.exclusive(async () => {
      const id = this.opts.newId();
      const savedAt = this.opts.now();
      const stored = serializeProject({ ...parsed.value.document, id, name: name.value }, savedAt);
      return this.writeNewProject(id, name.value, stored, savedAt);
    });
  }

  async autosave(token: WriteToken, revision: number, text: string): Promise<Outcome<{ readonly reclaimed: number }>> {
    const refused = writeRefusal(token);
    if (refused) return { ok: false, error: refused };
    const id = token.projectId;
    const parsed = readProjectText(text, this.maxBytes);
    if (!parsed.ok) return parsed;
    return this.exclusive(() =>
      attempt(async () => {
        // A journal entry that could not be moved earlier is retried before anything else.
        if (this.pending.has(id)) await this.recoverJournal(id, []);
        if (!(await this.opts.projects.loadProject(id))) throw new PersistenceError('NOT_FOUND', `no project with id ${id}`);
        if (revision <= (await this.highestStored(id))) throw new PersistenceError('STALE_REVISION', `autosave revision ${revision} is not above the stored revision`);
        const record = { projectId: id, revision, savedAt: parsed.value.savedAt ?? this.opts.now(), text };
        let result: AddResult;
        let reclaimed = 0;
        try {
          result = await this.opts.recovery.addVersion(record, this.keep, false);
        } catch (err) {
          if (toPersistenceError(err).code !== 'QUOTA_EXCEEDED') throw err;
          // Out of room. The retry deletes older versions in the same transaction as the add, so a
          // failure there rolls back and every readable version stays.
          result = await this.opts.recovery.addVersion(record, this.keep, true);
          reclaimed = result.pruned;
        }
        if (!result.stored) throw new PersistenceError('STALE_REVISION', `autosave revision ${revision} is not above the stored revision`);
        this.clearJournalUpTo(id, revision);
        return { reclaimed };
      }),
    );
  }

  /**
   * Synchronous journal write for a page that is leaving. Never throws. A pending entry (one that could not
   * be moved into recovery) is not overwritten: the result is 'storage-full' until it is moved.
   */
  writeJournal(token: WriteToken, revision: number, text: string): JournalWrite {
    if (writeRefusal(token) !== null) return 'refused';
    const journal = this.opts.journal;
    if (!journal) return 'unsupported';
    const id = token.projectId;
    if (this.pending.has(id) && journal.read(id).kind === 'entry') return 'storage-full';
    const parsed = readProjectText(text, this.maxBytes);
    if (!parsed.ok) return 'refused';
    const entry: JournalEntry = {
      projectId: id,
      revision,
      checksum: parsed.value.checksum,
      savedAt: parsed.value.savedAt ?? this.opts.now(),
      text,
    };
    return journal.write(entry);
  }

  async discardJournal(token: WriteToken): Promise<Outcome<void>> {
    const refused = writeRefusal(token);
    if (refused) return { ok: false, error: refused };
    this.pending.delete(token.projectId);
    this.opts.journal?.clear(token.projectId);
    return ok(undefined);
  }

  async highestRevision(id: string): Promise<Outcome<number>> {
    return attempt(() => this.highestStored(id));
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

  /** Highest revision stored in any form: an autosave version, or the last explicit save. */
  private async highestStored(id: string): Promise<number> {
    const top = await this.opts.recovery.highestVersionRevision(id);
    const rec = await this.opts.projects.loadProject(id);
    return Math.max(top ?? 0, rec?.savedRevision ?? 0);
  }

  /** Drops the journal slot when it holds nothing newer than `revision`, which is now stored. A pending slot is never dropped. */
  private clearJournalUpTo(id: string, revision: number): void {
    const journal = this.opts.journal;
    if (!journal || this.pending.has(id)) return;
    const slot = journal.read(id);
    if (slot.kind === 'entry' && slot.entry.revision <= revision) journal.clear(id);
  }

  private async writeNewProject(id: string, name: string, text: string, savedAt: string): Promise<Outcome<ProjectSummaryInfo>> {
    const size = utf8ByteLength(text);
    if (size > this.maxBytes) return failure('TOO_LARGE', `the project is ${size} bytes, over the ${this.maxBytes} byte limit`);
    return attempt(async () => {
      await this.opts.projects.saveProject({ id, name, updatedAt: savedAt, text });
      return summaryOf(id, name, savedAt, text);
    });
  }

  /** Like keepDamaged, but reports failure instead of throwing. Used on open, where the writer must still open. */
  private async tryKeepDamaged(args: Parameters<StoreProjectRepository['keepDamaged']>[0]): Promise<boolean> {
    try {
      await this.keepDamaged(args);
      return true;
    } catch {
      return false;
    }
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
  options: { dbName?: string; now?: () => string; newId?: () => string; journal?: JournalStore | null; openTimeoutMs?: number } = {},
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
      recovery,
      journal: options.journal === undefined ? localStorageJournal() : options.journal,
      now: options.now ?? (() => new Date().toISOString()),
      newId: options.newId ?? newProjectId,
      openTimeoutMs: options.openTimeoutMs,
    });
  });
}
