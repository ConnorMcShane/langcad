// Thicken (P8-00 kind `thicken`). Gives the chosen faces of a body, or of a sheet body, a wall of a given thickness.
import type { ThickenFeature } from '../types';
import { compact, enumProblem, faceRefsProblem, idProblem, scalarProblem } from './common';
import { NO_BODIES, type KindSpec } from './spec';

export const thickenKind: KindSpec<ThickenFeature> = {
  label: 'Thicken',
  problems: (f) => {
    const out: string[] = [];
    out.push(...compact([idProblem(f.target, 'The body to thicken')]));
    const faces = faceRefsProblem(f.faces, 'The faces to thicken');
    if (faces) out.push(faces);
    out.push(...compact([scalarProblem(f.thickness, 'The thickness', 'length'), enumProblem(f.direction, ['outward', 'inward'], 'The direction')]));
    return out;
  },
  writes: (f) => f.target,
  creates: () => false,
  consumes: () => NO_BODIES,
};
