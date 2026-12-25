// A cable (kind `cable`, ADR-042): a round wire through places in space, with smooth bends. It makes one body with this step's id.
import type { CableFeature, ChannelFeature } from '../types';
import { compact, enumProblem, idProblem, listProblem, scalarProblem } from './common';
import { NO_BODIES, type KindSpec } from './spec';
import { FACINGS } from './standard-part';

export const cableKind: KindSpec<CableFeature> = {
  label: 'Cable',
  problems: (f) => compact([
    listProblem(f.route, 'The places it runs through', 2),
    ...(Array.isArray(f.route) ? f.route.flatMap((p) => (Array.isArray(p) && p.length === 3 ? p.map((x) => scalarProblem(x, 'A place', 'length', 'any')) : ['A place needs three numbers: x, y and z.'])) : []),
    scalarProblem(f.diameter, 'The diameter', 'length'),
    f.bend === undefined ? null : scalarProblem(f.bend, 'The bend', 'length'),
    f.pins === undefined || (Array.isArray(f.pins) && f.pins.length === 2 && f.pins.every((p) => typeof p === 'string' && p.trim() !== '')) ? null : 'The pins of a cable are two names: where it starts and where it ends.',
  ]),
  writes: () => undefined,
  creates: () => true,
  consumes: () => NO_BODIES,
};

/** Room for a cable, cut into a body (kind `channel`). */
export const channelKind: KindSpec<ChannelFeature> = {
  label: 'Channel',
  problems: (f) => compact([
    idProblem(f.target, 'The body to cut'),
    idProblem((f.cable as ChannelFeature['cable'] | undefined)?.featureId, 'The cable'),
    f.open === undefined ? null : enumProblem(f.open, FACINGS, 'The open side'),
    f.play === undefined ? null : scalarProblem(f.play, 'The play', 'length', 'zero'),
  ]),
  writes: (f) => f.target,
  creates: () => false,
  consumes: () => NO_BODIES,
};
