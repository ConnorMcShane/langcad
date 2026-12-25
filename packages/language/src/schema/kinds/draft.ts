// Draft (P8-00 kind `draft`). Tilts faces of a body by an angle about a pull direction, holding them still at a neutral plane.
import type { DraftFeature } from '../types';
import { axisProblem, compact, faceRefsProblem, idProblem, planeProblem, scalarProblem } from './common';
import { NO_BODIES, type KindSpec } from './spec';

export const draftKind: KindSpec<DraftFeature> = {
  label: 'Draft',
  problems: (f) => {
    const out: string[] = [];
    out.push(...compact([idProblem(f.target, 'The body to draft')]));
    const faces = faceRefsProblem(f.faces, 'The faces to draft');
    if (faces) out.push(faces);
    out.push(...compact([axisProblem(f.pull, 'The pull direction'), planeProblem(f.neutral, 'The neutral plane'), scalarProblem(f.angle, 'The draft angle', 'angle')]));
    return out;
  },
  writes: (f) => f.target,
  creates: () => false,
  consumes: () => NO_BODIES,
};
