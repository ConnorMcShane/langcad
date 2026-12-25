// A part that is bought: a screw, nut, washer, ball bearing, motor or threaded insert (kind `standardPart`, ADR-023). It makes one body with this step's id,
// which holds the part at every one of its places.
import { standardSizes } from '../../data/standard-parts';
import type { StandardPartFeature } from '../types';
import { compact, enumProblem, idListProblem, idProblem, listProblem, scalarProblem } from './common';
import { NO_BODIES, type KindSpec } from './spec';

export const FACINGS = ['X', '-X', 'Y', '-Y', 'Z', '-Z'] as const;

export const standardPartKind: KindSpec<StandardPartFeature> = {
  label: 'Standard part',
  problems: (f) => {
    const part = enumProblem(f.part, ['screw', 'nut', 'washer', 'bearing', 'motor', 'insert', 'part'], 'The part');
    if (part) return [part];
    return compact([
      f.file === undefined ? (f.part === 'part' && !standardSizes('part').includes(f.size) ? 'The size must be the name of a part in the library.' : enumProblem(f.size, standardSizes(f.part), 'The size')) : f.part !== 'part' || typeof f.size !== 'string' || f.size.trim() === '' ? 'Only a library part has a file, and it needs a name.' : /^[0-9a-f]{64}$/.test(f.file.sha256) ? null : 'The file of the part is not named by its SHA-256.',
      f.part === 'screw' ? enumProblem(f.head, ['socket', 'hex', 'countersunk'], 'The head') : null,
      f.part === 'screw' || (f.part === 'motor' && f.length !== undefined) ? scalarProblem(f.length, 'The length', 'length') : null,
      enumProblem(f.facing, FACINGS, 'The way it faces'),
      f.on === undefined ? listProblem(f.places, 'The places', 1) : f.places.length > 0 ? 'A part sits at places of a sketch or at places in space, not both.' : null,
      ...(f.on === undefined ? [] : [idProblem(f.on.sketchId, 'The sketch of the places'), listProblem(f.on.spots, 'The places', 1), ...(Array.isArray(f.on.spots) ? f.on.spots.map((s) => idListProblem(s, 'The points of a place', 1)) : [])]),
      ...(Array.isArray(f.places) ? f.places.flatMap((p) => (Array.isArray(p) && p.length === 3 ? p.map((x) => scalarProblem(x, 'A place', 'length', 'any')) : ['A place needs three numbers: x, y and z.'])) : []),
      f.turn === undefined ? null : scalarProblem(f.turn, 'The turn', 'angle', 'any'),
    ]);
  },
  writes: () => undefined,
  creates: () => true,
  consumes: () => NO_BODIES,
};
