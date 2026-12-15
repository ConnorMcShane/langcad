/**
 * The typed client and the worker-side dispatcher, run in-process. The fake worker delivers messages
 * asynchronously and passes them through structuredClone with the transfer list, as a real worker does,
 * so a transferred buffer is detached on the sending side. The kernel behind it is the real one.
 */
import { describe, it, expect } from 'vitest';
import { KernelClient } from '../src/client.js';
import { createDispatcher, transferablesOf, type Dispatcher } from '../src/dispatch.js';
import { OcctAdapter } from '../src/occt/adapter.js';
import { KernelSession } from '../src/session.js';
import { KernelError } from '../src/errors.js';
import type { FromWorker, ToWorker, WorkerLike } from '../src/protocol.js';
import type { ShapeToken } from '../src/contract.js';
import { close } from './helpers.js';

type Listener = (event: { data?: unknown; message?: string }) => void;

/** A worker whose messages cross a structured-clone boundary, one macrotask later. */
class FakeWorker implements WorkerLike {
  terminated = false;
  /** 'silent': the worker takes messages and never answers, and raises no error event, as a dead worker does. */
  readonly #silent: boolean;
  /** Delays responses (not acknowledgements), so a test can make a request take long after it started. */
  readonly #responseDelayMs: number;
  /** Acknowledges requests, then never answers them: a worker that stops in the middle of an operation. */
  readonly #dropResponses: boolean;
  /** Client-to-worker messages as posted. */
  readonly sent: ToWorker[] = [];
  /** Worker-to-client messages that carried transferables, with whether their buffers were detached after posting. */
  readonly transfers: { type: string; count: number; detached: boolean }[] = [];
  readonly #listeners: Record<'message' | 'error', Listener[]> = { message: [], error: [] };
  readonly #dispatcher: Dispatcher;

  /** `trapFirstRun` makes the first run reject with a WebAssembly trap, as a corrupt module would. */
  constructor(options: { trapFirstRun?: boolean; silent?: boolean; responseDelayMs?: number; dropResponses?: boolean } = {}) {
    this.#dropResponses = options.dropResponses ?? false;
    this.#silent = options.silent ?? false;
    this.#responseDelayMs = options.responseDelayMs ?? 0;
    this.#dispatcher = createDispatcher({
      createSession: async (sessionId) => {
        const session = await KernelSession.create(sessionId ? { sessionId } : {});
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
      post: (message, transfer = []) => this.#fromWorker(message, transfer),
    });
  }

  /** Worker-to-client messages as sent, in order. */
  readonly received: FromWorker[] = [];

  postMessage(message: unknown, transfer: Transferable[] = []): void {
    if (this.terminated) return;
    const sent = message as ToWorker;
    this.sent.push(sent);
    if (this.#silent) return;
    const copy = structuredClone(message, { transfer }) as ToWorker;
    setTimeout(() => {
      if (!this.terminated) this.#dispatcher.receive(copy);
    }, 0);
  }

  #fromWorker(message: FromWorker, transfer: Transferable[]): void {
    if (this.terminated) return;
    this.received.push(message);
    if (this.#dropResponses && message.type === 'response') return;
    const copy = structuredClone(message, { transfer }) as FromWorker;
    if (transfer.length > 0) {
      const buffers = transfer as ArrayBuffer[];
      this.transfers.push({ type: message.type, count: transfer.length, detached: buffers.every((b) => b.byteLength === 0) });
    }
    const delay = copy.type === 'response' ? this.#responseDelayMs : 0;
    setTimeout(() => {
      if (this.terminated) return;
      for (const l of this.#listeners.message) l({ data: copy });
    }, delay);
  }

  terminate(): void {
    this.terminated = true;
  }

  addEventListener(type: 'message' | 'error', listener: Listener): void {
    this.#listeners[type].push(listener);
  }

  /** Deliver a message to the client as if this worker had sent it, even after it was terminated. */
  emitRaw(data: unknown): void {
    for (const l of this.#listeners.message) l({ data });
  }

  /** Simulate the worker dying. */
  crash(message = 'simulated crash'): void {
    for (const l of this.#listeners.error) l({ message });
  }
}

/** A worker whose postMessage refuses the message, as it does for a value that cannot be cloned. */
class RefusingWorker extends FakeWorker {
  override postMessage(): void {
    throw Object.assign(new Error('[object Object] could not be cloned.'), { name: 'DataCloneError' });
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function newClient(workers: FakeWorker[] = [], onCrash?: (e: KernelError) => void, make: () => FakeWorker = () => new FakeWorker()): KernelClient {
  return new KernelClient({
    createWorker: () => {
      const w = make();
      workers.push(w);
      return w;
    },
    ...(onCrash ? { onCrash } : {}),
  });
}

describe('requests and responses', () => {
  it('concurrent requests resolve to their own results, and tokens carry the session id', async () => {
    const workers: FakeWorker[] = [];
    const client = newClient(workers);
    const [a, b] = await Promise.all([
      client.run({ op: 'box', x: 1, y: 2, z: 3 }, []),
      client.run({ op: 'box', x: 4, y: 5, z: 6 }, []),
    ]);
    expect(a.shape).not.toBe(b.shape);
    expect(a.shape.startsWith(`${client.sessionId}:`)).toBe(true);
    close((await client.properties(a.shape)).volume, 6, 1e-9);
    close((await client.properties(b.shape)).volume, 120, 1e-9);
    expect(client.inFlight).toBe(0);
    await client.dispose();
    expect(workers[0]!.terminated).toBe(true);
  });

  it('every request carries a distinct id', async () => {
    const workers: FakeWorker[] = [];
    const client = newClient(workers);
    await Promise.all([client.stats(), client.stats(), client.stats()]);
    const ids = workers[0]!.sent.filter((m): m is Extract<ToWorker, { type: 'request' }> => m.type === 'request').map((m) => m.id);
    expect(new Set(ids).size).toBe(3);
    await client.dispose();
  });
});

describe('cancellation', () => {
  it('a request still queued behind another is dropped: it rejects CANCELLED and builds nothing', async () => {
    const workers: FakeWorker[] = [];
    const client = newClient(workers);
    const ac = new AbortController();
    const first = client.run({ op: 'box', x: 1, y: 1, z: 1 }, []);
    const second = client.run({ op: 'box', x: 9, y: 9, z: 9 }, [], { signal: ac.signal });
    ac.abort();
    await expect(second).rejects.toMatchObject({ code: 'CANCELLED' });
    const r = await first;
    expect(r.shape).toBeDefined();
    expect((await client.stats()).tokens).toBe(1);
    await client.dispose();
  });

  it('a request that has already started is not cancelled: the cancel is refused and the result arrives', async () => {
    const workers: FakeWorker[] = [];
    const client = newClient(workers);
    const ac = new AbortController();
    const p = client.run({ op: 'box', x: 2, y: 2, z: 2 }, [], { signal: ac.signal });
    // The dispatcher dequeues a request on its next macrotask. Give it time to start, then cancel.
    await sleep(20);
    ac.abort();
    const r = await p;
    expect(workers[0]!.sent.some((m) => m.type === 'cancel')).toBe(true);
    close((await client.properties(r.shape)).volume, 8, 1e-9);
    await client.dispose();
  });

  it('a signal that is already aborted rejects without sending a request', async () => {
    const workers: FakeWorker[] = [];
    const client = newClient(workers);
    const ac = new AbortController();
    ac.abort();
    await expect(client.run({ op: 'box', x: 1, y: 1, z: 1 }, [], { signal: ac.signal })).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(workers.length === 0 || workers[0]!.sent.length === 0).toBe(true);
    await client.dispose();
  });
});

describe('transferables', () => {
  it('a tessellation returns its typed arrays by transfer: the worker side is detached', async () => {
    const workers: FakeWorker[] = [];
    const client = newClient(workers);
    const box = await client.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const t = await client.tessellate(box.shape, 0.1, 0.5);
    expect(t.positions.byteLength).toBeGreaterThan(0);
    expect(t.triangleCount).toBe(12);
    const tess = workers[0]!.transfers.filter((x) => x.type === 'response');
    expect(tess.length).toBeGreaterThan(0);
    expect(tess.every((x) => x.detached)).toBe(true);
    await client.dispose();
  });

  it('importStl moves a whole buffer to the worker; a view into a larger buffer is copied and leaves that buffer usable', async () => {
    const workers: FakeWorker[] = [];
    const client = newClient(workers);
    const box = await client.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const bytes = await client.exportStl(box.shape, 0.1);
    const big = new Uint8Array(bytes.byteLength + 16);
    big.set(bytes, 8);
    const view = big.subarray(8, 8 + bytes.byteLength);
    const back = await client.importStl(view);
    expect(big.buffer.byteLength).toBe(big.byteLength);
    close((await client.properties(back)).volume, 4000, 1e-6);

    const whole = new Uint8Array(bytes);
    const imported = await client.importStl(whole);
    expect(whole.buffer.byteLength).toBe(0);
    close((await client.properties(imported)).volume, 4000, 1e-6);
    await client.dispose();
  });

  it('transferablesOf finds the buffers under plain objects and arrays', () => {
    const a = new Float32Array(4);
    const b = new Uint32Array(2);
    expect(transferablesOf({ x: a, list: [b, { deep: new ArrayBuffer(8) }] })).toHaveLength(3);
    expect(transferablesOf({ n: 1, s: 'text' })).toEqual([]);
  });
});

describe('crash recovery', () => {
  it('a crash fails in-flight requests with WORKER_CRASHED, reports it, and the next call starts a fresh worker and session', async () => {
    const workers: FakeWorker[] = [];
    const crashes: KernelError[] = [];
    const client = newClient(workers, (e) => crashes.push(e));
    const first = await client.run({ op: 'box', x: 1, y: 2, z: 3 }, []);
    const oldSession = client.sessionId;
    const inflight = client.run({ op: 'box', x: 5, y: 5, z: 5 }, []);
    workers[0]!.crash();
    await expect(inflight).rejects.toMatchObject({ code: 'WORKER_CRASHED', reason: 'WORKER_CRASHED' });
    expect(client.crashes).toBe(1);
    expect(crashes).toHaveLength(1);
    expect(crashes[0]!.code).toBe('WORKER_CRASHED');
    expect(workers[0]!.terminated).toBe(true);
    // ADR-006: the replacement worker has its own session. Until the next call starts it, there is no session.
    expect(client.sessionId).toBe('');

    const next = await client.run({ op: 'box', x: 2, y: 2, z: 2 }, []);
    expect(workers).toHaveLength(2);
    expect(client.sessionId).not.toBe(oldSession);
    close((await client.properties(next.shape)).volume, 8, 1e-9);
    // A token from before the crash is gone with its session.
    await expect(client.properties(first.shape as ShapeToken)).rejects.toMatchObject({ code: 'UNKNOWN_TOKEN' });
    await client.dispose();
  });
});

describe('dispose', () => {
  it('after dispose, calls are refused and the worker is stopped', async () => {
    const workers: FakeWorker[] = [];
    const client = newClient(workers);
    await client.run({ op: 'box', x: 1, y: 1, z: 1 }, []);
    await client.dispose();
    expect(workers[0]!.terminated).toBe(true);
    await expect(client.run({ op: 'box', x: 1, y: 1, z: 1 }, [])).rejects.toMatchObject({ code: 'UNKNOWN_TOKEN' });
  });
});

describe('dispatcher', () => {
  it('an unknown method is refused as INVALID_INPUT with a response, not an exception', async () => {
    const posted: FromWorker[] = [];
    const d = createDispatcher({ createSession: () => KernelSession.create(), post: (m) => posted.push(m) });
    d.receive({ type: 'request', id: 7, method: 'explode' as never, args: [] });
    const reply = posted.find((m) => m.type === 'response' && m.id === 7);
    expect(reply).toBeDefined();
    expect(reply).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT', feature: 'protocol' } });
  });

  it('a cancel for an id that is not queued is acknowledged with cancelled: false', () => {
    const posted: FromWorker[] = [];
    const d = createDispatcher({ createSession: () => KernelSession.create(), post: (m) => posted.push(m) });
    d.receive({ type: 'cancel', id: 99 });
    expect(posted).toEqual([{ type: 'cancel-ack', id: 99, cancelled: false }]);
  });
});

describe('review fixes: transport and recovery', () => {
  it('a postMessage that throws fails the request with a typed error, leaves nothing pending, and a later abort sends nothing', async () => {
    const workers: FakeWorker[] = [];
    const client = newClient(workers, undefined, () => new RefusingWorker());
    const ac = new AbortController();
    const err = await client.run({ op: 'box', x: 1, y: 1, z: 1 }, [], { signal: ac.signal }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(KernelError);
    expect((err as KernelError).reason).toBe('INVALID_INPUT');
    expect((err as KernelError).feature).toBe('run');
    expect(client.inFlight).toBe(0);
    ac.abort();
    expect(workers[0]!.sent.filter((m) => m.type === 'cancel')).toHaveLength(0);
    await client.dispose();
  });

  it('importStl on a SharedArrayBuffer view copies it, because a SharedArrayBuffer cannot be transferred', async () => {
    const workers: FakeWorker[] = [];
    const client = newClient(workers);
    const box = await client.run({ op: 'box', x: 20, y: 20, z: 10 }, []);
    const bytes = await client.exportStl(box.shape, 0.1);
    const shared = new SharedArrayBuffer(bytes.byteLength);
    const view = new Uint8Array(shared);
    view.set(bytes);
    const token = await client.importStl(view);
    close((await client.properties(token)).volume, 4000, 1e-6);
    // The shared bytes are still there for the caller.
    expect(view.byteLength).toBe(bytes.byteLength);
    await client.dispose();
  });

  it('a late ready from a terminated worker cannot change the session id of the current worker', async () => {
    const workers: FakeWorker[] = [];
    const client = newClient(workers);
    await client.run({ op: 'box', x: 1, y: 1, z: 1 }, []);
    const oldSession = client.sessionId;
    workers[0]!.crash();
    await client.run({ op: 'box', x: 1, y: 1, z: 1 }, []);
    const current = client.sessionId;
    expect(current).not.toBe(oldSession);
    // The old worker is still wired to the client. Its late message must be ignored.
    workers[0]!.emitRaw({ type: 'ready', sessionId: 'stale-session' });
    expect(client.sessionId).toBe(current);
    await client.dispose();
  });

  it('a WebAssembly trap is WORKER_CRASHED: the request fails, the worker is replaced, and the next call works', async () => {
    const workers: FakeWorker[] = [];
    const crashes: KernelError[] = [];
    // Only the first worker traps; its replacement must be healthy.
    let made = 0;
    const client = newClient(workers, (e) => crashes.push(e), () => new FakeWorker({ trapFirstRun: made++ === 0 }));
    const err = await client.run({ op: 'box', x: 2, y: 2, z: 2 }, []).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(KernelError);
    expect((err as KernelError).code).toBe('WORKER_CRASHED');
    expect(client.crashes).toBe(1);
    expect(crashes).toHaveLength(1);
    expect(workers[0]!.terminated).toBe(true);
    const next = await client.run({ op: 'box', x: 2, y: 2, z: 2 }, []);
    expect(workers).toHaveLength(2);
    close((await client.properties(next.shape)).volume, 8, 1e-9);
    await client.dispose();
  });

  it('requests queued behind a trapped request are refused as WORKER_CRASHED, not run on the faulty module', async () => {
    const workers: FakeWorker[] = [];
    const client = newClient(workers, undefined, () => new FakeWorker({ trapFirstRun: true }));
    const first = client.run({ op: 'box', x: 1, y: 1, z: 1 }, []).then(() => null, (e: unknown) => e);
    const second = client.run({ op: 'box', x: 2, y: 2, z: 2 }, []).then(() => null, (e: unknown) => e);
    const [a, b] = await Promise.all([first, second]);
    expect((a as KernelError).code).toBe('WORKER_CRASHED');
    expect((b as KernelError).code).toBe('WORKER_CRASHED');
    expect(client.crashes).toBe(1);
    await client.dispose();
  });
});

describe('review fixes: worker side', () => {
  it('after a trap, the dispatcher refuses every later request without running it', async () => {
    const posted: FromWorker[] = [];
    let runs = 0;
    const d = createDispatcher({
      createSession: async () => {
        const session = await KernelSession.create();
        const real = session.run.bind(session);
        (session as unknown as { run: KernelSession['run'] }).run = (op, inputs, o) => {
          runs++;
          if (runs === 1) return Promise.reject(new WebAssembly.RuntimeError('memory access out of bounds'));
          return real(op, inputs, o);
        };
        return session;
      },
      post: (m) => posted.push(m),
    });
    const responses = () => posted.filter((m): m is Extract<FromWorker, { type: 'response' }> => m.type === 'response');
    // Wait on the observable event (a reply for each request), not on a fixed delay: WASM session creation
    // takes a variable time under load, so a fixed delay made this test flaky.
    const until = async (done: () => boolean) => {
      for (let i = 0; i < 1000 && !done(); i++) await new Promise((r) => setTimeout(r, 5));
    };
    d.receive({ type: 'request', id: 1, method: 'run', args: [{ op: 'box', x: 1, y: 1, z: 1 }, []] });
    await until(() => responses().some((r) => r.id === 1));
    d.receive({ type: 'request', id: 2, method: 'run', args: [{ op: 'box', x: 1, y: 1, z: 1 }, []] });
    await until(() => responses().some((r) => r.id === 2));
    expect(runs).toBe(1);
    expect(responses().map((r) => (r.ok ? 'ok' : r.error.reason))).toEqual(['WORKER_CRASHED', 'WORKER_CRASHED']);
  });

  it('an OCCT adapter call that traps maps to WORKER_CRASHED with the feature named', async () => {
    const adapter = await OcctAdapter.create();
    try {
      let caught: unknown;
      try {
        adapter.run('fillet', () => {
          throw new WebAssembly.RuntimeError('unreachable');
        });
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(KernelError);
      expect((caught as KernelError).reason).toBe('WORKER_CRASHED');
      expect((caught as KernelError).feature).toBe('fillet');
      expect((caught as KernelError).message).toContain('unreachable');
    } finally {
      adapter.dispose();
    }
  });
});

describe('session identity and release (ADR-006)', () => {
  it('the first message to a worker names its session; every token and result carries that id, and no second init is sent', async () => {
    const workers: FakeWorker[] = [];
    const client = newClient(workers);
    // Reading the id starts no worker.
    expect(client.sessionId).toBe('');
    expect(workers).toHaveLength(0);
    const r = await client.run({ op: 'box', x: 1, y: 2, z: 3 }, []);
    const id = client.sessionId;
    expect(id).not.toBe('');
    const again = await client.run({ op: 'box', x: 1, y: 1, z: 1 }, []);
    expect(workers[0]!.sent[0]).toEqual({ type: 'init', sessionId: id });
    expect(workers[0]!.sent.filter((m) => m.type === 'init')).toHaveLength(1);
    expect(client.sessionId).toBe(id);
    expect(r.shape.startsWith(`${id}:`)).toBe(true);
    expect(again.shape.startsWith(`${id}:`)).toBe(true);
    // Every result carries the bounds of its body (ADR-006).
    expect(r.bounds.min).toEqual([0, 0, 0]);
    close(r.bounds.max[0], 1, 1e-9);
    close(r.bounds.max[1], 2, 1e-9);
    close(r.bounds.max[2], 3, 1e-9);
    await client.dispose();
  });

  it('releasing a token twice, or after the worker restarted, is a no-op rather than an error', async () => {
    const workers: FakeWorker[] = [];
    const client = newClient(workers);
    const r = await client.run({ op: 'box', x: 1, y: 1, z: 1 }, []);
    await client.release(r.shape);
    await expect(client.release(r.shape)).resolves.toBeUndefined();
    workers[0]!.crash();
    await expect(client.release(r.shape)).resolves.toBeUndefined();
    await client.dispose();
  });

  it('after dispose, release resolves: every token is gone with the client', async () => {
    const client = newClient();
    const r = await client.run({ op: 'box', x: 1, y: 1, z: 1 }, []);
    await client.dispose();
    await expect(client.release(r.shape)).resolves.toBeUndefined();
    expect(client.sessionId).toBe('');
  });
});

describe('silent workers and limits', () => {
  /** A client whose n-th worker is built by `make(n)`, with short limits so the tests run quickly. */
  function timed(make: (n: number) => FakeWorker, limits: { ackTimeoutMs?: number; operationTimeoutMs?: number }) {
    const workers: FakeWorker[] = [];
    const crashes: KernelError[] = [];
    const client = new KernelClient({
      createWorker: () => {
        const w = make(workers.length);
        workers.push(w);
        return w;
      },
      onCrash: (e) => crashes.push(e),
      ...limits,
    });
    return { client, workers, crashes };
  }

  it('a worker that never acknowledges is stopped after the ack limit, and its request fails with WORKER_CRASHED', async () => {
    const { client, workers, crashes } = timed((n) => new FakeWorker({ silent: n === 0 }), { ackTimeoutMs: 100, operationTimeoutMs: 5000 });
    const started = Date.now();
    await expect(client.run({ op: 'box', x: 1, y: 2, z: 3 }, [])).rejects.toMatchObject({ code: 'WORKER_CRASHED', reason: 'WORKER_CRASHED' });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(workers[0]!.terminated).toBe(true);
    expect(crashes).toHaveLength(1);
    expect(crashes[0]!.message).toContain('did not start the request within');
    expect(client.sessionId).toBe('');
    // The next call starts a fresh worker, which answers.
    const next = await client.run({ op: 'box', x: 2, y: 2, z: 2 }, []);
    expect(next.shape).toMatch(/:\d+$/);
    expect(workers).toHaveLength(2);
  });

  it('a worker that acknowledges and then stops is stopped after the operation limit, not the ack limit', async () => {
    const { client, workers, crashes } = timed((n) => new FakeWorker({ dropResponses: n === 0 }), { ackTimeoutMs: 1000, operationTimeoutMs: 150 });
    await expect(client.run({ op: 'box', x: 1, y: 2, z: 3 }, [])).rejects.toMatchObject({ code: 'WORKER_CRASHED' });
    expect(workers[0]!.terminated).toBe(true);
    expect(crashes[0]!.message).toContain('did not finish the operation within');
  });

  it('a healthy operation longer than the ack limit is not stopped, and a request queued behind it is not either', async () => {
    // Responses take 300 ms; the ack limit is 120 ms. The first request is acknowledged at once, so only the operation
    // limit applies to it. The second waits in the queue: its ack limit starts only when it becomes the oldest.
    const { client, workers, crashes } = timed(() => new FakeWorker({ responseDelayMs: 300 }), { ackTimeoutMs: 120, operationTimeoutMs: 5000 });
    const [a, b] = await Promise.all([
      client.run({ op: 'box', x: 1, y: 2, z: 3 }, []),
      client.run({ op: 'box', x: 4, y: 5, z: 6 }, []),
    ]);
    expect(a.shape).not.toBe(b.shape);
    expect(workers).toHaveLength(1);
    expect(crashes).toHaveLength(0);
  });

  it('reading the session id and releasing a token after a crash start no worker', async () => {
    const { client, workers } = timed(() => new FakeWorker(), { ackTimeoutMs: 3000, operationTimeoutMs: 5000 });
    const first = await client.run({ op: 'box', x: 1, y: 2, z: 3 }, []);
    workers[0]!.crash();
    expect(client.sessionId).toBe('');
    await client.release(first.shape);
    expect(workers).toHaveLength(1);
    expect(client.sessionId).toBe('');
  });
});

describe('worker acknowledgement', () => {
  it('the worker acknowledges each request before it answers, so the client can tell a busy worker from a dead one', async () => {
    const workers: FakeWorker[] = [];
    const client = newClient(workers);
    await client.run({ op: 'box', x: 1, y: 2, z: 3 }, []);
    const w = workers[0]!;
    const sentIds = w.sent.filter((m) => m.type === 'request').map((m) => (m as { id: number }).id);
    expect(sentIds).toHaveLength(1);
    expect(w.received.filter((m) => m.type === 'ack').map((m) => m.id)).toEqual(sentIds);
  });
});
