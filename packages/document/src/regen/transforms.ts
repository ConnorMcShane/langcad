// Rigid motions and mirrors, as plain numbers, for patterns and mirrors.
//
// A feature is repeated by moving its sketch frame, not by moving its solid. A frame (origin O, x X, normal N) moves to
// (M O + t, M X, s M N), where s is the sign of det M (ADR-006 frames: the y direction is normal x x). Then the
// profile's plane-local points land where the moved points should, and an extrusion's range flips when s is -1.
// A body is moved by the kernel's transform operation, with the matrix from `matrix12`.

import type { PlaneFrame, V3 } from '../contracts/kernel';

/** An affine map: x -> m x + t. `m` is row-major. */
export interface Transform {
  readonly m: readonly [number, number, number, number, number, number, number, number, number];
  readonly t: V3;
}

export const IDENTITY_TRANSFORM: Transform = { m: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] };

export function translation(d: V3): Transform {
  return { m: IDENTITY_TRANSFORM.m, t: d };
}

/** A turn of `angle` radians about the line through `point` with unit direction `axis` (right-hand rule). */
export function rotation(point: V3, axis: V3, angle: number): Transform {
  const [x, y, z] = axis;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const k = 1 - c;
  // Rodrigues: R = cI + sK + (1 - c) a a^T, with K the cross-product matrix of the axis.
  const m: Transform['m'] = [
    c + k * x * x, k * x * y - s * z, k * x * z + s * y,
    k * x * y + s * z, c + k * y * y, k * y * z - s * x,
    k * x * z - s * y, k * y * z + s * x, c + k * z * z,
  ];
  const r = applyLinear(m, point);
  return { m, t: [point[0] - r[0], point[1] - r[1], point[2] - r[2]] };
}

/** The reflection across the plane through `point` with unit normal `normal`: x -> x - 2 ((x - p) . n) n. */
export function mirror(point: V3, normal: V3): Transform {
  const [x, y, z] = normal;
  const m: Transform['m'] = [1 - 2 * x * x, -2 * x * y, -2 * x * z, -2 * x * y, 1 - 2 * y * y, -2 * y * z, -2 * x * z, -2 * y * z, 1 - 2 * z * z];
  const d = 2 * (point[0] * x + point[1] * y + point[2] * z);
  return { m, t: [d * x, d * y, d * z] };
}

function applyLinear(m: Transform['m'], p: V3): V3 {
  return [m[0] * p[0] + m[1] * p[1] + m[2] * p[2], m[3] * p[0] + m[4] * p[1] + m[5] * p[2], m[6] * p[0] + m[7] * p[1] + m[8] * p[2]];
}

export function applyPoint(tr: Transform, p: V3): V3 {
  const r = applyLinear(tr.m, p);
  return [r[0] + tr.t[0], r[1] + tr.t[1], r[2] + tr.t[2]];
}

export function determinant(m: Transform['m']): number {
  return m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
}

/** +1 for a rigid motion, -1 for a mirror. */
export function handedness(tr: Transform): 1 | -1 {
  return determinant(tr.m) < 0 ? -1 : 1;
}

/** A frame moved by `tr`. Its y direction is the image of the old one, whatever the handedness of `tr`. */
export function moveFrame(frame: PlaneFrame, tr: Transform): PlaneFrame {
  const s = handedness(tr);
  const n = applyLinear(tr.m, frame.normal);
  return {
    origin: applyPoint(tr, frame.origin),
    xDir: applyLinear(tr.m, frame.xDir),
    normal: [s * n[0], s * n[1], s * n[2]],
  };
}

/**
 * An extrusion range [from, to] along the old normal, as the same range along the moved frame's normal. The range flips
 * when the move is a mirror, because the moved normal points the other way.
 */
export function rangeAfter(tr: Transform, from: number, to: number): { from: number; to: number } {
  return handedness(tr) === 1 ? { from, to } : { from: -to, to: -from };
}

/** The 12 numbers the kernel's transform operation takes: rows of [m | t]. */
export function matrix12(tr: Transform): number[] {
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = tr.m;
  return [m0, m1, m2, tr.t[0], m3, m4, m5, tr.t[1], m6, m7, m8, tr.t[2]];
}

/** Unit vector, or undefined when the input has no length. */
export function unit(v: V3): V3 | undefined {
  const len = Math.hypot(v[0], v[1], v[2]);
  return len > 0 ? [v[0] / len, v[1] / len, v[2] / len] : undefined;
}
