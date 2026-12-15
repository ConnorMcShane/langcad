/**
 * Sketch camera. Looks straight at a sketch plane, with +x to the right and +y
 * up, using the viewport's Z-up orbit so the transition is the same smooth
 * animation as the standard views. Pure maths.
 *
 * The orbit can only roll with world Z up, so a plane whose +y is not world +Z
 * gets the nearest upright view rather than an exact one. The three origin
 * planes are exact.
 */
import { stateForDirection, type OrbitState, type Vec3 } from '../../viewport/camera-math';
import type { SketchPlaneFrame } from '../plane/frame';

/** Target and orientation that look straight at the frame, keeping the current distance and the target's projection on the plane. */
export function sketchViewState(frame: SketchPlaneFrame, current: OrbitState): OrbitState {
  const n = frame.normal;
  const rel: Vec3 = [current.target[0] - frame.origin[0], current.target[1] - frame.origin[1], current.target[2] - frame.origin[2]];
  const along = rel[0] * n[0] + rel[1] * n[1] + rel[2] * n[2];
  const target: Vec3 = [rel[0] - along * n[0] + frame.origin[0], rel[1] - along * n[1] + frame.origin[1], rel[2] - along * n[2] + frame.origin[2]];
  return stateForDirection(n, target, current.distance);
}
