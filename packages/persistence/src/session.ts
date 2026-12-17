// A project session: the writer lock, the write token, the opened project, and (for the writer) the
// autosave controller. A second tab on the same project opens read-only, with the reason, and has no
// token, so it cannot write. The lock and the token are released on close, or by the browser if the
// tab crashes.
import { STORAGE_PREFIX } from '@cad/config';
import type { Clock } from './clock';
import { AutosaveController, type AutosaveNotice, type AutosaveOptions, type DocumentSource } from './autosave';
import type { ProjectRepository, OpenedProject, SaveOptions, SaveResult } from './repository';
import { failure, ok, PersistenceError, type Outcome } from './result';
import type { JournalWrite } from './journal';
import type { WriterLease, WriterLocks } from './locks';
import { issueWriteToken, newSessionId, type WriteToken } from './token';
import { readProjectText } from './validate';

export type ReadOnlyReason = 'held-by-another-tab' | 'coordination-unavailable';

export type SessionMode = { readonly kind: 'writer' } | { readonly kind: 'readOnly'; readonly reason: ReadOnlyReason; readonly message: string };

export interface OpenSessionOptions {
  readonly repository: ProjectRepository;
  readonly projectId: string;
  /** Null when the browser has no Web Locks API. The session then opens read-only. */
  readonly locks: WriterLocks | null;
  readonly clock: Clock;
}

export function writerLockKey(projectId: string): string {
  return `${STORAGE_PREFIX}.project.${projectId}`;
}

/** Options a caller may set for autosave. Source, sink, clock, base and the saved state are the session's. */
export type AttachOptions = Partial<Pick<AutosaveOptions, 'debounceMs' | 'maxDelayMs' | 'retry'>> & {
  /** Told what the UI should say, e.g. that quota reclaim removed older versions. */
  readonly onNotice?: (notice: AutosaveNotice) => void;
  /**
   * The checksum of the saved state as the file opened: the document of a file that is not solved, or an older version, is
   * solved and migrated by the load, so its checksum is not the file's. Given, the document is saved when it matches this
   * value instead of the file's own checksum. The session still does the comparison; a caller cannot assert "saved".
   */
  readonly openedChecksum?: string;
};

/** The journal result, as a typed failure for close(). Only the non-protecting results are mapped. */
function journalFailure(result: JournalWrite, flushReason: string | null): Outcome<never> {
  const suffix = flushReason === null ? '' : ` (the last autosave failed: ${flushReason})`;
  switch (result) {
    case 'too-large':
      return failure('TOO_LARGE', `the unsaved edits are over the journal size limit and cannot be protected; export them or discard them${suffix}`);
    case 'unsupported':
      return failure('UNAVAILABLE', `this browser has no localStorage, so the unsaved edits cannot be protected; export them or discard them${suffix}`, false);
    case 'refused':
      return failure('CORRUPT', `the journal slot holds an entry that cannot be replaced; export the edits or discard them${suffix}`);
    default:
      return failure('QUOTA_EXCEEDED', `storage is full, so the unsaved edits cannot be protected; free space, export, or discard${suffix}`, true);
  }
}

export class ProjectSession {
  private controller: AutosaveController | null = null;
  private closed = false;

  private constructor(
    private readonly repository: ProjectRepository,
    private readonly clock: Clock,
    readonly projectId: string,
    readonly mode: SessionMode,
    readonly opened: OpenedProject,
    private lease: WriterLease | null,
    private readonly token: WriteToken | null,
    private source: DocumentSource | null = null,
  ) {}

  /** Opens the project and takes the writer lock if no other tab holds it. The project is readable either way. */
  static async open(options: OpenSessionOptions): Promise<Outcome<ProjectSession>> {
    const lock = await acquireWriter(options.locks, options.projectId);
    // A new session id for every writer: versions and journal slots are kept apart by it.
    const token = lock.lease ? issueWriteToken(options.projectId, newSessionId()) : null;
    const opened = await options.repository.open(options.projectId, token ?? undefined);
    if (!opened.ok) {
      lock.lease?.release();
      token?.revoke();
      return opened;
    }
    return ok(new ProjectSession(options.repository, options.clock, options.projectId, lock.mode, opened.value, lock.lease, token));
  }

  get writable(): boolean {
    return this.mode.kind === 'writer';
  }

  /** The writer session's id, or null for a read-only session. */
  get sessionId(): string | null {
    return this.token?.sessionId ?? null;
  }

  /** The write token, or null for a read-only session. Revoked when the session closes. */
  get writeToken(): WriteToken | null {
    return this.token;
  }

  get autosave(): AutosaveController | null {
    return this.controller;
  }

  /**
   * Connects a document to this session. The writer starts autosaving. Whether the document is already
   * saved is decided here, by comparing its checksum with the saved file. A caller cannot assert it.
   */
  async attach(source: DocumentSource, { openedChecksum, ...options }: AttachOptions = {}): Promise<Outcome<AutosaveController>> {
    if (this.closed) return failure('UNKNOWN', 'the session is closed');
    if (this.mode.kind !== 'writer' || this.token === null) return readOnlyFailure(this.mode);
    if (this.controller) return failure('UNKNOWN', 'a document is already attached to this session');
    this.source = source;
    const token = this.token;
    const repository = this.repository;
    // Revisions order work only within this session, so a session starts from its own counter.
    const revisionBase = 0;
    this.controller = new AutosaveController({
      ...options,
      source,
      clock: this.clock,
      revisionBase,
      startSaved: this.matchesSavedFile(source, openedChecksum),
      sink: { write: (revision, text) => repository.autosave(token, revision, text) },
      onNotice: options.onNotice,
      journal: (revision, text) => repository.writeJournal(token, revision, text),
    });
    this.controller.start();
    return ok(this.controller);
  }

  /** True only when the document serialises to exactly the saved state's checksum: the opened one, or the file's own. */
  private matchesSavedFile(source: DocumentSource, openedChecksum?: string): boolean {
    const saved = this.opened.saved;
    if (saved.status !== 'ok') return false;
    const probe = readProjectText(source.serialize(new Date(this.clock.now()).toISOString()));
    return probe.ok && probe.value.checksum === (openedChecksum ?? saved.project.checksum);
  }

  /**
   * Explicit save of the attached document. Serialised with autosave. Refused for a read-only session.
   * Refused with HISTORY_UNAVAILABLE when the previous version cannot be kept, unless `replaceWithoutHistory` is set.
   */
  async save(options: SaveOptions = {}): Promise<Outcome<SaveResult>> {
    if (this.closed) return failure('UNKNOWN', 'the session is closed');
    if (this.mode.kind !== 'writer' || this.token === null) return readOnlyFailure(this.mode);
    if (!this.controller) return failure('UNKNOWN', 'attach a document before saving');
    const token = this.token;
    let summary: SaveResult | null = null;
    const result = await this.controller.saveExplicitly(async (revision, text) => {
      const saved = await this.repository.save(token, text, revision, options);
      if (saved.ok) summary = saved.value;
      return saved.ok ? ok(undefined) : saved;
    });
    if (!result.ok) return result;
    if (summary === null) return failure('UNKNOWN', 'the save finished without a summary');
    return ok(summary);
  }

  /** The current document as a project envelope, for the user to export when storage is not working. Null before attach. */
  unsavedText(): string | null {
    if (this.source === null) return null;
    return this.source.serialize(new Date(this.clock.now()).toISOString());
  }

  /**
   * Closes the session. The autosave is flushed to IndexedDB. If that fails, the edits are written to the
   * journal before anything is released. If neither works, the result is returned as a typed failure and
   * the session stays OPEN with its lock and token, so the user can retry, export with unsavedText(), or
   * discardUnsaved(). Calling it again after success does nothing.
   */
  async close(): Promise<Outcome<void>> {
    if (this.closed) return ok(undefined);
    if (this.controller) {
      const state = await this.controller.flush();
      if (state.status !== 'saved') {
        const journal = this.controller.journalNow();
        if (journal !== 'written' && journal !== 'kept' && journal !== 'nothing') {
          return journalFailure(journal, state.status === 'failed' ? state.reason.message : null);
        }
      }
      await this.controller.dispose();
    }
    this.closed = true;
    this.token?.revoke();
    this.lease?.release();
    this.lease = null;
    return ok(undefined);
  }

  /**
   * Gives up the unsaved edits, on the user's explicit request. Clears the journal slot for this project,
   * stops autosave, releases the lock and revokes the token. The edits are lost; the saved file is unchanged.
   */
  async discardUnsaved(): Promise<Outcome<void>> {
    if (this.closed) return ok(undefined);
    if (this.mode.kind !== 'writer' || this.token === null) return readOnlyFailure(this.mode);
    this.controller?.discard();
    const cleared = await this.repository.discardUnsaved(this.token);
    this.closed = true;
    this.token.revoke();
    this.lease?.release();
    this.lease = null;
    return cleared;
  }
}

async function acquireWriter(locks: WriterLocks | null, projectId: string): Promise<{ mode: SessionMode; lease: WriterLease | null }> {
  if (locks === null) {
    return {
      mode: { kind: 'readOnly', reason: 'coordination-unavailable', message: 'this browser cannot coordinate tabs, so the project opens read-only' },
      lease: null,
    };
  }
  try {
    const lease = await locks.acquire(writerLockKey(projectId));
    if (lease) return { mode: { kind: 'writer' }, lease };
    return {
      mode: { kind: 'readOnly', reason: 'held-by-another-tab', message: 'this project is open in another tab, so this tab is read-only' },
      lease: null,
    };
  } catch (err) {
    const message = err instanceof PersistenceError ? err.message : String(err);
    return { mode: { kind: 'readOnly', reason: 'coordination-unavailable', message }, lease: null };
  }
}

function readOnlyFailure(mode: SessionMode): Outcome<never> {
  const message = mode.kind === 'readOnly' ? mode.message : 'this session is not the writer';
  return failure('READ_ONLY', message);
}
