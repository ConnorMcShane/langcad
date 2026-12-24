// The real kernel and solver in this thread, for Node: the command line and the tests. The app runs the same code in workers.

import { Regenerator } from '@cad/document';
import { KernelClient } from '@cad/kernel';
import { InProcessWorker } from '@cad/kernel/testing';
import { createInProcessSolverEndpoint, createSolverClient } from '@cad/solver';
import type { BuildEngine } from './build';
import { KernelGeometry } from './kernel-adapter';
import { SketchSolverAdapter } from './sketch-solver-adapter';

export interface HeadlessEngine extends BuildEngine {
  readonly kernel: KernelGeometry;
  dispose(): Promise<void>;
}

/** `blobs` reads a stored file by its SHA-256, for programs that import one or that use a part of the user's own. */
export function createHeadlessEngine(blobs?: (sha256: string) => Promise<Uint8Array | undefined>): HeadlessEngine {
  const kernel = new KernelGeometry(new KernelClient({ createWorker: () => new InProcessWorker() }));
  const solver = createSolverClient(createInProcessSolverEndpoint, {});
  const regenerator = new Regenerator({ kernel, solver: new SketchSolverAdapter(solver), ...(blobs ? { blobs } : {}) });
  return {
    kernel,
    regenerator,
    async dispose() {
      await regenerator.dispose();
      await kernel.dispose();
      solver.dispose();
    },
  };
}
