// Headless entry: loads planegcs once and exposes the solver as synchronous calls. Use this in Node or inside
// the worker. Browser code should use the client in client.ts, which talks to the worker.

import { beginDrag, type DragBegin } from './drag';
import { loadPlanegcs, type PgModule } from './planegcs';
import { solveSketch } from './solve';
import type { DragHandle, Point2, SketchInput, SolveResult } from './types';

export interface Solver {
  solve(sketch: SketchInput): SolveResult;
  beginDrag(sketch: SketchInput, handle: DragHandle, grab: Point2): DragBegin;
}

export async function createSolver(options: { wasmUrl?: string } = {}): Promise<Solver> {
  const mod: PgModule = await loadPlanegcs(options.wasmUrl);
  return {
    solve: (sketch) => solveSketch(mod, sketch),
    beginDrag: (sketch, handle, grab) => beginDrag(mod, sketch, handle, grab),
  };
}
