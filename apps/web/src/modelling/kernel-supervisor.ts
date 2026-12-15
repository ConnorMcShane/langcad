// Owns the kernel worker's life so a user can stop a rebuild that runs too long. The kernel client creates its worker
// through `start`; `restart` terminates the running worker at once, the way a crash would. The client then fails the
// requests in flight with WORKER_CRASHED and starts a fresh worker on the next call, so no rebuild waits for the
// 120 s operation limit. Plain TypeScript: the worker factory is injected, so tests need no browser.

/** The part of a Worker the kernel client uses, with the error event as the client reads it. */
export interface RealWorker {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate(): void;
  addEventListener(type: 'message' | 'error', listener: (event: WorkerEvent) => void): void;
}

/** The fields of a worker event the kernel client reads. */
export interface WorkerEvent {
  readonly data?: unknown;
  readonly message?: string;
}

type ErrorListener = (event: WorkerEvent) => void;

/** A worker the supervisor can stop. It forwards messages untouched, and it reports its own stop as an error event. */
export class SupervisedWorker {
  readonly #real: RealWorker;
  readonly #errorListeners: ErrorListener[] = [];
  readonly #delay: () => number;
  readonly #timers = new Set<ReturnType<typeof setTimeout>>();
  #stopped = false;

  /** `delay` is read on each request. It is zero outside development and tests, which is the normal path. */
  constructor(real: RealWorker, delay: () => number = () => 0) {
    this.#real = real;
    this.#delay = delay;
    real.addEventListener('error', (event) => {
      if (this.#stopped) return;
      for (const l of this.#errorListeners) l(event);
    });
  }

  get stopped(): boolean {
    return this.#stopped;
  }

  postMessage(message: unknown, transfer?: Transferable[]): void {
    if (this.#stopped) return;
    const ms = this.#delay();
    if (ms <= 0) {
      this.#real.postMessage(message, transfer);
      return;
    }
    // Held back on purpose (development hook), in order: a later message never overtakes an earlier one.
    const timer = setTimeout(() => {
      this.#timers.delete(timer);
      if (!this.#stopped) this.#real.postMessage(message, transfer);
    }, ms);
    this.#timers.add(timer);
  }

  addEventListener(type: 'message' | 'error', listener: (event: WorkerEvent) => void): void {
    if (type === 'error') this.#errorListeners.push(listener);
    else this.#real.addEventListener(type, listener);
  }

  terminate(): void {
    if (this.#stopped) return;
    this.#stopped = true;
    for (const t of this.#timers) clearTimeout(t);
    this.#timers.clear();
    this.#real.terminate();
  }

  /** Stops the worker now and reports the stop to the client as an error, so its requests fail at once. */
  abort(reason: string): void {
    if (this.#stopped) return;
    this.terminate();
    for (const l of [...this.#errorListeners]) l({ message: reason });
  }
}

export class KernelSupervisor {
  readonly #create: () => RealWorker;
  #current: SupervisedWorker | null = null;
  #starts = 0;
  #delayMs = 0;

  constructor(create: () => RealWorker) {
    this.#create = create;
  }

  /**
   * Development hook: holds each request this long before it reaches the worker, so a rebuild can be seen to run
   * long enough to cancel. Zero is the normal path.
   */
  set delayMs(ms: number) {
    this.#delayMs = Math.max(0, ms);
  }

  /** Starts a worker. Called by the kernel client when it needs one. */
  start = (): SupervisedWorker => {
    this.#starts++;
    const w = new SupervisedWorker(this.#create(), () => this.#delayMs);
    this.#current = w;
    return w;
  };

  /** How many workers have been started, counting the first. */
  get starts(): number {
    return this.#starts;
  }

  /**
   * Stops the running worker now, with `reason` as the error its requests receive. Returns false when no worker is
   * running, so the caller knows nothing was stopped.
   */
  restart(reason: string): boolean {
    const w = this.#current;
    if (!w || w.stopped) return false;
    w.abort(reason);
    return true;
  }
}
