// Rotate (P8-00 kind `rotate`). Turns a body about an axis. With `copy`, the turned body is a new body and the original stays.
import type { RotateFeature } from '../types';
import { axisProblem, boolProblem, compact, idProblem, scalarProblem } from './common';
import { NO_BODIES, type KindSpec } from './spec';

export const rotateKind: KindSpec<RotateFeature> = {
  label: 'Rotate',
  problems: (f) => compact([idProblem(f.target, 'The body to rotate'), axisProblem(f.axis, 'The rotation axis'), scalarProblem(f.angle, 'The angle', 'angle', 'any'), boolProblem(f.copy, 'Copy')]),
  writes: (f) => (f.copy ? undefined : f.target),
  creates: (f) => f.copy === true,
  consumes: () => NO_BODIES,
};
