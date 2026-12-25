// Runs the 3MF writer off the main thread (P2-05). A new worker is made for each export and ends when it answers, or when
// the export is cancelled, which terminates it at once. Where there is no Worker (tests), the same writer runs in place.
import { writeThreeMf, type ThreeMfRequest } from '@cad/engine/files/writers';
import type { ThreeMfReply } from './threemf.worker';

/** Makes the 3MF bytes for a request. The export passes this in; the default is the worker. */
export type ThreeMfRunner = (request: ThreeMfRequest, signal?: AbortSignal) => Promise<Uint8Array>;

/** Raised when the signal aborts before the file is written. */
export class ThreeMfCancelled extends Error {
  constructor() {
    super('cancelled');
    this.name = 'ThreeMfCancelled';
  }
}

export const runThreeMfInWorker: ThreeMfRunner = (request, signal) => {
  if (typeof Worker === 'undefined') return writeThreeMf(request);
  return new Promise<Uint8Array>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ThreeMfCancelled());
      return;
    }
    const worker = new Worker(new URL('./threemf.worker.ts', import.meta.url), { type: 'module' });
    const finish = () => {
      worker.terminate();
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      finish();
      reject(new ThreeMfCancelled());
    };
    signal?.addEventListener('abort', onAbort);
    worker.onmessage = (event: MessageEvent<ThreeMfReply>) => {
      finish();
      const reply = event.data;
      if (reply.ok) resolve(new Uint8Array(reply.bytes));
      else reject(new Error(reply.message));
    };
    worker.onerror = (event) => {
      finish();
      reject(new Error(event.message || 'the 3MF worker stopped'));
    };
    const transfer = request.parts.map((p) => p.stl);
    worker.postMessage(request, transfer);
  });
};
