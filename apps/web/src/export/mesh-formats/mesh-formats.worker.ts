// The GLB and OBJ writers in a worker (P7-05): the main thread sends each body's triangles and gets the file back. Buffers
// are transferred both ways, so a large model is not copied. Requests and replies are plain messages.
import { writeMeshFormat, type MeshFormatRequest } from '@cad/engine/files/writers';

export type MeshFormatReply = { readonly ok: true; readonly bytes: ArrayBuffer } | { readonly ok: false; readonly message: string };

// In a worker, answer each request. In other contexts (tests, the main thread) this module does nothing.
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
