// Pure helper: returns a new sketch with the solved coordinates and radii written in. The input is not modified.
// When the result is not solved, the input sketch is returned as it was.

import type { SketchEntity, SketchInput, SolveResult } from './types';

export function applySolution(sketch: SketchInput, result: SolveResult): SketchInput {
  if (!result.solved) return sketch;
  const entities: SketchEntity[] = sketch.entities.map((e): SketchEntity => {
    if (e.kind === 'point') {
      const p = result.points[e.id];
      return p ? { ...e, x: p.x, y: p.y } : e;
    }
    if (e.kind === 'circle') {
      const r = result.radii[e.id];
      return r === undefined ? e : { ...e, radius: r };
    }
    return e;
  });
  return { entities, constraints: sketch.constraints };
}
