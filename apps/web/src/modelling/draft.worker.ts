// Builds the assistant's drafts off the main thread: the kernel and the solver in workers of their own, and all the checks here. A
// large assembly takes seconds to check, and the page must not stand still for that. What was built and measured stays in here, so the
// next version of a draft only costs what changed in it.

import { KernelClient, type WorkerLike } from '@cad/kernel';
import { Regenerator } from '@cad/document';
import { createBrowserSolverEndpoint, createSolverClient } from '@cad/solver';
import { buildProgram, KernelGeometry, SKETCH_SOLVE_LIMIT_MS, SketchSolverAdapter } from '@cad/engine';
import type { DraftAnswer, DraftRequest } from './draft-build';

const answer = (a: DraftAnswer): void => self.postMessage(a);

/** The files of the project are kept by the page, so it is asked for them. */
const asked = new Map<number, (bytes: Uint8Array | undefined) => void>();
let questions = 0;
const blobs = (sha256: string): Promise<Uint8Array | undefined> =>
  new Promise((resolve) => {
    asked.set(++questions, resolve);
    answer({ kind: 'file', question: questions, sha256 });
  });

const kernel = new KernelGeometry(new KernelClient({ createWorker: () => new Worker(new URL('./kernel-worker-entry.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike }));
const solver = new SketchSolverAdapter(createSolverClient(createBrowserSolverEndpoint, { timeoutMs: SKETCH_SOLVE_LIMIT_MS }));
const engine = { kernel, regenerator: new Regenerator({ kernel, solver, blobs }) };

self.onmessage = async ({ data }: MessageEvent<DraftRequest>) => {
  if (data.kind === 'file') {
    asked.get(data.question)?.(data.bytes);
    asked.delete(data.question);
    return;
  }
  try {
    answer({ kind: 'built', built: await buildProgram(engine, data.source, { unchecked: data.unchecked ?? false }) });
  } catch (e) {
    answer({ kind: 'failed', message: e instanceof Error ? e.message : String(e) });
  }
};
