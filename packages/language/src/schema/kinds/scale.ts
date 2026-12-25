// Scale (P8-00 kind `scale`). Scales a body uniformly about the model origin. With `copy`, the scaled body is a new body.
import type { ScaleFeature } from '../types';
import { boolProblem, compact, idProblem, scalarProblem } from './common';
import { NO_BODIES, type KindSpec } from './spec';

export const scaleKind: KindSpec<ScaleFeature> = {
  label: 'Scale',
  problems: (f) => compact([idProblem(f.target, 'The body to scale'), scalarProblem(f.factor, 'The scale factor', 'number', 'positive'), boolProblem(f.copy, 'Copy')]),
  writes: (f) => (f.copy ? undefined : f.target),
  creates: (f) => f.copy === true,
  consumes: () => NO_BODIES,
};
