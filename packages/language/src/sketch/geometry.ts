// Plane geometry for sketch profiles: curve shapes with a normalised parameter t in [0, 1],
// point and tangent evaluation, and exact intersections for lines, arcs and circles.
// Splines are approximated by their polyline through the solved control points, so their
// intersections are approximate (documented in the regenerator's notes). Pure math, no kernel.

export interface Pt {
  readonly x: number;
  readonly y: number;
}

/** Coordinates within this distance are the same point (mm). */
export const POINT_TOL = 1e-6;
const TWO_PI = Math.PI * 2;

export type CurveShape =
  | { readonly kind: 'line'; readonly a: Pt; readonly b: Pt }
  /** Counter-clockwise from startAngle over `sweep` radians (sweep > 0). Sweep 2π is a full circle. */
  | { readonly kind: 'arc'; readonly center: Pt; readonly radius: number; readonly startAngle: number; readonly sweep: number }
  | { readonly kind: 'spline'; readonly points: readonly Pt[] };

export function dist(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Angle normalised to [0, 2π). */
export function angleMod(a: number): number {
  const r = a % TWO_PI;
  return r < 0 ? r + TWO_PI : r;
}

export function isClosed(s: CurveShape): boolean {
  return s.kind === 'arc' && s.sweep >= TWO_PI - 1e-12;
}

function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

/** Point at parameter t in [0, 1]. For a spline, t spans the segments by index. */
export function pointAt(s: CurveShape, t0: number): Pt {
  const t = clamp01(t0);
  switch (s.kind) {
    case 'line':
      return { x: s.a.x + (s.b.x - s.a.x) * t, y: s.a.y + (s.b.y - s.a.y) * t };
    case 'arc': {
      const th = s.startAngle + t * s.sweep;
      return { x: s.center.x + s.radius * Math.cos(th), y: s.center.y + s.radius * Math.sin(th) };
    }
    case 'spline': {
      const n = s.points.length - 1;
      const x = t * n;
      const i = Math.min(Math.floor(x), n - 1);
      const f = x - i;
      const p = s.points[i]!;
      const q = s.points[i + 1]!;
      return { x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f };
    }
  }
}

/** Unit tangent in the direction of increasing t. */
export function tangentAt(s: CurveShape, t0: number): Pt {
  const t = clamp01(t0);
  switch (s.kind) {
    case 'line': {
      const dx = s.b.x - s.a.x;
      const dy = s.b.y - s.a.y;
      const l = Math.hypot(dx, dy) || 1;
      return { x: dx / l, y: dy / l };
    }
    case 'arc': {
      const th = s.startAngle + t * s.sweep;
      return { x: -Math.sin(th), y: Math.cos(th) };
    }
    case 'spline': {
      const n = s.points.length - 1;
      const i = Math.min(Math.floor(t * n), n - 1);
      const p = s.points[i]!;
      const q = s.points[i + 1]!;
      const l = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      return { x: (q.x - p.x) / l, y: (q.y - p.y) / l };
    }
  }
}

/** Parameter of a point that lies on the shape (for arcs, may be outside [0, 1]; see onArc). */
export function paramOf(s: CurveShape, p: Pt): number {
  switch (s.kind) {
    case 'line': {
      const dx = s.b.x - s.a.x;
      const dy = s.b.y - s.a.y;
      const l2 = dx * dx + dy * dy || 1;
      return ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / l2;
    }
    case 'arc':
      return angleMod(Math.atan2(p.y - s.center.y, p.x - s.center.x) - s.startAngle) / s.sweep;
    case 'spline': {
      const n = s.points.length - 1;
      let best = 0;
      let bestD = Infinity;
      for (let i = 0; i < n; i++) {
        const a = s.points[i]!;
        const b = s.points[i + 1]!;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const l2 = dx * dx + dy * dy || 1;
        const u = clamp01(((p.x - a.x) * dx + (p.y - a.y) * dy) / l2);
        const d = Math.hypot(a.x + dx * u - p.x, a.y + dy * u - p.y);
        if (d < bestD) {
          bestD = d;
          best = (i + u) / n;
        }
      }
      return best;
    }
  }
}

/** Whether a point lies on the shape within tolerance. */
export function onShape(s: CurveShape, p: Pt, tol = POINT_TOL): boolean {
  switch (s.kind) {
    case 'line': {
      const t = clamp01(paramOf(s, p));
      return dist(pointAt(s, t), p) <= tol;
    }
    case 'arc': {
      if (Math.abs(Math.hypot(p.x - s.center.x, p.y - s.center.y) - s.radius) > tol) return false;
      return isClosed(s) || angleMod(Math.atan2(p.y - s.center.y, p.x - s.center.x) - s.startAngle) <= s.sweep + 1e-9;
    }
    case 'spline': {
      const t = paramOf(s, p);
      return dist(pointAt(s, t), p) <= tol;
    }
  }
}

/**
 * Samples the part of a shape between t0 and t1, in increasing t. The step is fine enough
 * for areas and containment tests (about 1.4 degrees per segment on arcs).
 */
export function sampleRange(s: CurveShape, t0: number, t1: number): Pt[] {
  switch (s.kind) {
    case 'line':
      return [pointAt(s, t0), pointAt(s, t1)];
    case 'arc': {
      const span = Math.abs(t1 - t0) * s.sweep;
      const steps = Math.max(2, Math.ceil(span / (Math.PI / 128)));
      const out: Pt[] = [];
      for (let k = 0; k <= steps; k++) out.push(pointAt(s, t0 + ((t1 - t0) * k) / steps));
      return out;
    }
    case 'spline': {
      const n = s.points.length - 1;
      const out: Pt[] = [pointAt(s, t0)];
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        if (t > t0 + 1e-12 && t < t1 - 1e-12) out.push(pointAt(s, t));
      }
      out.push(pointAt(s, t1));
      return out;
    }
  }
}

/** Shoelace area of a closed polygon (positive when counter-clockwise). */
export function polygonArea(pts: readonly Pt[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

/** Strict point-in-polygon by crossing number. Points on the boundary are not reliable here. */
export function pointInPolygon(p: Pt, poly: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

// ---------- intersections ----------

export interface Hit {
  readonly p: Pt;
  /** Parameter on the first shape and on the second, both in [0, 1]. */
  readonly ta: number;
  readonly tb: number;
  /** True when the two shapes touch without crossing (their tangents are parallel). */
  readonly tangent: boolean;
}

export interface PairResult {
  readonly hits: readonly Hit[];
  /** True when the shapes share a stretch of their length, which is never a valid profile. */
  readonly overlap: boolean;
}

interface Piece {
  readonly shape: CurveShape;
  /** Maps a parameter of this piece to the parameter of the parent shape. */
  readonly map: (u: number) => number;
}

function pieces(s: CurveShape): Piece[] {
  if (s.kind !== 'spline') return [{ shape: s, map: (u) => u }];
  const n = s.points.length - 1;
  const out: Piece[] = [];
  for (let i = 0; i < n; i++) {
    out.push({
      shape: { kind: 'line', a: s.points[i]!, b: s.points[i + 1]! },
      map: (u) => (i + u) / n,
    });
  }
  return out;
}

function lineLine(a: Extract<CurveShape, { kind: 'line' }>, b: Extract<CurveShape, { kind: 'line' }>): PairResult {
  const d1x = a.b.x - a.a.x;
  const d1y = a.b.y - a.a.y;
  const d2x = b.b.x - b.a.x;
  const d2y = b.b.y - b.a.y;
  const l1 = Math.hypot(d1x, d1y);
  const l2 = Math.hypot(d2x, d2y);
  if (l1 === 0 || l2 === 0) return { hits: [], overlap: false };
  const cross = d1x * d2y - d1y * d2x;
  if (Math.abs(cross) <= 1e-12 * l1 * l2) {
    // Parallel. Collinear and overlapping is an error; parallel and apart is nothing.
    const off = Math.abs((b.a.x - a.a.x) * d1y - (b.a.y - a.a.y) * d1x) / l1;
    if (off > POINT_TOL) return { hits: [], overlap: false };
    const ta0 = paramOf(a, b.a);
    const ta1 = paramOf(a, b.b);
    const lo = Math.max(0, Math.min(ta0, ta1));
    const hi = Math.min(1, Math.max(ta0, ta1));
    return { hits: [], overlap: (hi - lo) * l1 > POINT_TOL };
  }
  const ex = b.a.x - a.a.x;
  const ey = b.a.y - a.a.y;
  const s = (ex * d2y - ey * d2x) / cross;
  const u = (ex * d1y - ey * d1x) / cross;
  const eps = 1e-9;
  if (s < -eps || s > 1 + eps || u < -eps || u > 1 + eps) return { hits: [], overlap: false };
  const ts = clamp01(s);
  const tu = clamp01(u);
  return { hits: [{ p: pointAt(a, ts), ta: ts, tb: tu, tangent: false }], overlap: false };
}

/** Counter-clockwise angle from the arc start to the point, in [0, 2π). Exactly-at-start is 0. */
function arcOffset(p: Pt, arc: Extract<CurveShape, { kind: 'arc' }>): number {
  const d = angleMod(Math.atan2(p.y - arc.center.y, p.x - arc.center.x) - arc.startAngle);
  return d > TWO_PI - 1e-9 ? 0 : d;
}

/** Line against an arc (a full circle is an arc with sweep 2π). */
function lineArc(
  l: Extract<CurveShape, { kind: 'line' }>,
  arc: Extract<CurveShape, { kind: 'arc' }>,
): Hit[] {
  const c = arc.center;
  const r = arc.radius;
  const dx = l.b.x - l.a.x;
  const dy = l.b.y - l.a.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return [];
  // Distance from the centre to the infinite line, and the foot of the perpendicular.
  const signed = ((c.x - l.a.x) * dy - (c.y - l.a.y) * dx) / len;
  const foot = ((c.x - l.a.x) * dx + (c.y - l.a.y) * dy) / (len * len);
  const roots: { s: number; tangent: boolean }[] = [];
  if (Math.abs(Math.abs(signed) - r) <= POINT_TOL) {
    roots.push({ s: foot, tangent: true });
  } else if (Math.abs(signed) < r) {
    const half = Math.sqrt(r * r - signed * signed) / len;
    roots.push({ s: foot - half, tangent: false }, { s: foot + half, tangent: false });
  }
  const hits: Hit[] = [];
  for (const { s, tangent } of roots) {
    if (s < -1e-9 || s > 1 + 1e-9) continue;
    const ts = clamp01(s);
    const p = pointAt(l, ts);
    const d = arcOffset(p, arc);
    if (d > arc.sweep + 1e-9) continue;
    hits.push({ p, ta: ts, tb: clamp01(d / arc.sweep), tangent });
  }
  return hits;
}

function circleCircle(a1: Extract<CurveShape, { kind: 'arc' }>, a2: Extract<CurveShape, { kind: 'arc' }>): Hit[] {
  const c1 = a1.center;
  const r1 = a1.radius;
  const c2 = a2.center;
  const r2 = a2.radius;
  const d = dist(c1, c2);
  if (d <= POINT_TOL) return [];
  const sum = r1 + r2;
  const diff = Math.abs(r1 - r2);
  if (d > sum + POINT_TOL || d < diff - POINT_TOL) return [];
  const along = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const base = { x: c1.x + ((c2.x - c1.x) * along) / d, y: c1.y + ((c2.y - c1.y) * along) / d };
  const tangent = Math.abs(d - sum) <= POINT_TOL || Math.abs(d - diff) <= POINT_TOL;
  const h = Math.sqrt(Math.max(0, r1 * r1 - along * along));
  const candidates: Pt[] = tangent
    ? [base]
    : [
        { x: base.x - (h * (c2.y - c1.y)) / d, y: base.y + (h * (c2.x - c1.x)) / d },
        { x: base.x + (h * (c2.y - c1.y)) / d, y: base.y - (h * (c2.x - c1.x)) / d },
      ];
  const hits: Hit[] = [];
  for (const p of candidates) {
    const da = arcOffset(p, a1);
    const db = arcOffset(p, a2);
    if (da > a1.sweep + 1e-9 || db > a2.sweep + 1e-9) continue;
    hits.push({ p, ta: clamp01(da / a1.sweep), tb: clamp01(db / a2.sweep), tangent });
  }
  return hits;
}

function arcsOverlap(a: Extract<CurveShape, { kind: 'arc' }>, b: Extract<CurveShape, { kind: 'arc' }>): boolean {
  if (isClosed(a) || isClosed(b)) return a.sweep > POINT_TOL && b.sweep > POINT_TOL;
  const fromAtoB = angleMod(b.startAngle - a.startAngle);
  const fromBtoA = angleMod(a.startAngle - b.startAngle);
  return fromAtoB < a.sweep - 1e-9 || fromBtoA < b.sweep - 1e-9;
}

/** Exact intersections of two analytic shapes (line, arc). */
function analytic(a: CurveShape, b: CurveShape): PairResult {
  if (a.kind === 'line' && b.kind === 'line') return lineLine(a, b);
  if (a.kind === 'line' && b.kind === 'arc') return { hits: lineArc(a, b), overlap: false };
  if (a.kind === 'arc' && b.kind === 'line') {
    return { hits: lineArc(b, a).map((h) => ({ p: h.p, ta: h.tb, tb: h.ta, tangent: h.tangent })), overlap: false };
  }
  if (a.kind === 'arc' && b.kind === 'arc') {
    const sameCircle = dist(a.center, b.center) <= POINT_TOL && Math.abs(a.radius - b.radius) <= POINT_TOL;
    if (sameCircle) return { hits: [], overlap: arcsOverlap(a, b) };
    return { hits: circleCircle(a, b), overlap: false };
  }
  return { hits: [], overlap: false };
}

/** Removes hits that report the same point (vertices of a spline are reported by two segments). */
function dedupeHits(hits: Hit[]): Hit[] {
  const out: Hit[] = [];
  for (const h of hits) {
    if (!out.some((o) => dist(o.p, h.p) <= POINT_TOL)) out.push(h);
  }
  return out;
}

/** Intersections of two shapes. Splines are expanded into their segments. */
export function intersectShapes(a: CurveShape, b: CurveShape): PairResult {
  const hits: Hit[] = [];
  let overlap = false;
  for (const pa of pieces(a)) {
    for (const pb of pieces(b)) {
      const r = analytic(pa.shape, pb.shape);
      if (r.overlap) overlap = true;
      for (const h of r.hits) {
        hits.push({ p: h.p, ta: pa.map(h.ta), tb: pb.map(h.tb), tangent: h.tangent });
      }
    }
  }
  return { hits: dedupeHits(hits), overlap };
}

/** Tangent of the cross product of two unit tangents: near zero means the shapes touch. */
export function crossingAngle(a: CurveShape, ta: number, b: CurveShape, tb: number): number {
  const u = tangentAt(a, ta);
  const v = tangentAt(b, tb);
  return Math.abs(u.x * v.y - u.y * v.x);
}
