// The drag of a sketch as the modelling controller offers it to the sketch host (P3-11). The request is the one the document
// solves (offsets expanded, sizes read from the parameters), and the moves run on the solver's drag session.
import { sketchSolveRequest, type ModelDocument, type SketchFeature, type SolveRequest } from '@cad/document';
import type { DragBeginResult, DragFrame, DragHandle, DragMoveResult } from '@cad/solver';
import type { SketchDragSolver } from './sketch-solver-adapter';

export interface SketchDragPort {
  /** The solver's request for a sketch as the document would solve it. Throws with the reason when a size cannot be read. */
  requestFor(sketch: { name: string; entities: SketchFeature['entities']; constraints: SketchFeature['constraints'] }): SolveRequest;
  begin(request: SolveRequest, handle: DragHandle, grab: { x: number; y: number }): Promise<DragBeginResult>;
  move(pointer: { x: number; y: number }): Promise<DragMoveResult>;
  end(): Promise<DragFrame | null>;
}

function isDragSolver(x: unknown): x is SketchDragSolver {
  const s = x as Partial<SketchDragSolver> | null;
  return !!s && typeof s.beginDrag === 'function' && typeof s.moveDrag === 'function' && typeof s.endDrag === 'function';
}

/** The drag port of a solver that has a drag session, or null for one that does not (a test stub, say). */
export function sketchDragPortFor(solver: unknown, document: () => ModelDocument): SketchDragPort | null {
  if (!isDragSolver(solver)) return null;
  return {
    requestFor: (sketch) => sketchSolveRequest(document(), sketch),
    begin: (request, handle, grab) => solver.beginDrag(request, handle, grab),
    move: (pointer) => solver.moveDrag(pointer),
    end: () => solver.endDrag(),
  };
}
