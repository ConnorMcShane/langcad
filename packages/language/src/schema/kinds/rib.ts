// Rib (P8-00 kind `rib`). An open chain of sketch curves, thickened and extended into a body that it joins.
import type { RibFeature } from '../types';
import { boolProblem, compact, enumProblem, idProblem, scalarProblem, sketchCurvesProblems } from './common';
import { NO_BODIES, type KindSpec } from './spec';

export const ribKind: KindSpec<RibFeature> = {
  label: 'Rib',
  problems: (f) => {
    const out: string[] = [];
    out.push(...compact([idProblem(f.target, 'The body to join the rib to')]));
    out.push(...sketchCurvesProblems(f.sketchId, f.curves, 'rib'));
    out.push(...compact([scalarProblem(f.thickness, 'The thickness', 'length')]));
    out.push(...compact([enumProblem(f.placement, ['centred', 'oneSide', 'otherSide'], 'The side of the curve')]));
    out.push(...compact([scalarProblem(f.depth, 'The depth', 'length'), boolProblem(f.flip, 'Flip')]));
    return out;
  },
  writes: (f) => f.target,
  creates: () => false,
  consumes: () => NO_BODIES,
};
