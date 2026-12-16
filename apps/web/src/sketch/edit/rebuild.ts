/**
 * Builds one sketch edit from replacements of existing entities. Each replaced entity becomes zero, one or more pieces.
 * Pure: the caller supplies the model and an id source; the host applies the result as one step.
 *
 * The rules for what happens to the constraints (spec 6.3, and the everyday edits):
 *  - A constraint that refers only to unchanged geometry is kept as it is.
 *  - When a line or arc is replaced by one piece, it keeps its id, so constraints on it stay valid. A relation to an
 *    end is kept only while that end is still where it was. A relation to a cut or moved end is dropped.
 *  - Horizontal and vertical lines are kept on every piece. Other relations to a piece-split entity are dropped.
 *  - A size (distance, angle, radius, diameter) is dropped when the geometry it measures is gone or moved. Dropped sizes
 *    are reported, so the user can be told in one sentence.
 *  - Points that nothing refers to any more are removed with the geometry they belonged to.
 */
import type { Id, IdSource, PointSel, SketchConstraint, SketchConstraintKind, SketchEdit, SketchEntity } from '../model/types';
import { validateBatch } from '../host/validate';
import type { ArcCurve, LineCurve } from '../geometry/curves';

export interface EditPiece {
  readonly curve: LineCurve | ArcCurve;
  /** The piece starts where the original entity started, so its start point is reused. */
  readonly keepStart: boolean;
  /** The piece ends where the original entity ended, so its end point is reused. */
  readonly keepEnd: boolean;
}

/** An entity to replace. Zero pieces removes it. */
export interface EditReplacement {
  readonly id: Id;
  readonly pieces: readonly EditPiece[];
}

export interface EditModel {
  readonly entities: readonly SketchEntity[];
  readonly constraints: readonly SketchConstraint[];
}

export type EditOutcome = SketchEdit | { readonly error: string };

const SIZE_KINDS = new Set<SketchConstraintKind['kind']>(['distance', 'horizontalDistance', 'verticalDistance', 'angle', 'radius', 'diameter']);

const SIZE_LABEL: Partial<Record<SketchConstraintKind['kind'], string>> = {
  distance: 'distance',
  horizontalDistance: 'horizontal distance',
  verticalDistance: 'vertical distance',
  angle: 'angle',
  radius: 'radius',
  diameter: 'diameter',
};

export function buildEdit(model: EditModel, replacements: readonly EditReplacement[], ids: IdSource): EditOutcome {
  const byId = new Map<Id, SketchEntity>(model.entities.map((e) => [e.id, e]));

  const changed = new Map<Id, EditReplacement>();
  const addEntities: SketchEntity[] = [];
  const newCurveIds = new Map<Id, Id[]>();
  const removeIds: Id[] = [];
  const candidatePoints = new Set<Id>();

  for (const rep of replacements) {
    const e = byId.get(rep.id);
    if (!e || e.kind === 'point' || e.kind === 'spline') return { error: `${rep.id} cannot be replaced.` };
    changed.set(rep.id, rep);
    removeIds.push(rep.id);
    for (const p of pointIds(e)) candidatePoints.add(p);
    const curveIds: Id[] = [];
    rep.pieces.forEach((piece) => {
      const single = rep.pieces.length === 1;
      const id = single ? rep.id : ids.next(piece.curve.kind === 'line' ? 'l' : 'a');
      curveIds.push(id);
      if (piece.curve.kind === 'line') {
        const c = piece.curve;
        const start = piece.keepStart && e.kind === 'line' ? e.start : pointFor(addEntities, ids, c.a);
        const end = piece.keepEnd && e.kind === 'line' ? e.end : pointFor(addEntities, ids, c.b);
        addEntities.push({ id, kind: 'line', start, end });
      } else {
        if (e.kind === 'line') throw new Error('A line cannot become an arc.');
        const c = piece.curve;
        const centre = e.center;
        const start = piece.keepStart && e.kind === 'arc' ? e.start : pointFor(addEntities, ids, polarOf(c, 0));
        const end = piece.keepEnd && e.kind === 'arc' ? e.end : pointFor(addEntities, ids, polarOf(c, c.sweep));
        addEntities.push({ id, kind: 'arc', center: centre, start, end });
      }
    });
    newCurveIds.set(rep.id, curveIds);
  }

  // Points nothing refers to any more go with the geometry they belonged to.
  const referenced = new Set<Id>();
  for (const e of model.entities) if (e.kind !== 'point' && !changed.has(e.id)) for (const p of pointIds(e)) referenced.add(p);
  for (const e of addEntities) if (e.kind !== 'point') for (const p of pointIds(e)) referenced.add(p);
  // A removed point is gone for every constraint: a relation on it is dropped below.
  const removedPoints = new Set<Id>();
  for (const p of candidatePoints) {
    if (referenced.has(p)) continue;
    removedPoints.add(p);
    removeIds.push(p);
  }

  // Constraints.
  const addConstraints: SketchConstraint[] = [];
  const droppedSizes: { id: Id; label: string }[] = [];
  const mapper = makeMapper(changed, byId, removedPoints);
  for (const c of model.constraints) {
    if (!refersTo(c.constraint, changed) && !refersTo(c.constraint, removedPoints)) continue;
    const outcome = mapConstraint(c, mapper, newCurveIds, ids);
    if (outcome.kind === 'keep') continue;
    removeIds.push(c.id);
    if (outcome.kind === 'replace') {
      outcome.versions.forEach((v) => addConstraints.push(v));
      continue;
    }
    if (SIZE_KINDS.has(c.constraint.kind)) {
      const expr = 'value' in c.constraint ? c.constraint.value.expr : '';
      const label = SIZE_LABEL[c.constraint.kind] ?? 'size';
      droppedSizes.push({ id: c.id, label: `${label} ${expr}`.trim() });
    }
  }

  const uniqueRemove = [...new Set(removeIds)];
  const removed = new Set(uniqueRemove);
  const keptEntities = model.entities.filter((e) => !removed.has(e.id));
  const keptConstraints = model.constraints.filter((c) => !removed.has(c.id));
  // The whole remaining sketch must hold together: no entity or constraint may refer to something that is gone.
  const problem = validateBatch(
    { entities: [], constraints: [] },
    {
      entities: [...keptEntities, ...addEntities],
      constraints: [...keptConstraints.filter((c) => !addConstraints.some((a) => a.id === c.id)), ...addConstraints],
      deferred: [],
    },
  );
  if (problem) return { error: `The edit would leave the sketch with a broken reference: ${problem}` };

  return { removeIds: uniqueRemove, addEntities, addConstraints, droppedSizes };
}

function pointFor(out: SketchEntity[], ids: IdSource, at: { x: number; y: number }): Id {
  const id = ids.next('p');
  out.push({ id, kind: 'point', x: at.x, y: at.y });
  return id;
}

function polarOf(c: ArcCurve, angleOffset: number): { x: number; y: number } {
  const a = c.a0 + angleOffset;
  return { x: c.c.x + c.r * Math.cos(a), y: c.c.y + c.r * Math.sin(a) };
}

function pointIds(e: SketchEntity): Id[] {
  switch (e.kind) {
    case 'point':
      return [e.id];
    case 'line':
      return [e.start, e.end];
    case 'circle':
      return [e.center];
    case 'arc':
      return [e.center, e.start, e.end];
    case 'spline':
      return [...e.controlPoints];
  }
}

function entitiesOf(k: SketchConstraintKind): Id[] {
  const sel = (s: PointSel | undefined): Id[] => (s ? [s.entity] : []);
  const idOrSel = (v: Id | PointSel): Id[] => (typeof v === 'string' ? [v] : [v.entity]);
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
      return [...sel(k.a), ...sel(k.b), ...idOrSel(k.about)];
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
  }
}

function refersTo(k: SketchConstraintKind, changed: { has(id: Id): boolean }): boolean {
  return entitiesOf(k).some((id) => changed.has(id));
}

type Outcome = { kind: 'keep' } | { kind: 'drop' } | { kind: 'replace'; versions: SketchConstraint[] };

interface Mapper {
  /** The new id for an entity reference, or null when the entity is gone or was split. */
  ent(id: Id): Id | null;
  /** The new selector for a point reference, or null when that end was cut away or moved. */
  sel(s: PointSel): PointSel | null;
}

function makeMapper(changed: ReadonlyMap<Id, EditReplacement>, byId: ReadonlyMap<Id, SketchEntity>, gone: ReadonlySet<Id>): Mapper {
  return {
    ent(id) {
      if (gone.has(id)) return null;
      const rep = changed.get(id);
      if (!rep) return id;
      return rep.pieces.length === 1 ? id : null;
    },
    sel(s) {
      if (gone.has(s.entity)) return null;
      const rep = changed.get(s.entity);
      if (!rep) return s;
      if (rep.pieces.length !== 1) return null;
      const piece = rep.pieces[0]!;
      const e = byId.get(s.entity);
      if (!e) return null;
      if (s.point === 'center') return e.kind === 'arc' || e.kind === 'circle' ? s : null;
      if (s.point === 'start') return piece.keepStart && e.kind !== 'circle' ? s : null;
      if (s.point === 'end') return piece.keepEnd && e.kind !== 'circle' ? s : null;
      return null;
    },
  };
}

function mapConstraint(c: SketchConstraint, m: Mapper, newCurveIds: ReadonlyMap<Id, Id[]>, ids: IdSource): Outcome {
  const k = c.constraint;
  // A horizontal or vertical line split into pieces stays horizontal on each piece. The first piece keeps the id.
  if (k.kind === 'horizontal' || k.kind === 'vertical') {
    if (m.ent(k.line) === null) {
      const pieces = newCurveIds.get(k.line) ?? [];
      if (pieces.length === 0) return { kind: 'drop' };
      return {
        kind: 'replace',
        versions: pieces.map((line, i) => ({ ...c, id: i === 0 ? c.id : ids.next('c'), constraint: { ...k, line } })),
      };
    }
  }
  const next = mapKind(k, m);
  if (!next) return { kind: 'drop' };
  if (JSON.stringify(next) === JSON.stringify(k)) return { kind: 'keep' };
  return { kind: 'replace', versions: [{ ...c, constraint: next }] };
}

function mapKind(k: SketchConstraintKind, m: Mapper): SketchConstraintKind | null {
  const ent = (id: Id): Id | null => m.ent(id);
  const sel = (s: PointSel): PointSel | null => m.sel(s);
  const idOrSel = (v: Id | PointSel): Id | PointSel | null => (typeof v === 'string' ? ent(v) : sel(v));
  switch (k.kind) {
    case 'coincident': {
      const a = sel(k.a);
      const b = sel(k.b);
      return a && b ? { ...k, a, b } : null;
    }
    case 'horizontal':
    case 'vertical': {
      const line = ent(k.line);
      return line ? { ...k, line } : null;
    }
    case 'parallel':
    case 'perpendicular':
    case 'tangent':
    case 'equal':
    case 'concentric':
    case 'collinear':
    case 'angle': {
      const a = ent(k.a);
      const b = ent(k.b);
      return a && b ? { ...k, a, b } : null;
    }
    case 'midpoint': {
      const point = sel(k.point);
      const line = ent(k.line);
      return point && line ? { ...k, point, line } : null;
    }
    case 'symmetric': {
      const a = sel(k.a);
      const b = sel(k.b);
      const about = idOrSel(k.about);
      return a && b && about ? { ...k, a, b, about } : null;
    }
    case 'fixed': {
      const point = sel(k.point);
      return point ? { ...k, point } : null;
    }
    case 'distance':
    case 'horizontalDistance':
    case 'verticalDistance': {
      const a = sel(k.a);
      const b = sel(k.b);
      return a && b ? { ...k, a, b } : null;
    }
    case 'radius':
    case 'diameter': {
      const entity = ent(k.entity);
      return entity ? { ...k, entity } : null;
    }
  }
}
