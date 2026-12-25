/**
 * An in-process stand-in for the kernel worker, for tests in Node. It runs the real dispatcher and the real
 * kernel in this thread. Messages cross a structured-clone boundary and arrive one macrotask later, as they
 * do with a real worker, so transfers and ordering behave the same. Test-only: production code never imports
 * this module. Exported as `@cad/kernel/testing`.
 */
import { soon } from '../soon.js';
import { KernelClient, type KernelClientOptions } from '../client.js';
import { createDispatcher, type Dispatcher } from '../dispatch.js';
import type { FromWorker, ToWorker, WorkerLike } from '../protocol.js';
import { KernelSession } from '../session.js';

type Listener = (event: { data?: unknown; message?: string }) => void;

export interface InProcessWorkerOptions {
  /** Makes the first run reject with a WebAssembly trap, as a corrupt module would. */
  trapFirstRun?: boolean;
}

export class InProcessWorker implements WorkerLike {
  terminated = false;
  /** Client-to-worker messages as posted, in order. */
  readonly sent: ToWorker[] = [];
  /** Live sessions this worker created (one per worker, at most). */
  readonly sessions: KernelSession[] = [];
  readonly #listeners: Record<'message' | 'error', Listener[]> = { message: [], error: [] };
  readonly #dispatcher: Dispatcher;

  constructor(options: InProcessWorkerOptions = {}) {
    this.#dispatcher = createDispatcher({
      createSession: async (sessionId) => {
        const session = await KernelSession.create(sessionId ? { sessionId } : {});
        this.sessions.push(session);
        if (options.trapFirstRun) {
          const real = session.run.bind(session);
          let armed = true;
          (session as unknown as { run: KernelSession['run'] }).run = (op, inputs, o) => {
            if (armed) {
              armed = false;
              return Promise.reject(new WebAssembly.RuntimeError('unreachable'));
            }
            return real(op, inputs, o);
          };
        }
        return session;
      },
      post: (message: FromWorker, transfer = []) => this.#fromWorker(message, transfer),
    });
  }

  /** True after silentDeath: the worker takes nothing and answers nothing, and raises no error event. */
  dead = false;

  postMessage(message: unknown, transfer: Transferable[] = []): void {
    if (this.terminated || this.dead) return;
    const sent = message as ToWorker;
    this.sent.push(sent);
    const copy = structuredClone(message, { transfer }) as ToWorker;
    soon(() => {
      if (!this.terminated) this.#dispatcher.receive(copy);
    });
  }

  #fromWorker(message: FromWorker, transfer: Transferable[]): void {
    if (this.terminated || this.dead) return;
    const copy = structuredClone(message, { transfer }) as FromWorker;
    soon(() => {
      if (this.terminated) return;
      for (const l of this.#listeners.message) l({ data: copy });
    });
  }

  terminate(): void {
    this.terminated = true;
    for (const s of this.sessions) s.disposeSync();
  }

  addEventListener(type: 'message' | 'error', listener: Listener): void {
    this.#listeners[type].push(listener);
  }

  /** Simulates the worker dying outside a request, as an out-of-memory kill would. */
  crash(message = 'simulated crash'): void {
    for (const l of this.#listeners.error) l({ message });
  }

  /**
   * Simulates a worker that stops without any error event, as a worker that closes itself or is killed does. Nothing
   * more is delivered, so only the client's time limits can tell it has gone.
   */
  silentDeath(): void {
    this.dead = true;
  }
}

export interface InProcessClient {
  readonly client: KernelClient;
  /** Every worker the client has started, oldest first. */
  readonly workers: InProcessWorker[];
}

/** A KernelClient whose worker is an InProcessWorker. Each restart creates a new one, and is recorded in `workers`. */
export function createInProcessClient(options: Omit<KernelClientOptions, 'createWorker'> & InProcessWorkerOptions = {}): InProcessClient {
  const workers: InProcessWorker[] = [];
  const { trapFirstRun, ...clientOptions } = options;
  const client = new KernelClient({
    ...clientOptions,
    createWorker: () => {
      const w = new InProcessWorker(trapFirstRun ? { trapFirstRun } : {});
      workers.push(w);
      return w;
    },
  });
  return { client, workers };
}
