// The page's side of the assistant's builds (ADR-019): one draft at a time, in a worker beside the open model, so a draft never touches,
// delays or replaces what the person has on screen. The worker starts with the first build and is kept for a while, as it remembers what
// it built: the next version is then much quicker.

import type { Built } from '@cad/engine';

export type DraftRequest = { readonly kind: 'build'; readonly source: string; readonly unchecked?: boolean } | { readonly kind: 'file'; readonly question: number; readonly bytes: Uint8Array | undefined };
export type DraftAnswer = { readonly kind: 'built'; readonly built: Built } | { readonly kind: 'failed'; readonly message: string } | { readonly kind: 'file'; readonly question: number; readonly sha256: string };

export interface DraftWorker {
  onmessage: ((event: MessageEvent<DraftAnswer>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: DraftRequest): void;
  terminate(): void;
}

/** How long the worker stays after its last build: about as long as a person looks at a part before the next request. */
export const DRAFT_IDLE_MS = 10 * 60_000;

export function draftBuilder(start: () => DraftWorker, read: (sha256: string) => Promise<Uint8Array | undefined>, idleMs = DRAFT_IDLE_MS): (source: string, options?: { readonly unchecked?: boolean }) => Promise<Built> {
  let worker: DraftWorker | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  const stop = (): void => {
    worker?.terminate();
    worker = null;
  };
  const build = (source: string, unchecked: boolean): Promise<Built> =>
    new Promise<Built>((resolve, reject) => {
      clearTimeout(timer);
      const current = (worker ??= start());
      const fail = (message: string): void => {
        // One that failed is replaced, so the next draft starts clean.
        stop();
        reject(new Error(message));
      };
      current.onerror = (e) => fail(e.message || 'The build stopped.');
      current.onmessage = ({ data }) => {
        if (data.kind === 'file') {
          const { question } = data;
          const give = (bytes: Uint8Array | undefined): void => current.postMessage({ kind: 'file', question, bytes });
          read(data.sha256).then(give, () => give(undefined));
        } else if (data.kind === 'failed') fail(data.message);
        else {
          timer = setTimeout(stop, idleMs);
          resolve(data.built);
        }
      };
      current.postMessage({ kind: 'build', source, ...(unchecked ? { unchecked } : {}) });
    });
  return (source, options) => {
    const job = queue.then(() => build(source, options?.unchecked ?? false));
    queue = job.catch(() => undefined);
    return job;
  };
}
