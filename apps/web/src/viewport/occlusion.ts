import type { MeshBVH } from 'three-mesh-bvh';
import { countCrossings, raycastTriangles } from './picking/bvh-index';
import { clipRange, occlusionSlack } from './pick-math';
import type { SectionPlane } from './section';
import type { Vec3 } from './camera-math';

/**
 * Whether a point is hidden from the eye by the visible scene. This is the live
 * occlusion rule used by the viewport's picking, kept free of Three.js and the
 * DOM so that tests can run it against real BVHs.
 *
 * A point is hidden when either:
 * - a body surface lies between the eye and the point, beyond the slack, or
 * - the section cap lies between them. The cap is solid material on the cut
 *   plane, so a point behind it is hidden only where the cut passes through a
 *   closed solid. A cut through a hole is not capped, so the hole is see-through.
 */

/** What the occlusion test needs from the scene. Implemented over the body BVHs. */
export interface OccluderScene {
  /** True when any body surface is hit between `near` and `far` along the ray. */
  anyHit(origin: Vec3, dir: Vec3, near: number, far: number): boolean;
  /** True when the point is inside a closed body: an odd number of surface crossings along `dir`. */
  insideSolid(point: Vec3, dir: Vec3): boolean;
}

/**
 * The eye. For a perspective view, rays start at the eye. For an orthographic
 * view, the rays are parallel to the view direction and start at the near
 * plane, so a surface in front of the near plane (which is not rendered) cannot occlude.
 */
export interface EyeModel {
  perspective: boolean;
  eye: Vec3;
  /** Unit forward direction of the camera. */
  viewDir: Vec3;
  /** Camera near distance, along the view direction. Orthographic only. */
  near: number;
}

export interface OcclusionQuery {
  eye: EyeModel;
  /** Model size in model units, used for the depth slack. */
  modelScale: number;
  /** Chord tolerance of the body the point belongs to. */
  chordTolerance: number;
  section: SectionPlane | null;
}

/** True when the point at `p` is hidden. A point on the near side of an orthographic near plane counts as hidden. */
export function isPointHidden(p: Vec3, q: OcclusionQuery, scene: OccluderScene): boolean {
  const ray = rayToPoint(p, q.eye);
  if (!ray) return true;
  const { origin, dir, dist } = ray;
  const slack = occlusionSlack(q.chordTolerance, q.modelScale);
  const far = dist - slack;
  if (far <= 0) return false;

  const section = q.section;
  const range = section ? clipRange(origin, dir, section.normal, section.offset, 0, far) : { near: 0, far };
  if (range && scene.anyHit(origin, dir, range.near, range.far)) return true;

  if (section) {
    // The cap is where the ray crosses the cut plane, if the crossing lies between the eye and the point.
    const n = section.normal;
    const denom = dir[0] * n[0] + dir[1] * n[1] + dir[2] * n[2];
    if (Math.abs(denom) > 1e-12) {
      const s0 = origin[0] * n[0] + origin[1] * n[1] + origin[2] * n[2];
      const t = (section.offset - s0) / denom;
      if (t > slack && t < far) {
        const cap: Vec3 = [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t];
        // The kept side is the -normal direction from the plane.
        if (scene.insideSolid(cap, [-n[0], -n[1], -n[2]])) return true;
      }
    }
  }
  return false;
}

/** Scene adapter over the bodies' BVHs. Bodies whose index is not ready yet are not occluders. */
export function occluderOver(bvhs: () => Iterable<MeshBVH>): OccluderScene {
  return {
    anyHit(origin, dir, near, far) {
      for (const bvh of bvhs()) if (raycastTriangles(bvh, origin, dir, near, far)) return true;
      return false;
    },
    insideSolid(point, dir) {
      // Each body is closed, so parity is taken per body. Any body that contains the point counts.
      for (const bvh of bvhs()) if (countCrossings(bvh, point, dir, 1e-7) % 2 === 1) return true;
      return false;
    },
  };
}

interface Ray {
  origin: Vec3;
  dir: Vec3;
  /** Distance from the origin to the point. */
  dist: number;
}

function rayToPoint(p: Vec3, eye: EyeModel): Ray | null {
  if (eye.perspective) {
    const v: Vec3 = [p[0] - eye.eye[0], p[1] - eye.eye[1], p[2] - eye.eye[2]];
    const dist = Math.hypot(v[0], v[1], v[2]);
    if (dist <= 0) return null;
    return { origin: eye.eye, dir: [v[0] / dist, v[1] / dist, v[2] / dist], dist };
  }
  const d = eye.viewDir;
  const along = (p[0] - eye.eye[0]) * d[0] + (p[1] - eye.eye[1]) * d[1] + (p[2] - eye.eye[2]) * d[2];
  const dist = along - eye.near;
  if (dist <= 0) return null;
  const origin: Vec3 = [p[0] - d[0] * dist, p[1] - d[1] * dist, p[2] - d[2] * dist];
  return { origin, dir: [d[0], d[1], d[2]], dist };
}
