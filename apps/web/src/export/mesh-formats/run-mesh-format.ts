// Runs the GLB and OBJ writers off the main thread (P7-05), as the 3MF runner does. A new worker is made for each export and
// ends when it answers, or when the export is cancelled, which terminates it at once. Where there is no Worker (tests), the
// same writer runs in place.
import { writeMeshFormat, type MeshFormatRequest } from '@cad/engine/files/writers';
import type { MeshFormatReply } from './mesh-formats.worker';

/** Makes the file's bytes for a request. The export passes this in; the default is the worker. */
export type MeshFormatRunner = (request: MeshFormatRequest, signal?: AbortSignal) => Promise<Uint8Array>;

/** Raised when the signal aborts before the file is written. */
export class MeshFormatCancelled extends Error {
  constructor() {
    super('cancelled');
    this.name = 'MeshFormatCancelled';
  }
}

export const runMeshFormatInWorker: MeshFormatRunner = (request, signal) => {
  if (typeof Worker === 'undefined') {
    // No worker (tests): the same writer runs here, and an export cancelled before it starts writes nothing.
    if (signal?.aborted) return Promise.reject(new MeshFormatCancelled());
    try {
      return Promise.resolve(writeMeshFormat(request));
    } catch (e) {
      return Promise.reject(e);
    }
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new MeshFormatCancelled());
      return;
    }
    const worker = new Worker(new URL('./mesh-formats.worker.ts', import.meta.url), { type: 'module' });
    const finish = () => {
      worker.terminate();
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      finish();
      reject(new MeshFormatCancelled());
    };
    signal?.addEventListener('abort', onAbort);
    worker.onmessage = (event: MessageEvent<MeshFormatReply>) => {
      finish();
      const reply = event.data;
      if (reply.ok) resolve(new Uint8Array(reply.bytes));
      else reject(new Error(reply.message));
    };
    worker.onerror = (event) => {
      finish();
      reject(new Error(event.message || 'the mesh file worker stopped'));
    };
    const transfer = request.parts.flatMap((p) => [p.positions.buffer, p.normals.buffer, p.indices.buffer]);
    worker.postMessage(request, transfer as ArrayBuffer[]);
  });
};
