// Sweep (P7-00). Profile regions along a path of edges, sketch curves or a helix. Operation and target as for an extrude.
import type { SweepFeature, SweepPath } from '../types';
import { compact, enumProblem, idListProblem, idProblem, operationProblems, profilesProblems, scalarProblem, topoRefProblem } from './common';
import { NO_BODIES, operationCreates, operationWrites, type KindSpec } from './spec';

function pathProblems(p: SweepPath | undefined): string[] {
  if (!p || typeof p !== 'object') return ['The sweep path is missing.'];
  switch (p.kind) {
    case 'edges': {
      if (!Array.isArray(p.edges) || p.edges.length === 0) return ['The sweep path needs at least one edge.'];
      const bad = p.edges.map((e, i) => topoRefProblem(e, `Path edge ${i + 1}`)).find((s) => s !== null);
      return bad ? [bad] : [];
    }
    case 'sketchCurves': {
      return compact([idProblem(p.sketchId, 'The sketch of the path'), idListProblem(p.curves, 'The path curves', 1)]);
    }
    case 'helix':
      return compact([idProblem(p.featureId, 'The helix of the path')]);
    default:
      return ['The sweep path must be edges, sketch curves or a helix.'];
  }
}

export const sweepKind: KindSpec<SweepFeature> = {
  label: 'Sweep',
  problems: (f) => {
    const out: string[] = [];
    out.push(...profilesProblems(f.profiles, 'The profiles', 1));
    out.push(...pathProblems(f.path));
    out.push(...compact([enumProblem(f.corner, ['mitre', 'round'], 'The corner'), enumProblem(f.orientation, ['follow', 'upright', 'fixed'], 'The orientation')]));
    if (f.twist !== undefined) {
      const t = scalarProblem(f.twist, 'The twist', 'angle', 'any');
      if (t) out.push(t);
      else if (f.orientation !== 'fixed') out.push('A twist needs the fixed orientation.');
    }
    out.push(...operationProblems(f));
    return out;
  },
  writes: (f) => operationWrites(f),
  creates: (f) => operationCreates(f),
  consumes: () => NO_BODIES,
};
