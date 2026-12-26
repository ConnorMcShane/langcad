// Reads a binary STL (the kernel's export, in millimetres) into the mesh the GLB and OBJ writers take (P7-05). The kernel
// meshes a copy of each body for the export, so these triangles are the same as the STL and 3MF files'. Each triangle keeps its
// own three vertices, and each corner gets the triangle's unit normal from its geometry, so the shading is flat, as the STL is.
import { MeshFormatError } from './mesh';

export interface StlMesh {
  /** XYZ per triangle corner, millimetres, Z up. Three corners per triangle, unshared. */
  readonly positions: Float32Array;
  /** XYZ unit normal per corner, from the triangle's winding (the STL's own normal where the triangle is degenerate). */
  readonly normals: Float32Array;
  /** 0, 1, 2, ... one per corner: the triangles are not welded. */
  readonly indices: Uint32Array;
}

export function meshFromBinaryStl(bytes: Uint8Array): StlMesh {
  if (bytes.byteLength < 84) throw new MeshFormatError('The STL is shorter than its 84-byte header.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(80, true);
  if (bytes.byteLength !== 84 + 50 * count) throw new MeshFormatError('The STL length does not match its triangle count.');
  const positions = new Float32Array(count * 9);
  const normals = new Float32Array(count * 9);
  const indices = new Uint32Array(count * 3);
  for (let t = 0; t < count; t++) {
    const base = 84 + t * 50;
    const stored = [view.getFloat32(base, true), view.getFloat32(base + 4, true), view.getFloat32(base + 8, true)];
    for (let c = 0; c < 9; c++) positions[t * 9 + c] = view.getFloat32(base + 12 + c * 4, true);
    const p = positions.subarray(t * 9, t * 9 + 9);
    const e1 = [p[3]! - p[0]!, p[4]! - p[1]!, p[5]! - p[2]!];
    const e2 = [p[6]! - p[0]!, p[7]! - p[1]!, p[8]! - p[2]!];
    let n = [e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!];
    let len = Math.hypot(n[0]!, n[1]!, n[2]!);
    if (len < 1e-12) {
      n = stored;
      len = Math.hypot(n[0]!, n[1]!, n[2]!);
    }
    for (let k = 0; k < 3; k++) {
      const unit = len > 0 ? n[k]! / len : 0;
      for (let corner = 0; corner < 3; corner++) normals[t * 9 + corner * 3 + k] = unit;
      indices[t * 3 + k] = t * 3 + k;
    }
  }
  return { positions, normals, indices };
}

/** One binary STL of meshes whose triangles do not share corners, each moved by its shift. */
export function writeStl(parts: readonly { readonly positions: Float32Array; readonly shift?: readonly [number, number, number] }[]): Uint8Array {
  const count = parts.reduce((n, p) => n + p.positions.length / 9, 0);
  const bytes = new Uint8Array(84 + 50 * count);
  const view = new DataView(bytes.buffer);
  view.setUint32(80, count, true);
  let at = 84;
  for (const { positions, shift = [0, 0, 0] } of parts) for (let t = 0; t < positions.length; t += 9, at += 50) {
    const p = Array.from({ length: 9 }, (_, c) => Math.fround(positions[t + c]! + shift[c % 3]!));
    const [u, v] = [3, 6].map((c) => [0, 1, 2].map((k) => p[c + k]! - p[k]!)) as [number[], number[]];
    const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
    const length = Math.hypot(...n) || 1;
    n.forEach((x, k) => view.setFloat32(at + 4 * k, x / length, true));
    p.forEach((x, k) => view.setFloat32(at + 12 + 4 * k, x, true));
  }
  return bytes;
}
