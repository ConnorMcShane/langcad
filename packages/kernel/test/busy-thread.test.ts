// The watchdog of the client when its own thread was busy: a message of the worker waits in the queue, so the worker is not silent.
import { expect, it } from 'vitest';
import { KernelClient } from '../src/client.js';
import type { WorkerLike } from '../src/protocol.js';
import { soon } from '../src/soon.js';

it('a worker whose word waits while this thread is busy is not taken for a stopped one', async () => {
  const crashes: unknown[] = [];
  let tell: ((event: { data?: unknown }) => void) | undefined;
  const worker = {
    addEventListener: (type: string, listener: (event: { data?: unknown }) => void) => {
      if (type === 'message') tell = listener;
    },
    postMessage: (message: { type: string; id: number }) => {
      if (message.type !== 'request') return;
      // It starts at once, and the work keeps this thread for longer than the limit.
      soon(() => {
        soon(() => tell?.({ data: { type: 'ack', id: message.id } }));
        const end = performance.now() + 80;
        while (performance.now() < end);
      });
    },
    terminate: () => undefined,
  } as unknown as WorkerLike;
  const client = new KernelClient({ createWorker: () => worker, ackTimeoutMs: 30, onCrash: (e) => void crashes.push(e) });
  void client.run({} as never, []).catch(() => undefined);
  await new Promise((r) => setTimeout(r, 200));
  expect(crashes).toEqual([]);
});
