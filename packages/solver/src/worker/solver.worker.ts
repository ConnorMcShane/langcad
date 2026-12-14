// Module worker entry. The planegcs WASM is a separate file, loaded from its own URL by Vite (?url), as ADR-001 requires.
import wasmUrl from '@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url';
import { loadPlanegcs } from '../planegcs';
import { SolverHost } from '../host';
import type { RequestMessage, ResponseMessage } from '../protocol';

const hostPromise = loadPlanegcs(wasmUrl).then((mod) => new SolverHost(mod));

self.onmessage = (ev: MessageEvent<RequestMessage>) => {
  const msg = ev.data;
  void hostPromise.then(
    (host) => {
      const reply: ResponseMessage = host.handle(msg);
      self.postMessage(reply);
    },
    (e: unknown) => {
      const reply: ResponseMessage = {
        id: msg.id,
        ok: false,
        error: `The solver could not start (${e instanceof Error ? e.message : String(e)}). The sketch is unchanged.`,
      };
      self.postMessage(reply);
    },
  );
};
