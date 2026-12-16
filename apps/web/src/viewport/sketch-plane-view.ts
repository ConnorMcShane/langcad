// Pure maths for showing a sketch's plane in the viewport (P3-07b). No Three.js: the grid and the origin read these.

export type Vec3 = readonly [number, number, number];

/** A sketch plane as the viewport needs it: where it is and which way it faces. */
export interface GridPlaneFrame {
  readonly origin: Vec3;
  readonly x: Vec3;
  readonly y: Vec3;
  readonly normal: Vec3;
}

/** The axes of the origin. */
export type AxisName = 'x' | 'y' | 'z';

/** A world axis's arrow is hidden when it points within this cosine of the view direction (about 25 degrees). */
export const AXIS_TOWARD_VIEWER_COS = 0.9;

/**
 * True when the axis points at the viewer during a sketch: its arrow would sit over the drawing, so it is not drawn. The
 * normal is the sketch's normal, which points from the sketch to the viewer.
 */
export function axisPointsAtViewer(axis: AxisName, normal: Vec3): boolean {
  const i = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
  return Math.abs(normal[i]) >= AXIS_TOWARD_VIEWER_COS;
}

/**
 * The target, in the plane's own coordinates (mm from the frame origin along x and y). The grid's lattice is anchored at the
 * frame origin, as the snap lattice is, so the centre of its fade is found in the same coordinates.
 */
export function gridLocalCentre(target: Vec3, plane: GridPlaneFrame): [number, number] {
  const [ox, oy, oz] = plane.origin;
  const [dx, dy, dz] = [target[0] - ox, target[1] - oy, target[2] - oz];
  const dot = (v: Vec3) => dx * v[0] + dy * v[1] + dz * v[2];
  return [dot(plane.x), dot(plane.y)];
}
