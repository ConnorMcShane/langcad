// Pure mapping between the sketch layer's model and the document's sketch feature (P3-02). No React, no store, no solver.
//
//   - planes: the sketch frame ids (plane-xy, ...) and the document's origin planes (XY, ...), both ways.
//   - entities and constraints: the sketch layer uses the schema's shapes, so they pass through unchanged. A kind the
//     schema cannot hold is never created by the tools (the session says "Not kept" for those), so nothing is dropped here.
//   - solver results: SketchOutput (points, radii, degrees of freedom, per-entity mobility) become SketchStates. A solve
//     the solver could not decide is never a conflict (ADR-009); only a proved conflict is.
//   - write-back: solved coordinates are stored in the entities, so what is drawn and what an extrude uses are the same.

import type { Feature, PlaneRef, SketchOutput, SolveDiagnostic, SolveRequest } from '@cad/document';
import type { ReferenceId } from '../model/reference-geometry';
import type { Vec2 } from '../sketch/geometry/vec2';
import type { Id, SketchConstraint, SketchEntity } from '../sketch/model/types';
import type { Mobility, SketchDiagnostic, SketchStates, SketchSolveStatus } from '../sketch/host/sketch-host';

/** The sketch model the host edits: the same shape as a sketch feature's entities and constraints. */
export interface SketchModel {
  readonly entities: readonly SketchEntity[];
  readonly constraints: readonly SketchConstraint[];
}

export type OriginPlaneName = 'XY' | 'XZ' | 'YZ';

const FRAME_OF_ORIGIN: Record<OriginPlaneName, Exclude<ReferenceId, 'origin'>> = {
  XY: 'plane-xy',
  XZ: 'plane-xz',
  YZ: 'plane-yz',
};

/** The document's plane reference for one of the three origin planes, by sketch frame id. Null for any other id. */
export function planeRefOfFrame(frameId: string): PlaneRef | null {
  for (const [plane, id] of Object.entries(FRAME_OF_ORIGIN) as [OriginPlaneName, string][]) {
    if (id === frameId) return { kind: 'origin', plane };
  }
  return null;
}

/** The sketch frame id of a plane reference, when this build can draw on it. Faces and reference planes are not yet supported. */
export function frameIdOfPlaneRef(plane: PlaneRef): Exclude<ReferenceId, 'origin'> | null {
  return plane.kind === 'origin' ? FRAME_OF_ORIGIN[plane.plane] : null;
}

/** Degrees of freedom an entity of this kind has on its own, before constraints. Used to tell free from partly fixed. */
export function fullDofOf(e: SketchEntity): number {
  switch (e.kind) {
    case 'point':
      return 2;
    case 'line':
      return 4;
    case 'circle':
      return 3;
    case 'arc':
      return 5;
    case 'spline':
      return 2 * e.controlPoints.length;
    case 'ellipse':
      // The centre (2), and the major radius, minor radius and rotation (3). Constraints on an ellipse are out of scope (P8-07).
      return 5;
    case 'projectedEdge':
      // A copied edge adds no freedom of its own: its two points carry it, and the document pins them (P4).
      return 0;
    case 'text':
      return 0;
  }
}

/** Free: all of the entity's own freedom remains. Fixed: none remains. Partial: some is removed. */
export function mobilityOf(entities: readonly SketchEntity[], freeDof: Readonly<Record<Id, number>>): Record<Id, Mobility> {
  const out: Record<Id, Mobility> = {};
  for (const e of entities) {
    const dof = freeDof[e.id];
    if (dof === undefined) continue;
    out[e.id] = dof <= 0 ? 'fixed' : dof >= fullDofOf(e) ? 'free' : 'partial';
  }
  return out;
}

function diagnosticsOf(list: readonly SolveDiagnostic[]): SketchDiagnostic[] {
  return list.map((d) => ({
    severity: d.code === 'REDUNDANT' ? 'info' : 'warning',
    message: d.message,
    constraintIds: [...d.constraints],
    entityIds: [...(d.entities ?? [])],
  }));
}

/** The states of a sketch the solver has solved. Points and radii are not included: the host writes them into the entities. */
export function statesFromSolve(out: SketchOutput, entities: readonly SketchEntity[]): SketchStates {
  return {
    status: out.dof === 0 ? 'fully' : 'under',
    dof: out.dof,
    mobility: mobilityOf(entities, out.mobility),
    conflictConstraintIds: [],
    redundantConstraintIds: [...out.redundant],
    diagnostics: diagnosticsOf(out.diagnostics),
    points: null,
    radii: null,
  };
}

/** Feature error codes that mean "the solver could not decide", as opposed to a proved conflict or a bad input. */
export const NOT_DECIDED_CODES: ReadonlySet<string> = new Set(['SKETCH_NOT_SOLVED', 'SKETCH_TIME_LIMIT', 'SKETCH_TOO_SLOW', 'SKETCH_SOLVER_FAILED']);

/** The status for a solve that was not decided: not converged, or the solver stopped. Never a conflict. */
export function undecidedStatus(code: string): SketchSolveStatus {
  return code === 'SKETCH_NOT_SOLVED' ? 'notConverged' : 'failed';
}

/** Copies the solved coordinates and radii into the entities, so the stored sketch is the drawn one. Pure. */
export function writeBackSolved(
  model: SketchModel,
  points: Readonly<Record<Id, Vec2>>,
  radii: Readonly<Record<Id, number>> | undefined,
): SketchModel {
  return {
    constraints: model.constraints,
    entities: model.entities.map((e) => {
      if (e.kind === 'point') {
        const p = points[e.id];
        return p ? { ...e, x: p.x, y: p.y } : e;
      }
      if (e.kind === 'circle') {
        const r = radii?.[e.id];
        return r !== undefined ? { ...e, radius: r } : e;
      }
      return e;
    }),
  };
}

/** Moves one point to a position, for a drag frame. The stored model is not changed. */
export function movedPoint(model: SketchModel, pointId: Id, at: Vec2): SketchModel {
  return {
    constraints: model.constraints,
    entities: model.entities.map((e) => (e.id === pointId && e.kind === 'point' ? { ...e, x: at.x, y: at.y } : e)),
  };
}

/** The next name for a new sketch: "Sketch n", one more than the largest n in use. */
export function nextSketchName(features: readonly Feature[]): string {
  let max = 0;
  for (const f of features) {
    const m = /^Sketch (\d+)$/.exec(f.name);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `Sketch ${max + 1}`;
}

/** A grab of the sketch: what moves, where the press was, and where the cursor is now. Points are in sketch mm. */
export interface DragGrab {
  readonly kind: 'point' | 'line' | 'circle';
  readonly id: Id;
  readonly press: Vec2;
  readonly cursor: Vec2;
  /** The coordinates of the points the grab moves, as they were at the press. */
  readonly starts: Readonly<Record<Id, Vec2>>;
  /** For a circle: its centre point, whose position fixes where the radius is measured from. */
  readonly centreId?: Id;
}

/**
 * The model with the solved positions and radii of a drag's last good frame written in. The drag's end stores this, so the
 * final solve starts from the answer the frames showed and does not re-solve the drag from the raw pointer position.
 */
export function withSolvedFrame(model: SketchModel, points: Readonly<Record<Id, Vec2>> | null, radii: Readonly<Record<Id, number>> | null): SketchModel {
  if (!points && !radii) return model;
  return {
    ...model,
    entities: model.entities.map((e) => {
      if (e.kind === 'point' && points?.[e.id]) return { ...e, x: points[e.id]!.x, y: points[e.id]!.y };
      if (e.kind === 'circle' && radii?.[e.id] !== undefined) return { ...e, radius: radii[e.id]! };
      return e;
    }),
  };
}

/**
 * The holds a drag adds to its solver request, for the one drag only. A circle's rim keeps its centre where it is; a
 * circle's centre keeps its radius. A hold is not added where the sketch already fixes the centre or sizes the circle.
 */
export function dragHolds(request: SolveRequest, g: DragGrab, entities: readonly SketchEntity[]): SolveRequest {
  const holds: SolveRequest['constraints'][number][] = [];
  const has = (kind: string, pick: (c: Record<string, unknown>) => unknown, value: unknown) =>
    request.constraints.some((c) => (c.constraint as { kind: string }).kind === kind && pick(c.constraint as unknown as Record<string, unknown>) === value);
  if (g.kind === 'circle' && g.centreId) {
    const centre = g.centreId;
    const fixed = has('fixed', (k) => (k.point as { entity?: unknown } | undefined)?.entity, centre);
    if (!fixed) holds.push({ id: `drag:centre:${g.id}`, constraint: { kind: 'fixed', point: { entity: centre, point: 'self' } } });
  }
  if (g.kind === 'point') {
    for (const e of entities) {
      if (e.kind !== 'circle' || e.center !== g.id) continue;
      const sized = has('radius', (k) => k.entity, e.id) || has('diameter', (k) => k.entity, e.id);
      if (!sized) holds.push({ id: `drag:radius:${e.id}`, constraint: { kind: 'radius', entity: e.id, value: e.radius } });
    }
  }
  holds.push(...axisHolds(request, g));
  return holds.length > 0 ? { ...request, constraints: [...request.constraints, ...holds] } : request;
}

/**
 * The mirror axis of a symmetric relation that the drag would move (one of its two points is dragged, or a dragged point
 * lies on it) is held at both ends, for this drag only, so the original follows the copy and the axis stays where it is.
 * No hold is made when the drag moves the axis itself, or a point on it: the axis is then what the user is moving.
 */
function axisHolds(request: SolveRequest, g: DragGrab): SolveRequest['constraints'][number][] {
  const dragged = new Set<Id>(g.kind === 'point' ? [g.id] : g.kind === 'line' ? Object.keys(g.starts) : g.centreId ? [g.centreId] : []);
  if (dragged.size === 0) return [];
  const pointAt = new Map<Id, { x: number; y: number }>();
  const lineEnds = new Map<Id, { start: Id; end: Id }>();
  for (const e of request.entities as readonly { id: Id; kind: string; x?: number; y?: number; start?: Id; end?: Id }[]) {
    if (e.kind === 'point') pointAt.set(e.id, { x: e.x ?? 0, y: e.y ?? 0 });
    if (e.kind === 'line' && e.start !== undefined && e.end !== undefined) lineEnds.set(e.id, { start: e.start, end: e.end });
  }
  const fixedAlready = new Set<Id>(request.constraints.flatMap((c) => {
    const k = c.constraint as { kind: string; point?: { entity: Id } };
    return k.kind === 'fixed' && k.point ? [k.point.entity] : [];
  }));
  const out: SolveRequest['constraints'][number][] = [];
  const held = new Set<Id>();
  for (const c of request.constraints) {
    const k = c.constraint as { kind: string; a?: { entity: Id }; b?: { entity: Id }; about?: Id | { entity: Id } };
    if (k.kind !== 'symmetric' || !k.a || !k.b || k.about === undefined) continue;
    if (!dragged.has(k.a.entity) && !dragged.has(k.b.entity)) continue;
    const axisPoints: Id[] = typeof k.about === 'string'
      ? (lineEnds.has(k.about) ? [lineEnds.get(k.about)!.start, lineEnds.get(k.about)!.end] : [])
      : [k.about.entity];
    if (axisPoints.length === 0 || axisPoints.some((p) => dragged.has(p))) continue;
    if (g.kind === 'point' && axisPoints.length === 2) {
      // A point on the axis itself: the axis is what the user would move, so no hold.
      const a = pointAt.get(axisPoints[0]!);
      const b = pointAt.get(axisPoints[1]!);
      const p = pointAt.get(g.id);
      if (a && b && p) {
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        const dist = len === 0 ? 0 : Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / len;
        if (dist < 1e-6) continue;
      }
    }
    for (const p of axisPoints) {
      if (held.has(p) || fixedAlready.has(p)) continue;
      held.add(p);
      out.push({ id: `drag:axis:${p}`, constraint: { kind: 'fixed', point: { entity: p, point: 'self' } } } as SolveRequest['constraints'][number]);
    }
  }
  return out;
}

/**
 * The model with a grab applied. A point goes to the cursor; a line moves by the cursor's travel; a circle's radius is
 * the distance from its centre to the cursor. Pure: the stored model is not changed.
 */
export function moveModel(model: SketchModel, g: DragGrab): SketchModel {
  const dx = g.cursor.x - g.press.x;
  const dy = g.cursor.y - g.press.y;
  const centre = g.centreId !== undefined ? g.starts[g.centreId] : undefined;
  return {
    constraints: model.constraints,
    entities: model.entities.map((e) => {
      if (e.kind === 'point') {
        if (g.kind === 'point' && e.id === g.id) return { ...e, x: g.cursor.x, y: g.cursor.y };
        const s = g.starts[e.id];
        if (g.kind === 'line' && s) return { ...e, x: s.x + dx, y: s.y + dy };
        return e;
      }
      if (e.kind === 'circle' && g.kind === 'circle' && e.id === g.id && centre) {
        return { ...e, radius: Math.max(0.01, Math.hypot(g.cursor.x - centre.x, g.cursor.y - centre.y)) };
      }
      return e;
    }),
  };
}
