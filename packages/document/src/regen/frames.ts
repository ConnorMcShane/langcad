// Plane frames in model space (Z-up, right-handed, mm). Conventions follow the architecture notes:
//   Top   = XY: x = +X, y = +Y, normal = +Z
//   Front = XZ: x = +X, y = +Z, normal = -Y
//   Right = YZ: x = +Y, y = +Z, normal = +X
// Each frame satisfies xDir x yDir = normal.

import type { PlaneFrame, V2, V3 } from '../contracts/kernel';
import type { OriginPlane } from '../schema/types';

export const ORIGIN_FRAMES: Readonly<Record<OriginPlane, PlaneFrame>> = {
  XY: { origin: [0, 0, 0], xDir: [1, 0, 0], yDir: [0, 1, 0], normal: [0, 0, 1] },
  XZ: { origin: [0, 0, 0], xDir: [1, 0, 0], yDir: [0, 0, 1], normal: [0, -1, 0] },
  YZ: { origin: [0, 0, 0], xDir: [0, 1, 0], yDir: [0, 0, 1], normal: [1, 0, 0] },
};

/** Maps a plane-local point to model space. */
export function localToModel(frame: PlaneFrame, p: V2): V3 {
  return [
    frame.origin[0] + p[0] * frame.xDir[0] + p[1] * frame.yDir[0],
    frame.origin[1] + p[0] * frame.xDir[1] + p[1] * frame.yDir[1],
    frame.origin[2] + p[0] * frame.xDir[2] + p[1] * frame.yDir[2],
  ];
}

/** Moves a plane along its normal by `distance` mm. */
export function offsetFrame(frame: PlaneFrame, distance: number): PlaneFrame {
  const n = frame.normal;
  return {
    origin: [frame.origin[0] + n[0] * distance, frame.origin[1] + n[1] * distance, frame.origin[2] + n[2] * distance],
    xDir: frame.xDir,
    yDir: frame.yDir,
    normal: frame.normal,
  };
}

export function unitVector(v: V3): V3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len === 0) throw new RangeError('zero-length direction');
  return [v[0] / len, v[1] / len, v[2] / len];
}
