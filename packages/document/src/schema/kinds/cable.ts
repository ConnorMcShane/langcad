// A cable (kind `cable`, ADR-042): a round wire through places in space, with smooth bends. It makes one body with this step's id.
import type { CableFeature } from '../types';
import { compact, listProblem, scalarProblem } from './common';
import { NO_BODIES, type KindSpec } from './spec';

export const cableKind: KindSpec<CableFeature> = {
  label: 'Cable',
  problems: (f) => compact([
    listProblem(f.route, 'The places it runs through', 2),
    ...(Array.isArray(f.route) ? f.route.flatMap((p) => (Array.isArray(p) && p.length === 3 ? p.map((x) => scalarProblem(x, 'A place', 'length', 'any')) : ['A place needs three numbers: x, y and z.'])) : []),
    scalarProblem(f.diameter, 'The diameter', 'length'),
    f.bend === undefined ? null : scalarProblem(f.bend, 'The bend', 'length'),
  ]),
  writes: () => undefined,
  creates: () => true,
  consumes: () => NO_BODIES,
};
