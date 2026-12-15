// Plane frames in model space (Z-up, right-handed, mm). A frame is origin, xDir and normal
// (ADR-006); its y direction is always normal x xDir.
//   Top   = XY: x = +X, normal = +Z,  so y = +Y
//   Front = XZ: x = +X, normal = -Y,  so y = +Z
//   Right = YZ: x = +Y, normal = +X,  so y = +Z

import type { PlaneFrame, V2, V3 } from '../contracts/kernel';
import type { OriginPlane } from '../schema/types';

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
  if (len === 0) throw new RangeError('zero-length direction');
  return [v[0] / len, v[1] / len, v[2] / len];
}
