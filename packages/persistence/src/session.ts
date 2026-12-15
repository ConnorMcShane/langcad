// A project session: the writer lock, the write token, the opened project, and (for the writer) the
// autosave controller. A second tab on the same project opens read-only, with the reason, and has no
// token, so it cannot write. The lock and the token are released on close, or by the browser if the
// tab crashes.
import { STORAGE_PREFIX } from '@cad/config';
import type { Clock } from './clock';
import { AutosaveController, type AutosaveOptions, type DocumentSource } from './autosave';
import type { ProjectRepository, OpenedProject, ProjectSummaryInfo } from './repository';
import { failure, ok, PersistenceError, type Outcome } from './result';
import type { WriterLease, WriterLocks } from './locks';
import { issueWriteToken, type WriteToken } from './token';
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
export type AttachOptions = Partial<Pick<AutosaveOptions, 'debounceMs' | 'maxDelayMs' | 'retry'>>;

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
  ) {}

  /** Opens the project and takes the writer lock if no other tab holds it. The project is readable either way. */
  static async open(options: OpenSessionOptions): Promise<Outcome<ProjectSession>> {
    const lock = await acquireWriter(options.locks, options.projectId);
    const token = lock.lease ? issueWriteToken(options.projectId) : null;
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
  async attach(source: DocumentSource, options: AttachOptions = {}): Promise<Outcome<AutosaveController>> {
    if (this.closed) return failure('UNKNOWN', 'the session is closed');
    if (this.mode.kind !== 'writer' || this.token === null) return readOnlyFailure(this.mode);
    if (this.controller) return failure('UNKNOWN', 'a document is already attached to this session');
    const highest = await this.repository.highestRevision(this.projectId);
    if (!highest.ok) return highest;
    const token = this.token;
    const repository = this.repository;
    // The first stored revision after this attach is highest + 1, whatever the document's own counter says.
    const revisionBase = highest.value + 1 - source.revision;
    this.controller = new AutosaveController({
      ...options,
      source,
      clock: this.clock,
      revisionBase,
      startSaved: this.matchesSavedFile(source),
      sink: { write: (revision, text) => repository.autosave(token, revision, text) },
      journal: (revision, text) => repository.writeJournal(token, revision, text),
    });
    this.controller.start();
    return ok(this.controller);
  }

  /** True only when the document serialises to exactly the saved file's checksum. */
  private matchesSavedFile(source: DocumentSource): boolean {
    const saved = this.opened.saved;
    if (saved.status !== 'ok') return false;
    const probe = readProjectText(source.serialize(new Date(this.clock.now()).toISOString()));
    return probe.ok && probe.value.checksum === saved.project.checksum;
  }

  /** Explicit save of the attached document. Serialised with autosave. Refused for a read-only session. */
  async save(): Promise<Outcome<ProjectSummaryInfo>> {
    if (this.closed) return failure('UNKNOWN', 'the session is closed');
    if (this.mode.kind !== 'writer' || this.token === null) return readOnlyFailure(this.mode);
    if (!this.controller) return failure('UNKNOWN', 'attach a document before saving');
    const token = this.token;
    let summary: ProjectSummaryInfo | null = null;
    const result = await this.controller.saveExplicitly(async (revision, text) => {
      const saved = await this.repository.save(token, text, revision);
      if (saved.ok) summary = saved.value;
      return saved.ok ? ok(undefined) : saved;
    });
    if (!result.ok) return result;
    if (summary === null) return failure('UNKNOWN', 'the save finished without a summary');
    return ok(summary);
  }

  /**
   * Flushes autosave, stops it, releases the writer lock and revokes the token. Safe to call twice.
   * Flushing first means edits made before close are in IndexedDB when this resolves, if IndexedDB works.
   */
  async close(): Promise<Outcome<void>> {
    if (this.closed) return ok(undefined);
    this.closed = true;
    let result: Outcome<void> = ok(undefined);
    if (this.controller) {
      const state = await this.controller.flush();
      if (state.status === 'failed') result = failure('UNKNOWN', `the last autosave failed: ${state.reason.message}`);
      await this.controller.dispose();
    }
    this.token?.revoke();
    this.lease?.release();
    this.lease = null;
    return result;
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
