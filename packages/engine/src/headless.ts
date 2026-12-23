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

export function createHeadlessEngine(): HeadlessEngine {
  const kernel = new KernelGeometry(new KernelClient({ createWorker: () => new InProcessWorker() }));
  const solver = createSolverClient(createInProcessSolverEndpoint, {});
  const regenerator = new Regenerator({ kernel, solver: new SketchSolverAdapter(solver) });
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
