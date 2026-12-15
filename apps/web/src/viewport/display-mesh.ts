import type { Vec3 } from './camera-math';
import type { TopologyKeys } from '../model/selection';

/**
 * The display geometry of one body, as the viewport needs it. The kernel
 * tessellation will produce this shape (a later mission maps the kernel output
 * to it). It is deliberately minimal: typed arrays plus the ranges that connect
 * triangles, polyline segments and vertices back to topology indices.
 *
 * Contract:
 * - Positions are in model units (mm), in body space. The body has no transform.
 * - Array position is topology identity: `faces[i]` is face i, `edges[i]` is edge i,
 *   and `vertices` holds vertex i at offset 3 * i.
 * - Each face owns a contiguous run of triangles. Runs are sorted by
 *   `firstTriangle`, do not overlap, and lie inside the index buffer.
 * - Vertices are not shared between faces. Each face has its own vertices (a
 *   seam or rim vertex is duplicated), so a vertex can name its face. The
 *   viewport validates this.
 * - Each edge owns a contiguous run of polyline points in `edgePoints`. Runs are
 *   sorted by `firstPoint`. An edge with fewer than two points draws nothing.
 * - Triangle and segment indices are display-only. They are never stored as
 *   topology references.
 */
export interface DisplayMesh {
  /** Stable body id. It is not a kernel id. */
  bodyId: string;
  /** Chord tolerance used for the tessellation, in model units. Sets the occlusion slack for picking. */
  chordTolerance: number;
  /** 3 floats per vertex, body space. */
  positions: Float32Array;
  /** 3 floats per vertex, unit length. */
  normals: Float32Array;
  /** 3 indices per triangle. */
  indices: Uint32Array;
  faces: DisplayFace[];
  /** 3 floats per polyline point. Edge runs are concatenated here. */
  edgePoints: Float32Array;
  edges: DisplayEdge[];
  /** 3 floats per vertex point. */
  vertices: Float32Array;
  /**
   * Optional stable keys, parallel to vertices. A key survives a replace of the
   * body, so a selection can follow its vertex to its new index. Keys must be unique.
   */
  vertexKeys?: readonly string[];
}

export type SurfaceKind = 'plane' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'bspline' | 'other';

/** Facts about a face, from the kernel's surface and mass properties. */
export interface FaceDescriptor {
  surface: SurfaceKind;
  /** Area in mm². */
  area: number;
  centroid: Vec3;
  /** Unit normal of a planar face. */
  normal?: Vec3;
  /** Radius of a cylinder, cone (at the reference circle), sphere or torus (minor radius). */
  radius?: number;
  /** Axis of a cylinder, cone or torus. */
  axis?: Vec3;
}

export type CurveKind = 'line' | 'circle' | 'ellipse' | 'bspline' | 'other';

/** Facts about an edge, from the kernel's curve. */
export interface EdgeDescriptor {
  curve: CurveKind;
  /** Length in mm. */
  length: number;
  /** Direction of a straight edge. */
  direction?: Vec3;
  /** Centre of a circle or ellipse. */
  center?: Vec3;
  /** Radius of a circle. */
  radius?: number;
}

export interface DisplayFace {
  firstTriangle: number;
  triangleCount: number;
  descriptor: FaceDescriptor;
  /** Optional stable key, for example "top" or "f2/lat". Unique within the body's faces. */
  key?: string;
}

export interface DisplayEdge {
  firstPoint: number;
  pointCount: number;
  descriptor: EdgeDescriptor;
  /** Optional stable key, for example "e3". Unique within the body's edges. */
  key?: string;
}

export function topologyKeys(mesh: DisplayMesh): TopologyKeys {
  const vertexCount = Math.floor(mesh.vertices.length / 3);
  return {
    faces: mesh.faces.map((f) => f.key),
    edges: mesh.edges.map((e) => e.key),
    vertices: Array.from({ length: vertexCount }, (_, i) => mesh.vertexKeys?.[i]),
  };
}

/** A segment list built from the edge polylines. Segment s joins two consecutive points of one edge. */
export interface EdgeSegments {
  /** 6 floats per segment: start xyz, end xyz. */
  positions: Float32Array;
  /** Per edge: the first segment index it owns. */
  edgeFirstSegment: Uint32Array;
  /** Per edge: the number of segments it owns. */
  edgeSegmentCount: Uint32Array;
}

/** Counts the viewport needs for selection pruning and the properties panel. */
export function topologyCounts(mesh: DisplayMesh): { faces: number; edges: number; vertices: number } {
  return {
    faces: mesh.faces.length,
    edges: mesh.edges.length,
    vertices: Math.floor(mesh.vertices.length / 3),
  };
}

export function triangleCount(mesh: DisplayMesh): number {
  return Math.floor(mesh.indices.length / 3);
}

export function vertexCount(mesh: DisplayMesh): number {
  return Math.floor(mesh.positions.length / 3);
}

/**
 * Checks a DisplayMesh against the contract. Returns a list of problems; an
 * empty list means the mesh is usable. The viewport refuses meshes with errors,
 * and the UI shows the first few.
 */
export function validateDisplayMesh(mesh: DisplayMesh): string[] {
  const errors: string[] = [];
  const id = mesh.bodyId || '(no id)';
  if (!mesh.bodyId) errors.push('The body has no id.');
  if (!(mesh.chordTolerance >= 0) || !Number.isFinite(mesh.chordTolerance)) {
    errors.push(`${id}: chordTolerance must be a finite number of zero or more.`);
  }

  const vertexTotal = mesh.positions.length / 3;
  if (mesh.positions.length % 3 !== 0) errors.push(`${id}: positions length is not a multiple of 3.`);
  if (mesh.normals.length !== mesh.positions.length) errors.push(`${id}: normals must match positions.`);
  if (mesh.indices.length % 3 !== 0) errors.push(`${id}: indices length is not a multiple of 3.`);
  if (mesh.edgePoints.length % 3 !== 0) errors.push(`${id}: edgePoints length is not a multiple of 3.`);
  if (mesh.vertices.length % 3 !== 0) errors.push(`${id}: vertices length is not a multiple of 3.`);

  for (let i = 0; i < mesh.indices.length; i++) {
    const v = mesh.indices[i]!;
    if (v >= vertexTotal) {
      errors.push(`${id}: index ${v} is outside the ${vertexTotal} vertices.`);
      break;
    }
  }

  const triTotal = Math.floor(mesh.indices.length / 3);
  const owner = new Int32Array(vertexTotal).fill(-1);
  let previousEnd = 0;
  for (let f = 0; f < mesh.faces.length; f++) {
    const face = mesh.faces[f]!;
    if (face.firstTriangle < previousEnd) {
      errors.push(`${id}: face ${f} overlaps or is out of order.`);
      break;
    }
    if (face.firstTriangle + face.triangleCount > triTotal) {
      errors.push(`${id}: face ${f} runs past the last triangle.`);
      break;
    }
    previousEnd = face.firstTriangle + face.triangleCount;
    for (let t = face.firstTriangle; t < previousEnd; t++) {
      for (let k = 0; k < 3; k++) {
        const v = mesh.indices[t * 3 + k]!;
        if (owner[v] === -1) owner[v] = f;
        else if (owner[v] !== f) {
          errors.push(`${id}: vertex ${v} is shared by faces ${owner[v]} and ${f}. Duplicate it per face.`);
          return errors;
        }
      }
    }
  }

  let previousPointEnd = 0;
  const pointTotal = mesh.edgePoints.length / 3;
  for (let e = 0; e < mesh.edges.length; e++) {
    const edge = mesh.edges[e]!;
    if (edge.firstPoint < previousPointEnd) {
      errors.push(`${id}: edge ${e} overlaps or is out of order.`);
      break;
    }
    if (edge.firstPoint + edge.pointCount > pointTotal) {
      errors.push(`${id}: edge ${e} runs past the last point.`);
      break;
    }
    previousPointEnd = edge.firstPoint + edge.pointCount;
  }

  const vertexCountInMesh = Math.floor(mesh.vertices.length / 3);
  if (mesh.vertexKeys && mesh.vertexKeys.length !== vertexCountInMesh) {
    errors.push(`${id}: vertexKeys must have one entry per vertex.`);
  }
  errors.push(...duplicateKeys(id, 'face', mesh.faces.map((f) => f.key)));
  errors.push(...duplicateKeys(id, 'edge', mesh.edges.map((e) => e.key)));
  errors.push(...duplicateKeys(id, 'vertex', mesh.vertexKeys ?? []));

  const finite = (arr: ArrayLike<number>) => {
    for (let i = 0; i < arr.length; i++) if (!Number.isFinite(arr[i]!)) return false;
    return true;
  };
  if (!finite(mesh.positions) || !finite(mesh.normals) || !finite(mesh.edgePoints) || !finite(mesh.vertices)) {
    errors.push(`${id}: coordinates must be finite numbers.`);
  }
  return errors;
}

function duplicateKeys(id: string, kind: string, keys: readonly (string | undefined)[]): string[] {
  const seen = new Set<string>();
  for (const key of keys) {
    if (key === undefined) continue;
    if (seen.has(key)) return [`${id}: ${kind} key "${key}" is used more than once.`];
    seen.add(key);
  }
  return [];
}

/**
 * Builds one segment per consecutive pair of points inside each edge run, so
 * that segments never join two different edges. Each edge records its first
 * segment and its count, and the picker maps a segment to its edge by range lookup.
 */
export function buildEdgeSegments(mesh: DisplayMesh): EdgeSegments {
  let total = 0;
  for (const edge of mesh.edges) total += Math.max(0, edge.pointCount - 1);
  const positions = new Float32Array(total * 6);
  const edgeFirstSegment = new Uint32Array(mesh.edges.length);
  const edgeSegmentCount = new Uint32Array(mesh.edges.length);
  let s = 0;
  const p = mesh.edgePoints;
  for (let e = 0; e < mesh.edges.length; e++) {
    const edge = mesh.edges[e]!;
    const n = Math.max(0, edge.pointCount - 1);
    edgeFirstSegment[e] = s;
    edgeSegmentCount[e] = n;
    for (let i = 0; i < n; i++) {
      const a = (edge.firstPoint + i) * 3;
      const b = a + 3;
      const o = s * 6;
      positions[o] = p[a]!;
      positions[o + 1] = p[a + 1]!;
      positions[o + 2] = p[a + 2]!;
      positions[o + 3] = p[b]!;
      positions[o + 4] = p[b + 1]!;
      positions[o + 5] = p[b + 2]!;
      s++;
    }
  }
  return { positions, edgeFirstSegment, edgeSegmentCount };
}

/** Axis-aligned bounds of a body's positions, or null when it has no vertices. */
/**
 * The enclosed volume of a closed triangle mesh, in mm³, by the divergence theorem. Signed per triangle, so a mesh whose
 * faces point outward gives a positive value. Used by checks of what a feature removed.
 */
export function volumeOf(mesh: DisplayMesh): number {
  const p = mesh.positions;
  const idx = mesh.indices;
  let sum = 0;
  for (let t = 0; t + 2 < idx.length; t += 3) {
    const a = idx[t]! * 3;
    const b = idx[t + 1]! * 3;
    const c = idx[t + 2]! * 3;
    const ax = p[a]!, ay = p[a + 1]!, az = p[a + 2]!;
    const bx = p[b]!, by = p[b + 1]!, bz = p[b + 2]!;
    const cx = p[c]!, cy = p[c + 1]!, cz = p[c + 2]!;
    sum += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  return sum / 6;
}

export function boundsOf(mesh: DisplayMesh): { min: Vec3; max: Vec3 } | null {
  const p = mesh.positions;
  if (p.length < 3) return null;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = p[i + k]!;
      if (v < min[k]!) min[k] = v;
      if (v > max[k]!) max[k] = v;
    }
  }
  return { min, max };
}
