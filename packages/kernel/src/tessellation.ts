/**
 * Builds the TessellationResult from the library's grouped mesh and polyline arrays. Pure.
 *
 * The library groups triangles per face as [indexStart, indexCount, hash] with counts in index units
 * (three per triangle), and polylines per edge as [pointStart, pointCount, hash] with counts in float
 * units (three per point). `*Indexed` gives each group's face or edge position. Hashes are dropped.
 */
import type { TessellationResult } from './types.js';

export interface MeshInput {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  faceGroups: Int32Array;
  faceGroupsIndexed: Int32Array;
}

export interface PolylineInput {
  points: Float32Array;
  edgeGroups: Int32Array;
  edgeGroupsIndexed: Int32Array;
}

export function assembleTessellation(
  mesh: MeshInput,
  lines: PolylineInput,
  vertices: Float32Array,
  counts: { faces: number; edges: number; vertices: number },
): TessellationResult {
  const triangleCount = mesh.indices.length / 3;
  const triangleFace = new Uint32Array(triangleCount);
  const faceTriangles = new Uint32Array(2 * counts.faces);
  const groups = mesh.faceGroups.length / 3;
  for (let g = 0; g < groups; g++) {
    const face = mesh.faceGroupsIndexed[g]!;
    const first = mesh.faceGroups[3 * g]! / 3;
    const n = mesh.faceGroups[3 * g + 1]! / 3;
    if (face < 0 || face >= counts.faces) throw new Error(`mesh face group ${g} names face ${face}, outside 0..${counts.faces - 1}`);
    faceTriangles[2 * face] = first;
    faceTriangles[2 * face + 1] = n;
    triangleFace.fill(face, first, first + n);
  }

  const edgePointRanges = new Uint32Array(2 * counts.edges);
  const segmentIndexList: number[] = [];
  const segmentEdgeList: number[] = [];
  const edgeGroups = lines.edgeGroups.length / 3;
  for (let g = 0; g < edgeGroups; g++) {
    const edge = lines.edgeGroupsIndexed[g]!;
    const first = lines.edgeGroups[3 * g]! / 3;
    const n = lines.edgeGroups[3 * g + 1]! / 3;
    if (edge < 0 || edge >= counts.edges) throw new Error(`edge group ${g} names edge ${edge}, outside 0..${counts.edges - 1}`);
    edgePointRanges[2 * edge] = first;
    edgePointRanges[2 * edge + 1] = n;
    for (let k = 0; k + 1 < n; k++) {
      segmentIndexList.push(first + k, first + k + 1);
      segmentEdgeList.push(edge);
    }
  }

  return {
    positions: mesh.positions,
    normals: mesh.normals,
    indices: mesh.indices,
    triangleFace,
    faceTriangles,
    edgePoints: lines.points,
    segmentIndices: Uint32Array.from(segmentIndexList),
    segmentEdge: Uint32Array.from(segmentEdgeList),
    edgePointRanges,
    vertexPositions: vertices,
    triangleCount,
    faceCount: counts.faces,
    edgeCount: counts.edges,
    vertexCount: counts.vertices,
  };
}
