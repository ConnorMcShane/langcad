// Measure (P5-03): what a read-only measurement shows. The kernel supplies exact geometry for a picked face, edge or
// vertex (packages/kernel measure); this module turns it into values in mm, mm2 and degrees, and relates two picks. It
// reads no display mesh and changes nothing. Angles between lines or planes are the acute angle, so 90 degrees is the
// same whichever way a face points.

export type Vec3 = readonly [number, number, number];

/** The kernel's exact geometry for one sub-shape (the same shape as the kernel's SubMeasure). */
export type RawMeasure =
  | { readonly kind: 'face'; readonly area: number; readonly surface: RawSurface; readonly centre: Vec3; readonly normal: Vec3 }
  | { readonly kind: 'edge'; readonly length: number; readonly curve: RawCurve; readonly midpoint: Vec3 }
  | { readonly kind: 'vertex'; readonly point: Vec3 };

export interface RawSurface {
  readonly kind: string;
  readonly radius?: number;
  readonly axis?: Vec3;
  readonly location?: Vec3;
}

export interface RawCurve {
  readonly kind: string;
  readonly radius?: number;
  readonly axis?: Vec3;
  readonly location?: Vec3;
}

export type Unit = 'mm' | 'mm2' | 'deg';

/** One value shown in the Properties panel, with its unit. Copied as "value unit". */
export interface Readout {
  readonly label: string;
  readonly unit: Unit;
  readonly value: number;
}

/** The distance or angle between two picks. `segment` is the shortest distance drawn in the view, when there is one. */
export interface Relation {
  readonly readouts: readonly Readout[];
  readonly segment?: readonly [Vec3, Vec3];
}

/** What one pick is, as geometry: an infinite plane, an infinite line (an axis or a straight edge), or a point. */
interface PointEntity { readonly kind: 'point'; readonly p: Vec3 }
interface LineEntity { readonly kind: 'line'; readonly p: Vec3; readonly d: Vec3; readonly axis: boolean }
interface PlaneEntity { readonly kind: 'plane'; readonly p: Vec3; readonly n: Vec3 }
type Entity = PointEntity | LineEntity | PlaneEntity;

/** Parallel test on unit vectors: the cosine of the angle is within this of 1. */
const PARALLEL = 1e-9;
/** A distance below this is zero (lines that cross). */
const TOUCH = 1e-9;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => scale(a, 1 / norm(a));
const deg = (rad: number): number => (rad * 180) / Math.PI;

/** The values one pick shows: a face's area (and radius for a cylinder), an edge's length (and radius for a circle), a vertex's position. */
export function describeItem(m: RawMeasure): readonly Readout[] {
  if (m.kind === 'vertex') {
    return [
      { label: 'X', unit: 'mm', value: m.point[0] },
      { label: 'Y', unit: 'mm', value: m.point[1] },
      { label: 'Z', unit: 'mm', value: m.point[2] },
    ];
  }
  if (m.kind === 'edge') {
    const out: Readout[] = [{ label: 'Length', unit: 'mm', value: m.length }];
    if (m.curve.kind === 'circle' && m.curve.radius !== undefined) {
      out.push({ label: 'Radius', unit: 'mm', value: m.curve.radius }, { label: 'Diameter', unit: 'mm', value: 2 * m.curve.radius });
    }
    return out;
  }
  const out: Readout[] = [{ label: 'Area', unit: 'mm2', value: m.area }];
  if (m.surface.kind === 'cylinder' && m.surface.radius !== undefined) {
    out.push({ label: 'Radius', unit: 'mm', value: m.surface.radius }, { label: 'Diameter', unit: 'mm', value: 2 * m.surface.radius });
  }
  return out;
}

/** The geometry one pick stands for, or null when it has none that a distance or angle can use. */
function entityOf(m: RawMeasure): Entity | null {
  if (m.kind === 'vertex') return { kind: 'point', p: m.point };
  if (m.kind === 'face') {
    if (m.surface.kind === 'plane') return { kind: 'plane', p: m.centre, n: unit(m.normal) };
    if (m.surface.kind === 'cylinder' && m.surface.location && m.surface.axis) {
      return { kind: 'line', p: m.surface.location, d: unit(m.surface.axis), axis: true };
    }
    return null;
  }
  if (m.curve.kind === 'line' && m.curve.location && m.curve.axis) {
    return { kind: 'line', p: m.curve.location, d: unit(m.curve.axis), axis: false };
  }
  if (m.curve.kind === 'circle' && m.curve.location && m.curve.axis) {
    return { kind: 'line', p: m.curve.location, d: unit(m.curve.axis), axis: true };
  }
  return null;
}

/** The foot of the perpendicular from x to a line through p with unit direction d. */
function footOnLine(x: Vec3, p: Vec3, d: Vec3): Vec3 {
  return add(p, scale(d, dot(sub(x, p), d)));
}

/**
 * The shortest distance and, where it has a meaning, the angle between two picks. Two faces: the distance between parallel
 * faces, or the angle between faces that are not parallel. A face and a line: their distance when the line is parallel to
 * the face, or the angle between them. Two lines (edges or axes): the distance between parallel lines or skew lines, and the
 * angle between them. A point with anything: the distance to it. Null when the pair has no shared meaning (a free-form
 * face, or two planes that cross, which have no distance).
 */
export function relate(a: RawMeasure, b: RawMeasure): Relation | null {
  const ea = entityOf(a);
  const eb = entityOf(b);
  if (!ea || !eb) return null;
  if (ea.kind === 'point' && eb.kind === 'point') return distanceOnly(ea.p, eb.p, [ea.p, eb.p]);
  if (ea.kind === 'point') return pointTo(ea.p, eb);
  if (eb.kind === 'point') return pointTo(eb.p, ea);
  if (ea.kind === 'plane' && eb.kind === 'plane') return planes(ea, eb);
  if (ea.kind === 'plane' && eb.kind === 'line') return planeAndLine(ea, eb);
  if (ea.kind === 'line' && eb.kind === 'plane') return planeAndLine(eb, ea);
  if (ea.kind === 'line' && eb.kind === 'line') return lines(ea, eb);
  return null;
}

function distanceOnly(from: Vec3, to: Vec3, segment: readonly [Vec3, Vec3]): Relation {
  return { readouts: [{ label: 'Distance', unit: 'mm', value: norm(sub(to, from)) }], segment };
}

function pointTo(x: Vec3, e: Entity): Relation {
  if (e.kind === 'point') return distanceOnly(x, e.p, [x, e.p]);
  if (e.kind === 'plane') {
    const foot = sub(x, scale(e.n, dot(sub(x, e.p), e.n)));
    return { readouts: [{ label: 'Distance', unit: 'mm', value: Math.abs(dot(sub(x, e.p), e.n)) }], segment: [x, foot] };
  }
  const foot = footOnLine(x, e.p, e.d);
  return { readouts: [{ label: 'Distance', unit: 'mm', value: norm(sub(x, foot)) }], segment: [x, foot] };
}

function planes(a: PlaneEntity, b: PlaneEntity): Relation {
  const c = Math.abs(dot(a.n, b.n));
  if (c > 1 - PARALLEL) {
    const gap = dot(sub(b.p, a.p), a.n);
    const foot = add(a.p, scale(a.n, gap));
    return { readouts: [{ label: 'Distance between faces', unit: 'mm', value: Math.abs(gap) }], segment: [a.p, foot] };
  }
  return { readouts: [{ label: 'Angle', unit: 'deg', value: deg(Math.acos(Math.min(1, c))) }] };
}

function planeAndLine(p: PlaneEntity, l: LineEntity): Relation {
  const along = dot(l.d, p.n);
  if (Math.abs(along) < PARALLEL) {
    const gap = dot(sub(l.p, p.p), p.n);
    const foot = sub(l.p, scale(p.n, gap));
    return { readouts: [{ label: 'Distance', unit: 'mm', value: Math.abs(gap) }], segment: [l.p, foot] };
  }
  return { readouts: [{ label: 'Angle', unit: 'deg', value: deg(Math.asin(Math.min(1, Math.abs(along)))) }] };
}

function lines(a: LineEntity, b: LineEntity): Relation {
  const c = dot(a.d, b.d);
  const angle: Readout = { label: 'Angle', unit: 'deg', value: deg(Math.acos(Math.min(1, Math.abs(c)))) };
  const distanceLabel = a.axis && b.axis ? 'Distance between axes' : 'Distance';
  const n = cross(a.d, b.d);
  if (norm(n) < PARALLEL) {
    // Parallel: the distance is from a point of b to the line a, and the lines make no angle.
    const foot = footOnLine(b.p, a.p, a.d);
    return { readouts: [{ label: distanceLabel, unit: 'mm', value: norm(sub(b.p, foot)) }], segment: [foot, b.p] };
  }
  // Skew (no common point): the closest points on the two lines, whose distance is the shortest distance.
  // Crossing lines (the gap along their common normal is zero) have an angle only.
  const gap = Math.abs(dot(sub(b.p, a.p), unit(n)));
  if (gap > TOUCH) {
    const w = sub(a.p, b.p);
    const denom = 1 - c * c;
    const sa = (c * dot(b.d, w) - dot(a.d, w)) / denom;
    const sb = (dot(b.d, w) - c * dot(a.d, w)) / denom;
    const qa = add(a.p, scale(a.d, sa));
    const qb = add(b.p, scale(b.d, sb));
    return { readouts: [{ label: distanceLabel, unit: 'mm', value: norm(sub(qa, qb)) }, angle], segment: [qa, qb] };
  }
  return { readouts: [angle] };
}
