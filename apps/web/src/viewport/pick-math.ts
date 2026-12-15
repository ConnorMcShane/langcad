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

/**
 * Depth slack for occlusion, in model units. A tessellated surface lies within
 * the chord tolerance of the true surface, so an edge that lies on a face can
 * sit a little behind the triangle a ray hits. The slack absorbs that. It is
 * scaled by the model's size, not by the view distance, so a thin part keeps a
 * small slack even in orthographic views, where the eye is far away.
 */
export function occlusionSlack(chordTolerance: number, modelScale: number): number {
  return Math.max(2 * chordTolerance, Math.abs(modelScale) * 1e-5, 1e-6);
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

/**
 * The part of segment a-b on the kept side of a section plane, or null when
 * the whole segment is removed. A segment that crosses the cut keeps its kept
 * part, so an edge is pickable on the side that is still shown.
 */
export function clipSegmentKept(a: Vec3, b: Vec3, normal: Vec3, offset: number): [Vec3, Vec3] | null {
  const sa = a[0] * normal[0] + a[1] * normal[1] + a[2] * normal[2] - offset;
  const sb = b[0] * normal[0] + b[1] * normal[1] + b[2] * normal[2] - offset;
  if (sa > 0 && sb > 0) return null;
  if (sa <= 0 && sb <= 0) return [a, b];
  const t = sa / (sa - sb);
  const x: Vec3 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  return sa > 0 ? [x, b] : [a, x];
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

/**
 * True when the ray enters the axis-aligned box. A ray that starts inside counts. Used for a body whose pick index
 * is still building: its triangles cannot be hit yet, so a reference plane behind it must not be picked.
 */
export function rayEntersBox(min: Vec3, max: Vec3, origin: Vec3, dir: Vec3): boolean {
  let tNear = -Infinity;
  let tFar = Infinity;
  for (let k = 0; k < 3; k++) {
    const o = origin[k]!;
    const d = dir[k]!;
    if (Math.abs(d) < 1e-12) {
      if (o < min[k]! || o > max[k]!) return false;
      continue;
    }
    let t1 = (min[k]! - o) / d;
    let t2 = (max[k]! - o) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tNear = Math.max(tNear, t1);
    tFar = Math.min(tFar, t2);
    if (tNear > tFar) return false;
  }
  return tFar >= 0;
}

/**
 * The item a pointer resolves to once vertices and edges have been tried. A reference plane is a fallback: it is
 * picked only where no body is under the pointer. When a body is under the pointer, the result is the body's own
 * pick, or null if the filter excludes it. The plane is never picked in front of a body, even a nearer one.
 */
export function choosePick<T, R>(topo: T | null, reference: R | null, bodyUnder: boolean): T | R | null {
  if (bodyUnder) return topo;
  return reference;
}
