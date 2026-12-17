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

/**
 * One value shown in the Properties panel, with its unit. Copied as "value unit". `drawn` marks the one value that is
 * drawn in the view with its segment (at most one).
 */
export interface Readout {
  readonly label: string;
  readonly unit: Unit;
  readonly value: number;
  readonly drawn?: boolean;
}

/** The distance or angle between two picks. `segment` joins the two points of the drawn readout, when there is one. */
export interface Relation {
  readonly readouts: readonly Readout[];
  readonly segment?: readonly [Vec3, Vec3];
}

/** What one pick is, as geometry: an infinite plane, an infinite line (an axis or a straight edge), or a point. */
interface PointEntity { readonly kind: 'point'; readonly p: Vec3 }
/** `mid` is a point on a straight edge (its midpoint), where a drawn line starts; axes have none and start at `p`. */
interface LineEntity { readonly kind: 'line'; readonly p: Vec3; readonly d: Vec3; readonly axis: boolean; readonly mid?: Vec3 }
interface PlaneEntity { readonly kind: 'plane'; readonly p: Vec3; readonly n: Vec3 }
type Entity = PointEntity | LineEntity | PlaneEntity;

/** Parallel test on unit vectors: the cosine of the angle is within this of 1. */
const PARALLEL = 1e-9;
/** A distance below this is zero: two straight edges on one line. */
const TOUCH = 1e-9;
/** An angle is 90 degrees when it is within this (degrees). */
const RIGHT_DEG = 1e-6;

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
    return { kind: 'line', p: m.curve.location, d: unit(m.curve.axis), axis: false, mid: m.midpoint };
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
 * The relation of two picks, from the kernel's exact shortest distance between the two shapes themselves (`shortest`, mm,
 * or null when the kernel could not give it). Always shown when known: it is the distance between the picked faces, edges
 * or vertices, limited to their extent. Next, the values that mean something for the pair:
 * - Two points: the segment between them is drawn with the shortest distance.
 * - An axis (a cylinder's or a circle's) and a point: its distance from the axis line, drawn.
 * - Two parallel planes: the distance between them, when it equals the shortest distance (the faces overlap).
 * - A plane and a line parallel to it: the line is an axis, so its distance from the plane is drawn as "Axis to face".
 * - Two axes parallel: "Between axes", drawn; an axis and a parallel straight edge: "Axis to edge", drawn.
 * - Two non-parallel planes or lines: the acute angle, and the other one (180 - acute) when the acute is not 90.
 * - A plane and a line not parallel to it: the angle between them.
 * Lines and planes stand for their infinite extension only for the angle, which does not depend on the extent. A straight
 * edge's distance to a parallel edge or face is never shown as a value, because it would be the distance to an extension.
 * Null only when neither the kernel nor the geometry gives anything to show.
 */
export function relate(a: RawMeasure, b: RawMeasure, shortest: number | null): Relation {
  const ea = entityOf(a);
  const eb = entityOf(b);
  const pair = ea && eb ? pairRows(ea, eb) : { rows: [] as Readout[] };
  const readouts: Readout[] = [];
  const pointPair = ea?.kind === 'point' && eb?.kind === 'point';
  if (shortest !== null) readouts.push({ label: 'Shortest distance', unit: 'mm', value: shortest, drawn: pointPair });
  readouts.push(...pair.rows);
  return pair.segment ? { readouts, segment: pair.segment } : { readouts };
}

interface Pair {
  readonly rows: Readout[];
  readonly segment?: readonly [Vec3, Vec3];
}

function pairRows(ea: Entity, eb: Entity): Pair {
  if (ea.kind === 'point' && eb.kind === 'point') return { rows: [], segment: [ea.p, eb.p] };
  if (ea.kind === 'point') return pointAndEntity(ea.p, eb);
  if (eb.kind === 'point') return pointAndEntity(eb.p, ea);
  if (ea.kind === 'plane' && eb.kind === 'plane') return planes(ea, eb);
  if (ea.kind === 'plane' && eb.kind === 'line') return planeAndLine(ea, eb);
  if (ea.kind === 'line' && eb.kind === 'plane') return planeAndLine(eb, ea);
  if (ea.kind === 'line' && eb.kind === 'line') return lines(ea, eb);
  return { rows: [] };
}

/** The angle rows for two directions with |cos| = c: the acute angle, and the other one when the acute is not 90. */
function angleRows(c: number): Readout[] {
  const acute = deg(Math.acos(Math.min(1, Math.abs(c))));
  if (Math.abs(acute - 90) < RIGHT_DEG) return [{ label: 'Angle', unit: 'deg', value: 90 }];
  return [
    { label: 'Acute angle', unit: 'deg', value: acute },
    { label: 'Obtuse angle', unit: 'deg', value: 180 - acute },
  ];
}

/** A point and a line (an axis, or an edge's line): the axis distance is drawn; a straight edge has no value of its own. */
function pointAndEntity(x: Vec3, e: Entity): Pair {
  if (e.kind === 'point' || e.kind === 'plane') return { rows: [] };
  if (!e.axis) return { rows: [] };
  const foot = footOnLine(x, e.p, e.d);
  return { rows: [{ label: 'Axis to point', unit: 'mm', value: norm(sub(x, foot)), drawn: true }], segment: [x, foot] };
}

function planes(a: PlaneEntity, b: PlaneEntity): Pair {
  const c = Math.abs(dot(a.n, b.n));
  if (c > 1 - PARALLEL) {
    // Always shown for parallel faces, overlapping or not (the step height): the perpendicular from the centre of a to b's plane.
    const gap = dot(sub(b.p, a.p), a.n);
    const foot = add(a.p, scale(a.n, gap));
    return { rows: [{ label: 'Between parallel faces', unit: 'mm', value: Math.abs(gap), drawn: true }], segment: [a.p, foot] };
  }
  return { rows: angleRows(c) };
}

function planeAndLine(p: PlaneEntity, l: LineEntity): Pair {
  const along = dot(l.d, p.n);
  if (Math.abs(along) < PARALLEL) {
    // Drawn from a point on the line (the edge's midpoint for an edge), down to the face's plane.
    const start = l.mid ?? l.p;
    const gap = dot(sub(start, p.p), p.n);
    const foot = sub(start, scale(p.n, gap));
    const label = l.axis ? 'Axis to face' : 'Edge to face plane';
    return { rows: [{ label, unit: 'mm', value: Math.abs(gap), drawn: true }], segment: [start, foot] };
  }
  return { rows: [{ label: 'Angle', unit: 'deg', value: deg(Math.asin(Math.min(1, Math.abs(along)))) }] };
}

function lines(a: LineEntity, b: LineEntity): Pair {
  const c = dot(a.d, b.d);
  if (norm(cross(a.d, b.d)) < PARALLEL) {
    // The perpendicular from a point of b (its midpoint for an edge) to a's line.
    const start = b.mid ?? b.p;
    const foot = footOnLine(start, a.p, a.d);
    const gap = norm(sub(start, foot));
    // Two straight edges on one line have no distance between them (they are the same line, not parallel ones).
    if (!a.axis && !b.axis) return gap > TOUCH ? { rows: [{ label: 'Between parallel edges', unit: 'mm', value: gap, drawn: true }], segment: [foot, start] } : { rows: [] };
    const label = a.axis && b.axis ? 'Between axes' : 'Axis to edge';
    return { rows: [{ label, unit: 'mm', value: gap, drawn: true }], segment: [foot, start] };
  }
  return { rows: angleRows(c) };
}
