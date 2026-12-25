// Place (kind `place`, ADR-024). Puts a body where it belongs by how it fits: a face on a face, an axis on an axis.
import type { PlaceFeature } from '../types';
import { axisProblem, boolProblem, compact, idProblem, scalarProblem } from './common';
import { NO_BODIES, type KindSpec } from './spec';

export const placeKind: KindSpec<PlaceFeature> = {
  label: 'Place',
  problems: (f) => compact([
    idProblem(f.target, 'The body to place'),
    f.touch || f.line ? null : 'It needs a face and what it goes on, or an axis and what it goes around.',
    f.line ? axisProblem(f.line.axis, 'The axis of the body') : null,
    f.line ? axisProblem(f.line.to, 'The line it goes to') : null,
    f.gap && !f.touch ? 'A gap needs a face and what it goes on.' : null,
    f.gap ? scalarProblem(f.gap, 'The gap', 'length', 'any') : null,
    f.turn ? scalarProblem(f.turn, 'The turn', 'angle', 'any') : null,
    boolProblem(f.copy, 'Copy'),
  ]),
  writes: (f) => (f.copy ? undefined : f.target),
  creates: (f) => f.copy === true,
  consumes: () => NO_BODIES,
};
