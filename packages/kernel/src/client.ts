/**
 * Typed promise client for the kernel worker. Implements the GeometryKernel contract and adds the calls the
 * viewport needs. Requests carry ids. Cancel drops a queued request (a started one runs to completion).
 * If the worker crashes, its in-flight requests fail with WORKER_CRASHED, its tokens are gone, and the next
 * call starts a fresh worker with a new session id.
 */
import { KernelError, type SerializedKernelError } from './errors.js';
import type { GeometryKernel, KernelOp, KernelResult, ShapeToken } from './contract.js';
import type { FromWorker, SessionMethod, ToWorker, WorkerLike } from './protocol.js';
import type { Properties, TessellationResult } from './types.js';

export type { WorkerLike } from './protocol.js';

export interface KernelClientOptions {
  /** Starts a worker. Default: the module worker in ./worker.ts (the browser build). */
  createWorker?: () => WorkerLike;
  /** Called after each crash, with the error the in-flight requests received. */
  onCrash?: (error: KernelError) => void;
}

export interface CallOptions {
  signal?: AbortSignal;
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
  cancelRequested: boolean;
  signal: AbortSignal | undefined;
  onAbort?: () => void;
}

/** A postMessage that threw. DataCloneError means an argument cannot be sent; anything else is a client fault. */
function sendFailure(method: SessionMethod, e: unknown): KernelError {
  const name = e instanceof Error ? e.name : '';
  const detail = e instanceof Error ? e.message : String(e);
  if (name === 'DataCloneError') {
    return new KernelError({
      reason: 'INVALID_INPUT',
      feature: method,
      message: `the arguments cannot be sent to the worker: ${detail}`,
      likelyCause: 'An argument holds a value that cannot be copied or transferred, such as a SharedArrayBuffer that is not allowed to move, or a function.',
    });
  }
  return new KernelError({ reason: 'KERNEL_INTERNAL', feature: method, message: `the message could not be posted: ${detail}` });
}

/** The default worker: a module worker that loads the kernel from ./worker.ts. */
function defaultWorker(): WorkerLike {
  return new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike;
}

export class KernelClient implements GeometryKernel {
  readonly capabilities = { name: 'occt-wasm 5.27.0', history: true } as const;
  readonly #createWorker: () => WorkerLike;
  readonly #onCrash: ((error: KernelError) => void) | undefined;
  readonly #pending = new Map<number, Pending>();
  #worker: WorkerLike | null = null;
  #sessionId = '';
  #nextId = 1;
  #crashes = 0;
  #disposed = false;

  constructor(options: KernelClientOptions = {}) {
    this.#createWorker = options.createWorker ?? defaultWorker;
    this.#onCrash = options.onCrash;
  }

  /** Id of the current worker's session. Empty until the worker has started, and after a crash. */
  get sessionId(): string {
    return this.#sessionId;
  }

  /** Number of worker crashes this client has recovered from. */
  get crashes(): number {
    return this.#crashes;
  }

  /** Requests sent and not yet answered. */
  get inFlight(): number {
    return this.#pending.size;
  }

  // ---- contract -----------------------------------------------------------------------------

  run(op: KernelOp, inputs: readonly ShapeToken[], options: CallOptions = {}): Promise<KernelResult> {
    return this.#call<KernelResult>('run', [op, [...inputs]], options);
  }

  release(token: ShapeToken): Promise<void> {
    return this.#call<void>('release', [token]);
  }

  async dispose(): Promise<void> {
    if (this.#disposed) return;
    if (this.#worker) {
      await this.#call<void>('dispose', []).catch(() => undefined);
    }
    this.#disposed = true;
    this.#stopWorker();
  }

  // ---- viewport and files -------------------------------------------------------------------

  stats(): Promise<{ tokens: number; liveHandles: number }> {
    return this.#call('stats', []);
  }

  properties(token: ShapeToken, options: CallOptions = {}): Promise<Properties> {
    return this.#call('properties', [token], options);
  }

  tessellate(token: ShapeToken, linearDeflection: number, angularDeflection: number, options: CallOptions = {}): Promise<TessellationResult> {
    return this.#call('tessellate', [token, linearDeflection, angularDeflection], options);
  }

  exportStep(token: ShapeToken, options: CallOptions = {}): Promise<string> {
    return this.#call('exportStep', [token], options);
  }

  importStep(text: string, options: CallOptions = {}): Promise<ShapeToken> {
    return this.#call('importStep', [text], options);
  }

  exportStl(token: ShapeToken, linearDeflection: number, options: CallOptions = {}): Promise<Uint8Array> {
    return this.#call('exportStl', [token, linearDeflection], options);
  }

  /**
   * The bytes are moved to the worker, not copied. If `bytes` is the whole of its buffer, that buffer is
   * detached in this thread afterwards. A view into a larger buffer is copied first, so the rest of that
   * buffer stays usable.
   */
  importStl(bytes: Uint8Array, options: CallOptions = {}): Promise<ShapeToken> {
    // A SharedArrayBuffer cannot be transferred, and a view into a larger buffer must not detach it: copy both.
    const whole = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && !(bytes.buffer instanceof SharedArrayBuffer);
    const owned = whole ? bytes : bytes.slice();
    return this.#call('importStl', [owned], options, [owned.buffer as ArrayBuffer]);
  }

  // ---- transport ----------------------------------------------------------------------------

  #call<T>(method: SessionMethod, args: unknown[], options: CallOptions = {}, transfer: Transferable[] = []): Promise<T> {
    if (this.#disposed) {
      return Promise.reject(new KernelError({ reason: 'UNKNOWN_TOKEN', feature: 'client', message: 'the client is disposed' }));
    }
    if (options.signal?.aborted) {
      return Promise.reject(new KernelError({ reason: 'CANCELLED', feature: method, message: 'cancelled before it was sent' }));
    }
    const worker = this.#ensureWorker();
    const id = this.#nextId++;
    return new Promise<T>((resolve, reject) => {
      const pending: Pending = { resolve: resolve as (v: unknown) => void, reject, cancelRequested: false, signal: options.signal };
      if (options.signal) {
        pending.onAbort = () => this.#requestCancel(id);
        options.signal.addEventListener('abort', pending.onAbort, { once: true });
      }
      this.#pending.set(id, pending);
      const message: ToWorker = { type: 'request', id, method, args };
      try {
        worker.postMessage(message, transfer);
      } catch (e) {
        // The message never left: drop the pending entry and its abort listener, and fail with a typed error.
        this.#settle(id);
        reject(sendFailure(method, e));
      }
    });
  }

  #requestCancel(id: number): void {
    const pending = this.#pending.get(id);
    if (!pending || pending.cancelRequested || !this.#worker) return;
    pending.cancelRequested = true;
    const message: ToWorker = { type: 'cancel', id };
    this.#worker.postMessage(message);
  }

  #ensureWorker(): WorkerLike {
    if (this.#worker) return this.#worker;
    const worker = this.#createWorker();
    this.#worker = worker;
    // Listeners are bound to this worker. A message from a worker that has been replaced or stopped is ignored,
    // so a late 'ready' cannot change the session id of the current worker.
    worker.addEventListener('message', (event) => {
      if (worker === this.#worker) this.#onMessage(event.data as FromWorker | undefined, worker);
    });
    worker.addEventListener('error', (event) => this.#onWorkerError(worker, event.message ?? 'worker error'));
    return worker;
  }

  #onMessage(data: FromWorker | undefined, worker: WorkerLike): void {
    if (!data) return;
    switch (data.type) {
      case 'ready':
        this.#sessionId = data.sessionId;
        return;
      case 'response': {
        const pending = this.#settle(data.id);
        if (data.ok) {
          pending?.resolve(data.value);
          return;
        }
        const error = KernelError.from(data.error as SerializedKernelError);
        pending?.reject(error);
        // The worker reports a WebAssembly trap as WORKER_CRASHED and stops serving: replace it now.
        if (error.reason === 'WORKER_CRASHED') this.#onWorkerError(worker, error.message);
        return;
      }
      case 'cancel-ack': {
        if (!data.cancelled) return;
        const pending = this.#settle(data.id);
        pending?.reject(new KernelError({ reason: 'CANCELLED', feature: 'queue', message: 'cancelled while queued' }));
        return;
      }
    }
  }

  #settle(id: number): Pending | undefined {
    const pending = this.#pending.get(id);
    if (!pending) return undefined;
    this.#pending.delete(id);
    if (pending.signal && pending.onAbort) pending.signal.removeEventListener('abort', pending.onAbort);
    return pending;
  }

  #onWorkerError(worker: WorkerLike, message: string): void {
    if (worker !== this.#worker) return;
    const error = new KernelError({
      reason: 'WORKER_CRASHED',
      feature: 'worker',
      message: `the kernel worker failed: ${message}`,
      likelyCause:
        'The worker threw outside a request or ran out of memory. Its bodies are gone; rebuild them from the document. The next call starts a new worker.',
    });
    this.#crashes++;
    this.#stopWorker();
    for (const id of [...this.#pending.keys()]) {
      this.#settle(id)?.reject(error);
    }
    this.#onCrash?.(error);
  }

  #stopWorker(): void {
    this.#worker?.terminate();
    this.#worker = null;
    this.#sessionId = '';
  }
}

/** Create a client backed by the default module worker. */
export function createKernelClient(options: KernelClientOptions = {}): KernelClient {
  return new KernelClient(options);
}
