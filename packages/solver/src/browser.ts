// The browser's endpoint for the solver worker. Only this file creates the Worker, so the bundler finds the worker
// module from this package, as it does for the kernel. Node code and tests never call it.

import type { MessageEndpoint } from './client';

export function createBrowserSolverEndpoint(): MessageEndpoint {
  const worker = new Worker(new URL('./worker/solver.worker.ts', import.meta.url), { type: 'module' });
  const endpoint: MessageEndpoint = {
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage: (m: unknown) => worker.postMessage(m),
    terminate: () => worker.terminate(),
  };
  worker.onmessage = (ev: MessageEvent) => endpoint.onmessage?.({ data: ev.data });
  worker.onerror = (ev: ErrorEvent) => endpoint.onerror?.({ message: ev.message });
  worker.onmessageerror = (ev: MessageEvent) => endpoint.onmessageerror?.(ev);
  return endpoint;
}
