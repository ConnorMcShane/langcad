/**
 * The typed client and the worker-side dispatcher, run in-process. The fake worker delivers messages
 * asynchronously and passes them through structuredClone with the transfer list, as a real worker does,
 * so a transferred buffer is detached on the sending side. The kernel behind it is the real one.
 */
import { describe, it, expect } from 'vitest';
import { KernelClient } from '../src/client.js';
import { createDispatcher, transferablesOf, type Dispatcher } from '../src/dispatch.js';
import { KernelSession } from '../src/session.js';
import { KernelError } from '../src/errors.js';
import type { FromWorker, ToWorker, WorkerLike } from '../src/protocol.js';
import type { ShapeToken } from '../src/contract.js';
import { close } from './helpers.js';

type Listener = (event: { data?: unknown; message?: string }) => void;

/** A worker whose messages cross a structured-clone boundary, one macrotask later. */
class FakeWorker implements WorkerLike {
  terminated = false;
  /** Client-to-worker messages as posted. */
  readonly sent: ToWorker[] = [];
  /** Worker-to-client messages that carried transferables, with whether their buffers were detached after posting. */
  readonly transfers: { type: string; count: number; detached: boolean }[] = [];
  readonly #listeners: Record<'message' | 'error', Listener[]> = { message: [], error: [] };
  readonly #dispatcher: Dispatcher;

  constructor() {
    this.#dispatcher = createDispatcher({
      createSession: () => KernelSession.create(),
      post: (message, transfer = []) => this.#fromWorker(message, transfer),
    });
  }

  postMessage(message: unknown, transfer: Transferable[] = []): void {
    if (this.terminated) return;
    const sent = message as ToWorker;
    this.sent.push(sent);
    const copy = structuredClone(message, { transfer }) as ToWorker;
    setTimeout(() => {
      if (!this.terminated) this.#dispatcher.receive(copy);
    }, 0);
  }

  #fromWorker(message: FromWorker, transfer: Transferable[]): void {
    if (this.terminated) return;
    const copy = structuredClone(message, { transfer }) as FromWorker;
    if (transfer.length > 0) {
      const buffers = transfer as ArrayBuffer[];
      this.transfers.push({ type: message.type, count: transfer.length, detached: buffers.every((b) => b.byteLength === 0) });
    }
    setTimeout(() => {
      if (this.terminated) return;
      for (const l of this.#listeners.message) l({ data: copy });
    }, 0);
  }

  terminate(): void {
    this.terminated = true;
  }

  addEventListener(type: 'message' | 'error', listener: Listener): void {
    this.#listeners[type].push(listener);
  }

  /** Simulate the worker dying. */
  crash(message = 'simulated crash'): void {
    for (const l of this.#listeners.error) l({ message });
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function newClient(workers: FakeWorker[] = [], onCrash?: (e: KernelError) => void): KernelClient {
  return new KernelClient({
    createWorker: () => {
      const w = new FakeWorker();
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
