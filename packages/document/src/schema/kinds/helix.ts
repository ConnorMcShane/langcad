// Helix (P7-00). A curve for a sweep path. It makes no body.
import type { HelixFeature } from '../types';
import { axisProblem, compact, enumProblem, scalarProblem, topoRefProblem } from './common';
import { NO_BODIES, type KindSpec } from './spec';

export const helixKind: KindSpec<HelixFeature> = {
  label: 'Helix',
  problems: (f) => {
    const out: string[] = [];
    const start = f.start as { kind?: unknown; radius?: unknown; axis?: unknown; edge?: unknown };
    if (start.kind === 'radius') {
      out.push(...compact([scalarProblem(start.radius, 'The start radius', 'length')]));
      const a = axisProblem(start.axis, 'The helix axis');
      if (a) out.push(a);
    } else if (start.kind === 'circularEdge') {
      const e = topoRefProblem(start.edge, 'The circular edge to start on');
      if (e) out.push(e);
    } else out.push('The helix start must be a radius about an axis, or a circular edge.');
    out.push(...compact([scalarProblem(f.pitch, 'The pitch', 'length')]));
    const size = f.size as { kind?: unknown; turns?: unknown; height?: unknown };
    if (size.kind === 'turns') out.push(...compact([scalarProblem(size.turns, 'The number of turns', 'number')]));
    else if (size.kind === 'height') out.push(...compact([scalarProblem(size.height, 'The height', 'length')]));
    else out.push('The helix size must be a number of turns or a height.');
    out.push(...compact([enumProblem(f.hand, ['right', 'left'], 'The hand')]));
    if (f.endRadius !== undefined) out.push(...compact([scalarProblem(f.endRadius, 'The end radius', 'length')]));
    return out;
  },
  writes: () => undefined,
  creates: () => false,
  consumes: () => NO_BODIES,
};
