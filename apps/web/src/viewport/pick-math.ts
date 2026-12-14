import type { SelectionFilter, SelectionItem } from '../model/selection';
import type { Vec3 } from './camera-math';

/**
 * Pure picking mathematics, with no Three.js import so it is unit tested directly.
 *
 * A pick combines three measurements along the pointer ray: the nearest
 * surface hit (faces, and the depth that occludes everything behind it), the
 * closest edge in pixels and the closest vertex in pixels. An edge or vertex
 * only counts when it is not hidden behind the nearest surface.
 */

/** Pixel radius within which an edge is picked. */
export const EDGE_TOLERANCE_PX = 5;
/** Pixel radius within which a vertex is picked. */
export const VERTEX_TOLERANCE_PX = 8;

/**
 * Projects a world point to CSS pixels. `m` is a column-major view-projection
 * matrix (the layout of Three.js Matrix4.elements). Returns w, so callers can
 * reject points behind the camera (w <= 0).
 */
export function projectToScreen(
  m: ArrayLike<number>,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
): { sx: number; sy: number; w: number } {
  const cx = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
  const cy = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
  const cw = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
  if (cw === 0) return { sx: Number.NaN, sy: Number.NaN, w: 0 };
  return { sx: ((cx / cw + 1) / 2) * width, sy: ((1 - cy / cw) / 2) * height, w: cw };
}

/** Squared pixel distance from (px, py) to the 2D segment a-b, and the closest parameter t in [0, 1]. */
export function pointSegment2D(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { dist2: number; t: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = Math.min(1, Math.max(0, t));
  const qx = ax + dx * t - px;
  const qy = ay + dy * t - py;
  return { dist2: qx * qx + qy * qy, t };
}

/** Distance along a ray of a point, for ordering along the view ray. `dir` must be unit length. */
export function depthAlongRay(origin: Vec3, dir: Vec3, p: Vec3): number {
  return (p[0] - origin[0]) * dir[0] + (p[1] - origin[1]) * dir[1] + (p[2] - origin[2]) * dir[2];
}

/**
 * Depth slack for occlusion. A tessellated surface lies within the chord
 * tolerance of the true surface, so an edge that lies on the front face can
 * sit a little behind the triangle the ray hits. The slack absorbs that, and
 * also grows with distance so that far points are not rejected by rounding.
 */
export function occlusionSlack(chordTolerance: number, depth: number): number {
  return Math.max(2 * chordTolerance, Math.abs(depth) * 1e-4, 1e-6);
}

/** True when a point at `depth` is behind the nearest surface at `surfaceDepth`. */
export function isOccluded(depth: number, surfaceDepth: number, slack: number): boolean {
  return depth > surfaceDepth + slack;
}

/**
 * Parameter range of a ray that lies in the kept half-space of a section plane.
 * The kept side is `dot(p, n) <= offset`. Returns null when the ray misses it
 * entirely. The viewport uses the range as the raycaster's near and far, so
 * clipped geometry cannot be picked.
 */
export function clipRange(
  origin: Vec3,
  dir: Vec3,
  normal: Vec3,
  offset: number,
  near: number,
  far: number,
): { near: number; far: number } | null {
  const s0 = origin[0] * normal[0] + origin[1] * normal[1] + origin[2] * normal[2] - offset;
  const sd = dir[0] * normal[0] + dir[1] * normal[1] + dir[2] * normal[2];
  const eps = 1e-12;
  if (Math.abs(sd) < eps) return s0 <= 0 ? { near, far } : null;
  const tCross = -s0 / sd;
  if (sd > 0) {
    // Moving into the clipped side after the crossing, so the kept range ends there.
    const f = Math.min(far, tCross);
    return f >= near ? { near, far: f } : null;
  }
  // Moving from the clipped side into the kept side at the crossing.
  const n = Math.max(near, tCross);
  return n <= far ? { near: n, far } : null;
}

/** True when a world point is on the kept side of a section plane. */
export function isKept(p: Vec3, normal: Vec3, offset: number): boolean {
  return p[0] * normal[0] + p[1] * normal[1] + p[2] * normal[2] <= offset + 1e-9;
}

/** The candidates a pointer can resolve to, already filtered for occlusion and tolerance. */
export interface PickCandidates {
  vertex: SelectionItem | null;
  edge: SelectionItem | null;
  /** The face under the pointer, nearest first. */
  face: SelectionItem | null;
  /** Body under the pointer, when any of its faces is hit. */
  bodyId: string | null;
}

/**
 * Chooses what a click or hover resolves to. Priority is vertex, then edge,
 * then face, then body. A kind that the filter disables is skipped, so with
 * edges off a click on an edge falls through to the face behind it.
 */
export function resolvePick(candidates: PickCandidates, filter: SelectionFilter): SelectionItem | null {
  if (filter.vertex && candidates.vertex) return candidates.vertex;
  if (filter.edge && candidates.edge) return candidates.edge;
  if (filter.face && candidates.face) return candidates.face;
  if (filter.body && candidates.bodyId) return { kind: 'body', bodyId: candidates.bodyId };
  return null;
}
