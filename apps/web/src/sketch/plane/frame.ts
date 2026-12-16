/**
 * Sketch plane frames. A frame maps plane coordinates (mm, x right, y up as seen
 * by the sketch camera) to world space. Pure maths, no Three.js.
 */
import { REFERENCE_PLANES, type ReferenceId } from '../../model/reference-geometry';
import type { Vec3 } from '../../viewport/camera-math';
import type { Vec2 } from '../geometry/vec2';

export interface SketchPlaneFrame {
  /** Stable id: a reference plane id such as "plane-xy". */
  readonly id: string;
  readonly label: string;
  /** World position of plane coordinate (0, 0). */
  readonly origin: Vec3;
  /** World direction of plane +x and +y. x cross y equals the normal. */
  readonly x: Vec3;
  readonly y: Vec3;
  /** Points from the sketch towards the viewer when the sketch is open. */
  readonly normal: Vec3;
}

export function frameFromReferencePlane(id: Exclude<ReferenceId, 'origin'>, origin: Vec3 = [0, 0, 0]): SketchPlaneFrame {
  const def = REFERENCE_PLANES.find((p) => p.id === id);
  if (!def) throw new Error(`Unknown reference plane ${id}`);
  return { id, label: def.label, origin, x: def.frame.x, y: def.frame.y, normal: def.frame.normal };
}

export function planeToWorld(frame: SketchPlaneFrame, p: Vec2): Vec3 {
  return [
    frame.origin[0] + frame.x[0] * p.x + frame.y[0] * p.y,
    frame.origin[1] + frame.x[1] * p.x + frame.y[1] * p.y,
    frame.origin[2] + frame.x[2] * p.x + frame.y[2] * p.y,
  ];
}

export function worldToPlane(frame: SketchPlaneFrame, w: Vec3): Vec2 {
  const d: Vec3 = [w[0] - frame.origin[0], w[1] - frame.origin[1], w[2] - frame.origin[2]];
  return {
    x: d[0] * frame.x[0] + d[1] * frame.x[1] + d[2] * frame.x[2],
    y: d[0] * frame.y[0] + d[1] * frame.y[1] + d[2] * frame.y[2],
  };
}

/**
 * Intersects a ray with the sketch plane. Returns the plane point and the ray
 * parameter, or null when the ray is parallel to the plane or points away from it.
 */
export function rayToPlane(
  frame: SketchPlaneFrame,
  origin: Vec3,
  direction: Vec3,
): { point: Vec2; t: number } | null {
  const n = frame.normal;
  const denom = direction[0] * n[0] + direction[1] * n[1] + direction[2] * n[2];
  if (Math.abs(denom) < 1e-9) return null;
  const d: Vec3 = [frame.origin[0] - origin[0], frame.origin[1] - origin[1], frame.origin[2] - origin[2]];
  const t = (d[0] * n[0] + d[1] * n[1] + d[2] * n[2]) / denom;
  if (t < 0) return null;
  const hit: Vec3 = [origin[0] + direction[0] * t, origin[1] + direction[1] * t, origin[2] + direction[2] * t];
  return { point: worldToPlane(frame, hit), t };
}

/** Whether a frame is orthonormal and right-handed (x cross y = normal). Used by tests and host validation. */
export function isValidFrame(frame: SketchPlaneFrame, eps = 1e-6): boolean {
  const cross: Vec3 = [
    frame.x[1] * frame.y[2] - frame.x[2] * frame.y[1],
    frame.x[2] * frame.y[0] - frame.x[0] * frame.y[2],
    frame.x[0] * frame.y[1] - frame.x[1] * frame.y[0],
  ];
  const sameSign = cross[0] * frame.normal[0] + cross[1] * frame.normal[1] + cross[2] * frame.normal[2];
  const unitX = Math.abs(Math.hypot(...frame.x) - 1) < eps;
  const unitY = Math.abs(Math.hypot(...frame.y) - 1) < eps;
  const orthogonal = Math.abs(frame.x[0] * frame.y[0] + frame.x[1] * frame.y[1] + frame.x[2] * frame.y[2]) < eps;
  return unitX && unitY && orthogonal && Math.abs(sameSign - 1) < eps;
}

/**
 * The frame of a sketch on a face of a body (P3-07b), from the document's frame: origin, x direction and outward normal.
 * y is normal × x, so x × y equals the normal, as for the reference planes. `faceKey` makes the id stable for the face.
 */
/** The frame of a reference plane built by the document (an offset plane): its id is `plane:<feature id>`. */
export function frameOnReference(featureId: string, label: string, doc: { readonly origin: Vec3; readonly xDir: Vec3; readonly normal: Vec3 }): SketchPlaneFrame {
  const n = doc.normal;
  const x = doc.xDir;
  const y: Vec3 = [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]];
  return { id: `plane:${featureId}`, label, origin: doc.origin, x, y, normal: n };
}

export function frameOnFace(faceKey: string, label: string, doc: { readonly origin: Vec3; readonly xDir: Vec3; readonly normal: Vec3 }): SketchPlaneFrame {
  const n = doc.normal;
  const x = doc.xDir;
  const y: Vec3 = [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]];
  return { id: `face:${faceKey}`, label, origin: doc.origin, x, y, normal: n };
}
