// A message endpoint that runs the solver in this thread, through the same SolverHost as the worker. For Node code and
// tests: a client over this endpoint behaves as over the worker (acknowledgements, time limits, restarts), except that a
// planegcs call blocks the thread it runs on. The planegcs module is loaded once and shared by every endpoint.

import type { MessageEndpoint } from './client';
import { SolverHost } from './host';
import { loadPlanegcs, type PgModule } from './planegcs';
import type { RequestMessage } from './protocol';

let sharedModule: Promise<PgModule> | null = null;

function module(): Promise<PgModule> {
  if (!sharedModule) {
    sharedModule = loadPlanegcs().catch((e: unknown) => {
      sharedModule = null;
      throw e;
    });
  }
  return sharedModule;
}

/** A new endpoint with its own host. Each call is acknowledged when it starts and answered on a later macrotask. */
export function createInProcessSolverEndpoint(): MessageEndpoint {
  const host = new SolverHost(module);
  const endpoint: MessageEndpoint = {
    onmessage: null,
    postMessage(message: unknown): void {
      const accepted = (id: number) => endpoint.onmessage?.({ data: { id, ack: true } });
      void host.handle(message as RequestMessage, accepted).then((reply) => {
        setTimeout(() => endpoint.onmessage?.({ data: reply }), 0);
      });
    },
    terminate(): void {
      endpoint.onmessage = null;
    },
  };
  return endpoint;
}
