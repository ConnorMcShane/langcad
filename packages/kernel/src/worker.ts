/**
 * Kernel worker entry. Loads the WASM binary from its own URL (LGPL: a separate asset users can replace,
 * ADR-002) and serves requests through the dispatcher. Create it with `new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })`.
 */
import occtWasmUrl from 'occt-wasm/dist/occt-wasm.wasm?url';
import { libraryUrl } from '@cad/config/libraries';
import { createDispatcher } from './dispatch.js';
import { KernelSession } from './session.js';
import type { FromWorker, ToWorker } from './protocol.js';

/** Asked once: a worker keeps the library it started with. */
let url: Promise<string> | undefined;
const geometry = (): Promise<string> => (url ??= libraryUrl('geometry', new URL(occtWasmUrl, self.location.href).href, new URL(import.meta.env.BASE_URL, self.location.origin).href));

const dispatcher = createDispatcher({
  createSession: async (sessionId) => KernelSession.create({ wasm: await geometry(), ...(sessionId ? { sessionId } : {}) }),
  post: (message: FromWorker, transfer?: Transferable[]) => {
    (self as unknown as { postMessage(m: unknown, t?: Transferable[]): void }).postMessage(message, transfer ?? []);
  },
});

self.onmessage = (event: MessageEvent<ToWorker>) => {
  dispatcher.receive(event.data);
};
