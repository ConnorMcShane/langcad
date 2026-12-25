// The triangle mesh the GLB and OBJ writers take (P7-05). The kernel tessellates each body; the positions are in millimetres
// with Z up, the model's own frame. Each writer states the unit and axis its file uses and converts to it here, in one place.

/** One body as a mesh, in the model's frame: millimetres, Z up. */
export interface MeshPart {
  /** The body's name, kept as the file's part name. */
  readonly name: string;
  /** XYZ per vertex, millimetres, Z up. */
  readonly positions: Float32Array;
  /** XYZ unit normal per vertex, Z up. */
  readonly normals: Float32Array;
  /** Three vertex indices per triangle. */
  readonly indices: Uint32Array;
  /** Its colour, as '#rrggbb'. */
  readonly color?: string;
}

/** Raised when a mesh cannot be written as the file asks: no triangles, a bad index, or a mismatched normal count. */
export class MeshFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MeshFormatError';
  }
}

/** Millimetres to metres, the glTF unit. */
export const MM_TO_M = 0.001;

/** Checks a mesh before it is written: whole triangles, indices that exist, one normal per vertex, and at least one triangle. */
export function checkMesh(part: MeshPart): void {
  const vertices = part.positions.length / 3;
  if (!Number.isInteger(vertices) || part.positions.length === 0) {
    throw new MeshFormatError(`The part ${part.name} has no vertices to write.`);
  }
  if (part.normals.length !== part.positions.length) {
    throw new MeshFormatError(`The part ${part.name} has ${vertices} vertices but ${part.normals.length / 3} normals.`);
  }
  if (part.indices.length === 0 || part.indices.length % 3 !== 0) {
    throw new MeshFormatError(`The part ${part.name} has no whole triangles to write.`);
  }
  for (let i = 0; i < part.indices.length; i++) {
    if (part.indices[i]! >= vertices) throw new MeshFormatError(`The part ${part.name} refers to a vertex that does not exist.`);
  }
}

/** Z-up millimetres to Y-up metres, the glTF frame: (x, y, z) becomes (x, z, -y). A rotation, so the winding is kept. */
export function toGltfFrame(p: Float32Array): Float32Array {
  const out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    out[i] = p[i]! * MM_TO_M;
    out[i + 1] = p[i + 2]! * MM_TO_M;
    out[i + 2] = -p[i + 1]! * MM_TO_M;
  }
  return out;
}

/** The same rotation for unit normals, without the scale. */
export function toGltfNormals(n: Float32Array): Float32Array {
  const out = new Float32Array(n.length);
  for (let i = 0; i < n.length; i += 3) {
    out[i] = n[i]!;
    out[i + 1] = n[i + 2]!;
    out[i + 2] = -n[i + 1]!;
  }
  return out;
}

/** Signed volume of a closed, outward-wound mesh, in the mesh's own units cubed. Used to read files back. */
export function signedVolume(positions: Float32Array | Float64Array, indices: Uint32Array | number[]): number {
  let v = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t]! * 3;
    const b = indices[t + 1]! * 3;
    const c = indices[t + 2]! * 3;
    const ax = positions[a]!, ay = positions[a + 1]!, az = positions[a + 2]!;
    const bx = positions[b]!, by = positions[b + 1]!, bz = positions[b + 2]!;
    const cx = positions[c]!, cy = positions[c + 1]!, cz = positions[c + 2]!;
    v += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  return v;
}

/** The box around a set of points: min and max per axis. */
export function boundsOf(positions: Float32Array | Float64Array): { min: [number, number, number]; max: [number, number, number] } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k]!, positions[i + k]!);
      max[k] = Math.max(max[k]!, positions[i + k]!);
    }
  }
  return { min, max };
}
