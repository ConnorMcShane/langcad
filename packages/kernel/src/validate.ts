/**
 * Input validation, done by us before any value reaches the kernel. The kernel accepts a negative
 * box size and returns a positive volume, and it returns an invalid solid for NaN without an error,
 * so every number is checked here first.
 */
import { DEGENERATE_CAUSE, INPUT_CAUSE, KernelError } from './errors.js';
import type { PlanarProfile, Point2, ProfileLoop, ProfileSegment, Vec3 } from './types.js';

/** Smallest length the kernel is asked to build (model millimetres). Below this, geometry is degenerate. */
export const MIN_LENGTH = 1e-6;
/** Largest length accepted (model millimetres). Beyond this the kernel's tolerances lose meaning. */
export const MAX_LENGTH = 1e6;
/** A solid with less volume than this (mm^3) is flat or empty. Equal to MIN_LENGTH cubed. */
export const MIN_VOLUME = MIN_LENGTH ** 3;
/** Two points closer than this are the same point. */
export const POINT_TOL = 1e-7;
/** A loop's last point must lie this close to its start. */
export const CLOSE_TOL = 1e-6;

const ARC_SAMPLES = 48;

export function invalid(feature: string, message: string): KernelError {
  return new KernelError({ reason: 'INVALID_INPUT', feature, message, likelyCause: INPUT_CAUSE });
}

/** A size or a coordinate above MAX_LENGTH. */
function tooLarge(feature: string, message: string): KernelError {
  return new KernelError({ reason: 'TOO_LARGE', feature, message, likelyCause: 'Mostly a slip in the number: a missing decimal point, or a value in another unit.' });
}

export function degenerate(feature: string, message: string): KernelError {
  return new KernelError({ reason: 'DEGENERATE_GEOMETRY', feature, message, likelyCause: DEGENERATE_CAUSE });
}

/**
 * A coordinate: finite, and within MAX_LENGTH of the origin. This is the modelling limit: every coordinate and
 * every size is at most 1e6 mm in magnitude. Beyond it the kernel's tolerances no longer mean anything.
 */
export function coordinate(feature: string, name: string, value: unknown): number {
  const x = finite(feature, name, value);
  if (Math.abs(x) > MAX_LENGTH) throw tooLarge(feature, `${name} must be within ${MAX_LENGTH} mm of the origin, got ${x}`);
  return x;
}

export function finite(feature: string, name: string, value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw invalid(feature, `${name} must be a finite number, got ${String(value)}`);
  }
  return value;
}

/** A length: finite, and within [MIN_LENGTH, MAX_LENGTH]. */
export function length(feature: string, name: string, value: unknown): number {
  const x = finite(feature, name, value);
  if (x < MIN_LENGTH) {
    throw invalid(feature, `${name} must be at least ${MIN_LENGTH} mm, got ${x}`);
  }
  if (x > MAX_LENGTH) {
    throw tooLarge(feature, `${name} must be at most ${MAX_LENGTH} mm, got ${x}`);
  }
  return x;
}

/** A signed distance or offset: finite and not zero. */
export function nonZeroDistance(feature: string, name: string, value: unknown): number {
  const x = finite(feature, name, value);
  if (Math.abs(x) < MIN_LENGTH) throw degenerate(feature, `${name} must not be zero`);
  if (Math.abs(x) > MAX_LENGTH) throw tooLarge(feature, `${name} must be at most ${MAX_LENGTH} mm in size`);
  return x;
}

export function vec3(feature: string, name: string, value: unknown): Vec3 {
  if (!Array.isArray(value) || value.length !== 3) {
    throw invalid(feature, `${name} must be [x, y, z]`);
  }
  const [x, y, z] = value as number[];
  return [coordinate(feature, `${name}.x`, x), coordinate(feature, `${name}.y`, y), coordinate(feature, `${name}.z`, z)];
}

export function unitVec3(feature: string, name: string, value: unknown): Vec3 {
  const v = vec3(feature, name, value);
  const n = Math.hypot(v[0], v[1], v[2]);
  if (n < POINT_TOL) throw degenerate(feature, `${name} must not be the zero vector`);
  return [v[0] / n, v[1] / n, v[2] / n];
}

export function point2(feature: string, name: string, value: unknown): Point2 {
  if (!Array.isArray(value) || value.length !== 2) throw invalid(feature, `${name} must be [x, y]`);
  const [x, y] = value as number[];
  return [coordinate(feature, `${name}.x`, x), coordinate(feature, `${name}.y`, y)];
}

/** Indices into a list of `count` items: integers, in range, no duplicates, at least one. */
export function indices(feature: string, name: string, value: unknown, count: number): number[] {
  if (!Array.isArray(value) || value.length === 0) throw invalid(feature, `${name} must list at least one index`);
  const seen = new Set<number>();
  for (const raw of value) {
    if (!Number.isInteger(raw) || (raw as number) < 0 || (raw as number) >= count) {
      throw invalid(feature, `${name} index ${String(raw)} is outside 0..${count - 1}`);
    }
    if (seen.has(raw as number)) throw invalid(feature, `${name} lists index ${String(raw)} twice`);
    seen.add(raw as number);
  }
  return value as number[];
}

// ---- planar profiles -----------------------------------------------------------------------------

type P = { x: number; y: number };
const pt = (p: Point2): P => ({ x: p[0], y: p[1] });
const dist = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y);
const cross = (o: P, a: P, b: P) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

/** Circumcentre and radius of three points, or null when they are collinear. */
function circumcircle(a: P, b: P, c: P): { cx: number; cy: number; r: number } | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < POINT_TOL) return null;
  const a2 = a.x * a.x + a.y * a.y;
  const b2 = b.x * b.x + b.y * b.y;
  const c2 = c.x * c.x + c.y * c.y;
  const cx = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d;
  const cy = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
  return { cx, cy, r: Math.hypot(a.x - cx, a.y - cy) };
}

/** Points along an arc from `a` through `via` to `b`, endpoints included. */
function sampleArc(a: P, via: P, b: P): P[] {
  const c = circumcircle(a, via, b);
  if (!c) return [a, b];
  const ang = (p: P) => Math.atan2(p.y - c.cy, p.x - c.cx);
  const t0 = ang(a);
  const tm = ang(via);
  const t1 = ang(b);
  const tau = 2 * Math.PI;
  const ccwTo = (from: number, to: number) => ((to - from) % tau + tau) % tau;
  // Sweep counter-clockwise from a to b if `via` lies on that way round; otherwise clockwise.
  const span = ccwTo(t0, t1);
  const viaOnCcw = ccwTo(t0, tm) < span;
  const sweep = viaOnCcw ? span : span - tau;
  const out: P[] = [];
  for (let i = 0; i <= ARC_SAMPLES; i++) {
    const t = t0 + (sweep * i) / ARC_SAMPLES;
    out.push({ x: c.cx + c.r * Math.cos(t), y: c.cy + c.r * Math.sin(t) });
  }
  out[0] = a;
  out[ARC_SAMPLES] = b;
  return out;
}

/** An ellipse as a closed polyline (P8-07), for the containment check of a profile. */
function sampleEllipse(loop: { center: Point2; majorRadius: number; minorRadius: number; rotation: number }): P[] {
  const out: P[] = [];
  const c = Math.cos(loop.rotation);
  const s = Math.sin(loop.rotation);
  for (let i = 0; i < 128; i++) {
    const t = (2 * Math.PI * i) / 128;
    const x = loop.majorRadius * Math.cos(t);
    const y = loop.minorRadius * Math.sin(t);
    out.push({ x: loop.center[0] + x * c - y * s, y: loop.center[1] + x * s + y * c });
  }
  out.push(out[0]!);
  return out;
}

function sampleCircle(center: Point2, radius: number): P[] {
  const out: P[] = [];
  for (let i = 0; i < 64; i++) {
    const t = (2 * Math.PI * i) / 64;
    out.push({ x: center[0] + radius * Math.cos(t), y: center[1] + radius * Math.sin(t) });
  }
  out.push(out[0]!);
  return out;
}

/** The loop as a polyline, with the profile segment index of each step (-1 for a circle). */
interface Sampled {
  points: P[];
  segmentOf: number[];
}

function sampleLoop(loop: ProfileLoop): Sampled {
  if (loop.kind === 'circle') {
    const points = sampleCircle(loop.center, loop.radius);
    return { points, segmentOf: points.slice(1).map(() => -1) };
  }
  if (loop.kind === 'ellipse') {
    const points = sampleEllipse(loop);
    return { points, segmentOf: points.slice(1).map(() => -1) };
  }
  const points: P[] = [pt(loop.start)];
  const segmentOf: number[] = [];
  let cur = pt(loop.start);
  loop.segments.forEach((seg: ProfileSegment, i) => {
    let piece: P[];
    if (seg.kind === 'line') {
      piece = [cur, pt(seg.to)];
    } else if (seg.kind === 'arc') {
      piece = sampleArc(cur, pt(seg.via), pt(seg.to));
    } else {
      piece = [cur, ...seg.through.map(pt)];
    }
    for (const p of piece.slice(1)) {
      points.push(p);
      segmentOf.push(i);
    }
    cur = piece[piece.length - 1]!;
  });
  return { points, segmentOf };
}

/** Left, bottom, right, top. */
type Box = readonly [number, number, number, number];

function boxOf(points: readonly P[]): Box {
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of points) {
    box[0] = Math.min(box[0], p.x);
    box[1] = Math.min(box[1], p.y);
    box[2] = Math.max(box[2], p.x);
    box[3] = Math.max(box[3], p.y);
  }
  return box;
}

/** Further from each other than two pieces that touch may be. */
const apart = (a: Box, b: Box): boolean => a[0] > b[2] + POINT_TOL || b[0] > a[2] + POINT_TOL || a[1] > b[3] + POINT_TOL || b[1] > a[3] + POINT_TOL;

/** Proper or touching intersection of segments ab and cd. */
function segmentsMeet(a: P, b: P, c: P, d: P): P | null {
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  const straddles = ((d1 > POINT_TOL && d2 < -POINT_TOL) || (d1 < -POINT_TOL && d2 > POINT_TOL)) &&
    ((d3 > POINT_TOL && d4 < -POINT_TOL) || (d3 < -POINT_TOL && d4 > POINT_TOL));
  if (straddles) {
    const t = d1 / (d1 - d2);
    return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
  }
  for (const [p, s0, s1, dd] of [[a, c, d, d1], [b, c, d, d2], [c, a, b, d3], [d, a, b, d4]] as const) {
    if (Math.abs(dd) <= POINT_TOL && onSegment(p, s0, s1)) return p;
  }
  return null;
}

function onSegment(p: P, a: P, b: P): boolean {
  return (
    Math.min(a.x, b.x) - POINT_TOL <= p.x && p.x <= Math.max(a.x, b.x) + POINT_TOL &&
    Math.min(a.y, b.y) - POINT_TOL <= p.y && p.y <= Math.max(a.y, b.y) + POINT_TOL
  );
}

function insidePolygon(p: P, poly: readonly P[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Walk a loop's segments end to end and check each is non-degenerate and the loop closes. */
function checkLoopShape(feature: string, loop: ProfileLoop, loopIndex: number): void {
  const where = `loop ${loopIndex}`;
  if (loop.kind === 'circle') {
    coordinate(feature, `${where} centre x`, loop.center[0]);
    coordinate(feature, `${where} centre y`, loop.center[1]);
    if (!(loop.radius >= MIN_LENGTH)) throw degenerate(feature, `${where} circle radius must be at least ${MIN_LENGTH} mm`);
    length(feature, `${where} circle radius`, loop.radius);
    return;
  }
  if (loop.kind === 'ellipse') {
    coordinate(feature, `${where} centre x`, loop.center[0]);
    coordinate(feature, `${where} centre y`, loop.center[1]);
    if (!(loop.majorRadius >= MIN_LENGTH)) throw degenerate(feature, `${where} ellipse major radius must be at least ${MIN_LENGTH} mm`);
    length(feature, `${where} ellipse major radius`, loop.majorRadius);
    if (!(loop.minorRadius >= MIN_LENGTH)) throw degenerate(feature, `${where} ellipse minor radius must be at least ${MIN_LENGTH} mm`);
    if (loop.minorRadius > loop.majorRadius) throw invalid(feature, `${where} ellipse minor radius is larger than its major radius`);
    if (!Number.isFinite(loop.rotation)) throw invalid(feature, `${where} ellipse rotation is not a finite number`);
    return;
  }
  if (!Array.isArray(loop.segments) || loop.segments.length === 0) {
    throw invalid(feature, `${where} has no segments`);
  }
  let cur = point2(feature, `${where} start`, loop.start);
  loop.segments.forEach((seg, i) => {
    const at = `${where} segment ${i}`;
    if (seg.kind === 'line') {
      const to = point2(feature, `${at} end`, seg.to);
      if (dist(pt(cur), pt(to)) < POINT_TOL) throw degenerate(feature, `${at} is a zero-length line`);
      cur = to;
    } else if (seg.kind === 'arc') {
      const via = point2(feature, `${at} via`, seg.via);
      const to = point2(feature, `${at} end`, seg.to);
      if (dist(pt(cur), pt(via)) < POINT_TOL || dist(pt(via), pt(to)) < POINT_TOL) {
        throw degenerate(feature, `${at} has a zero-length arc chord`);
      }
      if (!circumcircle(pt(cur), pt(via), pt(to))) throw degenerate(feature, `${at} arc points are collinear`);
      cur = to;
    } else if (seg.kind === 'spline') {
      if (!Array.isArray(seg.through) || seg.through.length < 2) {
        throw invalid(feature, `${at} spline needs at least 2 points after its start`);
      }
      let prev = cur;
      for (const raw of seg.through) {
        const p = point2(feature, `${at} point`, raw);
        if (dist(pt(prev), pt(p)) < POINT_TOL) throw degenerate(feature, `${at} repeats a point`);
        prev = p;
      }
      cur = prev;
    } else {
      throw invalid(feature, `${at} has an unknown kind`);
    }
  });
  if (dist(pt(cur), pt(loop.start)) > CLOSE_TOL) {
    throw new KernelError({
      reason: 'INVALID_PROFILE',
      feature,
      message: `${where} is not closed: it ends at (${cur[0]}, ${cur[1]}), not at its start`,
          });
  }
}

/**
 * Check a planar profile before the kernel sees it: finite numbers, no zero-length pieces, closed
 * loops, no crossing between any two loops, and every hole inside the outer loop. Throws KernelError.
 */
export function checkProfile(profile: PlanarProfile, feature = 'profile'): void {
  checkLoopShape(feature, profile.outer, 0);
  (profile.holes ?? []).forEach((h, i) => checkLoopShape(feature, h, i + 1));

  const loops = [profile.outer, ...(profile.holes ?? [])].map((l, i) => {
    const s = sampleLoop(l);
    return { i, s, box: boxOf(s.points) };
  });
  for (const a of loops) {
    for (const b of loops) {
      // What lies side by side cannot cross. Most holes of a plate do.
      if (b.i < a.i || apart(a.box, b.box)) continue;
      const pa = a.s.points;
      const pb = b.s.points;
      for (let i = 0; i < pa.length - 1; i++) {
        const [p, q] = [pa[i]!, pa[i + 1]!];
        const step: Box = [Math.min(p.x, q.x), Math.min(p.y, q.y), Math.max(p.x, q.x), Math.max(p.y, q.y)];
        if (apart(step, b.box)) continue;
        for (let j = 0; j < pb.length - 1; j++) {
          if (a.i === b.i) {
            // Skip neighbouring samples within the same loop, and the samples that close the loop.
            if (Math.abs(i - j) <= 1 || (i === 0 && j === pb.length - 2) || (j === 0 && i === pa.length - 2)) continue;
            // Samples of one profile segment (an arc or spline) never cross each other.
            if (a.s.segmentOf[i] === a.s.segmentOf[j] && a.s.segmentOf[i] !== undefined && a.s.segmentOf[i]! >= 0) continue;
          }
          const hit = segmentsMeet(pa[i]!, pa[i + 1]!, pb[j]!, pb[j + 1]!);
          if (hit) {
            const where = a.i === b.i ? 'the loop crosses itself' : `loop ${a.i} crosses loop ${b.i}`;
            throw new KernelError({
              reason: 'SELF_INTERSECTING_PROFILE',
              feature,
              message: `${where} near (${hit.x.toFixed(4)}, ${hit.y.toFixed(4)})`,
              likelyCause:
                'Two segments of the profile cross or touch away from their shared end point. Reorder the points or split the loop so it does not overlap itself.',
            });
          }
        }
      }
    }
  }

  // Holes sit inside the outer loop and not inside each other.
  const outerPoly = loops[0]!.s.points;
  for (const h of loops.slice(1)) {
    const probe = h.s.points[0]!;
    if (!insidePolygon(probe, outerPoly)) {
      throw new KernelError({
        reason: 'INVALID_PROFILE',
        feature,
        message: `hole ${h.i} lies outside the outer loop`,
              });
    }
    for (const other of loops.slice(1)) {
      if (other.i === h.i || apart(h.box, other.box)) continue;
      if (insidePolygon(probe, other.s.points)) {
        throw new KernelError({
          reason: 'INVALID_PROFILE',
          feature,
          message: `hole ${h.i} lies inside hole ${other.i}`,
                  });
      }
    }
  }
}
