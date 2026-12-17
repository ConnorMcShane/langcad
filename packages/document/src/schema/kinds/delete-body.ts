// Delete body (P7-00). Removes whole bodies from the model. Writes no geometry.
import type { DeleteBodyFeature } from '../types';
import { idListProblem } from './common';
import { type KindSpec } from './spec';

export const deleteBodyKind: KindSpec<DeleteBodyFeature> = {
  label: 'Delete body',
  problems: (f) => {
    const p = idListProblem(f.bodies, 'The bodies to delete', 1);
    return p ? [p] : [];
  },
  writes: () => undefined,
  creates: () => false,
  consumes: (f) => f.bodies,
};
