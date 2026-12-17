/**
 * Dimension and constraint-symbol geometry. For each dimensional constraint it
 * gives the lines to draw and where the editable label sits. For the other
 * constraints it gives a badge position. Pure maths, so it is unit tested.
 */
import type { Id, SketchConstraint, SketchConstraintKind } from '../model/types';
import { displayValue, unitForKind } from './dimension-value';
import { NO_SIZE_SCOPE, readsNames, type SizeScope } from '@cad/document';
import { pointOfSel, type ResolvedSketch } from './resolve';
import { add, angleOf, dist, lineIntersection, midpoint, perp, polar, projectOnLine, scale, sub, unit, type Vec2 } from './vec2';

/** Offset of a dimension line from the measured geometry, in mm. */
export const DIM_OFFSET = 8;
/** Extension line overshoot past the dimension line, in mm. */
const EXTENSION = 2;

/**
 * The side of the sketch on which a measurement at `mid`, along the unit normal `n`, lies outside the shape: the nearer of the
 * two outer sides of the sketch's points. `s` is +1 or -1 along `n`, and `room` is the distance from `mid` to that outer side
 * (P3-03c: a size is drawn and labelled outside the part, whatever order its points were picked in).
 */
function outsideSide(sketch: ResolvedSketch, mid: Vec2, n: Vec2): { s: 1 | -1; room: number } {
  let hi = -Infinity;
  let lo = Infinity;
  for (const p of sketch.points.values()) {
    const d = p.x * n.x + p.y * n.y;
    if (d > hi) hi = d;
    if (d < lo) lo = d;
  }
  if (!Number.isFinite(hi)) return { s: 1, room: 0 };
  const m = mid.x * n.x + mid.y * n.y;
  const up = Math.max(0, hi - m);
  const down = Math.max(0, m - lo);
  return up <= down ? { s: 1, room: up } : { s: -1, room: down };
}

export type DimensionKind = 'linear' | 'horizontal' | 'vertical' | 'angle' | 'radius' | 'diameter';

export interface DimensionGraphic {
  readonly constraintId: Id;
  readonly kind: DimensionKind;
  /** The stored expression, edited through the label. */
  readonly expr: string;
  /** Numeric value parsed from a plain literal such as "40 mm" or "30 deg", or null for a general expression. */
  readonly value: number | null;
  /** True when the expression reads a named value (a parameter). The label marks it "fx". */
  readonly named: boolean;
  readonly unit: 'mm' | 'deg' | '';
  readonly label: Vec2;
  /** Polylines to draw: extension lines, the dimension line, angle arcs. */
  readonly lines: readonly (readonly Vec2[])[];
}

export interface ConstraintBadge {
  readonly constraintId: Id;
  readonly text: string;
  readonly at: Vec2;
  readonly title: string;
  /** The points and curves the constraint names. Hovering or selecting one of them shows this symbol. */
  readonly refs: readonly Id[];
}

/** Parses a plain literal such as "40", "40 mm" or "30 deg". Anything else is an expression. */
export function parseLiteral(expr: string): { value: number; unit: 'mm' | 'deg' | '' } | null {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*(mm|deg|°)?\s*$/.exec(expr);
  if (!m) return null;
  const value = Number(m[1]);
  if (!Number.isFinite(value)) return null;
  const u = m[2];
  return { value, unit: u === 'deg' || u === '°' ? 'deg' : u === 'mm' ? 'mm' : '' };
}

/** Display text for a dimension value, for example "40 mm", "30°", "R 12 mm". */
export function formatValue(kind: DimensionKind, value: number | null, expr: string, named = false): string {
  if (value === null) return expr;
  const v = Number(value.toFixed(3)).toString();
  // A size that reads a name is marked "fx", as in Onshape, so it is clear the value comes from an expression.
  const prefix = named ? 'fx ' : '';
  if (kind === 'angle') return `${prefix}${v}°`;
  if (kind === 'radius') return `${prefix}R${v}`;
  if (kind === 'diameter') return `${prefix}⌀${v}`;
  return `${prefix}${v}`;
}

export function dimensionGraphics(sketch: ResolvedSketch, constraints: readonly SketchConstraint[], scope: SizeScope = NO_SIZE_SCOPE): DimensionGraphic[] {
  const out: DimensionGraphic[] = [];
  for (const c of constraints) {
    const g = dimensionOf(sketch, c, scope);
    if (g) out.push(g);
  }
  return out;
}

function dimensionOf(sketch: ResolvedSketch, c: SketchConstraint, scope: SizeScope): DimensionGraphic | null {
  const k = c.constraint;
  // `moved` gives the lines for a label the user dragged: the dimension line (or a leader) follows the label, so the label is
  // never left away from what it measures. Without a dragged label the default lines are drawn.
  const make = (kind: DimensionKind, expr: string, lines: Vec2[][], label: Vec2, moved?: (at: Vec2) => Vec2[][]): DimensionGraphic => {
    // The label shows the value in display units, so "1.5 in" reads as its millimetre value.
    const unit = unitForKind(kind === 'angle' ? 'angle' : 'linear');
    const value = displayValue(expr, unit, scope);
    // P3-03b: a label the user dragged keeps its offset from the default place, so it moves with its geometry.
    const at = c.labelOffset ? { x: label.x + c.labelOffset.dx, y: label.y + c.labelOffset.dy } : label;
    const shown = c.labelOffset && moved ? moved(at) : lines;
    return { constraintId: c.id, kind, expr, value, named: readsNames(expr), unit: value === null ? '' : unit, label: at, lines: shown };
  };
  switch (k.kind) {
    case 'distance': {
      const a = pointOfSel(sketch, k.a);
      const b = pointOfSel(sketch, k.b);
      if (!a || !b || dist(a, b) < 1e-9) return null;
      const n0 = perp(unit(sub(b, a)));
      const { s: side } = outsideSide(sketch, midpoint(a, b), n0);
      const n = scale(n0, side);
      const a2 = add(a, scale(n, DIM_OFFSET));
      const b2 = add(b, scale(n, DIM_OFFSET));
      const ext = scale(n, DIM_OFFSET + EXTENSION);
      const mid0 = midpoint(a, b);
      // The dimension line's offset from the part follows the label: the label sits 1.5 mm beyond it along the normal.
      const offsetOf = (L: Vec2): number => (L.x - mid0.x) * n.x + (L.y - mid0.y) * n.y - 1.5;
      return make('linear', k.value.expr, [[a, add(a, ext)], [b, add(b, ext)], [a2, b2]], add(midpoint(a2, b2), scale(n, 1.5)), (L) => {
        const D = offsetOf(L);
        const e = scale(n, D + EXTENSION);
        return [[a, add(a, e)], [b, add(b, e)], [add(a, scale(n, D)), add(b, scale(n, D))]];
      });
    }
    case 'horizontalDistance': {
      const a = pointOfSel(sketch, k.a);
      const b = pointOfSel(sketch, k.b);
      if (!a || !b) return null;
      // Sits below both points when they are at the bottom of the sketch, above when at the top: outside the shape either way.
      const { s: side } = outsideSide(sketch, midpoint(a, b), { x: 0, y: 1 });
      const y = side < 0 ? Math.min(a.y, b.y) - DIM_OFFSET : Math.max(a.y, b.y) + DIM_OFFSET;
      return make(
        'horizontal',
        k.value.expr,
        [[a, { x: a.x, y: y + side * EXTENSION }], [b, { x: b.x, y: y + side * EXTENSION }], [{ x: a.x, y }, { x: b.x, y }]],
        { x: (a.x + b.x) / 2, y: y + side * 1.5 },
        (L) => {
          const yy = L.y - side * 1.5;
          return [[a, { x: a.x, y: yy + side * EXTENSION }], [b, { x: b.x, y: yy + side * EXTENSION }], [{ x: a.x, y: yy }, { x: b.x, y: yy }]];
        },
      );
    }
    case 'verticalDistance': {
      const a = pointOfSel(sketch, k.a);
      const b = pointOfSel(sketch, k.b);
      if (!a || !b) return null;
      // Sits right of both points when they are at the right of the sketch, left when at the left: outside the shape either way.
      const { s: side } = outsideSide(sketch, midpoint(a, b), { x: 1, y: 0 });
      const x = side > 0 ? Math.max(a.x, b.x) + DIM_OFFSET : Math.min(a.x, b.x) - DIM_OFFSET;
      return make(
        'vertical',
        k.value.expr,
        [[a, { x: x + side * EXTENSION, y: a.y }], [b, { x: x + side * EXTENSION, y: b.y }], [{ x, y: a.y }, { x, y: b.y }]],
        { x: x + side * 1.5, y: (a.y + b.y) / 2 },
        (L) => {
          const xx = L.x - side * 1.5;
          return [[a, { x: xx + side * EXTENSION, y: a.y }], [b, { x: xx + side * EXTENSION, y: b.y }], [{ x: xx, y: a.y }, { x: xx, y: b.y }]];
        },
      );
    }
    case 'distanceToLine': {
      // The measured segment runs from the point to its foot on the line. The label sits beyond the sketch's outer side it is
      // nearest to, so it is never drawn over the shape.
      const p = pointOfSel(sketch, k.a);
      const rc = sketch.curveById.get(k.line);
      if (!p || !rc || rc.curve.kind !== 'line') return null;
      const foot = projectOnLine(p, rc.curve.a, rc.curve.b);
      if (dist(p, foot) < 1e-9) return null;
      const mid = midpoint(p, foot);
      // The measured segment stays where it is; a leader runs from its middle to the label.
      return make('linear', k.value.expr, [[p, foot]], outsideLabel(sketch, mid, perp(unit(sub(foot, p)))), (L) => [[p, foot], [mid, L]]);
    }
    case 'distanceBetweenLines': {
      // From the start of the second line to the first line, as the solver measures it. The label sits outside the sketch.
      const la = sketch.curveById.get(k.a);
      const lb = sketch.curveById.get(k.b);
      if (!la || !lb || la.curve.kind !== 'line' || lb.curve.kind !== 'line') return null;
      const s = lb.curve.a;
      const foot = projectOnLine(s, la.curve.a, la.curve.b);
      if (dist(s, foot) < 1e-9) return null;
      const mid = midpoint(s, foot);
      return make('linear', k.value.expr, [[s, foot]], outsideLabel(sketch, mid, perp(unit(sub(foot, s)))), (L) => [[s, foot], [mid, L]]);
    }
    case 'offset': {
      // One label for the whole offset, on its first pair: the distance from the original's line to the copy's.
      const pair = k.pairs[0];
      if (!pair) return null;
      const la = sketch.curveById.get(pair.copy);
      const lb = sketch.curveById.get(pair.original);
      // A circle or an arc: the radial distance along one ray, labelled just outside the larger outline (clear of both).
      if (la && lb && (la.curve.kind === 'circle' || la.curve.kind === 'arc') && la.curve.kind === lb.curve.kind) {
        const cc = la.curve;
        const oc = lb.curve;
        if (cc.kind !== oc.kind) return null;
        const theta = cc.kind === 'arc' ? cc.a0 + cc.sweep / 2 : 0;
        const r0 = oc.r;
        const r1 = cc.r;
        if (Math.abs(r1 - r0) < 1e-9) return null;
        const from = polar(cc.c, r0, theta);
        const to = polar(cc.c, r1, theta);
        return make('linear', k.value.expr, [[from, to]], polar(cc.c, Math.max(r0, r1) + 2.5, theta));
      }
      if (!la || !lb || la.curve.kind !== 'line' || lb.curve.kind !== 'line') return null;
      // Measured at the copy's middle, so the label never sits on a corner. The dimension line lies beyond the copy, away
      // from the original, as the point-to-point distance does, and the label beyond it.
      const mid = midpoint(la.curve.a, la.curve.b);
      const foot = projectOnLine(mid, lb.curve.a, lb.curve.b);
      if (dist(mid, foot) < 1e-9) return null;
      const n = unit(sub(mid, foot));
      const ext = scale(n, DIM_OFFSET + EXTENSION);
      const far = (p: Vec2): Vec2 => add(p, scale(n, DIM_OFFSET));
      return make('linear', k.value.expr, [[foot, add(foot, ext)], [mid, add(mid, ext)], [far(foot), far(mid)]], add(midpoint(far(foot), far(mid)), scale(n, 1.5)));
    }
    case 'angle': {
      const la = sketch.curveById.get(k.a);
      const lb = sketch.curveById.get(k.b);
      if (!la || !lb || la.curve.kind !== 'line' || lb.curve.kind !== 'line') return null;
      const va = sub(la.curve.b, la.curve.a);
      const vb = sub(lb.curve.b, lb.curve.a);
      const vertex = lineIntersection(la.curve.a, va, lb.curve.a, vb);
      if (!vertex) return null;
      const a0 = angleOf(va);
      const a1 = angleOf(vb);
      const r = DIM_OFFSET * 1.5;
      const arc: Vec2[] = [];
      for (let i = 0; i <= 16; i++) arc.push(polar(vertex, r, a0 + ((a1 - a0) * i) / 16));
      return make('angle', k.value.expr, [arc], polar(vertex, r * 1.4, (a0 + a1) / 2));
    }
    case 'radius':
    case 'diameter': {
      const rc = sketch.curveById.get(k.entity);
      if (!rc || (rc.curve.kind !== 'circle' && rc.curve.kind !== 'arc')) return null;
      const cv = rc.curve;
      // A radius on an arc is labelled beyond the arc, on its middle, so the label never sits over the arc itself.
      if (k.kind === 'radius' && cv.kind === 'arc') {
        const mid = cv.a0 + cv.sweep / 2;
        const onArc = polar(cv.c, cv.r, mid);
        return make('radius', k.value.expr, [[cv.c, onArc]], polar(cv.c, cv.r * 2.2, mid), (L) => [[cv.c, onArc], [onArc, L]]);
      }
      const q = polar(cv.c, cv.r, Math.PI / 4);
      if (k.kind === 'radius') return make('radius', k.value.expr, [[cv.c, q]], midpoint(cv.c, q), (L) => [[cv.c, q], [q, L]]);
      const q2 = polar(cv.c, cv.r, Math.PI / 4 + Math.PI);
      // A leader from the end of the diameter nearer the label.
      return make('diameter', k.value.expr, [[q, q2]], midpoint(q, q2), (L) => [[q, q2], [dist(L, q) <= dist(L, q2) ? q : q2, L]]);
    }
    default:
      return null;
  }
}

/** A label for a measurement across the shape: beyond the nearer outer side of the sketch, along the normal `n`. */
function outsideLabel(sketch: ResolvedSketch, mid: Vec2, n: Vec2): Vec2 {
  const { s, room } = outsideSide(sketch, mid, n);
  return add(mid, scale(n, s * (room + DIM_OFFSET)));
}

/** Where a badge for a non-dimensional constraint sits. Null when its geometry is missing. */
export function constraintBadges(sketch: ResolvedSketch, constraints: readonly SketchConstraint[]): ConstraintBadge[] {
  const out: ConstraintBadge[] = [];
  for (const c of constraints) {
    // Helper relations between construction lines (a pattern's steps) are kept by the solver but get no badge: one per copy
    // would cover the geometry the pattern is for.
    if (isHelperRelation(sketch, c.constraint)) continue;
    const badge = badgeOf(sketch, c.id, c.constraint);
    if (badge) out.push({ ...badge, refs: refsIn(sketch, c.constraint) });
  }
  return out;
}

/** Parallel, equal, horizontal or vertical relations on construction lines: a helper relation, drawn without a badge. */
export function isHelperRelation(sketch: ResolvedSketch, k: SketchConstraintKind): boolean {
  if (k.kind === 'horizontal' || k.kind === 'vertical') return sketch.curveById.get(k.line)?.construction === true && sketch.curveById.get(k.line)?.curve.kind === 'line';
  if (k.kind !== 'parallel' && k.kind !== 'equal') return false;
  const a = sketch.curveById.get(k.a);
  const b = sketch.curveById.get(k.b);
  return !!a && !!b && a.construction && b.construction && a.curve.kind === 'line' && b.curve.kind === 'line';
}

/** Every point or curve id a constraint names, found by walking its fields. Expressions never match an id. */
function refsIn(sketch: ResolvedSketch, value: unknown, out: Id[] = []): Id[] {
  if (typeof value === 'string') {
    if ((sketch.entities.has(value) || sketch.curveById.has(value)) && !out.includes(value)) out.push(value);
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) refsIn(sketch, v, out);
  }
  return out;
}

function anchorOfEntity(sketch: ResolvedSketch, id: Id): Vec2 | null {
  const rc = sketch.curveById.get(id);
  if (rc) {
    const cv = rc.curve;
    if (cv.kind === 'line') return midpoint(cv.a, cv.b);
    return polar(cv.c, cv.r, Math.PI / 2);
  }
  return sketch.points.get(id) ?? null;
}

function badgeOf(sketch: ResolvedSketch, id: Id, k: SketchConstraintKind): ConstraintBadge | null {
  const at = (p: Vec2 | null, text: string, title: string): ConstraintBadge | null =>
    p ? { constraintId: id, text, at: p, title, refs: [] } : null;
  switch (k.kind) {
    case 'horizontal':
      return at(lineMidOffset(sketch, k.line, { x: 0, y: 1 }), 'H', 'Horizontal');
    case 'vertical':
      return at(lineMidOffset(sketch, k.line, { x: 1, y: 0 }), 'V', 'Vertical');
    case 'parallel':
      return at(anchorOfEntity(sketch, k.a), '∥', 'Parallel');
    case 'perpendicular':
      return at(anchorOfEntity(sketch, k.a), '⊥', 'Perpendicular');
    case 'tangent':
      return at(anchorOfEntity(sketch, k.b), 'T', 'Tangent');
    case 'equal':
      return at(anchorOfEntity(sketch, k.b), '=', 'Equal');
    case 'concentric':
      return at(anchorOfEntity(sketch, k.b), '◎', 'Concentric');
    case 'midpoint':
      return at(anchorOfEntity(sketch, k.line), 'M', 'Midpoint');
    case 'collinear':
      return at(anchorOfEntity(sketch, k.b), '—', 'Collinear');
    case 'pointOnCurve':
      return at(pointOfSel(sketch, k.point), '•', 'On curve');
    case 'fixed':
      return at(pointOfSel(sketch, k.point), '⚓', 'Fixed');
    case 'coincident':
      return at(pointOfSel(sketch, k.a), '●', 'Coincident');
    case 'symmetric': {
      const a = pointOfSel(sketch, k.a);
      const b = pointOfSel(sketch, k.b);
      return at(a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null, '↔', 'Symmetric');
    }
    default:
      return null;
  }
}

/** Offset from a line's midpoint, perpendicular to the line, so horizontal and vertical badges sit beside it. */
function lineMidOffset(sketch: ResolvedSketch, lineId: Id, side: Vec2): Vec2 | null {
  const rc = sketch.curveById.get(lineId);
  if (!rc || rc.curve.kind !== 'line') return null;
  const m = midpoint(rc.curve.a, rc.curve.b);
  return add(m, scale(side, 3));
}

