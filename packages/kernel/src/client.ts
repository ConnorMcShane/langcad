/**
 * Typed promise client for the kernel worker. Implements the GeometryKernel contract and adds the calls the
 * viewport needs. Requests carry ids. Cancel drops a queued request (a started one runs to completion).
 * If the worker crashes, its in-flight requests fail with WORKER_CRASHED, its tokens are gone, and the next
 * call starts a fresh worker with a new session id.
 *
 * A worker that dies without an error event (for example it closes itself, or is killed) is detected by time.
 * The worker acknowledges each request before it computes. The oldest unanswered request has a short limit to
 * be acknowledged, since the worker should be idle; once acknowledged it has a generous limit to answer, since
 * a healthy WASM operation blocks the worker's event loop. Either limit expiring is a WORKER_CRASHED.
 */
import { soon } from './soon.js';
import { KernelError, type SerializedKernelError } from './errors.js';
import type { GeometryKernel, KernelOp, KernelResult, OutSubshape, ShapeToken } from './contract.js';
import type { FromWorker, SessionMethod, ToWorker, WorkerLike } from './protocol.js';
import type { Properties, SubKind, SubMeasure, TessellationResult } from './types.js';
import type { ImportFileRequest, ImportInspection, ImportProgress } from './import/types.js';

export type { WorkerLike } from './protocol.js';

export interface KernelClientOptions {
  /** Starts a worker. Default: the module worker in ./worker.ts (the browser build). */
  createWorker?: () => WorkerLike;
  /** Called after each crash, with the error the in-flight requests received. */
  onCrash?: (error: KernelError) => void;
  /** How long the oldest unanswered request may wait for the worker to start it. Default 3 s. */
  ackTimeoutMs?: number;
  /** How long a started request may run before the worker is judged dead. Default 120 s: a healthy operation can be long. */
  operationTimeoutMs?: number;
}

const DEFAULT_ACK_TIMEOUT_MS = 3_000;
const DEFAULT_OPERATION_TIMEOUT_MS = 120_000;

export interface CallOptions {
  signal?: AbortSignal;
  /** Phase updates of a long request (an import). Called on the main thread, between the worker's phases. */
  onProgress?: (progress: ImportProgress) => void;
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
  cancelRequested: boolean;
  signal: AbortSignal | undefined;
  onAbort?: () => void;
  /** True once the worker has acknowledged the request, so it is being computed. */
  acked: boolean;
  /** The running limit for this request: the ack limit, then the operation limit. Only the oldest request has one. */
  timer?: ReturnType<typeof setTimeout>;
  onProgress?: (progress: ImportProgress) => void;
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

let sessionSerial = 0;

/** A new session id for a new worker. Unique within this page, and never reused, so a restarted worker cannot match an old token. */
function newSessionId(): string {
  sessionSerial++;
  return `s${sessionSerial}-${Math.random().toString(36).slice(2, 8)}`;
}

/** The default worker: a module worker that loads the kernel from ./worker.ts. */
function defaultWorker(): WorkerLike {
  return new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike;
}

export class KernelClient implements GeometryKernel {
  readonly capabilities = { name: 'occt-wasm 5.27.0', history: true } as const;
  readonly #createWorker: () => WorkerLike;
  readonly #onCrash: ((error: KernelError) => void) | undefined;
  readonly #ackTimeoutMs: number;
  readonly #operationTimeoutMs: number;
  readonly #pending = new Map<number, Pending>();
  #worker: WorkerLike | null = null;
  #sessionId = '';
  #nextId = 1;
  #crashes = 0;
  #disposed = false;

  constructor(options: KernelClientOptions = {}) {
    this.#createWorker = options.createWorker ?? defaultWorker;
    this.#onCrash = options.onCrash;
    this.#ackTimeoutMs = options.ackTimeoutMs ?? DEFAULT_ACK_TIMEOUT_MS;
    this.#operationTimeoutMs = options.operationTimeoutMs ?? DEFAULT_OPERATION_TIMEOUT_MS;
  }

  /**
   * Id of the current worker's session (ADR-006). It is assigned when a worker starts and changes when a crash
   * replaces the worker. Reading it never starts a worker: with no worker running it is ''. A regeneration that
   * reads '' and then starts a worker sees a different id after its first call, and retries (SessionChanged).
   * Empty after dispose.
   */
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

  /**
   * Frees a token. Releasing a token that is not live, or any token after dispose, is a no-op (ADR-006). A token
   * of a session that has ended (a crashed worker) is already gone, so it is released without starting a worker.
   */
  release(token: ShapeToken): Promise<void> {
    if (this.#disposed || !this.#worker || typeof token !== 'string' || !token.startsWith(`${this.#sessionId}:`)) {
      return Promise.resolve();
    }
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

  /** Exact geometry of one face, edge or vertex of a body, by index. Read-only: it does not change the body. */
  measure(token: ShapeToken, kind: SubKind, index: number, options: CallOptions = {}): Promise<SubMeasure> {
    return this.#call('measure', [token, kind, index], options);
  }

  /** Shortest distance between a face, edge or vertex of one body and one of another (or the same). Read-only. */
  distance(a: ShapeToken, kindA: SubKind, indexA: number, b: ShapeToken, kindB: SubKind, indexB: number, options: CallOptions = {}): Promise<number> {
    return this.#call('distance', [a, kindA, indexA, b, kindB, indexB], options);
  }

  tessellate(token: ShapeToken, linearDeflection: number, angularDeflection: number, options: CallOptions = {}): Promise<TessellationResult> {
    return this.#call('tessellate', [token, linearDeflection, angularDeflection], options);
  }

  /** The faces and edges of a body, each with its geometric fingerprint (class, centroid, axis, radius). Read-only. */
  describe(token: ShapeToken, options: CallOptions = {}): Promise<{ faces: OutSubshape[]; edges: OutSubshape[] }> {
    return this.#call('describe', [token], options);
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
  /** Several bodies as one binary STL (every body kept, not fused), triangulated at the given deflections. Millimetres. */
  exportStlParts(tokens: readonly ShapeToken[], linearDeflection: number, angularDeflection: number, options: CallOptions = {}): Promise<Uint8Array> {
    return this.#call('exportStlParts', [[...tokens], linearDeflection, angularDeflection], options);
  }

  /** Several parts as one STEP text in millimetres, each named, under a top product named `productName`. */
  exportStepParts(parts: readonly { token: ShapeToken; name: string }[], productName: string, options: CallOptions = {}): Promise<string> {
    return this.#call('exportStepParts', [parts.map((p) => ({ token: p.token, name: p.name })), productName], options);
  }

  /**
   * Reads an imported file into one body in the worker (STEP parts with names and colours, or an STL or 3MF mesh sewn into
   * solids). The bytes are copied, so the caller keeps its buffer. Progress arrives through `options.onProgress`.
   */
  importFile(request: ImportFileRequest, options: CallOptions = {}): Promise<KernelResult> {
    const bytes = request.bytes.slice();
    return this.#call('importFile', [{ format: request.format, units: request.units, bytes }], options, [bytes.buffer as ArrayBuffer]);
  }

  /** What a file holds (triangles, declared unit), read in the worker. Throws a KernelError in plain words when it cannot be read. */
  inspectImport(format: ImportFileRequest['format'], bytes: Uint8Array, options: CallOptions = {}): Promise<ImportInspection> {
    const owned = bytes.slice();
    return this.#call('inspectImport', [format, owned], options, [owned.buffer as ArrayBuffer]);
  }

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
    let worker: WorkerLike;
    try {
      worker = this.#ensureWorker();
    } catch (e) {
      return Promise.reject(sendFailure(method, e));
    }
    const id = this.#nextId++;
    return new Promise<T>((resolve, reject) => {
      const pending: Pending = { resolve: resolve as (v: unknown) => void, reject, cancelRequested: false, signal: options.signal, acked: false, ...(options.onProgress ? { onProgress: options.onProgress } : {}) };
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
        return;
      }
      this.#armHead();
    });
  }

  /**
   * Runs the limit of the oldest unanswered request. The worker answers requests in order, so that request is the
   * one that should be running or next. Before its acknowledgement it gets the ack limit; after it, the operation limit.
   */
  #armHead(): void {
    if (!this.#worker) return;
    const head = this.#pending.values().next().value as Pending | undefined;
    if (!head || head.timer !== undefined) return;
    const limit = head.acked ? this.#operationTimeoutMs : this.#ackTimeoutMs;
    const stage = head.acked ? 'finish the operation' : 'start the request';
    // This thread may have been busy itself: messages that already wait here are read before the worker is called silent.
    const timer = setTimeout(() => soon(() => {
      if (head.timer === timer) this.#onSilent(head, stage, limit);
    }), limit);
    head.timer = timer;
  }

  #onSilent(pending: Pending, stage: string, limit: number): void {
    if (![...this.#pending.values()].includes(pending) || !this.#worker) return;
    this.#onWorkerError(this.#worker, `the kernel worker did not ${stage} within ${Math.round(limit / 1000)} s, so it is treated as stopped`);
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
    this.#sessionId = newSessionId();
    // Listeners are bound to this worker. A message from a worker that has been replaced or stopped is ignored,
    // so a late 'ready' cannot change the session id of the current worker.
    worker.addEventListener('message', (event) => {
      if (worker === this.#worker) this.#onMessage(event.data as FromWorker | undefined, worker);
    });
    worker.addEventListener('error', (event) => this.#onWorkerError(worker, event.message ?? 'worker error'));
    // The first message names the session. It precedes every request, so the worker's session carries this id.
    // If the worker refuses even this, it is unusable: stop it, and the caller reports the failure.
    try {
      worker.postMessage({ type: 'init', sessionId: this.#sessionId } satisfies ToWorker);
    } catch (e) {
      this.#stopWorker();
      throw e;
    }
    return worker;
  }

  #onMessage(data: FromWorker | undefined, worker: WorkerLike): void {
    if (!data) return;
    switch (data.type) {
      case 'ready':
        // The worker confirms the session it built. It carries the id this client sent with `init`, so there
        // is nothing to record here: a mismatch would be a protocol fault, and is ignored rather than adopted.
        return;
      case 'ack': {
        const pending = this.#pending.get(data.id);
        if (!pending || pending.acked) return;
        pending.acked = true;
        if (pending.timer !== undefined) clearTimeout(pending.timer);
        pending.timer = undefined;
        this.#armHead();
        return;
      }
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
      case 'progress': {
        const pending = this.#pending.get(data.id);
        pending?.onProgress?.({ phase: data.phase as ImportProgress['phase'], ...(data.detail !== undefined ? { detail: data.detail } : {}) });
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
    if (pending.timer !== undefined) clearTimeout(pending.timer);
    pending.timer = undefined;
    if (pending.signal && pending.onAbort) pending.signal.removeEventListener('abort', pending.onAbort);
    this.#armHead();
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
    for (const pending of this.#pending.values()) {
      if (pending.timer !== undefined) clearTimeout(pending.timer);
      pending.timer = undefined;
    }
  }
}

/** Create a client backed by the default module worker. */
export function createKernelClient(options: KernelClientOptions = {}): KernelClient {
  return new KernelClient(options);
}
