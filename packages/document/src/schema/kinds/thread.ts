// Thread (P7-00). A thread on a cylindrical face, or on a hole's centre (internal only). Cosmetic or modelled.
import type { ThreadFeature } from '../types';
import { compact, enumProblem, idProblem, scalarProblem, topoRefProblem } from './common';
import { NO_BODIES, type KindSpec } from './spec';

export const threadKind: KindSpec<ThreadFeature> = {
  label: 'Thread',
  problems: (f) => {
    const out: string[] = [];
    out.push(...compact([idProblem(f.target, 'The body to thread'), enumProblem(f.threadType, ['external', 'internal'], 'The thread type')]));
    const s = f.subject as { kind?: unknown; face?: unknown; featureId?: unknown; point?: unknown };
    if (s.kind === 'face') {
      const t = topoRefProblem(s.face, 'The cylindrical face');
      if (t) out.push(t);
    } else if (s.kind === 'hole') {
      out.push(...compact([idProblem(s.featureId, 'The hole'), idProblem(s.point, 'The hole centre')]));
      if (f.threadType !== 'internal') out.push('A thread in a hole must be internal.');
    } else out.push('The thread must sit on a cylindrical face or a hole.');
    out.push(...compact([enumProblem(f.standard, ['ISO-metric', 'UNC', 'UNF', 'BSP', 'NPT', 'custom'], 'The standard')]));
    if (typeof f.size !== 'string' || f.size.trim() === '') out.push('The thread size is not given, such as M6.');
    out.push(...compact([scalarProblem(f.pitch, 'The pitch', 'length')]));
    const len = f.length as { kind?: unknown; value?: unknown };
    if (len.kind === 'length') out.push(...compact([scalarProblem(len.value, 'The thread length', 'length')]));
    else if (len.kind !== 'full') out.push('The thread length must be a length, or the whole cylinder.');
    out.push(...compact([enumProblem(f.hand, ['right', 'left'], 'The hand')]));
    out.push(...compact([scalarProblem(f.clearance, 'The clearance', 'length', 'zero')]));
    out.push(...compact([enumProblem(f.representation, ['drawn', 'real'], 'The representation')]));
    return out;
  },
  writes: (f) => f.target,
  creates: () => false,
  consumes: () => NO_BODIES,
};
