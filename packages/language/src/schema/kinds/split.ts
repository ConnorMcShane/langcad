// Split (P7-00). The side the plane's normal points away from keeps the target's id; the other side takes the feature's id.
import type { SplitFeature } from '../types';
import { boolProblem, compact, enumProblem, idProblem, planeProblem } from './common';
import { NO_BODIES, type KindSpec } from './spec';

export const splitKind: KindSpec<SplitFeature> = {
  label: 'Split',
  problems: (f) => compact([idProblem(f.target, 'The body to split'), planeProblem(f.plane, 'The split plane'), enumProblem(f.keep, ['both', 'one'], 'Keep'), boolProblem(f.flip, 'Flip')]),
  writes: (f) => f.target,
  creates: (f) => f.keep === 'both',
  consumes: () => NO_BODIES,
};
