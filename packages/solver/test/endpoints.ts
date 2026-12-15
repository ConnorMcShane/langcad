// Message endpoints for tests. They stand in for the worker and speak the same protocol: each request is acknowledged
// when the host starts it, and answered on a later macrotask.
import type { MessageEndpoint } from '../src/client';
import type { SolverHost } from '../src/host';
import type { RequestMessage } from '../src/protocol';

export interface TestEndpoint extends MessageEndpoint {
  /** Replies delivered to the client. */
  delivered: number;
  /** Raises the endpoint's error event, as an uncaught error in a worker would. */
  crash(message?: string): void;
}

/** Runs requests on a host in this thread. Acknowledgements are delivered at once, before the request runs. */
export function inProcess(host: SolverHost): TestEndpoint {
  const ep: TestEndpoint = {
    onmessage: null,
    delivered: 0,
    postMessage(message: unknown): void {
      const accepted = (id: number) => ep.onmessage?.({ data: { id, ack: true } });
      void host.handle(message as RequestMessage, accepted).then((reply) => {
        setTimeout(() => {
          ep.delivered++;
          ep.onmessage?.({ data: reply });
        }, 0);
      });
    },
    terminate(): void {
      ep.onmessage = null;
    },
    crash(message = 'boom'): void {
      ep.onerror?.({ message });
    },
  };
  return ep;
}

/** An endpoint that never acknowledges and never answers: a worker that never starts. */
export function silent(): MessageEndpoint & { terminated: boolean } {
  return {
    onmessage: null,
    terminated: false,
    postMessage(): void {
      /* never answered */
    },
    terminate(): void {
      this.terminated = true;
    },
  };
}
