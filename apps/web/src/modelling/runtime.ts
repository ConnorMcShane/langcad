// The app's modelling controller, created once. It wires the kernel worker (through KernelGeometry), the interim
// sketch solver and the viewport's body catalog. The worker starts with the first regeneration, not at page load,
// so an empty document costs nothing.

import { KernelClient } from '@cad/kernel';
import { bodyCatalog } from '../viewport/body-catalog';
import { InterimSketchSolver } from './interim-sketch-solver';
import { KernelGeometry } from './kernel-adapter';
import { createModellingController, type ModellingController } from './modelling-controller';

export function createAppModelling(): ModellingController {
  let controller: ModellingController | null = null;
  const client = new KernelClient({
    onCrash: () => controller?.reportKernelCrash(),
  });
  controller = createModellingController({
    kernel: new KernelGeometry(client),
    solver: new InterimSketchSolver(),
    catalog: bodyCatalog,
  });
  return controller;
}

/** The modelling controller of the running app. */
export const modelling: ModellingController = createAppModelling();
