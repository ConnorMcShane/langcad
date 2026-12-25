// Loft (P7-00). A solid through two or more sections in order, optionally ending at a point. Operation and target as for an extrude.
import type { LoftFeature } from '../types';
import { compact, boolProblem, idProblem, operationProblems, profilesProblems, topoRefProblem } from './common';
import { NO_BODIES, operationCreates, operationWrites, type KindSpec } from './spec';

export const loftKind: KindSpec<LoftFeature> = {
  label: 'Loft',
  problems: (f) => {
    const out: string[] = [];
    out.push(...profilesProblems(f.profiles, 'The sections', f.endPoint === undefined ? 2 : 1));
    if (f.endPoint !== undefined) {
      const e = f.endPoint as { kind?: unknown; vertex?: unknown; sketchId?: unknown; point?: unknown };
      if (e.kind === 'vertex') out.push(...compact([topoRefProblem(e.vertex, 'The end point')]));
      else if (e.kind === 'sketchPoint') out.push(...compact([idProblem(e.sketchId, 'The end point sketch'), idProblem(e.point, 'The end point')]));
      else out.push('The end point must be a vertex or a sketch point.');
    }
    out.push(...compact([boolProblem(f.ruled, 'Ruled')]));
    out.push(...operationProblems(f));
    return out;
  },
  writes: (f) => operationWrites(f),
  creates: (f) => operationCreates(f),
  consumes: () => NO_BODIES,
};
