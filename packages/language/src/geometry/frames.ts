// Plane frames in model space (Z-up, right-handed, mm). A frame is origin, xDir and normal
// (ADR-006); its y direction is always normal x xDir.
//   Top   = XY: x = +X, normal = +Z,  so y = +Y
//   Front = XZ: x = +X, normal = -Y,  so y = +Z
//   Right = YZ: x = +Y, normal = +X,  so y = +Z

import type { OriginPlane, WorldAxis } from '../schema/types';

export type V2 = readonly [number, number];
export type V3 = readonly [number, number, number];

/**
 * A plane in model coordinates (Z-up, right-handed, mm). The y direction is always
 * normal x xDir, so a frame is fully described by origin, xDir and normal.
 */
export interface PlaneFrame {
  readonly origin: V3;
  readonly xDir: V3;
  readonly normal: V3;
}

export const ORIGIN_FRAMES: Readonly<Record<OriginPlane, PlaneFrame>> = {
  XY: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] },
  XZ: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, -1, 0] },
  YZ: { origin: [0, 0, 0], xDir: [0, 1, 0], normal: [1, 0, 0] },
};

/** The frame's y direction: normal x xDir. */
export function yDirOf(frame: PlaneFrame): V3 {
  const [nx, ny, nz] = frame.normal;
  const [x0, x1, x2] = frame.xDir;
  return [ny * x2 - nz * x1, nz * x0 - nx * x2, nx * x1 - ny * x0];
}

/** Maps a plane-local point to model space. */
export function localToModel(frame: PlaneFrame, p: V2): V3 {
  const y = yDirOf(frame);
  return [
    frame.origin[0] + p[0] * frame.xDir[0] + p[1] * y[0],
    frame.origin[1] + p[0] * frame.xDir[1] + p[1] * y[1],
    frame.origin[2] + p[0] * frame.xDir[2] + p[1] * y[2],
  ];
}

/** Moves a plane along its normal by `distance` mm. */
export function offsetFrame(frame: PlaneFrame, distance: number): PlaneFrame {
  const n = frame.normal;
  return {
    origin: [frame.origin[0] + n[0] * distance, frame.origin[1] + n[1] * distance, frame.origin[2] + n[2] * distance],
    xDir: frame.xDir,
    normal: frame.normal,
  };
}

export function unitVector(v: V3): V3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!(len > 0)) throw new RangeError('zero-length direction');
  return [v[0] / len, v[1] / len, v[2] / len];
}

/** The z part of a y direction from which a face counts as upright, so that y must point up. */
const UPRIGHT = 0.5;

/** Projections closer than this count as equal, so the tie rule decides. */
const TIE = 1e-9;

const AXIS_VECTOR: Readonly<Record<WorldAxis, V3>> = {
  X: [1, 0, 0],
  Y: [0, 1, 0],
  Z: [0, 0, 1],
};

const AXIS_ORDER: readonly WorldAxis[] = ['X', 'Y', 'Z'];

function dot(a: V3, b: V3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/** A world axis projected onto the plane with unit normal `n`: its vector and its length. */
export function projectedAxis(axis: WorldAxis, n: V3): { readonly vec: V3; readonly length: number } {
  const e = AXIS_VECTOR[axis];
  const d = dot(e, n);
  const vec: V3 = [e[0] - d * n[0], e[1] - d * n[1], e[2] - d * n[2]];
  return { vec, length: Math.hypot(vec[0], vec[1], vec[2]) };
}

/**
 * The world axis whose projection onto the plane with normal `normal` is longest. On a tie the first of X, Y, Z wins.
 * Used once, when a sketch is placed, and for references that have no stored axis.
 */
export function chooseXAxis(normal: V3): WorldAxis {
  const n = unitVector(normal);
  let best: WorldAxis = AXIS_ORDER[0]!;
  let longest = -1;
  for (const axis of AXIS_ORDER) {
    const { length } = projectedAxis(axis, n);
    if (length > longest + TIE) {
      longest = length;
      best = axis;
    }
  }
  return best;
}

/**
 * The frame of a flat face from a point on it, its outward normal and the x axis. The point may be the face's centroid:
 * the centroid of a planar region lies in its plane. Pure: the same inputs always give the same frame.
 */
export function frameOnFace(pointOnPlane: V3, outwardNormal: V3, xAxis?: WorldAxis): PlaneFrame {
  const n = unitVector(outwardNormal);
  const axis = xAxis ?? chooseXAxis(n);
  const along = unitVector(projectedAxis(axis, n).vec);
  // The z part of y = n x xDir. Without the turn, a sketch on a left or back wall would stand on its head.
  const rise = n[0] * along[1] - n[1] * along[0];
  const x: V3 = rise < -UPRIGHT ? [-along[0] || 0, -along[1] || 0, -along[2] || 0] : along;
  // The foot of the origin on the plane: the plane is { p : p . n = c } with c = pointOnPlane . n, and origin = c n.
  const c = dot(pointOnPlane, n);
  return { origin: [c * n[0], c * n[1], c * n[2]], xDir: x, normal: n };
}
