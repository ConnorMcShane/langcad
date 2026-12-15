import type { DisplayFace, DisplayMesh } from '../../src/viewport/display-mesh';

/**
 * Returns the same body with its faces stored in a different order. Geometry,
 * edges, vertices and keys are unchanged, but every face index changes. The
 * keyed-replace check uses this: a selection must follow its key, not its index.
 */
export function permuteFaces(mesh: DisplayMesh, order: readonly number[]): DisplayMesh {
  const indices: number[] = [];
  const faces: DisplayFace[] = [];
  for (const oldIndex of order) {
    const face = mesh.faces[oldIndex]!;
    const first = indices.length / 3;
    for (let t = face.firstTriangle; t < face.firstTriangle + face.triangleCount; t++) {
      indices.push(mesh.indices[t * 3]!, mesh.indices[t * 3 + 1]!, mesh.indices[t * 3 + 2]!);
    }
    faces.push({ ...face, firstTriangle: first });
  }
  return { ...mesh, indices: new Uint32Array(indices), faces };
}
