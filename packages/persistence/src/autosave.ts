// Autosave controller. Independent of React and of any particular store: it needs a source with a
// revision and a serialise method, and a sink that persists one version.
//
//   - A change schedules a save after `debounceMs` of quiet (500 ms), and never later than
//     `maxDelayMs` (3 s) after the first unsaved change.
//   - Saves never overlap: each one waits for the previous one to finish.
//   - A failed save that is retryable is retried with exponential backoff, up to `maxAttempts`.
//     Anything else is published as failed and waits for the next change or a flush.
//   - The sink gets an effective revision, `source.revision + revisionBase`, so the stored revision
//     rises across sessions. The session sets the base from what is already stored.
//   - Leaving the page: IndexedDB writes cannot finish in a page being torn down, so the controller
//     also writes the journal synchronously (journalNow), on pagehide and beforeunload. exitRisk
//     says whether the unsaved edits are protected at that moment.
//   - Hiding the page flushes to IndexedDB, too.

import { type Clock, type TimerId } from './clock';
import type { JournalWrite } from './journal';
import { ok, failure, type Outcome, PersistenceError } from './result';

export interface DocumentSource {
  /** Monotonic. Rises on every committed document change. */
  readonly revision: number;
  serialize(savedAt: string): string;
  subscribe(listener: () => void): () => void;
}

/** What a successful write reports back. `reclaimed` counts older versions removed to make room. */
export interface AutosaveWriteInfo {
  readonly reclaimed?: number;
}

export interface AutosaveSink {
  write(revision: number, text: string): Promise<Outcome<AutosaveWriteInfo | void>>;
}

/** Something the UI should say, that is not a state change. */
export type AutosaveNotice = { readonly kind: 'reclaimed'; readonly removed: number };

/** Bounds for the timings. Values outside them are clamped, not refused. */
export const AUTOSAVE_LIMITS = { minDebounceMs: 50, maxDebounceMs: 5000, maxDelayCapMs: 30_000 } as const;

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

export type AutosaveState =
  | { readonly status: 'saved'; readonly revision: number; readonly savedAt: string }
  | { readonly status: 'unsaved'; readonly revision: number; readonly since: number }
  | { readonly status: 'saving'; readonly revision: number }
  | { readonly status: 'failed'; readonly reason: PersistenceError; readonly attempts: number; readonly nextRetryAt: number | null };

/** 'safe': nothing unsaved. 'journaled': unsaved, but a synchronous copy is in localStorage. 'unprotected': unsaved, no copy. */
export type ExitRisk = 'safe' | 'journaled' | 'unprotected';

export interface AutosaveOptions {
  readonly source: DocumentSource;
  readonly sink: AutosaveSink;
  readonly clock: Clock;
  /** Added to source.revision to get the stored revision. Set by the session. */
  readonly revisionBase: number;
  /**
   * True when the source already matches the stored file. Set by the session, which compares checksums.
   * It is never set by a caller about a document it did not check.
   */
  readonly startSaved?: boolean;
  /** Synchronous journal write. Absent when the browser has no journal. */
  readonly journal?: (revision: number, text: string) => JournalWrite;
  readonly debounceMs?: number;
  readonly maxDelayMs?: number;
  readonly retry?: { readonly baseMs: number; readonly maxMs: number; readonly maxAttempts: number };
  readonly onNotice?: (notice: AutosaveNotice) => void;
}

export const DEFAULT_AUTOSAVE = {
  debounceMs: 500,
  maxDelayMs: 3000,
  retry: { baseMs: 1000, maxMs: 30_000, maxAttempts: 6 },
} as const;

export type AutosaveListener = (state: AutosaveState) => void;

export class AutosaveController {
  private state: AutosaveState;
  private readonly source: DocumentSource;
  private readonly sink: AutosaveSink;
  private readonly clock: Clock;
  private readonly base: number;
  private readonly journal: ((revision: number, text: string) => JournalWrite) | undefined;
  private readonly debounceMs: number;
  private readonly maxDelayMs: number;
  private readonly retry: { baseMs: number; maxMs: number; maxAttempts: number };
  private readonly listeners = new Set<AutosaveListener>();
  /** Source revision last persisted to the store. -1 when nothing is persisted yet. */
  private savedSource: number;
  /** The last synchronous journal attempt, and the source revision it covered. */
  private lastJournal: { source: number; result: JournalWrite } | null = null;
  /** Clock time of the first change that is not yet persisted. */
  private firstDirtyAt: number | null = null;
  private debounceTimer: TimerId | null = null;
  private retryTimer: TimerId | null = null;
  private attempts = 0;
  private chain: Promise<void> = Promise.resolve();
  private unsubscribe: (() => void) | null = null;
  private disposed = false;
  private discarded = false;
  private readonly onNotice: ((notice: AutosaveNotice) => void) | undefined;

  constructor(options: AutosaveOptions) {
    this.source = options.source;
    this.sink = options.sink;
    this.clock = options.clock;
    this.base = options.revisionBase;
    this.journal = options.journal;
    this.debounceMs = clamp(options.debounceMs ?? DEFAULT_AUTOSAVE.debounceMs, AUTOSAVE_LIMITS.minDebounceMs, AUTOSAVE_LIMITS.maxDebounceMs);
    this.maxDelayMs = clamp(options.maxDelayMs ?? DEFAULT_AUTOSAVE.maxDelayMs, this.debounceMs, AUTOSAVE_LIMITS.maxDelayCapMs);
    this.onNotice = options.onNotice;
    this.retry = { ...(options.retry ?? DEFAULT_AUTOSAVE.retry) };
    if (options.startSaved) {
      this.savedSource = this.source.revision;
      this.state = { status: 'saved', revision: this.effective(), savedAt: new Date(this.clock.now()).toISOString() };
    } else {
      this.savedSource = -1;
      this.state = { status: 'unsaved', revision: this.effective(), since: this.clock.now() };
    }
  }

  /** The stored revision that matches the source's current revision. */
  get revision(): number {
    return this.effective();
  }

  get current(): AutosaveState {
    return this.state;
  }

  /** The debounce and max delay in use, after clamping. */
  get timing(): { readonly debounceMs: number; readonly maxDelayMs: number } {
    return { debounceMs: this.debounceMs, maxDelayMs: this.maxDelayMs };
  }

  /** Starts watching the source. A non-saved start schedules a save straight away. */
  start(): void {
    if (this.unsubscribe !== null || this.disposed) return;
    this.unsubscribe = this.source.subscribe(() => this.onSourceChange());
    // The constructor has already published the starting state, so only the timer is set here.
    if (this.savedSource !== this.source.revision) {
      this.firstDirtyAt ??= this.clock.now();
      this.scheduleDebounce();
    }
  }

  subscribe(listener: AutosaveListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Persists now. Resolves with the state once nothing newer is pending, or a failure has been recorded. */
  async flush(): Promise<AutosaveState> {
    this.clearTimers();
    for (let i = 0; i < 5; i++) {
      await this.enqueue();
      const pending = this.savedSource !== this.source.revision && this.state.status !== 'failed';
      if (!pending) break;
    }
    return this.state;
  }

  /**
   * Writes the journal now, synchronously. Call it when the page is leaving. Returns what happened:
   * 'nothing' when there are no unsaved edits. Never throws, and never waits.
   */
  journalNow(): JournalWrite {
    if (this.discarded || this.source.revision === this.savedSource) return 'nothing';
    const r = this.source.revision;
    if (!this.journal) {
      this.lastJournal = { source: r, result: 'unsupported' };
      return 'unsupported';
    }
    const text = this.source.serialize(new Date(this.clock.now()).toISOString());
    const result = this.journal(r + this.base, text);
    this.lastJournal = { source: r, result };
    return result;
  }

  /** Whether the unsaved edits would survive the page going away right now. See ExitRisk. */
  exitRisk(): ExitRisk {
    // Disposing the controller does not make unsaved changes safe. Only a save does.
    if (this.source.revision === this.savedSource) return 'safe';
    const j = this.lastJournal;
    if (j !== null && j.source === this.source.revision && (j.result === 'written' || j.result === 'kept')) return 'journaled';
    return 'unprotected';
  }

  /**
   * Runs an explicit save through the same queue, so it never overlaps an autosave. The callback gets
   * the revision and text to store. On success the controller treats the source as saved.
   */
  async saveExplicitly(write: (revision: number, text: string) => Promise<Outcome<void>>): Promise<Outcome<void>> {
    if (this.disposed) return failure('UNKNOWN', 'the autosave controller has been disposed');
    let result: Outcome<void> = ok(undefined);
    const run = this.chain.then(async () => {
      const r = this.source.revision;
      const text = this.source.serialize(new Date(this.clock.now()).toISOString());
      result = await write(r + this.base, text);
      if (result.ok) this.markSaved(r);
    });
    this.chain = run.catch(() => undefined);
    await run;
    return result;
  }

  /** Called by the host when the page is hidden. The write is started; the host does not wait. */
  notifyVisibility(hidden: boolean): void {
    if (hidden) void this.flush();
  }

  /**
   * Gives up the unsaved edits, on the user's explicit request. Stops autosave. Afterwards the edits are
   * neither journaled nor saved: exitRisk stays 'unprotected' and journalNow writes nothing.
   */
  discard(): void {
    this.discarded = true;
    this.clearTimers();
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.disposed = true;
    this.listeners.clear();
  }

  async dispose(): Promise<void> {
    this.clearTimers();
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.disposed = true;
    await this.chain;
    this.listeners.clear();
  }

  // ---------- internals ----------

  private effective(): number {
    return this.source.revision + this.base;
  }

  private setState(next: AutosaveState): void {
    this.state = next;
    for (const listener of [...this.listeners]) listener(next);
  }

  private clearTimers(): void {
    if (this.debounceTimer !== null) this.clock.clearTimer(this.debounceTimer);
    if (this.retryTimer !== null) this.clock.clearTimer(this.retryTimer);
    this.debounceTimer = null;
    this.retryTimer = null;
  }

  private onSourceChange(): void {
    if (this.disposed) return;
    if (this.source.revision === this.savedSource) return;
    if (this.firstDirtyAt === null) this.firstDirtyAt = this.clock.now();
    if (this.retryTimer !== null) {
      this.clock.clearTimer(this.retryTimer);
      this.retryTimer = null;
    }
    this.attempts = 0;
    if (this.state.status !== 'saving') this.setState({ status: 'unsaved', revision: this.effective(), since: this.firstDirtyAt });
    this.scheduleDebounce();
  }

  private scheduleDebounce(): void {
    if (this.debounceTimer !== null) this.clock.clearTimer(this.debounceTimer);
    const dueAt = (this.firstDirtyAt ?? this.clock.now()) + this.maxDelayMs;
    const delay = Math.max(0, Math.min(this.debounceMs, dueAt - this.clock.now()));
    this.debounceTimer = this.clock.setTimer(() => {
      this.debounceTimer = null;
      void this.enqueue();
    }, delay);
  }

  /** Queues one save run. Runs never overlap, because each waits for the previous. */
  private enqueue(): Promise<void> {
    const run = this.chain.then(() => this.runOnce());
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async runOnce(): Promise<void> {
    if (this.disposed) return;
    if (this.source.revision === this.savedSource) {
      if (this.state.status !== 'saved') this.setState({ status: 'saved', revision: this.effective(), savedAt: new Date(this.clock.now()).toISOString() });
      return;
    }
    if (this.retryTimer !== null) {
      this.clock.clearTimer(this.retryTimer);
      this.retryTimer = null;
    }
    // Snapshot the revision and the text together. Changes made during the write leave the source dirty.
    const r = this.source.revision;
    const text = this.source.serialize(new Date(this.clock.now()).toISOString());
    const stored = r + this.base;
    this.firstDirtyAt = null;
    this.setState({ status: 'saving', revision: stored });
    const outcome = await this.sink.write(stored, text);
    if (this.disposed) return;

    if (outcome.ok) {
      this.attempts = 0;
      this.savedSource = r;
      const removed = outcome.value?.reclaimed ?? 0;
      if (removed > 0) this.onNotice?.({ kind: 'reclaimed', removed });
      if (this.source.revision === r) {
        this.setState({ status: 'saved', revision: stored, savedAt: new Date(this.clock.now()).toISOString() });
      } else {
        this.firstDirtyAt = this.clock.now();
        this.setState({ status: 'unsaved', revision: this.effective(), since: this.firstDirtyAt });
        this.scheduleDebounce();
      }
      return;
    }

    this.attempts++;
    this.firstDirtyAt ??= this.clock.now();
    const canRetry = outcome.error.retryable && this.attempts < this.retry.maxAttempts;
    const delay = Math.min(this.retry.maxMs, this.retry.baseMs * 2 ** (this.attempts - 1));
    const nextRetryAt = canRetry ? this.clock.now() + delay : null;
    this.setState({ status: 'failed', reason: outcome.error, attempts: this.attempts, nextRetryAt });
    if (canRetry) {
      this.retryTimer = this.clock.setTimer(() => {
        this.retryTimer = null;
        void this.enqueue();
      }, delay);
    }
  }

  /** Records an explicit save of source revision `r`. Called inside the queue. */
  private markSaved(r: number): void {
    this.savedSource = r;
    this.attempts = 0;
    if (this.retryTimer !== null) {
      this.clock.clearTimer(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.source.revision === r) {
      this.firstDirtyAt = null;
      if (this.debounceTimer !== null) {
        this.clock.clearTimer(this.debounceTimer);
        this.debounceTimer = null;
      }
      this.setState({ status: 'saved', revision: this.effective(), savedAt: new Date(this.clock.now()).toISOString() });
    } else {
      this.firstDirtyAt = this.clock.now();
      this.setState({ status: 'unsaved', revision: this.effective(), since: this.firstDirtyAt });
      this.scheduleDebounce();
    }
  }
}

/**
 * Connects a controller to the page lifecycle:
 *   visibilitychange (hidden) flushes to IndexedDB;
 *   pagehide and beforeunload write the journal synchronously, because a flush cannot finish in time.
 * Returns a function that removes the listeners.
 */
export function bindPageLifecycle(
  controller: AutosaveController,
  doc: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> & { readonly visibilityState: string },
  win: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
): () => void {
  const onVisibility = () => controller.notifyVisibility(doc.visibilityState === 'hidden');
  const onLeave = () => {
    controller.journalNow();
  };
  doc.addEventListener('visibilitychange', onVisibility);
  win.addEventListener('pagehide', onLeave);
  win.addEventListener('beforeunload', onLeave);
  return () => {
    doc.removeEventListener('visibilitychange', onVisibility);
    win.removeEventListener('pagehide', onLeave);
    win.removeEventListener('beforeunload', onLeave);
  };
}
