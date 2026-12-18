// Move (P8-00 kind `move`). Translates a body by a vector. With `copy`, the moved body is a new body and the original stays.
import type { MoveFeature } from '../types';
import { boolProblem, compact, idProblem, isRecord, scalarProblem } from './common';
import { NO_BODIES, type KindSpec } from './spec';

export const moveKind: KindSpec<MoveFeature> = {
  label: 'Move',
  problems: (f) => {
    const out: string[] = [];
    out.push(...compact([idProblem(f.target, 'The body to move'), boolProblem(f.copy, 'Copy')]));
    if (!isRecord(f.offset)) return [...out, 'The move needs an offset along X, Y and Z.'];
    out.push(...compact([scalarProblem(f.offset.x, 'The offset along X', 'length', 'any'), scalarProblem(f.offset.y, 'The offset along Y', 'length', 'any'), scalarProblem(f.offset.z, 'The offset along Z', 'length', 'any')]));
    return out;
  },
  writes: (f) => (f.copy ? undefined : f.target),
  creates: (f) => f.copy === true,
  consumes: () => NO_BODIES,
};
