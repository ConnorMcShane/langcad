/**
 * Plane-coordinate vector maths for the sketcher. Pure, no DOM, Three.js or React.
 * Units are millimetres in sketch plane coordinates; angles are radians.
 */

export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

export const ZERO2: Vec2 = { x: 0, y: 0 };

export function v2(x: number, y: number): Vec2 {
  return { x, y };
}

export function add(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function sub(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function scale(a: Vec2, k: number): Vec2 {
  return { x: a.x * k, y: a.y * k };
}

export function dot(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}

/** z component of the 3D cross product: positive when b is counter-clockwise from a. */
export function cross(a: Vec2, b: Vec2): number {
  return a.x * b.y - a.y * b.x;
}

export function len(a: Vec2): number {
  return Math.hypot(a.x, a.y);
}

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function dist2(a: Vec2, b: Vec2): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

/** Unit vector, or the zero vector when the input is (numerically) zero. */
export function unit(a: Vec2): Vec2 {
  const l = Math.hypot(a.x, a.y);
  return l < 1e-12 ? ZERO2 : { x: a.x / l, y: a.y / l };
}

/** Rotates a vector by +90 degrees (counter-clockwise). */
export function perp(a: Vec2): Vec2 {
  return { x: -a.y, y: a.x };
}

export function rotate(a: Vec2, angle: number): Vec2 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: a.x * c - a.y * s, y: a.x * s + a.y * c };
}

export function lerp2(a: Vec2, b: Vec2, t: number): Vec2 {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

export function midpoint(a: Vec2, b: Vec2): Vec2 {
  return lerp2(a, b, 0.5);
}

export function polar(centre: Vec2, radius: number, angle: number): Vec2 {
  return { x: centre.x + radius * Math.cos(angle), y: centre.y + radius * Math.sin(angle) };
}

/** Angle of a vector from +x, in (-PI, PI]. */
export function angleOf(a: Vec2): number {
  return Math.atan2(a.y, a.x);
}

/** Wraps an angle into [0, 2PI). */
export function normalizeAngle(a: number): number {
  const t = a % (2 * Math.PI);
  return t < 0 ? t + 2 * Math.PI : t;
}

/** Counter-clockwise sweep from `from` to `to`, in [0, 2PI). */
export function ccwSweep(from: number, to: number): number {
  return normalizeAngle(to - from);
}

/** Projects p onto the infinite line through a and b. Requires a != b. */
export function projectOnLine(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const d = sub(b, a);
  const t = dot(sub(p, a), d) / dot(d, d);
  return add(a, scale(d, t));
}

/** Closest point on the segment a-b to p, with its parameter in [0, 1]. */
export function closestOnSegment(p: Vec2, a: Vec2, b: Vec2): { point: Vec2; t: number } {
  const d = sub(b, a);
  const l2 = dot(d, d);
  if (l2 < 1e-24) return { point: a, t: 0 };
  const t = Math.min(1, Math.max(0, dot(sub(p, a), d) / l2));
  return { point: add(a, scale(d, t)), t };
}

/** Distance from p to the segment a-b. */
export function distToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  return dist(p, closestOnSegment(p, a, b).point);
}

/** Intersection of two infinite lines (p1,d1) and (p2,d2), or null when parallel. */
export function lineIntersection(p1: Vec2, d1: Vec2, p2: Vec2, d2: Vec2): Vec2 | null {
  const denom = cross(d1, d2);
  if (Math.abs(denom) < 1e-12 * Math.max(1, len(d1) * len(d2))) return null;
  const t = cross(sub(p2, p1), d2) / denom;
  return add(p1, scale(d1, t));
}

/** Circumcentre of three points, or null when they are collinear. */
/**
 * Sine of the angle at `a` below which three points count as collinear. The
 * test is relative, so it does not depend on the drawing's scale.
 */
export const COLLINEAR_SIN = 1e-3;

/** Circumcentre of three points, or null when they coincide or lie (nearly) on one line. */
export function circumcentre(a: Vec2, b: Vec2, c: Vec2): Vec2 | null {
  const ab = Math.hypot(b.x - a.x, b.y - a.y);
  const ac = Math.hypot(c.x - a.x, c.y - a.y);
  if (ab < 1e-12 || ac < 1e-12) return null;
  const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  if (Math.abs(cross) <= COLLINEAR_SIN * ab * ac) return null;
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-12) return null;
  const a2 = dot(a, a);
  const b2 = dot(b, b);
  const c2 = dot(c, c);
  return {
    x: (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d,
    y: (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d,
  };
}

/** Signed area test: positive when a, b, c turn counter-clockwise. */
export function orient(a: Vec2, b: Vec2, c: Vec2): number {
  return cross(sub(b, a), sub(c, a));
}

export function nearlyEqual(a: Vec2, b: Vec2, eps = 1e-9): boolean {
  return Math.abs(a.x - b.x) <= eps && Math.abs(a.y - b.y) <= eps;
}
