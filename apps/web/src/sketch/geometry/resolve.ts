/**
 * Turns schema-shaped sketch entities into positions and curves, so the snap,
 * render and pick code work on geometry rather than ids. Pure maths.
 *
 * Positions come from the point entities. The solver is not involved: the
 * dev host stores coordinates directly, and the later solver mission will
 * feed solved coordinates through the same shape.
 */
import { SKETCH_ORIGIN_ID, textContours } from '@cad/document';
import type { Id, SketchEntity } from '../model/types';
import { arcCentreStartEnd, type ArcCurve, type CircleCurve, type Curve, type LineCurve } from './curves';
import { angleOf, sub, type Vec2 } from './vec2';

export interface ResolvedCurve {
  readonly entityId: Id;
  readonly curve: Curve;
  readonly construction: boolean;
}

/** An ellipse with its centre resolved to a plane point. Radii in mm; `rotation` in radians from the sketch x axis. */
export interface ResolvedEllipse {
  readonly entityId: Id;
  readonly centre: Vec2;
  readonly majorRadius: number;
  readonly minorRadius: number;
  readonly rotation: number;
  readonly construction: boolean;
}

/** A spline interpolated through its sketch control points. */
export interface ResolvedSpline {
  readonly entityId: Id;
  readonly points: readonly Vec2[];
  readonly construction: boolean;
}

/** P4. A copied edge's two end points, from the sketch's points. */
export interface ResolvedCopiedEdge {
  readonly entityId: Id;
  readonly a: Vec2;
  readonly b: Vec2;
}
export interface ResolvedText { readonly entityId: Id; readonly contours: readonly (readonly Vec2[])[]; readonly construction: boolean }

export interface ResolvedSketch {
  readonly points: ReadonlyMap<Id, Vec2>;
  /** Point entities with their construction flag, keyed by id. */
  readonly pointEntities: ReadonlyMap<Id, { construction: boolean }>;
  readonly curves: readonly ResolvedCurve[];
  readonly curveById: ReadonlyMap<Id, ResolvedCurve>;
  /**
   * P8-07. The sketch's ellipses. They are not in `curves`: a curve is a line, circle or arc, and the tools that work on those
   * never see an ellipse. Picking and drawing read this list.
   */
  readonly ellipses: readonly ResolvedEllipse[];
  /** Spline entities, kept separate from line, arc and circle curves because they have no curve constraints yet. */
  readonly splines: readonly ResolvedSpline[];
  /** P4. The sketch's copied edges. Like ellipses, they are not in `curves`. */
  readonly copiedEdges: readonly ResolvedCopiedEdge[];
  readonly texts: readonly ResolvedText[];
  readonly entities: ReadonlyMap<Id, SketchEntity>;
  /** Plain-language problems, such as an entity that references a missing point. */
  readonly problems: readonly string[];
}

/**
 * Resolves entities to geometry. `solved` overrides point positions when a
 * solver has moved them; points without an override keep their stored coordinates.
 */
export function resolveSketch(entities: readonly SketchEntity[], solved?: Readonly<Record<Id, Vec2>> | null): ResolvedSketch {
  const points = new Map<Id, Vec2>();
  const pointEntities = new Map<Id, { construction: boolean }>();
  const byId = new Map<Id, SketchEntity>();
  for (const e of entities) {
    byId.set(e.id, e);
    if (e.kind === 'point') {
      points.set(e.id, solved?.[e.id] ?? { x: e.x, y: e.y });
      pointEntities.set(e.id, { construction: e.construction === true });
    }
  }
  const problems: string[] = [];
  const curves: ResolvedCurve[] = [];
  const ellipses: ResolvedEllipse[] = [];
  const splines: ResolvedSpline[] = [];
  const copiedEdges: ResolvedCopiedEdge[] = [];
  const texts: ResolvedText[] = [];
  for (const e of entities) {
    if (e.kind === 'projectedEdge') {
      const a = points.get(e.start);
      const b = points.get(e.end);
      if (a && b) {
        copiedEdges.push({ entityId: e.id, a, b });
        curves.push({ entityId: e.id, curve: { kind: 'line', a, b }, construction: e.construction === true });
      }
      else problems.push(`${e.id} refers to missing point ${a ? e.end : e.start}`);
      continue;
    }
    if (e.kind === 'ellipse') {
      const centre = points.get(e.center);
      if (centre) ellipses.push({ entityId: e.id, centre, majorRadius: e.majorRadius, minorRadius: e.minorRadius, rotation: e.rotation, construction: e.construction === true });
      else problems.push(`${e.id} refers to missing point ${e.center}`);
      continue;
    }
    if (e.kind === 'text') {
      const anchor = points.get(e.anchor);
      if (anchor) texts.push({ entityId: e.id, contours: textContours(e.value, e.height, e.font, e.rotation, anchor), construction: false });
      else problems.push(`${e.id} refers to missing point ${e.anchor}`);
      continue;
    }
    if (e.kind === 'spline') {
      const splinePoints = e.controlPoints.map((id) => points.get(id));
      const missing = e.controlPoints.find((id) => !points.has(id));
      if (missing) problems.push(`${e.id} refers to missing point ${missing}`);
      else if (splinePoints.length >= 2) splines.push({ entityId: e.id, points: splinePoints as Vec2[], construction: e.construction === true });
      continue;
    }
    if (e.kind === 'point') continue;
    const construction = e.construction === true;
    const need = (pid: Id): Vec2 | null => {
      const p = points.get(pid);
      if (!p) problems.push(`${e.id} refers to missing point ${pid}`);
      return p ?? null;
    };
    let curve: Curve | null = null;
    if (e.kind === 'line') {
      const a = need(e.start);
      const b = need(e.end);
      if (a && b) curve = { kind: 'line', a, b } satisfies LineCurve;
    } else if (e.kind === 'circle') {
      const c = need(e.center);
      if (c) curve = { kind: 'circle', c, r: e.radius } satisfies CircleCurve;
    } else if (e.kind === 'arc') {
      const c = need(e.center);
      const s = need(e.start);
      const t = need(e.end);
      if (c && s && t) {
        const arc = arcCentreStartEnd(c, s, t);
        if (arc) curve = arc satisfies ArcCurve;
        else problems.push(`${e.id} has a zero radius`);
      }
    }
    if (curve) {
      const rc: ResolvedCurve = { entityId: e.id, curve, construction };
      curves.push(rc);
    }
  }
  const curveById = new Map(curves.map((c) => [c.entityId, c] as const));
  return { points, pointEntities, curves, curveById, ellipses, splines, copiedEdges, texts, entities: byId, problems };
}

/** Angle of a point seen from a centre, in radians. */
export function angleFrom(centre: Vec2, p: Vec2): number {
  return angleOf(sub(p, centre));
}

/** Ids of the point entities an entity depends on. Used to find what to move when a point is dragged. */
export function pointsOfEntity(entity: SketchEntity): Id[] {
  switch (entity.kind) {
    case 'point':
      return [entity.id];
    case 'line':
      return [entity.start, entity.end];
    case 'circle':
      return [entity.center];
    case 'arc':
      return [entity.center, entity.start, entity.end];
    case 'spline':
      return [...entity.controlPoints];
    case 'ellipse':
      return [entity.center];
    case 'projectedEdge':
      return [entity.start, entity.end];
    case 'text':
      return [entity.anchor];
  }
}

/** Position of a point selector: a point entity, or the start, end or centre of a line, arc or circle. */
export function pointOfSel(sketch: ResolvedSketch, sel: { entity: Id; point: 'self' | 'start' | 'end' | 'center' }): Vec2 | null {
  // The sketch origin is the point (0, 0) of the plane. It is a reference, not an entity.
  if (sel.entity === SKETCH_ORIGIN_ID) return sel.point === 'self' ? { x: 0, y: 0 } : null;
  const e = sketch.entities.get(sel.entity);
  if (!e) return null;
  if (e.kind === 'point') return sketch.points.get(e.id) ?? null;
  if (e.kind === 'line') {
    if (sel.point === 'start') return sketch.points.get(e.start) ?? null;
    if (sel.point === 'end') return sketch.points.get(e.end) ?? null;
    return null;
  }
  if (e.kind === 'circle' || e.kind === 'arc') {
    if (sel.point === 'center') return sketch.points.get(e.center) ?? null;
    if (sel.point === 'start' && e.kind === 'arc') return sketch.points.get(e.start) ?? null;
    if (sel.point === 'end' && e.kind === 'arc') return sketch.points.get(e.end) ?? null;
  }
  return null;
}
