// A project session: the writer lock, the opened project, and (for the writer) the autosave
// controller. A second tab on the same project opens read-only, with the reason, and cannot save.
// The writer lock is released on close, or by the browser if the tab crashes.
import { STORAGE_PREFIX } from '@cad/config';
import type { Clock } from './clock';
import { AutosaveController, type AutosaveOptions, type DocumentSource } from './autosave';
import type { ProjectRepository, OpenedProject, ProjectSummaryInfo } from './repository';
import { failure, ok, PersistenceError, type Outcome } from './result';
import type { WriterLease, WriterLocks } from './locks';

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
  ) {}

  /** Opens the project and takes the writer lock if no other tab holds it. The project is readable either way. */
  static async open(options: OpenSessionOptions): Promise<Outcome<ProjectSession>> {
    const lock = await acquireWriter(options.locks, options.projectId);
    const opened = await options.repository.open(options.projectId);
    if (!opened.ok) {
      lock.lease?.release();
      return opened;
    }
    return ok(new ProjectSession(options.repository, options.clock, options.projectId, lock.mode, opened.value, lock.lease));
  }

  get writable(): boolean {
    return this.mode.kind === 'writer';
  }

  get autosave(): AutosaveController | null {
    return this.controller;
  }

  /**
   * Connects a document to this session. The writer starts autosaving. Options are passed to the
   * controller. Pass `clean: true` when the document was just loaded from the saved project.
   */
  async attach(source: DocumentSource, options: Partial<Omit<AutosaveOptions, 'source' | 'sink' | 'clock' | 'revisionBase'>> = {}): Promise<Outcome<AutosaveController>> {
    if (this.closed) return failure('UNKNOWN', 'the session is closed');
    if (this.mode.kind !== 'writer') return readOnlyFailure(this.mode);
    if (this.controller) return failure('UNKNOWN', 'a document is already attached to this session');
    const highest = await this.repository.highestRevision(this.projectId);
    if (!highest.ok) return highest;
    // The first stored revision after this attach is highest + 1, whatever the document's own counter says.
    const revisionBase = highest.value + 1 - source.revision;
    const projectId = this.projectId;
    const repository = this.repository;
    this.controller = new AutosaveController({
      ...options,
      source,
      clock: this.clock,
      revisionBase,
      sink: { write: (revision, text) => repository.autosave(projectId, revision, text) },
    });
    this.controller.start();
    return ok(this.controller);
  }

  /** Explicit save of the attached document. Serialised with autosave. Refused for a read-only session. */
  async save(): Promise<Outcome<ProjectSummaryInfo>> {
    if (this.closed) return failure('UNKNOWN', 'the session is closed');
    if (this.mode.kind !== 'writer') return readOnlyFailure(this.mode);
    if (!this.controller) return failure('UNKNOWN', 'attach a document before saving');
    let summary: ProjectSummaryInfo | null = null;
    const result = await this.controller.saveExplicitly(async (revision, text) => {
      const saved = await this.repository.save(this.projectId, text, { revision });
      if (saved.ok) summary = saved.value;
      return saved.ok ? ok(undefined) : saved;
    });
    if (!result.ok) return result;
    if (summary === null) return failure('UNKNOWN', 'the save finished without a summary');
    return ok(summary);
  }

  /** Flushes autosave, stops it, and releases the writer lock. Safe to call twice. */
  async close(): Promise<Outcome<void>> {
    if (this.closed) return ok(undefined);
    this.closed = true;
    let result: Outcome<void> = ok(undefined);
    if (this.controller) {
      const state = await this.controller.flush();
      if (state.status === 'failed') result = failure('UNKNOWN', `the last autosave failed: ${state.reason.message}`);
      await this.controller.dispose();
    }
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

function readOnlyFailure(mode: Extract<SessionMode, { kind: 'readOnly' }>): Outcome<never> {
  return failure('READ_ONLY', mode.message);
}
