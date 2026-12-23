// The GLB and OBJ writers in a worker (P7-05): the main thread sends each body's triangles and gets the file back. Buffers
// are transferred both ways, so a large model is not copied. Requests and replies are plain messages.
import type { MeshPart } from './mesh';
import { writeGlb } from './glb';
import { writeObj } from './obj';

export interface MeshFormatRequest {
  readonly format: 'glb' | 'obj';
  readonly parts: readonly MeshPart[];
  /** The application's name, written into the file's generator field. */
  readonly generator: string;
  /** The project's name, written as a comment in OBJ. */
  readonly title: string;
}

export type MeshFormatReply = { readonly ok: true; readonly bytes: ArrayBuffer } | { readonly ok: false; readonly message: string };

/** Builds the file for a request. Exported so the same code runs in tests without a worker. */
export function writeMeshFormat(request: MeshFormatRequest): Uint8Array {
  if (request.format === 'glb') return writeGlb(request.parts, { generator: request.generator });
  return writeObj(request.parts, { title: request.title });
}

// In a worker, answer each request. In other contexts (tests, the main thread) this module only exports the function.
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = (event: MessageEvent<MeshFormatRequest>) => {
    try {
      const bytes = writeMeshFormat(event.data);
      const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const reply: MeshFormatReply = { ok: true, bytes: copy };
      self.postMessage(reply, [copy]);
    } catch (e) {
      const reply: MeshFormatReply = { ok: false, message: e instanceof Error ? e.message : String(e) };
      self.postMessage(reply);
    }
  };
}
