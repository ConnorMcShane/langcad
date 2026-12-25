// Module worker entry. The planegcs WASM is a separate file, loaded from its own URL by Vite (?url), as ADR-001 requires.
import wasmUrl from '@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url';
import { libraryUrl } from '@cad/config/libraries';
import { loadPlanegcs } from '../planegcs';
import { SolverHost } from '../host';
import type { RequestMessage, WorkerMessage } from '../protocol';

// The module is loaded on first use and recreated by the host after a WASM abort.
const host = new SolverHost(async () => loadPlanegcs(await libraryUrl('sketches', new URL(wasmUrl, self.location.href).href, new URL(import.meta.env.BASE_URL, self.location.origin).href)));

self.onmessage = (ev: MessageEvent<RequestMessage>) => {
  // The acknowledgement tells the client this request has started, so its time limit starts now (client.ts).
  const accepted = (id: number) => self.postMessage({ id, ack: true } satisfies WorkerMessage);
  void host.handle(ev.data, accepted).then((reply) => {
    self.postMessage(reply);
  });
};
