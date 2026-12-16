// Independent residual checks. These are written from the geometric meaning of each constraint, on the solved
// point and radius values only. They do not use the solver's equations, gradients or lowering, so a bug in those
// cannot hide here. Each function returns residual rows that are zero when the constraint holds.

import { SKETCH_ORIGIN_ID, type ConstraintKind, type Id, type Point2, type PointSel, type SketchEntity, type SketchInput } from '../src/types';

export interface Geometry {
  readonly points: Readonly<Record<Id, Point2>>;
  readonly radii: Readonly<Record<Id, number>>;
}

export function entitiesById(sketch: SketchInput): Map<Id, SketchEntity> {
  return new Map(sketch.entities.map((e) => [e.id, e] as const));
}

const TAU = 2 * Math.PI;
const wrap = (a: number) => a - TAU * Math.round(a / TAU);

export function independentRows(sketch: SketchInput, g: Geometry, k: ConstraintKind): number[] {
  const byId = entitiesById(sketch);
  const P = (p: Point2 | undefined): Point2 => {
    if (!p) throw new Error('missing point');
    return p;
  };
  const sel = (s: PointSel): Point2 => {
    // The sketch origin is the fixed point (0, 0) by definition, not a solved value.
    if (s.entity === SKETCH_ORIGIN_ID) return { x: 0, y: 0 };
    const e = byId.get(s.entity);
    if (!e) throw new Error(`no entity ${s.entity}`);
    if (e.kind === 'point') return P(g.points[e.id]);
    if (e.kind === 'line') return P(g.points[s.point === 'end' ? e.end : e.start]);
    if (e.kind === 'circle') return P(g.points[e.center]);
    if (e.kind === 'arc') return P(g.points[s.point === 'center' ? e.center : s.point === 'end' ? e.end : e.start]);
    throw new Error('spline');
  };
  const ends = (id: Id): [Point2, Point2] => {
    const e = byId.get(id);
    if (!e || e.kind !== 'line') throw new Error(`${id} is not a line`);
    return [P(g.points[e.start]), P(g.points[e.end])];
  };
  const centreOf = (id: Id): Point2 => {
    const e = byId.get(id);
    if (!e || (e.kind !== 'circle' && e.kind !== 'arc')) throw new Error(`${id} has no centre`);
    return P(g.points[e.center]);
  };
  const radiusOf = (id: Id): number => {
    const e = byId.get(id);
    if (!e) throw new Error(`no entity ${id}`);
    if (e.kind === 'circle') return g.radii[id]!;
    if (e.kind === 'arc') return g.radii[id]!;
    throw new Error(`${id} has no radius`);
  };
  const dist = (a: Point2, b: Point2) => Math.hypot(b.x - a.x, b.y - a.y);
  const dirOf = (id: Id): Point2 => {
    const [a, b] = ends(id);
    return { x: b.x - a.x, y: b.y - a.y };
  };
  /** Perpendicular distance from p to the infinite line through the line entity id. */
  const lineDist = (p: Point2, id: Id): number => {
    const [a] = ends(id);
    const d = dirOf(id);
    return ((d.x * (p.y - a.y) - d.y * (p.x - a.x)) / Math.hypot(d.x, d.y));
  };
  /** Endpoint ids of a line or arc, as point ids. */
  const endPointIds = (id: Id): string[] => {
    const e = byId.get(id)!;
    if (e.kind === 'line') return [e.start, e.end];
    if (e.kind === 'arc') return [e.start, e.end];
    return [];
  };

  switch (k.kind) {
    case 'coincident': {
      if ('curve' in k) {
        const p = sel(k.a);
        const e = byId.get(k.curve)!;
        if (e.kind === 'line') return [lineDist(p, e.id)];
        return [dist(p, centreOf(e.id)) - radiusOf(e.id)];
      }
      const a = sel(k.a), b = sel(k.b);
      return [a.x - b.x, a.y - b.y];
    }
    case 'horizontal': {
      if ('line' in k) {
        const [a, b] = ends(k.line);
        return [a.y - b.y];
      }
      return [sel(k.a).y - sel(k.b).y];
    }
    case 'vertical': {
      if ('line' in k) {
        const [a, b] = ends(k.line);
        return [a.x - b.x];
      }
      return [sel(k.a).x - sel(k.b).x];
    }
    case 'parallel': {
      const a = dirOf(k.a), b = dirOf(k.b);
      return [(a.x * b.y - a.y * b.x) / (Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y))];
    }
    case 'perpendicular': {
      const a = dirOf(k.a), b = dirOf(k.b);
      return [(a.x * b.x + a.y * b.y) / (Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y))];
    }
    case 'tangent': {
      const ea = byId.get(k.a)!, eb = byId.get(k.b)!;
      if (ea.kind === 'line' && eb.kind === 'line') {
        const a = dirOf(k.a), b = dirOf(k.b);
        return [(a.x * b.y - a.y * b.x) / (Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y))];
      }
      const lineId = ea.kind === 'line' ? k.a : eb.kind === 'line' ? k.b : null;
      const curveId = lineId === k.a ? k.b : k.a;
      if (lineId !== null) {
        const shared = endPointIds(curveId).find((p) => endPointIds(lineId).includes(p));
        if (shared !== undefined && byId.get(curveId)!.kind === 'arc') {
          // Shared end point: the line is perpendicular to the radius at that point.
          const d = dirOf(lineId);
          const r = { x: g.points[shared]!.x - centreOf(curveId).x, y: g.points[shared]!.y - centreOf(curveId).y };
          return [(d.x * r.x + d.y * r.y) / (Math.hypot(d.x, d.y) * Math.hypot(r.x, r.y))];
        }
        return [Math.abs(lineDist(centreOf(curveId), lineId)) - radiusOf(curveId)];
      }
      // Circle or arc with circle or arc.
      const c1 = centreOf(k.a), c2 = centreOf(k.b);
      const r1 = radiusOf(k.a), r2 = radiusOf(k.b);
      const shared = ea.kind === 'arc' && eb.kind === 'arc' ? endPointIds(k.a).find((p) => endPointIds(k.b).includes(p)) : undefined;
      if (shared !== undefined) {
        const p = g.points[shared]!;
        const n1 = { x: p.x - c1.x, y: p.y - c1.y }, n2 = { x: p.x - c2.x, y: p.y - c2.y };
        return [(n1.x * n2.y - n1.y * n2.x) / (Math.hypot(n1.x, n1.y) * Math.hypot(n2.x, n2.y))];
      }
      const D = dist(c1, c2);
      return [k.internal ? D - Math.abs(r1 - r2) : D - (r1 + r2)];
    }
    case 'equal': {
      const ea = byId.get(k.a)!;
      if (ea.kind === 'line') {
        const [a, b] = ends(k.a), [c, d] = ends(k.b);
        return [dist(a, b) - dist(c, d)];
      }
      return [radiusOf(k.a) - radiusOf(k.b)];
    }
    case 'concentric': {
      const a = centreOf(k.a), b = centreOf(k.b);
      return [a.x - b.x, a.y - b.y];
    }
    case 'midpoint': {
      const p = sel(k.point);
      const [a, b] = ends(k.line);
      return [p.x - (a.x + b.x) / 2, p.y - (a.y + b.y) / 2];
    }
    case 'symmetric': {
      const p1 = sel(k.a), p2 = sel(k.b);
      if (typeof k.about === 'string') {
        const [a, b] = ends(k.about);
        const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
        const d = dirOf(k.about);
        const perp = (p2.x - p1.x) * d.x + (p2.y - p1.y) * d.y;
        const onAxis = ((d.x * (mid.y - a.y) - d.y * (mid.x - a.x)) / Math.hypot(d.x, d.y));
        void b;
        return [onAxis, perp / Math.hypot(d.x, d.y)];
      }
      const c = sel(k.about);
      return [p1.x + p2.x - 2 * c.x, p1.y + p2.y - 2 * c.y];
    }
    case 'collinear': {
      const [s, e] = ends(k.a);
      return [lineDist(s, k.b), lineDist(e, k.b)];
    }
    case 'fixed': {
      // The fixed value is the input position; the caller passes it through `fixedAt`.
      return [];
    }
    case 'distance': {
      if ('line' in k) return [Math.abs(lineDist(sel(k.a as PointSel), k.line)) - k.value];
      if (typeof k.a === 'string') {
        // Line to line: distance from the first point of line b to line a, with the lines parallel.
        const lineA: Id = k.a;
        const lineB: Id = k.b as Id;
        const [c] = ends(lineB);
        const d = dirOf(lineA), e = dirOf(lineB);
        const par = (d.x * e.y - d.y * e.x) / (Math.hypot(d.x, d.y) * Math.hypot(e.x, e.y));
        return [Math.abs(lineDist(c, lineA)) - k.value, par];
      }
      return [dist(sel(k.a as PointSel), sel(k.b as PointSel)) - k.value];
    }
    case 'horizontalDistance':
      return [sel(k.b).x - sel(k.a).x - k.value];
    case 'verticalDistance':
      return [sel(k.b).y - sel(k.a).y - k.value];
    case 'angle': {
      const a = dirOf(k.a), b = dirOf(k.b);
      const phi = Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y);
      return [wrap(phi - k.value)];
    }
    case 'radius':
      return [radiusOf(k.entity) - k.value];
    case 'diameter':
      return [2 * radiusOf(k.entity) - k.value];
  }
}

/** Residuals for every enabled constraint in the sketch, flattened. */
export function allIndependentRows(sketch: SketchInput, g: Geometry): { id: Id; row: number }[] {
  const out: { id: Id; row: number }[] = [];
  for (const c of sketch.constraints) {
    if (!c.enabled) continue;
    if (c.constraint.kind === 'fixed') {
      continue; // checked against the input position by the caller
    }
    for (const r of independentRows(sketch, g, c.constraint)) out.push({ id: c.id, row: r });
  }
  return out;
}

export function maxIndependent(sketch: SketchInput, g: Geometry): number {
  return allIndependentRows(sketch, g).reduce((m, r) => Math.max(m, Math.abs(r.row)), 0);
}
