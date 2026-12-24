// The 3MF writer in a worker (P2-05): the main thread sends each body's binary STL and gets the zip back, so welding
// and compressing a large model never blocks the page. Requests and replies are plain messages; buffers are transferred.
import { buildThreeMf, weldBinaryStl, type ThreeMfPart } from './threemf';

export interface ThreeMfRequest {
  readonly parts: readonly { readonly name: string; readonly stl: ArrayBuffer; readonly color?: string }[];
  readonly application: string;
  readonly title: string;
}

export type ThreeMfReply = { readonly ok: true; readonly bytes: ArrayBuffer } | { readonly ok: false; readonly message: string };

/** Builds the file for a request. Exported so the same code runs in tests without a worker. */
export async function writeThreeMf(request: ThreeMfRequest): Promise<Uint8Array> {
  const parts: ThreeMfPart[] = request.parts.map((p) => ({ name: p.name, ...(p.color ? { color: p.color } : {}), mesh: weldBinaryStl(new Uint8Array(p.stl)) }));
  return buildThreeMf({ parts, application: request.application, title: request.title });
}

// In a worker, answer each request. In other contexts (tests, the main thread) this module only exports the function.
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
