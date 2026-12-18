// Internal model. Turns a validated SketchInput into indexed points, curves, lines and primitive equations.
// Every public constraint lowers to one or more primitive equations (see equations.ts). The same equations
// drive three things: the planegcs system (solving), the analytic Jacobian (DOF, redundancy, mobility), and
// the residual checks that verify every solution. Keeping one source means they cannot disagree.
//
// Variables: each point has x and y (two consecutive indices), each circle has a radius, and each arc has
// radius, start angle and end angle. An arc also carries its implicit `arcRules` equations (four rows), which
// tie its end points to its centre, radius and angles. Those rows count toward DOF (an arc has 5 DOF).

import { SKETCH_ORIGIN_ID, type ConstraintKind, type Id, type PointSel, type SketchConstraint, type SketchEntity, type SketchInput } from './types';
import { wrapTurn } from './geometry';

export interface PointRec {
  readonly id: Id;
  /** planegcs object id. */
  readonly pg: string;
  /** Index of x. y is at xi + 1. */
  readonly xi: number;
  readonly x0: number;
  readonly y0: number;
}

/**
 * An ellipse (P8-07): its centre is a point, and its major radius, minor radius and rotation are three variables with no
 * equation. The variables are free, so they count toward DOF (rank), and no planegcs primitive is built for them.
 */
export interface EllipseRec {
  readonly id: Id;
  /** Centre point index. */
  readonly c: number;
  /** Variable indices: major radius, minor radius, rotation (radians). */
  readonly a: number;
  readonly b: number;
  readonly t: number;
}

export interface CurveRec {
  readonly id: Id;
  readonly kind: 'circle' | 'arc';
  readonly pg: string;
  /** Centre point index. */
  readonly c: number;
  /** Radius variable index. */
  readonly r: number;
  /** Arc only: start and end point indices, and angle variable indices. */
  readonly s: number;
  readonly e: number;
  readonly asi: number;
  readonly aei: number;
  readonly r0: number;
}

/** A line as two point indices, plus the planegcs object id that carries it. */
export interface Ln {
  readonly a: number;
  readonly b: number;
  readonly pg: string;
}

export type Eq =
  | { readonly t: 'coinc'; readonly p: number; readonly q: number }
  | { readonly t: 'hpp'; readonly p: number; readonly q: number }
  | { readonly t: 'vpp'; readonly p: number; readonly q: number }
  | { readonly t: 'par'; readonly a: Ln; readonly b: Ln }
  | { readonly t: 'perp'; readonly a: Ln; readonly b: Ln }
  | { readonly t: 'eqlen'; readonly a: Ln; readonly b: Ln }
  | { readonly t: 'eqrad'; readonly a: number; readonly b: number }
  | { readonly t: 'onLine'; readonly p: number; readonly l: Ln }
  | { readonly t: 'onCurve'; readonly p: number; readonly cv: number }
  | { readonly t: 'tanLine'; readonly l: Ln; readonly cv: number }
  | { readonly t: 'tanCurves'; readonly a: number; readonly b: number; readonly internal: boolean }
  | { readonly t: 'perpBis'; readonly p: number; readonly a: number; readonly b: number }
  | { readonly t: 'symLine'; readonly p1: number; readonly p2: number; readonly l: Ln }
  | { readonly t: 'symPt'; readonly p1: number; readonly p2: number; readonly c: number }
  | { readonly t: 'angle'; readonly a: Ln; readonly b: Ln; readonly theta: number }
  | { readonly t: 'radius'; readonly cv: number; readonly value: number }
  | { readonly t: 'diameter'; readonly cv: number; readonly value: number }
  | { readonly t: 'dist'; readonly p: number; readonly q: number; readonly d: number }
  | { readonly t: 'distLine'; readonly p: number; readonly l: Ln; readonly d: number }
  | { readonly t: 'hdiff'; readonly p: number; readonly q: number; readonly d: number }
  | { readonly t: 'vdiff'; readonly p: number; readonly q: number; readonly d: number }
  | { readonly t: 'fix'; readonly p: number; readonly x: number; readonly y: number }
  | { readonly t: 'arcRules'; readonly cv: number };

export interface EqEntry {
  /** Constraint id, or `#arc:<id>` for an arc's implicit rules. */
  readonly cid: Id;
  /** planegcs constraint tag, unique within one build. */
  readonly tag: string;
  readonly eq: Eq;
}

export interface LineRec {
  readonly id: Id;
  readonly pg: string;
  readonly a: number;
  readonly b: number;
}

export interface Model {
  readonly nVars: number;
  readonly points: readonly PointRec[];
  readonly pointIndex: ReadonlyMap<Id, number>;
  readonly curves: readonly CurveRec[];
  readonly curveIndex: ReadonlyMap<Id, number>;
  readonly ellipses: readonly EllipseRec[];
  readonly ellipseIndex: ReadonlyMap<Id, number>;
  readonly lines: readonly LineRec[];
  readonly lineIndex: ReadonlyMap<Id, number>;
  /** Virtual lines (centre to end point) used for tangency at a shared end point. */
  readonly helperLines: readonly Ln[];
  readonly eqs: readonly EqEntry[];
  readonly inactive: readonly Id[];
  /** Initial variable vector, taken from the input geometry. */
  readonly x0: Float64Array;
  /** Variables owned by each entity (for mobility). */
  readonly entityVars: ReadonlyMap<Id, readonly number[]>;
  /** Kind of each entity id. */
  readonly kindOfEntity: ReadonlyMap<Id, SketchEntity['kind']>;
}

/** True when a value (a constraint, or a part of one) selects the sketch origin anywhere inside it. */
export function mentionsOrigin(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  if ((value as { entity?: unknown }).entity === SKETCH_ORIGIN_ID) return true;
  return Object.values(value).some(mentionsOrigin);
}

/** Resolves a point selection to a point entity id. Assumes the selection was validated. */
export function resolvePoint(sel: PointSel, byId: ReadonlyMap<Id, SketchEntity>): Id {
  if (sel.entity === SKETCH_ORIGIN_ID) return SKETCH_ORIGIN_ID;
  const e = byId.get(sel.entity);
  if (!e) throw new Error(`unknown entity ${sel.entity}`);
  switch (e.kind) {
    case 'point': return e.id;
    case 'line': return sel.point === 'end' ? e.end : e.start;
    case 'circle': return e.center;
    case 'arc':
      if (sel.point === 'center') return e.center;
      return sel.point === 'end' ? e.end : e.start;
    case 'ellipse': throw new Error(`ellipse ${e.id} has no point selection`);
    case 'spline': throw new Error(`spline ${e.id} has no single point`);
  }
}

/** Lowers a validated sketch. Throws only on inputs that validation should have rejected. */
export function lower(sketch: SketchInput): Model {
  const byId = new Map<Id, SketchEntity>();
  for (const e of sketch.entities) byId.set(e.id, e);

  // 1. Points, in entity order (points, then spline control points, in the order they appear).
  const points: PointRec[] = [];
  const pointIndex = new Map<Id, number>();
  let nVars = 0;
  const addPoint = (id: Id, x: number, y: number) => {
    if (pointIndex.has(id)) return;
    pointIndex.set(id, points.length);
    points.push({ id, pg: `p:${id}`, xi: nVars, x0: x, y0: y });
    nVars += 2;
  };
  for (const e of sketch.entities) {
    if (e.kind === 'point') addPoint(e.id, e.x, e.y);
  }
  for (const e of sketch.entities) {
    if (e.kind === 'spline') {
      for (const cp of e.controlPoints) {
        const p = byId.get(cp);
        if (!p || p.kind !== 'point') throw new Error(`spline ${e.id} control point ${cp} is not a point`);
        addPoint(cp, p.x, p.y);
      }
    }
  }
  // The origin is a point at (0, 0) that is not an entity. It is added last, so entity point indices are unchanged.
  const originUsed = sketch.constraints.some((sc) => sc.enabled && mentionsOrigin(sc.constraint));
  if (originUsed) addPoint(SKETCH_ORIGIN_ID, 0, 0);
  const pt = (id: Id): number => {
    const i = pointIndex.get(id);
    if (i === undefined) throw new Error(`point ${id} is not in the model`);
    return i;
  };

  // 2. Curves: circles get a radius variable; arcs get radius and two angle variables.
  const curves: CurveRec[] = [];
  const curveIndex = new Map<Id, number>();
  const ellipses: EllipseRec[] = [];
  const ellipseIndex = new Map<Id, number>();
  const lines: LineRec[] = [];
  const lineIndex = new Map<Id, number>();
  const x0: number[] = new Array<number>(nVars).fill(0);
  for (const p of points) {
    x0[p.xi] = p.x0;
    x0[p.xi + 1] = p.y0;
  }
  const entityVars = new Map<Id, number[]>();
  for (const e of sketch.entities) {
    if (e.kind === 'point') {
      const p = points[pt(e.id)]!;
      entityVars.set(e.id, [p.xi, p.xi + 1]);
    } else if (e.kind === 'spline') {
      entityVars.set(e.id, e.controlPoints.flatMap((cp) => { const p = points[pt(cp)]!; return [p.xi, p.xi + 1]; }));
    } else if (e.kind === 'line') {
      const a = pt(e.start), b = pt(e.end);
      lineIndex.set(e.id, lines.length);
      lines.push({ id: e.id, pg: `l:${e.id}`, a, b });
      entityVars.set(e.id, [points[a]!.xi, points[a]!.xi + 1, points[b]!.xi, points[b]!.xi + 1]);
    } else if (e.kind === 'circle') {
      const c = pt(e.center);
      const r = nVars++;
      x0[r] = e.radius;
      curveIndex.set(e.id, curves.length);
      curves.push({ id: e.id, kind: 'circle', pg: `c:${e.id}`, c, r, s: -1, e: -1, asi: -1, aei: -1, r0: e.radius });
      const cp = points[c]!;
      entityVars.set(e.id, [cp.xi, cp.xi + 1, r]);
    } else if (e.kind === 'arc') {
      const c = pt(e.center), s = pt(e.start), en = pt(e.end);
      const cp = points[c]!, sp = points[s]!, ep = points[en]!;
      const rs = Math.hypot(sp.x0 - cp.x0, sp.y0 - cp.y0);
      const re = Math.hypot(ep.x0 - cp.x0, ep.y0 - cp.y0);
      const r0 = (rs + re) / 2;
      const r = nVars++;
      const asi = nVars++;
      const aei = nVars++;
      x0[r] = r0;
      // Counter-clockwise from start to end: the end angle is placed so that the sweep lies in [0, 2 pi).
      const a0 = Math.atan2(sp.y0 - cp.y0, sp.x0 - cp.x0);
      const a1 = Math.atan2(ep.y0 - cp.y0, ep.x0 - cp.x0);
      x0[asi] = a0;
      x0[aei] = a0 + wrapTurn(a1 - a0);
      curveIndex.set(e.id, curves.length);
      curves.push({ id: e.id, kind: 'arc', pg: `a:${e.id}`, c, r, s, e: en, asi, aei, r0 });
      entityVars.set(e.id, [cp.xi, cp.xi + 1, sp.xi, sp.xi + 1, ep.xi, ep.xi + 1, r, asi, aei]);
    } else if (e.kind === 'ellipse') {
      const c = pt(e.center);
      const cp = points[c]!;
      const a = nVars++;
      const b = nVars++;
      const t = nVars++;
      x0[a] = e.majorRadius;
      x0[b] = e.minorRadius;
      x0[t] = e.rotation;
      ellipseIndex.set(e.id, ellipses.length);
      ellipses.push({ id: e.id, c, a, b, t });
      entityVars.set(e.id, [cp.xi, cp.xi + 1, a, b, t]);
    }
  }
  const cv = (id: Id): number => {
    const i = curveIndex.get(id);
    if (i === undefined) throw new Error(`curve ${id} is not in the model`);
    return i;
  };
  const lineRef = (id: Id): Ln => {
    const i = lineIndex.get(id);
    if (i === undefined) throw new Error(`line ${id} is not in the model`);
    const l = lines[i]!;
    return { a: l.a, b: l.b, pg: l.pg };
  };
  const lineEnds = (id: Id): [Id, Id] => {
    const e = byId.get(id);
    if (!e || e.kind !== 'line') throw new Error(`${id} is not a line`);
    return [e.start, e.end];
  };
  const helperLines: Ln[] = [];
  const helper = (centre: number, end: number): Ln => {
    const ln: Ln = { a: centre, b: end, pg: `h:${helperLines.length}` };
    helperLines.push(ln);
    return ln;
  };
  const sharedEnd = (lineId: Id, curveId: Id): Id | null => {
    const [s, e] = lineEnds(lineId);
    const ce = byId.get(curveId);
    if (!ce || ce.kind !== 'arc') return null;
    for (const p of [s, e]) if (p === ce.start || p === ce.end) return p;
    return null;
  };

  // 3. Constraints to primitive equations.
  const eqs: EqEntry[] = [];
  const inactive: Id[] = [];
  const pushEq = (cid: Id, eq: Eq) => eqs.push({ cid, tag: `e${eqs.length}`, eq });

  // Implicit rules come first, so user constraints are the ones reported as redundant. The origin exists only when an
  // enabled constraint uses it; then it is fixed at (0, 0) by an implicit row, so its two variables are not free.
  if (originUsed) pushEq('#origin', { t: 'fix', p: pt(SKETCH_ORIGIN_ID), x: 0, y: 0 });
  for (const e of sketch.entities) {
    if (e.kind === 'arc') pushEq(`#arc:${e.id}`, { t: 'arcRules', cv: cv(e.id) });
  }

  const explicitParallel = new Set<string>();
  // The axis each line is held to by an enabled horizontal or vertical constraint (P3-03b). Two lines on the same axis are
  // parallel already, so an implicit parallel between them would be redundant.
  const axisOf = new Map<Id, 'h' | 'v'>();
  for (const sc of sketch.constraints) {
    const k = sc.constraint;
    if (sc.enabled && k.kind === 'parallel') explicitParallel.add([k.a, k.b].sort().join('|'));
    if (sc.enabled && (k.kind === 'horizontal' || k.kind === 'vertical') && 'line' in k) axisOf.set(k.line, k.kind === 'horizontal' ? 'h' : 'v');
  }

  for (const sc of sketch.constraints) {
    if (!sc.enabled) {
      inactive.push(sc.id);
      continue;
    }
    lowerConstraint(sc, sc.constraint);
  }

  function lowerConstraint(sc: SketchConstraint, k: ConstraintKind): void {
    const cid = sc.id;
    const P = (sel: PointSel) => pt(resolvePoint(sel, byId));
    switch (k.kind) {
      case 'coincident':
        if ('curve' in k) {
          const e = byId.get(k.curve)!;
          if (e.kind === 'line') pushEq(cid, { t: 'onLine', p: P(k.a), l: lineRef(e.id) });
          else pushEq(cid, { t: 'onCurve', p: P(k.a), cv: cv(e.id) });
        } else {
          pushEq(cid, { t: 'coinc', p: P(k.a), q: P(k.b) });
        }
        return;
      case 'horizontal':
        if ('line' in k) {
          const [s, e] = lineEnds(k.line);
          pushEq(cid, { t: 'hpp', p: pt(s), q: pt(e) });
        } else {
          pushEq(cid, { t: 'hpp', p: P(k.a), q: P(k.b) });
        }
        return;
      case 'vertical':
        if ('line' in k) {
          const [s, e] = lineEnds(k.line);
          pushEq(cid, { t: 'vpp', p: pt(s), q: pt(e) });
        } else {
          pushEq(cid, { t: 'vpp', p: P(k.a), q: P(k.b) });
        }
        return;
      case 'parallel':
        pushEq(cid, { t: 'par', a: lineRef(k.a), b: lineRef(k.b) });
        return;
      case 'perpendicular':
        pushEq(cid, { t: 'perp', a: lineRef(k.a), b: lineRef(k.b) });
        return;
      case 'equal': {
        const ea = byId.get(k.a)!;
        if (ea.kind === 'line') pushEq(cid, { t: 'eqlen', a: lineRef(k.a), b: lineRef(k.b) });
        else pushEq(cid, { t: 'eqrad', a: cv(k.a), b: cv(k.b) });
        return;
      }
      case 'concentric':
        pushEq(cid, { t: 'coinc', p: pt(curveCentre(k.a)), q: pt(curveCentre(k.b)) });
        return;
      case 'midpoint': {
        const p = P(k.point);
        const l = lineRef(k.line);
        pushEq(cid, { t: 'onLine', p, l });
        pushEq(cid, { t: 'perpBis', p, a: l.a, b: l.b });
        return;
      }
      case 'symmetric': {
        const p1 = P(k.a), p2 = P(k.b);
        if (typeof k.about === 'string') pushEq(cid, { t: 'symLine', p1, p2, l: lineRef(k.about) });
        else pushEq(cid, { t: 'symPt', p1, p2, c: P(k.about) });
        return;
      }
      case 'collinear': {
        const [s, e] = lineEnds(k.a);
        const l = lineRef(k.b);
        pushEq(cid, { t: 'onLine', p: pt(s), l });
        pushEq(cid, { t: 'onLine', p: pt(e), l });
        return;
      }
      case 'fixed': {
        const p = P(k.point);
        const pr = points[p]!;
        pushEq(cid, { t: 'fix', p, x: pr.x0, y: pr.y0 });
        return;
      }
      case 'distance':
        if ('line' in k) {
          pushEq(cid, { t: 'distLine', p: P(k.a), l: lineRef(k.line), d: k.value });
        } else if (typeof k.a === 'string') {
          // Line to line: distance from the first end of line b to line a, with the two lines parallel.
          // The parallel condition is implicit unless the sketch already has an explicit parallel.
          const lb = k as { readonly a: Id; readonly b: Id; readonly value: number };
          const [s] = lineEnds(lb.b);
          pushEq(cid, { t: 'distLine', p: pt(s), l: lineRef(lb.a), d: lb.value });
          const sameAxis = axisOf.get(lb.a) !== undefined && axisOf.get(lb.a) === axisOf.get(lb.b);
          if (!explicitParallel.has([lb.a, lb.b].sort().join('|')) && !sameAxis) {
            pushEq(cid, { t: 'par', a: lineRef(lb.a), b: lineRef(lb.b) });
          }
        } else {
          const pp = k as { readonly a: PointSel; readonly b: PointSel; readonly value: number };
          pushEq(cid, { t: 'dist', p: P(pp.a), q: P(pp.b), d: pp.value });
        }
        return;
      case 'horizontalDistance':
        pushEq(cid, { t: 'hdiff', p: P(k.a), q: P(k.b), d: k.value });
        return;
      case 'verticalDistance':
        pushEq(cid, { t: 'vdiff', p: P(k.a), q: P(k.b), d: k.value });
        return;
      case 'angle':
        pushEq(cid, { t: 'angle', a: lineRef(k.a), b: lineRef(k.b), theta: k.value });
        return;
      case 'radius':
        pushEq(cid, { t: 'radius', cv: cv(k.entity), value: k.value });
        return;
      case 'diameter':
        pushEq(cid, { t: 'diameter', cv: cv(k.entity), value: k.value });
        return;
      case 'tangent': {
        const ea = byId.get(k.a)!, eb = byId.get(k.b)!;
        if (ea.kind === 'line' && eb.kind === 'line') {
          pushEq(cid, { t: 'par', a: lineRef(ea.id), b: lineRef(eb.id) });
          return;
        }
        if (ea.kind === 'line' || eb.kind === 'line') {
          const lineE = ea.kind === 'line' ? ea : eb;
          const curveE = ea.kind === 'line' ? eb : ea;
          const shared = sharedEnd(lineE.id, curveE.id);
          if (shared !== null) {
            // Shared end point: the line is perpendicular to the arc radius at that point.
            const ce = byId.get(curveE.id) as Extract<SketchEntity, { kind: 'arc' }>;
            pushEq(cid, { t: 'perp', a: lineRef(lineE.id), b: helper(pt(ce.center), pt(shared)) });
          } else {
            pushEq(cid, { t: 'tanLine', l: lineRef(lineE.id), cv: cv(curveE.id) });
          }
          return;
        }
        if (ea.kind === 'arc' && eb.kind === 'arc') {
          const shared = [ea.start, ea.end].find((p) => p === eb.start || p === eb.end);
          if (shared !== undefined) {
            pushEq(cid, {
              t: 'par',
              a: helper(pt(ea.center), pt(shared)),
              b: helper(pt(eb.center), pt(shared)),
            });
            return;
          }
        }
        pushEq(cid, { t: 'tanCurves', a: cv(ea.id), b: cv(eb.id), internal: k.internal === true });
        return;
      }
    }
  }

  const x0f = Float64Array.from(x0);
  return {
    nVars,
    points,
    pointIndex,
    curves,
    curveIndex,
    ellipses,
    ellipseIndex,
    lines,
    lineIndex,
    helperLines,
    eqs,
    inactive,
    x0: x0f,
    entityVars,
    kindOfEntity: new Map(sketch.entities.map((e) => [e.id, e.kind] as const)),
  };

  function curveCentre(id: Id): Id {
    const e = byId.get(id)!;
    if (e.kind === 'circle') return e.center;
    if (e.kind === 'arc') return e.center;
    throw new Error(`${id} has no centre`);
  }
}
