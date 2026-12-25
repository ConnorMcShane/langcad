// The 3MF writer in a worker (P2-05): the main thread sends each body's binary STL and gets the zip back, so welding
// and compressing a large model never blocks the page. Requests and replies are plain messages; buffers are transferred.
import { writeThreeMf, type ThreeMfRequest } from '@cad/engine/files/writers';

export type ThreeMfReply = { readonly ok: true; readonly bytes: ArrayBuffer } | { readonly ok: false; readonly message: string };

// In a worker, answer each request. In other contexts (tests, the main thread) this module does nothing.
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = (event: MessageEvent<ThreeMfRequest>) => {
    writeThreeMf(event.data).then(
      (bytes) => {
        const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        const reply: ThreeMfReply = { ok: true, bytes: copy };
        self.postMessage(reply, [copy]);
      },
      (e: unknown) => {
        const reply: ThreeMfReply = { ok: false, message: e instanceof Error ? e.message : String(e) };
        self.postMessage(reply);
      },
    );
  };
}
