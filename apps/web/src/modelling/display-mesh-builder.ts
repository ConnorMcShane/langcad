// Builds the viewport's DisplayMesh for one body from its tessellation, its stable keys and its tracked
// fingerprints. Pure: no kernel, no React, no Three.js. The result is checked by the body catalog
// (validateDisplayMesh) before the viewport sees it.
//
// Topology identity follows the contract (see viewport/display-mesh.ts): array position is topology identity,
// faces own contiguous triangle runs, no vertex is shared between faces, and the keys come from the document
// (display/keys.ts), so a selection follows its face across a regeneration.

import type { BodyDisplayKeys, Fingerprint, TessellatedBody, TrackedShape } from '@cad/document';
import type { DisplayEdge, DisplayFace, DisplayMesh, EdgeDescriptor, FaceDescriptor, SurfaceKind, CurveKind } from '../viewport/display-mesh';
import type { Vec3 } from '../viewport/camera-math';

export interface BuildDisplayMeshInput {
  readonly bodyId: string;
  /** Chord tolerance used for the tessellation, in mm. */
  readonly chordTolerance: number;
  readonly tessellation: TessellatedBody;
  readonly keys: BodyDisplayKeys;
  readonly tracked: TrackedShape;
}

const SURFACES: Readonly<Record<string, SurfaceKind>> = {
  plane: 'plane',
  cylinder: 'cylinder',
  cone: 'cone',
  sphere: 'sphere',
  torus: 'torus',
  bspline: 'bspline',
};

const CURVES: Readonly<Record<string, CurveKind>> = {
  line: 'line',
  circle: 'circle',
  ellipse: 'ellipse',
  bspline: 'bspline',
};

function vec(v: readonly number[] | undefined): Vec3 | undefined {
  return v && v.length === 3 ? [v[0]!, v[1]!, v[2]!] : undefined;
}

function faceDescriptor(fp: Fingerprint | undefined): FaceDescriptor {
  const surface = SURFACES[fp?.geom ?? ''] ?? 'other';
  const centroid = vec(fp?.centroid) ?? [0, 0, 0];
  const d: FaceDescriptor = { surface, area: fp?.area ?? 0, centroid };
  if (surface === 'plane' && fp?.axis) d.normal = vec(fp.axis);
  if (surface !== 'plane' && fp?.axis) d.axis = vec(fp.axis);
  if (fp?.radius !== undefined) d.radius = fp.radius;
  return d;
}

function edgeDescriptor(fp: Fingerprint | undefined): EdgeDescriptor {
  const curve = CURVES[fp?.geom ?? ''] ?? 'other';
  const d: EdgeDescriptor = { curve, length: fp?.length ?? 0 };
  if (curve === 'line' && fp?.axis) d.direction = vec(fp.axis);
  if (fp?.radius !== undefined) d.radius = fp.radius;
  return d;
}

/**
 * The display mesh of one body. Faces are concatenated in position order, each with its own vertices. Edge
 * polylines are concatenated the same way. Keys are taken from `keys` by position.
 */
export function buildDisplayMesh(input: BuildDisplayMeshInput): DisplayMesh {
  const { tessellation: t, keys, tracked } = input;
  const fingerprints = (kind: 'face' | 'edge') => {
    const map = new Map<number, Fingerprint>();
    for (const item of tracked.items) if (item.kind === kind) map.set(item.index, item.fingerprint);
    return map;
  };
  const faceFp = fingerprints('face');
  const edgeFp = fingerprints('edge');

  let vertexTotal = 0;
  let triangleTotal = 0;
  for (const f of t.faces) {
    vertexTotal += f.positions.length / 3;
    triangleTotal += f.indices.length / 3;
  }
  const positions = new Float32Array(vertexTotal * 3);
  const normals = new Float32Array(vertexTotal * 3);
  const indices = new Uint32Array(triangleTotal * 3);
  const faces: DisplayFace[] = [];
  let vOffset = 0;
  let tOffset = 0;
  t.faces.forEach((f, i) => {
    positions.set(f.positions, vOffset * 3);
    normals.set(f.normals, vOffset * 3);
    const n = f.indices.length;
    for (let k = 0; k < n; k++) indices[tOffset * 3 + k] = f.indices[k]! + vOffset;
    const triangles = n / 3;
    faces.push({
      firstTriangle: tOffset,
      triangleCount: triangles,
      descriptor: faceDescriptor(faceFp.get(f.index)),
      key: keys.faces[i],
    });
    vOffset += f.positions.length / 3;
    tOffset += triangles;
  });

  let pointTotal = 0;
  for (const e of t.edges) pointTotal += e.points.length / 3;
  const edgePoints = new Float32Array(pointTotal * 3);
  const edges: DisplayEdge[] = [];
  let pOffset = 0;
  t.edges.forEach((e, i) => {
    edgePoints.set(e.points, pOffset * 3);
    const count = e.points.length / 3;
    edges.push({
      firstPoint: pOffset,
      pointCount: count,
      descriptor: edgeDescriptor(edgeFp.get(e.index)),
      key: keys.edges[i],
    });
    pOffset += count;
  });

  const vertices = new Float32Array(t.vertices.length * 3);
  t.vertices.forEach((v, i) => vertices.set(v.position, i * 3));

  return {
    bodyId: input.bodyId,
    chordTolerance: input.chordTolerance,
    positions,
    normals,
    indices,
    faces,
    edgePoints,
    edges,
    vertices,
    vertexKeys: keys.vertices,
  };
}
