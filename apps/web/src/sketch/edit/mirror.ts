/**
 * Mirror: copy picked points, lines, circles and arcs across a line (the axis). Each copied point is related to its
 * original by a symmetric relation about the axis, so the copy follows the original when the sketch is changed. A point
 * on the axis is joined to its own copy instead. A circle's or arc's copy is equal in radius to it. An arc's copy runs
 * counter-clockwise from the mirror of its end to the mirror of its start, which keeps its direction.
 * Pure: no document, no solver. The tool passes the picks and the axis; the plan is one `add` batch.
 */
import type { Curve, ArcCurve } from '../geometry/curves';
import type { ResolvedSketch } from '../geometry/resolve';
import type { Vec2 } from '../geometry/vec2';
import type { Id, IdSource, SketchBatch, SketchConstraint, SketchConstraintKind, SketchEntity } from '../model/types';

export interface MirrorInput {
  readonly sketch: ResolvedSketch;
  readonly entities: readonly SketchEntity[];
  /** The sketch's relations. A coincident pair between two copied points is copied as a coincident pair of copies. */
  readonly constraints: readonly SketchConstraint[];
  readonly picks: readonly Id[];
  readonly axis: Id;
  readonly ids: IdSource;
}

export interface MirrorPlan {
  readonly batch: SketchBatch;
  /** The copies, for the preview: the same geometry the batch creates, before the solver. */
  readonly curves: readonly Curve[];
  readonly points: readonly Vec2[];
}

const EPS = 1e-6;

/** The point mirrored across the line through a and b. */
export function reflectAcross(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  const fx = a.x + t * dx;
  const fy = a.y + t * dy;
  return { x: 2 * fx - p.x, y: 2 * fy - p.y };
}

export function planMirror(input: MirrorInput): MirrorPlan | { error: string } {
  const { sketch, ids } = input;
  const byId = new Map(input.entities.map((e) => [e.id, e] as const));
  const axisEntity = byId.get(input.axis);
  if (!axisEntity || axisEntity.kind !== 'line') return { error: 'Click a line to mirror about.' };
  if (input.picks.includes(input.axis)) return { error: 'The mirror line cannot be one of the things mirrored.' };
  const A = sketch.points.get(axisEntity.start);
  const B = sketch.points.get(axisEntity.end);
  if (!A || !B) return { error: 'The mirror line has no end points.' };
  if (Math.hypot(B.x - A.x, B.y - A.y) < EPS) return { error: 'The mirror line has no length.' };
  if (input.picks.length === 0) return { error: 'Pick the geometry to mirror first, then press Enter.' };

  const picked: SketchEntity[] = [];
  for (const id of input.picks) {
    const e = byId.get(id);
    if (!e) return { error: 'A picked piece is no longer in the sketch.' };
    if (e.kind === 'spline') return { error: 'Mirror does not copy splines yet.' };
    picked.push(e);
  }

  // One copy per original point, however many picked pieces use it.
  const copyOf = new Map<Id, Id>();
  // Where each copy is: the copies are not in the sketch yet, so the preview reads them from here.
  const copyAt = new Map<Id, Vec2>();
  const entities: SketchEntity[] = [];
  const constraints: SketchConstraint[] = [];
  const relate = (kind: SketchConstraintKind) => constraints.push({ id: ids.next('k'), enabled: true, constraint: kind });
  const mirroredPoint = (pid: Id): Id | null => {
    const existing = copyOf.get(pid);
    if (existing) return existing;
    const p = sketch.points.get(pid);
    const e = byId.get(pid);
    if (!p || !e || e.kind !== 'point') return null;
    const m = reflectAcross(p, A, B);
    const cid = ids.next('p');
    copyOf.set(pid, cid);
    copyAt.set(cid, m);
    const construction = e.construction === true ? { construction: true } : {};
    entities.push({ id: cid, kind: 'point', x: m.x, y: m.y, ...construction });
    if (Math.hypot(m.x - p.x, m.y - p.y) < EPS) {
      // On the axis: the copy is the original.
      relate({ kind: 'coincident', a: { entity: pid, point: 'self' }, b: { entity: cid, point: 'self' } });
    } else {
      relate({ kind: 'symmetric', a: { entity: pid, point: 'self' }, b: { entity: cid, point: 'self' }, about: input.axis });
    }
    return cid;
  };

  const curves: Curve[] = [];
  const points: Vec2[] = [];
  for (const e of picked) {
    if (e.kind === 'point') {
      if (!mirroredPoint(e.id)) return { error: 'A picked point is missing.' };
      points.push(copyAt.get(copyOf.get(e.id)!)!);
      continue;
    }
    const construction = e.construction === true ? { construction: true } : {};
    if (e.kind === 'line') {
      const s = mirroredPoint(e.start);
      const t = mirroredPoint(e.end);
      if (!s || !t) return { error: 'A picked line has no end points.' };
      const lid = ids.next('l');
      entities.push({ id: lid, kind: 'line', start: s, end: t, ...construction });
      curves.push({ kind: 'line', a: copyAt.get(s)!, b: copyAt.get(t)! });
    } else if (e.kind === 'circle') {
      const c = mirroredPoint(e.center);
      if (!c) return { error: 'A picked circle has no centre.' };
      const cid = ids.next('c');
      entities.push({ id: cid, kind: 'circle', center: c, radius: e.radius, ...construction });
      relate({ kind: 'equal', a: e.id, b: cid });
      curves.push({ kind: 'circle', c: copyAt.get(c)!, r: e.radius });
    } else if (e.kind === 'arc') {
      const c = mirroredPoint(e.center);
      const s = mirroredPoint(e.start);
      const t = mirroredPoint(e.end);
      if (!c || !s || !t) return { error: 'A picked arc has no end points.' };
      const aid = ids.next('a');
      // Mirror reverses the direction, so the copy starts at the mirror of the original's end.
      entities.push({ id: aid, kind: 'arc', center: c, start: t, end: s, ...construction });
      relate({ kind: 'equal', a: e.id, b: aid });
      curves.push(arcCurve(copyAt.get(c)!, copyAt.get(t)!, copyAt.get(s)!, radiusOf(sketch, e.center, e.start)));
    } else {
      return { error: 'This kind of geometry cannot be mirrored.' };
    }
  }

  // A joint between two copied points is a joint between their copies (a square's corners stay joined).
  for (const c of input.constraints) {
    if (!c.enabled || c.constraint.kind !== 'coincident') continue;
    const a = copyOf.get(c.constraint.a.entity);
    const b = copyOf.get(c.constraint.b.entity);
    if (a && b) relate({ kind: 'coincident', a: { entity: a, point: 'self' }, b: { entity: b, point: 'self' } });
  }

  return { batch: { entities, constraints, deferred: [] }, curves, points };
}

function radiusOf(sketch: ResolvedSketch, centre: Id, start: Id): number {
  const c = sketch.points.get(centre)!;
  const s = sketch.points.get(start)!;
  return Math.hypot(s.x - c.x, s.y - c.y);
}

/** The counter-clockwise arc about c from point s to point t, with radius r. */
function arcCurve(c: Vec2, s: Vec2, t: Vec2, r: number): ArcCurve {
  const a0 = Math.atan2(s.y - c.y, s.x - c.x);
  let sweep = Math.atan2(t.y - c.y, t.x - c.x) - a0;
  while (sweep <= 0) sweep += 2 * Math.PI;
  while (sweep > 2 * Math.PI) sweep -= 2 * Math.PI;
  return { kind: 'arc', c, r, a0, sweep };
}
