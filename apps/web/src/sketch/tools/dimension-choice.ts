/**
 * Chooses which dimension a set of picks makes, from the picks and where the
 * pointer is. Pure geometry, no DOM and no host, so it is unit tested.
 *
 * What the schema holds (packages/document, schema/types.ts): distance, horizontal
 * distance and vertical distance between two points; distance from a point (or a
 * circle's or arc's centre) to a line; distance between two parallel lines; angle
 * between two lines; radius and diameter.
 */
import type { Id, PointSel, SketchConstraintKind } from '../model/types';
import { cross, dist, dot, len, sub, type Vec2 } from '../geometry/vec2';

/** Below this length, a point pair or a line is treated as having no size, in mm. */
export const MIN_LENGTH_MM = 1e-9;
/**
 * Two lines are parallel, and get a distance between them, when the angle between them is at most this many degrees.
 * Their directions are compared without a sign, so a line and one drawn the other way are still parallel. Above it, the
 * pair gets an angle instead. The solver then makes the two lines exactly parallel, which can turn one of them by up to
 * this angle: at 0.1 degrees, a 100 mm line moves its far end by 0.17 mm.
 */
export const PARALLEL_TOLERANCE_DEG = 0.1;

export interface PointTarget {
  readonly kind: 'point';
  /** How the schema names the point: a point entity, a line end, a circle's or arc's centre, or the sketch origin. */
  readonly ref: PointSel;
  readonly at: Vec2;
}

export interface LineTarget {
  readonly kind: 'line';
  readonly id: Id;
  readonly start: PointTarget;
  readonly end: PointTarget;
}

export interface CircleTarget {
  readonly kind: 'circle' | 'arc';
  readonly id: Id;
  readonly radius: number;
  /** The centre, which a distance to a line is measured from. */
  readonly centre: Vec2;
}

export type DimensionTarget = PointTarget | LineTarget | CircleTarget;

/** The placement rule: where the pointer sits decides the direction of the measure. */
export type PlacementKind = 'aligned' | 'horizontal' | 'vertical';

export type DimensionCandidate =
  | { readonly kind: 'distance'; readonly a: PointSel; readonly b: PointSel; readonly measure: number }
  | { readonly kind: 'horizontalDistance'; readonly a: PointSel; readonly b: PointSel; readonly measure: number }
  | { readonly kind: 'verticalDistance'; readonly a: PointSel; readonly b: PointSel; readonly measure: number }
  | { readonly kind: 'distanceToLine'; readonly a: PointSel; readonly line: Id; readonly measure: number }
  | { readonly kind: 'distanceBetweenLines'; readonly a: Id; readonly b: Id; readonly measure: number }
  | { readonly kind: 'angle'; readonly a: Id; readonly b: Id; readonly measure: number }
  | { readonly kind: 'radius'; readonly entity: Id; readonly measure: number }
  | { readonly kind: 'diameter'; readonly entity: Id; readonly measure: number };

export type ChoiceResult = { readonly ok: true; readonly candidate: DimensionCandidate } | { readonly ok: false; readonly error: string };

/** Name of each dimension, for the value box, the HUD and screen readers. */
export const DIMENSION_NAMES: Readonly<Record<DimensionCandidate['kind'], string>> = {
  distance: 'Distance',
  horizontalDistance: 'Horizontal distance',
  verticalDistance: 'Vertical distance',
  distanceToLine: 'Distance to line',
  distanceBetweenLines: 'Distance between lines',
  angle: 'Angle',
  radius: 'Radius',
  diameter: 'Diameter',
};

/** Unit of a candidate's measure: angles in degrees, everything else in millimetres. */
export function measureUnit(c: DimensionCandidate): 'mm' | 'deg' {
  return c.kind === 'angle' ? 'deg' : 'mm';
}

/**
 * Where the pointer is relative to the box spanned by two points decides the
 * direction. Beside the box, along the side of one axis, the measure runs along
 * that axis. In a corner or inside the box, it is aligned with the geometry.
 */
export function placementFor(a: Vec2, b: Vec2, pointer: Vec2): PlacementKind {
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  const xIn = pointer.x >= minX && pointer.x <= maxX;
  const yIn = pointer.y >= minY && pointer.y <= maxY;
  if (xIn && !yIn) return 'horizontal';
  if (yIn && !xIn) return 'vertical';
  return 'aligned';
}

/** Distance between two points, or the measure along an axis the pointer chose. */
export function chooseTwoPoints(a: PointTarget, b: PointTarget, pointer: Vec2, what: 'points' | 'line' = 'points'): ChoiceResult {
  const d = dist(a.at, b.at);
  if (d < MIN_LENGTH_MM) {
    return {
      ok: false,
      error: what === 'line' ? 'This line has no length, so there is nothing to measure.' : 'Those two points are in the same place, so there is nothing to measure.',
    };
  }
  let kind = placementFor(a.at, b.at, pointer);
  if (kind === 'horizontal' && Math.abs(b.at.x - a.at.x) < MIN_LENGTH_MM) kind = 'aligned';
  if (kind === 'vertical' && Math.abs(b.at.y - a.at.y) < MIN_LENGTH_MM) kind = 'aligned';
  if (kind === 'horizontal') {
    // The schema wants the second point further along +x, so the tool orders the pair.
    const [first, second] = a.at.x <= b.at.x ? [a, b] : [b, a];
    return { ok: true, candidate: { kind: 'horizontalDistance', a: first.ref, b: second.ref, measure: Math.abs(b.at.x - a.at.x) } };
  }
  if (kind === 'vertical') {
    const [first, second] = a.at.y <= b.at.y ? [a, b] : [b, a];
    return { ok: true, candidate: { kind: 'verticalDistance', a: first.ref, b: second.ref, measure: Math.abs(b.at.y - a.at.y) } };
  }
  return { ok: true, candidate: { kind: 'distance', a: a.ref, b: b.ref, measure: d } };
}

/** The length of a line: the distance between its ends, placed by the pointer. */
export function chooseLineLength(line: LineTarget, pointer: Vec2): ChoiceResult {
  return chooseTwoPoints(line.start, line.end, pointer, 'line');
}

/** The perpendicular distance from a point (or a centre) to a line, which must have a length and not pass through the point. */
export function chooseDistanceToLine(point: PointTarget, line: LineTarget): ChoiceResult {
  const v = sub(line.end.at, line.start.at);
  const l = len(v);
  if (l < MIN_LENGTH_MM) return { ok: false, error: 'This line has no length, so there is no distance to it.' };
  const measure = Math.abs(cross(v, sub(point.at, line.start.at))) / l;
  if (measure < MIN_LENGTH_MM) return { ok: false, error: 'That point is on the line, so there is no distance to measure.' };
  return { ok: true, candidate: { kind: 'distanceToLine', a: point.ref, line: line.id, measure } };
}

/**
 * Two lines: a distance between them when they are parallel within PARALLEL_TOLERANCE_DEG, otherwise the angle between
 * them. The distance is measured from the start of the second line to the first, which is what the solver holds.
 */
export function chooseLinePair(a: LineTarget, b: LineTarget): ChoiceResult {
  const va = sub(a.end.at, a.start.at);
  const vb = sub(b.end.at, b.start.at);
  const la = len(va);
  const lb = len(vb);
  if (la < MIN_LENGTH_MM || lb < MIN_LENGTH_MM) {
    return { ok: false, error: 'One of those lines has no length, so it has no angle or distance.' };
  }
  if (a.id === b.id) return { ok: false, error: 'Pick a second line. A line has no angle or distance with itself.' };
  const cos = Math.max(-1, Math.min(1, dot(va, vb) / (la * lb)));
  const acuteDeg = (Math.acos(Math.abs(cos)) * 180) / Math.PI;
  if (acuteDeg <= PARALLEL_TOLERANCE_DEG) {
    const measure = Math.abs(cross(va, sub(b.start.at, a.start.at))) / la;
    if (measure < MIN_LENGTH_MM) return { ok: false, error: 'These lines lie on top of each other, so there is no distance between them.' };
    return { ok: true, candidate: { kind: 'distanceBetweenLines', a: a.id, b: b.id, measure } };
  }
  const deg = (Math.acos(cos) * 180) / Math.PI;
  return { ok: true, candidate: { kind: 'angle', a: a.id, b: b.id, measure: deg } };
}

/** The length of a line from its ends, placed by the pointer. Kept for the single-line pick. */
export function chooseAngle(a: LineTarget, b: LineTarget): ChoiceResult {
  const r = chooseLinePair(a, b);
  if (!r.ok) return r;
  if (r.candidate.kind !== 'angle') return { ok: false, error: 'These lines are parallel, so they make no angle. Their distance is the dimension.' };
  return r;
}

/** A circle is measured by its diameter; an arc by its radius. */
export function chooseCurveSize(t: CircleTarget): ChoiceResult {
  if (!(t.radius > MIN_LENGTH_MM)) return { ok: false, error: 'This curve has no size, so there is nothing to measure.' };
  if (t.kind === 'circle') return { ok: true, candidate: { kind: 'diameter', entity: t.id, measure: t.radius * 2 } };
  return { ok: true, candidate: { kind: 'radius', entity: t.id, measure: t.radius } };
}

/** A circle or arc as the point at its centre, for a distance from that centre. */
export function centreOf(t: CircleTarget): PointTarget {
  return { kind: 'point', ref: { entity: t.id, point: 'center' }, at: t.centre };
}

/** A plain reason why a pair of picks cannot be dimensioned yet. */
export function unsupportedPairReason(a: DimensionTarget, b: DimensionTarget): string {
  const kinds = [a.kind, b.kind].sort().join('+');
  if (kinds === 'circle+point' || kinds === 'arc+point' || kinds === 'point+circle' || kinds === 'point+arc') {
    return 'A point and a circle or arc is not possible yet. Pick a line, or a second point.';
  }
  return 'That pair of picks cannot be dimensioned yet. Pick two points, a point and a line, a circle and a line, or two lines.';
}

/**
 * The dimension for a complete set of picks, placed by the pointer. Returns an
 * error for a degenerate or unsupported set. One pick chooses a line length or
 * a curve size; two picks choose a distance, a distance to a line, a distance or
 * an angle between lines, or an unsupported pair.
 */
export function chooseDimension(picks: readonly DimensionTarget[], pointer: Vec2): ChoiceResult {
  const [a, b] = picks;
  if (!a) return { ok: false, error: 'Pick a point, a line, a circle or an arc.' };
  if (picks.length === 1) {
    if (a.kind === 'line') return chooseLineLength(a, pointer);
    if (a.kind === 'point') return { ok: false, error: 'Pick a second point, a line, or click geometry to dimension it.' };
    return chooseCurveSize(a);
  }
  if (!b) return { ok: false, error: 'Pick a point, a line, a circle or an arc.' };
  if (a.kind === 'point' && b.kind === 'point') {
    if (a.ref.entity === b.ref.entity && a.ref.point === b.ref.point) return { ok: false, error: 'Pick a different point.' };
    return chooseTwoPoints(a, b, pointer);
  }
  if (a.kind === 'line' && b.kind === 'line') return chooseLinePair(a, b);
  if (a.kind === 'line' && b.kind !== 'line') return chooseDistancePair(b, a);
  if (b.kind === 'line' && a.kind !== 'line') return chooseDistancePair(a, b);
  return { ok: false, error: unsupportedPairReason(a, b) };
}

/** A point, or a circle's or arc's centre, against a line. */
function chooseDistancePair(p: DimensionTarget, line: LineTarget): ChoiceResult {
  if (p.kind === 'point') return chooseDistanceToLine(p, line);
  if (p.kind === 'circle' || p.kind === 'arc') return chooseDistanceToLine(centreOf(p), line);
  return { ok: false, error: unsupportedPairReason(p, line) };
}

/** The schema constraint that holds a candidate, with its value as an expression. */
export function constraintKindOf(c: DimensionCandidate, expr: string): SketchConstraintKind {
  switch (c.kind) {
    case 'distance':
      return { kind: 'distance', a: c.a, b: c.b, value: { expr } };
    case 'horizontalDistance':
      return { kind: 'horizontalDistance', a: c.a, b: c.b, value: { expr } };
    case 'verticalDistance':
      return { kind: 'verticalDistance', a: c.a, b: c.b, value: { expr } };
    case 'distanceToLine':
      return { kind: 'distanceToLine', a: c.a, line: c.line, value: { expr } };
    case 'distanceBetweenLines':
      return { kind: 'distanceBetweenLines', a: c.a, b: c.b, value: { expr } };
    case 'angle':
      return { kind: 'angle', a: c.a, b: c.b, value: { expr } };
    case 'radius':
      return { kind: 'radius', entity: c.entity, value: { expr } };
    case 'diameter':
      return { kind: 'diameter', entity: c.entity, value: { expr } };
  }
}

/** The dimension-graphic kind of a candidate, so the preview draws what the label will show. */
export function graphicKindOf(c: DimensionCandidate): 'linear' | 'horizontal' | 'vertical' | 'angle' | 'radius' | 'diameter' {
  switch (c.kind) {
    case 'distance':
    case 'distanceToLine':
    case 'distanceBetweenLines':
      return 'linear';
    case 'horizontalDistance':
      return 'horizontal';
    case 'verticalDistance':
      return 'vertical';
    case 'angle':
      return 'angle';
    case 'radius':
      return 'radius';
    case 'diameter':
      return 'diameter';
  }
}
