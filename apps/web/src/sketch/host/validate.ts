/** Checks that a batch can be added to a sketch without dangling references. Pure. */
import { SKETCH_ORIGIN_ID } from '@cad/document';
import type { Id, PointSel, SketchBatch, SketchConstraint, SketchEntity } from '../model/types';

/** The ids a constraint refers to, for reference checks. */
function constraintRefs(c: SketchConstraint): Id[] {
  const k = c.constraint;
  const sel = (s: PointSel | undefined): Id[] => (s ? [s.entity] : []);
  const id = (v: Id | PointSel): Id[] => (typeof v === 'string' ? [v] : [v.entity]);
  switch (k.kind) {
    case 'coincident':
      return [...sel(k.a), ...sel(k.b)];
    case 'horizontal':
    case 'vertical':
      return [k.line];
    case 'parallel':
    case 'perpendicular':
    case 'tangent':
    case 'equal':
    case 'concentric':
    case 'collinear':
      return [k.a, k.b];
    case 'midpoint':
      return [...sel(k.point), k.line];
    case 'symmetric':
      return [...sel(k.a), ...sel(k.b), ...id(k.about)];
    case 'fixed':
      return sel(k.point);
    case 'distance':
    case 'horizontalDistance':
    case 'verticalDistance':
      return [...sel(k.a), ...sel(k.b)];
    case 'angle':
      return [k.a, k.b];
    case 'radius':
    case 'diameter':
      return [k.entity];
    case 'distanceToLine':
      return [...sel(k.a), k.line];
    case 'distanceBetweenLines':
      return [k.a, k.b];
    case 'pointOnCurve':
      return [...sel(k.point), k.curve];
    case 'offset':
      return k.pairs.flatMap((p) => [p.original, p.copy]);
  }
}

/** Returns an error message, or null when the batch can be added to the existing entities and constraints. */
export function validateBatch(
  existing: { entities: readonly SketchEntity[]; constraints: readonly SketchConstraint[] },
  batch: SketchBatch,
): string | null {
  const ids = new Set<Id>();
  for (const e of existing.entities) ids.add(e.id);
  for (const c of existing.constraints) ids.add(c.id);
  const kinds = new Map<Id, SketchEntity['kind']>();
  for (const e of [...existing.entities, ...batch.entities]) kinds.set(e.id, e.kind);
  for (const e of batch.entities) {
    if (ids.has(e.id)) return `Entity ${e.id} already exists.`;
    ids.add(e.id);
  }
  for (const c of batch.constraints) {
    if (ids.has(c.id)) return `Constraint ${c.id} already exists.`;
    ids.add(c.id);
  }
  for (const e of batch.entities) {
    const refs: Id[] =
      e.kind === 'line' ? [e.start, e.end] : e.kind === 'circle' ? [e.center] : e.kind === 'arc' ? [e.center, e.start, e.end] : e.kind === 'spline' ? [...e.controlPoints] : [];
    for (const r of refs) {
      if (kinds.get(r) !== 'point') return `${e.id} refers to ${r}, which is not a point in the sketch.`;
    }
  }
  const known = new Set<Id>([...existing.entities.map((e) => e.id), ...batch.entities.map((e) => e.id)]);
  for (const c of batch.constraints) {
    for (const r of constraintRefs(c)) {
      // The sketch origin is a reference, not an entity: it is always known.
      if (r !== SKETCH_ORIGIN_ID && !known.has(r)) return `Constraint ${c.id} refers to ${r}, which is not in the sketch.`;
    }
  }
  return null;
}
