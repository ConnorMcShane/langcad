/**
 * Sketch camera. Looks straight at a sketch plane, with +x to the right and +y
 * up, using the viewport's Z-up orbit so the transition is the same smooth
 * animation as the standard views. Pure maths.
 *
 * The orbit can only roll with world Z up, so a plane whose +y is not world +Z
 * gets the nearest upright view rather than an exact one. The three origin
 * planes are exact.
 */
import { fitDistance, stateForDirection, type OrbitState, type Vec3 } from '../../viewport/camera-math';
import type { SketchPlaneFrame } from '../plane/frame';

/** Target and orientation that look straight at the frame, keeping the current distance and the target's projection on the plane. */
export function sketchViewState(frame: SketchPlaneFrame, current: OrbitState): OrbitState {
  const n = frame.normal;
  const rel: Vec3 = [current.target[0] - frame.origin[0], current.target[1] - frame.origin[1], current.target[2] - frame.origin[2]];
  const along = rel[0] * n[0] + rel[1] * n[1] + rel[2] * n[2];
  const target: Vec3 = [rel[0] - along * n[0] + frame.origin[0], rel[1] - along * n[1] + frame.origin[1], rel[2] - along * n[2] + frame.origin[2]];
  return stateForDirection(n, target, current.distance);
}

/** Share of the view height that a face fills when a sketch opens on it (P3-07b). */
export const FACE_VIEW_FILL = 0.6;

/**
 * The centre and radius of a face, from its world points, in the frame: the centre is the mean point, and the radius is
 * the largest offset of a point from it along the frame's x or y, so a rectangle's longer side is what fills the view.
 */
export function faceFrameExtent(frame: SketchPlaneFrame, points: readonly Vec3[]): { centre: Vec3; radius: number } {
  const n = points.length;
  const sum: Vec3 = points.reduce<Vec3>((a, p) => [a[0] + p[0], a[1] + p[1], a[2] + p[2]], [0, 0, 0]);
  const mean: Vec3 = n === 0 ? [0, 0, 0] : [sum[0] / n, sum[1] / n, sum[2] / n];
  let radius = 0;
  for (const p of points) {
    const d: Vec3 = [p[0] - mean[0], p[1] - mean[1], p[2] - mean[2]];
    const dx = Math.abs(d[0] * frame.x[0] + d[1] * frame.x[1] + d[2] * frame.x[2]);
    const dy = Math.abs(d[0] * frame.y[0] + d[1] * frame.y[1] + d[2] * frame.y[2]);
    radius = Math.max(radius, dx, dy);
  }
  return { centre: mean, radius };
}

/**
 * Camera state that looks straight at a face from outside, centred on it, with the face filling FACE_VIEW_FILL of the view
 * height. `radius` is the face's half size (see faceFrameExtent). Pure maths.
 */
export function faceViewState(frame: SketchPlaneFrame, centre: Vec3, radius: number, aspect: number): OrbitState {
  return stateForDirection(frame.normal, centre, fitDistance(radius / (FACE_VIEW_FILL * 1.15), aspect));
}
