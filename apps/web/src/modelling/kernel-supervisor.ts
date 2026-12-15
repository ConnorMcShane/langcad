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
  #stopped = false;

  constructor(real: RealWorker) {
    this.#real = real;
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
    this.#real.postMessage(message, transfer);
  }

  addEventListener(type: 'message' | 'error', listener: (event: WorkerEvent) => void): void {
    if (type === 'error') this.#errorListeners.push(listener);
    else this.#real.addEventListener(type, listener);
  }

  terminate(): void {
    if (this.#stopped) return;
    this.#stopped = true;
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

  constructor(create: () => RealWorker) {
    this.#create = create;
  }

  /** Starts a worker. Called by the kernel client when it needs one. */
  start = (): SupervisedWorker => {
    this.#starts++;
    const w = new SupervisedWorker(this.#create());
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
