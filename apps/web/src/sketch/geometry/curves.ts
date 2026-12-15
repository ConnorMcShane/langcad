/**
 * Plane curves for the sketcher: lines, full circles and counter-clockwise arcs.
 * Arcs follow the schema convention: counter-clockwise from start to end around
 * the centre. Pure maths, unit tested.
 */
import {
  add,
  angleOf,
  ccwSweep,
  closestOnSegment,
  cross,
  dist,
  dot,
  circumcentre,
  perp,
  polar,
  scale,
  sub,
  unit,
  type Vec2,
} from './vec2';

export interface LineCurve {
  readonly kind: 'line';
  readonly a: Vec2;
  readonly b: Vec2;
}

export interface CircleCurve {
  readonly kind: 'circle';
  readonly c: Vec2;
  readonly r: number;
}

/** Counter-clockwise from angle a0 through `sweep` radians, with 0 < sweep <= 2PI. */
export interface ArcCurve {
  readonly kind: 'arc';
  readonly c: Vec2;
  readonly r: number;
  readonly a0: number;
  readonly sweep: number;
}

export type Curve = LineCurve | CircleCurve | ArcCurve;

export function arcStart(arc: ArcCurve): Vec2 {
  return polar(arc.c, arc.r, arc.a0);
}

export function arcEnd(arc: ArcCurve): Vec2 {
  return polar(arc.c, arc.r, arc.a0 + arc.sweep);
}

/** Mid-point of the arc's sweep. */
export function arcMid(arc: ArcCurve): Vec2 {
  return polar(arc.c, arc.r, arc.a0 + arc.sweep / 2);
}

/** Whether a direction angle lies on the arc's sweep. */
export function arcContains(arc: ArcCurve, angle: number): boolean {
  return ccwSweep(arc.a0, angle) <= arc.sweep + 1e-12;
}

/**
 * Arc through three points. `startIsFirst` tells which of p1 or p3 is the
 * counter-clockwise start, so the caller can set the schema's start and end ids.
 * Null when the points are collinear or coincident.
 */
export function arcThroughPoints(
  p1: Vec2,
  p2: Vec2,
  p3: Vec2,
): { arc: ArcCurve; startIsFirst: boolean } | null {
  const c = circumcentre(p1, p2, p3);
  if (!c) return null;
  const r = dist(c, p1);
  const a1 = angleOf(sub(p1, c));
  const a2 = angleOf(sub(p2, c));
  const a3 = angleOf(sub(p3, c));
  // Counter-clockwise from p1 to p3 passes p2 when p2 comes before p3 in that sweep.
  if (ccwSweep(a1, a2) < ccwSweep(a1, a3)) {
    return { arc: { kind: 'arc', c, r, a0: a1, sweep: ccwSweep(a1, a3) }, startIsFirst: true };
  }
  return { arc: { kind: 'arc', c, r, a0: a3, sweep: ccwSweep(a3, a1) }, startIsFirst: false };
}

/** Arc from `start` leaving along `dir`, ending at `end`. Null when the end lies on the tangent line. */
export function tangentArc(start: Vec2, dir: Vec2, end: Vec2): { arc: ArcCurve; startIsCcw: boolean } | null {
  const t = unit(dir);
  const n = perp(t);
  const w = sub(end, start);
  const wn = dot(w, n);
  if (Math.abs(wn) < 1e-9) return null;
  // Centre = start + n * s, with |c - end| = |c - start|, which gives s = |w|^2 / (2 w.n).
  const s = dot(w, w) / (2 * wn);
  const c = add(start, scale(n, s));
  const r = Math.abs(s);
  const aStart = angleOf(sub(start, c));
  const aEnd = angleOf(sub(end, c));
  if (s > 0) {
    // Centre on the left of the direction: the motion is counter-clockwise from start.
    return { arc: { kind: 'arc', c, r, a0: aStart, sweep: ccwSweep(aStart, aEnd) }, startIsCcw: true };
  }
  return { arc: { kind: 'arc', c, r, a0: aEnd, sweep: ccwSweep(aEnd, aStart) }, startIsCcw: false };
}

/** Counter-clockwise arc from start to end around c. The radius is the distance to start. */
export function arcCentreStartEnd(c: Vec2, start: Vec2, end: Vec2): ArcCurve | null {
  const r = dist(c, start);
  if (r < 1e-9) return null;
  const a0 = angleOf(sub(start, c));
  const a1 = angleOf(sub(end, c));
  const sweep = ccwSweep(a0, a1);
  // Coincident end and start give a full circle in this convention; the tool rejects that case itself.
  return { kind: 'arc', c, r, a0, sweep: sweep === 0 ? 2 * Math.PI : sweep };
}

/** Closest point on a curve to p. For a circle or arc with p at its centre, the first point is returned. */
export function closestOnCurve(curve: Curve, p: Vec2): Vec2 {
  if (curve.kind === 'line') return closestOnSegment(p, curve.a, curve.b).point;
  const toP = sub(p, curve.c);
  if (Math.hypot(toP.x, toP.y) < 1e-12) return polar(curve.c, curve.r, curve.kind === 'arc' ? curve.a0 : 0);
  const a = angleOf(toP);
  if (curve.kind === 'circle' || arcContains(curve, a)) return polar(curve.c, curve.r, a);
  // Outside the arc sweep: the nearest end point wins.
  const s = arcStart(curve);
  const e = arcEnd(curve);
  return dist(p, s) <= dist(p, e) ? s : e;
}

/** Distance from p to a curve. */
export function distanceToCurve(curve: Curve, p: Vec2): number {
  return dist(p, closestOnCurve(curve, p));
}

/** Points of a curve, for drawing. A closed circle repeats its first point at the end. */
export function sampleCurve(curve: Curve, maxSagitta = 0.02): Vec2[] {
  if (curve.kind === 'line') return [curve.a, curve.b];
  const sweep = curve.kind === 'circle' ? 2 * Math.PI : curve.sweep;
  const a0 = curve.kind === 'circle' ? 0 : curve.a0;
  const step = angleStep(curve.r, maxSagitta);
  const n = Math.max(2, Math.ceil(sweep / step));
  const out: Vec2[] = [];
  for (let i = 0; i <= n; i++) out.push(polar(curve.c, curve.r, a0 + (sweep * i) / n));
  return out;
}

function angleStep(r: number, sagitta: number): number {
  if (r <= sagitta) return Math.PI / 4;
  const step = 2 * Math.acos(Math.max(-1, 1 - sagitta / r));
  return Math.min(Math.PI / 4, Math.max(step, (Math.PI / 4) / 64));
}

/** Tangent points on a circle as seen from an external point. Empty when p is inside the circle. */
export function tangentPointsFrom(p: Vec2, c: Vec2, r: number): Vec2[] {
  const d = dist(p, c);
  if (d <= r + 1e-9) return [];
  const base = angleOf(sub(p, c));
  const alpha = Math.acos(Math.min(1, r / d));
  return [polar(c, r, base + alpha), polar(c, r, base - alpha)];
}

/** Intersection points of two curves. Points on arcs outside their sweep are dropped. */
export function curveIntersections(a: Curve, b: Curve): Vec2[] {
  if (a.kind === 'line' && b.kind === 'line') {
    const p = segmentSegment(a.a, a.b, b.a, b.b);
    return p ? [p] : [];
  }
  if (a.kind === 'line') return b.kind === 'line' ? [] : lineVsCurve(a, b);
  if (b.kind === 'line') return lineVsCurve(b, a);
  return circleVsCircle(a, b);
}

function segmentSegment(a1: Vec2, a2: Vec2, b1: Vec2, b2: Vec2): Vec2 | null {
  const d1 = sub(a2, a1);
  const d2 = sub(b2, b1);
  const denom = cross(d1, d2);
  if (Math.abs(denom) < 1e-12) return null;
  const t = cross(sub(b1, a1), d2) / denom;
  const u = cross(sub(b1, a1), d1) / denom;
  const eps = 1e-9;
  if (t < -eps || t > 1 + eps || u < -eps || u > 1 + eps) return null;
  return add(a1, scale(d1, t));
}

function lineVsCurve(line: LineCurve, curve: CircleCurve | ArcCurve): Vec2[] {
  const d = sub(line.b, line.a);
  const f = sub(line.a, curve.c);
  const qa = dot(d, d);
  if (qa < 1e-24) return [];
  const qb = 2 * dot(f, d);
  const qc = dot(f, f) - curve.r * curve.r;
  const disc = qb * qb - 4 * qa * qc;
  if (disc < -1e-12) return [];
  const sq = Math.sqrt(Math.max(0, disc));
  const out: Vec2[] = [];
  for (const t of [(-qb - sq) / (2 * qa), (-qb + sq) / (2 * qa)]) {
    if (t < -1e-9 || t > 1 + 1e-9) continue;
    const p = add(line.a, scale(d, t));
    if (curve.kind === 'arc' && !arcContains(curve, angleOf(sub(p, curve.c)))) continue;
    if (out.some((q) => dist(q, p) < 1e-9)) continue;
    out.push(p);
  }
  return out;
}

function circleVsCircle(a: CircleCurve | ArcCurve, b: CircleCurve | ArcCurve): Vec2[] {
  const d = dist(a.c, b.c);
  if (d < 1e-12 || d > a.r + b.r + 1e-9 || d < Math.abs(a.r - b.r) - 1e-9) return [];
  const along = (a.r * a.r - b.r * b.r + d * d) / (2 * d);
  const h2 = a.r * a.r - along * along;
  const h = Math.sqrt(Math.max(0, h2));
  const u = unit(sub(b.c, a.c));
  const base = add(a.c, scale(u, along));
  const candidates = h < 1e-12 ? [base] : [add(base, scale(perp(u), h)), sub(base, scale(perp(u), h))];
  return candidates.filter((p) => {
    if (a.kind === 'arc' && !arcContains(a, angleOf(sub(p, a.c)))) return false;
    if (b.kind === 'arc' && !arcContains(b, angleOf(sub(p, b.c)))) return false;
    return true;
  });
}

/** Whether a curve is a closed loop (a full circle). */
export function isClosedCurve(curve: Curve): boolean {
  return curve.kind === 'circle';
}
