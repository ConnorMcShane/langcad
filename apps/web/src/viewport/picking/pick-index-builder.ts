import { buildPickIndexData, type PickIndexData } from './bvh-index';
import type { PickIndexFailure, PickIndexReply, PickIndexRequest } from './pick-index.worker';

/**
 * Runs BVH builds off the main thread. Requests are queued into one worker and
 * answered by id. Where Worker is unavailable (Node tests, very old browsers),
 * the build runs synchronously, so the picking API is the same either way.
 */
export interface PickIndexBuilder {
  build(positions: Float32Array, indices: Uint32Array): Promise<PickIndexData>;
  readonly usesWorker: boolean;
  dispose(): void;
}

export function createPickIndexBuilder(): PickIndexBuilder {
  if (typeof Worker === 'undefined') return createSyncBuilder();
  let worker: Worker;
  try {
    worker = new Worker(new URL('./pick-index.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return createSyncBuilder();
  }
  let nextId = 1;
  const pending = new Map<number, { resolve(d: PickIndexData): void; reject(e: Error): void }>();
  const onMessage = (event: MessageEvent<PickIndexReply | PickIndexFailure>) => {
    const reply = event.data;
    const entry = pending.get(reply.id);
    if (!entry) return;
    pending.delete(reply.id);
    if (reply.ok) entry.resolve(reply.data);
    else entry.reject(new Error(reply.message));
  };
  const onError = (event: ErrorEvent) => {
    for (const entry of pending.values()) entry.reject(new Error(event.message || 'Picking worker failed.'));
    pending.clear();
  };
  worker.addEventListener('message', onMessage);
  worker.addEventListener('error', onError);
  return {
    usesWorker: true,
    build(positions, indices) {
      const id = nextId++;
      return new Promise<PickIndexData>((resolve, reject) => {
        pending.set(id, { resolve, reject });
        const request: PickIndexRequest = { id, positions: positions.slice(), indices: indices.slice() };
        worker.postMessage(request, [request.positions.buffer, request.indices.buffer]);
      });
    },
    dispose() {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      worker.terminate();
      for (const entry of pending.values()) entry.reject(new Error('Picking worker was disposed.'));
      pending.clear();
    },
  };
}

function createSyncBuilder(): PickIndexBuilder {
  return {
    usesWorker: false,
    build: (positions, indices) => {
      try {
        return Promise.resolve(buildPickIndexData(positions, indices));
      } catch (err) {
        return Promise.reject(err);
      }
    },
    dispose: () => undefined,
  };
}
