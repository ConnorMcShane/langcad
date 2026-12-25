/**
 * Worker-side request handling. Requests run one at a time in arrival order. Between requests the
 * dispatcher yields to the event loop, so a cancel that arrives while a request is queued is seen before
 * that request starts. A request that has started runs to completion (WASM calls are synchronous).
 */
import { soon } from './soon.js';
import { KernelError, isWasmTrap, type SerializedKernelError } from './errors.js';
import { SESSION_METHODS, type FromWorker, type SessionMethod, type ToWorker } from './protocol.js';
import type { KernelSession } from './session.js';
import type { SubKind } from './types.js';
import type { ImportFileRequest } from './import/types.js';

export interface DispatcherOptions {
  /** Creates the session. `sessionId` is the id the client sent with `init`, or undefined when it sent none. */
  createSession: (sessionId: string | undefined) => Promise<KernelSession>;
  post: (message: FromWorker, transfer?: Transferable[]) => void;
}

export interface Dispatcher {
  receive(message: ToWorker): void;
  /** Resolves when the session exists. Used by tests. */
  ready(): Promise<KernelSession>;
}

const yieldToEventLoop = () => new Promise<void>((resolve) => soon(resolve));

/** Every ArrayBuffer reachable from a response value, so the worker can transfer rather than copy. */
export function transferablesOf(value: unknown, depth = 0): Transferable[] {
  if (depth > 3 || value === null || typeof value !== 'object') return [];
  if (value instanceof ArrayBuffer) return [value];
  if (ArrayBuffer.isView(value)) return [value.buffer as ArrayBuffer];
  const out: Transferable[] = [];
  for (const v of Object.values(value)) out.push(...transferablesOf(v, depth + 1));
  return out;
}

function serializeError(e: unknown): SerializedKernelError {
  if (e instanceof KernelError) return e.serialize();
  if (isWasmTrap(e)) {
    return {
      code: 'WORKER_CRASHED',
      reason: 'WORKER_CRASHED',
      feature: 'kernel',
      message: `the kernel trapped inside WebAssembly (${e instanceof Error ? e.message : String(e)})`,
      likelyCause: 'An internal fault in the kernel module. The worker is being replaced; rebuild the bodies from the document.',
    };
  }
  const message = e instanceof Error ? e.message : String(e);
  return {
    code: 'FAILED_OPERATION',
    reason: 'KERNEL_INTERNAL',
    feature: 'kernel',
    message,
    likelyCause: 'The kernel raised an error it does not classify. Report it with the operation that caused it.',
  };
}

export function createDispatcher(options: DispatcherOptions): Dispatcher {
  const queue: { id: number; method: SessionMethod; args: unknown[] }[] = [];
  let running = false;
  let sessionPromise: Promise<KernelSession> | undefined;
  /** The id from `init`. Only read when the session is first created. */
  let requestedSessionId: string | undefined;
  /** Set after a WebAssembly trap or a WORKER_CRASHED reply. The module is no longer trusted, so no request runs. */
  let poisoned: string | undefined;
  /** The request now running, and the controller a cancel aborts. A WASM call cannot be stopped, but the phases between calls can. */
  let activeJob: { id: number; controller: AbortController } | undefined;

  const session = (): Promise<KernelSession> => {
    if (!sessionPromise) {
      sessionPromise = options.createSession(requestedSessionId).then((s) => {
        options.post({ type: 'ready', sessionId: s.sessionId });
        return s;
      });
      // A failed start is reported to each request as it runs; keep the rejection from going unhandled here.
      sessionPromise.catch(() => undefined);
    }
    return sessionPromise;
  };

  /** Answer a request without running it: the module is no longer trusted. */
  const refuse = (id: number): void => {
    options.post({
      type: 'response',
      id,
      ok: false,
      error: { code: 'WORKER_CRASHED', reason: 'WORKER_CRASHED', feature: 'kernel', message: `the worker stopped after a fault: ${poisoned}`, likelyCause: 'The kernel module faulted earlier. The client replaces the worker; no request runs on this one.' },
    });
  };

  const runOne = async (job: { id: number; method: SessionMethod; args: unknown[] }): Promise<void> => {
    if (poisoned !== undefined) {
      refuse(job.id);
      return;
    }
    // Acknowledge before anything can block: session creation, then the WASM call.
    options.post({ type: 'ack', id: job.id });
    const controller = new AbortController();
    activeJob = { id: job.id, controller };
    try {
      const s = await session();
      let value: unknown;
      switch (job.method) {
        case 'run':
          value = await s.run(job.args[0] as never, job.args[1] as string[], {});
          break;
        case 'release':
          value = await s.release(job.args[0] as string);
          break;
        case 'dispose':
          value = s.disposeSync();
          break;
        case 'stats':
          value = s.stats();
          break;
        case 'properties':
          value = s.properties(job.args[0] as string);
          break;
        case 'measure':
          value = s.measure(job.args[0] as string, job.args[1] as SubKind, job.args[2] as number);
          break;
        case 'distance':
          value = s.distance(job.args[0] as string, job.args[1] as SubKind, job.args[2] as number, job.args[3] as string, job.args[4] as SubKind, job.args[5] as number);
          break;
        case 'describe':
          value = s.describe(job.args[0] as string);
          break;
        case 'tessellate':
          value = s.tessellate(job.args[0] as string, job.args[1] as number, job.args[2] as number);
          break;
        case 'exportStep':
          value = s.exportStep(job.args[0] as string);
          break;
        case 'exportStepParts':
          value = s.exportStepParts(job.args[0] as { token: string; name: string }[], job.args[1] as string);
          break;
        case 'exportStlParts':
          value = s.exportStlParts(job.args[0] as string[], job.args[1] as number, job.args[2] as number | undefined);
          break;
        case 'importStep':
          value = s.importStep(job.args[0] as string);
          break;
        case 'exportStl':
          value = s.exportStl(job.args[0] as string, job.args[1] as number, job.args[2] as number | undefined);
          break;
        case 'importStl':
          value = s.importStl(job.args[0] as Uint8Array);
          break;
        case 'importFile':
          value = await s.importFile(job.args[0] as ImportFileRequest, {
            signal: controller.signal,
            progress: (phase, detail) => options.post({ type: 'progress', id: job.id, phase, ...(detail !== undefined ? { detail } : {}) }),
          });
          break;
        case 'inspectImport':
          value = await s.inspectImport(job.args[0] as ImportFileRequest['format'], job.args[1] as Uint8Array);
          break;
      }
      options.post({ type: 'response', id: job.id, ok: true, value }, transferablesOf(value));
    } catch (e) {
      const error = serializeError(e);
      if (error.reason === 'WORKER_CRASHED') poisoned = error.message;
      options.post({ type: 'response', id: job.id, ok: false, error });
    } finally {
      if (activeJob?.id === job.id) activeJob = undefined;
    }
  };

  const pump = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      while (queue.length > 0) {
        await yieldToEventLoop();
        const job = queue.shift();
        if (job) await runOne(job);
      }
    } finally {
      running = false;
    }
  };

  return {
    receive(message: ToWorker): void {
      if (message.type === 'init') {
        // Only before the session exists: an id cannot change under a live session.
        if (sessionPromise === undefined && typeof message.sessionId === 'string' && message.sessionId.length > 0) {
          requestedSessionId = message.sessionId;
        }
        return;
      }
      if (poisoned !== undefined && message.type === 'request') {
        refuse(message.id);
        return;
      }
      if (message.type === 'cancel') {
        if (activeJob?.id === message.id) {
          // Running: the phases of an import check the signal, so it stops at its next boundary. It is not dropped from here.
          activeJob.controller.abort();
          options.post({ type: 'cancel-ack', id: message.id, cancelled: false });
          return;
        }
        const at = queue.findIndex((j) => j.id === message.id);
        if (at >= 0) {
          queue.splice(at, 1);
          options.post({ type: 'cancel-ack', id: message.id, cancelled: true });
        } else {
          options.post({ type: 'cancel-ack', id: message.id, cancelled: false });
        }
        return;
      }
      if (!(SESSION_METHODS as readonly string[]).includes(message.method)) {
        options.post({
          type: 'response',
          id: message.id,
          ok: false,
          error: { code: 'INVALID_INPUT', reason: 'INVALID_INPUT', feature: 'protocol', message: `unknown method ${String(message.method)}`, likelyCause: 'The client sent a method this worker does not implement.' },
        });
        return;
      }
      queue.push({ id: message.id, method: message.method, args: message.args });
      void pump();
    },
    ready: () => session(),
  };
}
