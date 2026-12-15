import { buildPickIndexData, type PickIndexData } from './bvh-index';
import type { PickIndexCancel, PickIndexFailure, PickIndexReply, PickIndexRequest } from './pick-index.worker';

/**
 * Runs BVH builds off the main thread. Requests are answered by id.
 *
 * - A new build for a key (a body) supersedes the older builds for that key:
 *   they are rejected with a SupersededError, and the worker is told to skip them.
 * - If the worker fails, its pending builds are rejected and the worker is
 *   discarded. The next build starts a fresh worker. If that fails too, that
 *   build is rejected. Nothing is retried in a loop.
 * - Where Worker is unavailable (Node tests, very old browsers), builds run
 *   synchronously, so the API is the same either way.
 */
export interface PickIndexBuilder {
  build(key: string, positions: Float32Array, indices: Uint32Array): Promise<PickIndexData>;
  readonly usesWorker: boolean;
  dispose(): void;
}

export interface PickIndexBuilderOptions {
  /** Creates the worker. Tests inject a fake. */
  createWorker?: () => Worker;
  /** Whether to use a worker at all. Defaults to whether the Worker class exists. */
  useWorker?: boolean;
}

/** The build was replaced by a newer build for the same body before it ran. */
export class SupersededError extends Error {
  constructor() {
    super('Picking index build was superseded.');
    this.name = 'SupersededError';
  }
}

interface Pending {
  key: string;
  resolve(d: PickIndexData): void;
  reject(e: Error): void;
}

export function createPickIndexBuilder(options: PickIndexBuilderOptions = {}): PickIndexBuilder {
  const useWorker = options.useWorker ?? typeof Worker !== 'undefined';
  if (!useWorker) return createSyncBuilder();
  const createWorker = options.createWorker ?? defaultCreateWorker;

  let worker: Worker | null = null;
  let nextId = 1;
  const pending = new Map<number, Pending>();
  const latestByKey = new Map<string, number>();
  let disposed = false;

  const onMessage = (event: MessageEvent<PickIndexReply | PickIndexFailure>) => {
    const reply = event.data;
    const entry = pending.get(reply.id);
    if (!entry) return;
    pending.delete(reply.id);
    if (latestByKey.get(entry.key) === reply.id) latestByKey.delete(entry.key);
    if (reply.ok) entry.resolve(reply.data);
    else entry.reject(new Error(reply.message));
  };

  const onError = (event: Event) => {
    const message = (event as ErrorEvent).message || 'Picking worker failed.';
    discardWorker(new Error(message));
  };

  /** Drops the current worker and rejects everything it had pending. The next build creates a new one. */
  function discardWorker(err: Error): void {
    const failed = worker;
    worker = null;
    if (failed) {
      failed.removeEventListener('message', onMessage as EventListener);
      failed.removeEventListener('error', onError);
      failed.terminate();
    }
    for (const entry of pending.values()) entry.reject(err);
    pending.clear();
    latestByKey.clear();
  }

  function ensureWorker(): Worker {
    if (worker) return worker;
    const created = createWorker();
    created.addEventListener('message', onMessage as EventListener);
    created.addEventListener('error', onError);
    worker = created;
    return created;
  }

  return {
    usesWorker: true,
    build(key, positions, indices) {
      if (disposed) return Promise.reject(new Error('Picking builder was disposed.'));
      const id = nextId++;
      return new Promise<PickIndexData>((resolve, reject) => {
        const older = latestByKey.get(key);
        if (older !== undefined) {
          const entry = pending.get(older);
          if (entry) {
            pending.delete(older);
            entry.reject(new SupersededError());
            worker?.postMessage({ cancel: older } satisfies PickIndexCancel);
          }
        }
        let target: Worker;
        try {
          target = ensureWorker();
        } catch (err) {
          reject(err instanceof Error ? err : new Error('Picking worker could not start.'));
          return;
        }
        latestByKey.set(key, id);
        pending.set(id, { key, resolve, reject });
        const request: PickIndexRequest = { id, positions: positions.slice(), indices: indices.slice() };
        try {
          target.postMessage(request, [request.positions.buffer, request.indices.buffer]);
        } catch (err) {
          pending.delete(id);
          latestByKey.delete(key);
          reject(err instanceof Error ? err : new Error('Picking request could not be sent.'));
        }
      });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      const old = worker;
      worker = null;
      if (old) {
        old.removeEventListener('message', onMessage as EventListener);
        old.removeEventListener('error', onError);
        old.terminate();
      }
      for (const entry of pending.values()) entry.reject(new Error('Picking worker was disposed.'));
      pending.clear();
      latestByKey.clear();
    },
  };
}

function defaultCreateWorker(): Worker {
  return new Worker(new URL('./pick-index.worker.ts', import.meta.url), { type: 'module' });
}

function createSyncBuilder(): PickIndexBuilder {
  return {
    usesWorker: false,
    build: (_key, positions, indices) => {
      try {
        return Promise.resolve(buildPickIndexData(positions, indices));
      } catch (err) {
        return Promise.reject(err);
      }
    },
    dispose: () => undefined,
  };
}
