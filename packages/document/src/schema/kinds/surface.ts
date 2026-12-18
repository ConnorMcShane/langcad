// Surface (P8-00 kind `surface`). Extrudes an open or closed chain of sketch curves into a sheet body of its own.
import type { SurfaceFeature } from '../types';
import { boolProblem, compact, scalarProblem, sketchCurvesProblems } from './common';
import { NO_BODIES, type KindSpec } from './spec';

export const surfaceKind: KindSpec<SurfaceFeature> = {
  label: 'Surface',
  problems: (f) => [...sketchCurvesProblems(f.sketchId, f.curves, 'surface'), ...compact([scalarProblem(f.depth, 'The depth', 'length'), boolProblem(f.flip, 'Flip')])],
  writes: () => undefined,
  creates: () => true,
  consumes: () => NO_BODIES,
};
