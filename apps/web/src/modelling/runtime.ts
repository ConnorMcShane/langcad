// The app's modelling controller, created once. It wires the kernel worker (through KernelGeometry, under a supervisor
// that can stop it), the sketch solver worker (through SketchSolverAdapter) and the viewport's body catalog. Each worker
// starts with its first use, not at page load, so an empty document costs nothing.

import { KernelClient } from '@cad/kernel';
import { createBrowserSolverEndpoint, createSolverClient } from '@cad/solver';
import { bodyCatalog } from '../viewport/body-catalog';
import { KernelGeometry } from './kernel-adapter';
import { KernelSupervisor, type RealWorker } from './kernel-supervisor';
import { createModellingController, type ModellingController } from './modelling-controller';
import { SKETCH_SOLVE_LIMIT_MS, SketchSolverAdapter } from './sketch-solver-adapter';

/** The sketch solver of the running app. Its worker starts with the first sketch solve. */
export const sketchSolver = new SketchSolverAdapter(createSolverClient(createBrowserSolverEndpoint, { timeoutMs: SKETCH_SOLVE_LIMIT_MS }));

const supervisor = new KernelSupervisor(
  () => new Worker(new URL('./kernel-worker-entry.ts', import.meta.url), { type: 'module' }) as unknown as RealWorker,
);

/** Development hook: holds each kernel request for this many milliseconds (0 for normal operation). */
export function holdKernelRequests(ms: number): void {
  supervisor.delayMs = ms;
}

export function createAppModelling(): ModellingController {
  let controller: ModellingController | null = null;
  const client = new KernelClient({
    createWorker: supervisor.start,
    onCrash: () => controller?.reportKernelCrash(),
  });
  controller = createModellingController({
    kernel: new KernelGeometry(client),
    solver: sketchSolver,
    catalog: bodyCatalog,
    restartKernel: (reason) => supervisor.restart(reason),
  });
  return controller;
}

/** The modelling controller of the running app. */
export const modelling: ModellingController = createAppModelling();
