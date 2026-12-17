/**
 * Checks an STL file before the kernel reads it: binary or ASCII, and how many triangles it holds. The count is taken from
 * the file itself, so a file over the limit is refused before occt builds anything, and a truncated binary file is named
 * as such rather than read as garbage.
 */
import { InputError } from './zip.js';
import { MAX_MESH_TRIANGLES, triangleCountSentence } from './limits.js';

export interface StlInspection {
  readonly format: 'binary' | 'ascii';
  readonly triangles: number;
}

/** Reads the header and triangle count. Throws InputError for anything that is not an STL file, or is cut short. */
export function inspectStl(bytes: Uint8Array): StlInspection {
  if (bytes.byteLength < 15) throw new InputError('The file is too short to be an STL file.');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength >= 84) {
    const n = dv.getUint32(80, true);
    if (84 + 50 * n === bytes.byteLength) {
      if (n === 0) throw new InputError('The STL file holds no triangles.');
      checkLimit(n);
      return { format: 'binary', triangles: n };
    }
  }
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 6)).toLowerCase();
  if (head.startsWith('solid')) {
    const text = decodeText(bytes);
    const facets = text.match(/facet\s+normal/gi)?.length ?? 0;
    if (facets > 0) {
      checkLimit(facets);
      return { format: 'ascii', triangles: facets };
    }
    throw new InputError('The STL file starts like an ASCII file but has no facets.');
  }
  if (bytes.byteLength >= 84) {
    const n = dv.getUint32(80, true);
    if (84 + 50 * n > bytes.byteLength) {
      throw new InputError(`The STL file is cut short: its header says ${n.toLocaleString('en-GB')} triangles but the file is too small to hold them.`);
    }
  }
  throw new InputError('The file is not a binary or ASCII STL file.');
}

function checkLimit(n: number): void {
  if (n > MAX_MESH_TRIANGLES) {
    throw new InputError(`The STL file has ${triangleCountSentence(n)}. The limit is ${triangleCountSentence(MAX_MESH_TRIANGLES)}. Reduce the mesh and import it again.`, 'IMPORT_TOO_LARGE');
  }
}

function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('latin1').decode(bytes);
  }
}

/**
 * A binary STL of the given triangles (nine numbers each, in the caller's unit). Coordinates are written as 32-bit floats,
 * the STL format's own precision; the normals are computed from the winding so the file is self-consistent.
 */
export function binaryStl(triangles: Float64Array): Uint8Array {
  const n = Math.floor(triangles.length / 9);
  const out = new Uint8Array(84 + 50 * n);
  const dv = new DataView(out.buffer);
  const header = 'sketch-studio 3MF import';
  for (let i = 0; i < header.length; i++) out[i] = header.charCodeAt(i);
  dv.setUint32(80, n, true);
  for (let t = 0; t < n; t++) {
    const o = 84 + 50 * t;
    const p = t * 9;
    const ux = triangles[p + 3]! - triangles[p]!, uy = triangles[p + 4]! - triangles[p + 1]!, uz = triangles[p + 5]! - triangles[p + 2]!;
    const wx = triangles[p + 6]! - triangles[p]!, wy = triangles[p + 7]! - triangles[p + 1]!, wz = triangles[p + 8]! - triangles[p + 2]!;
    let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    const values = [nx, ny, nz, ...triangles.subarray(p, p + 9)];
    values.forEach((v, c) => dv.setFloat32(o + 4 * c, v, true));
  }
  return out;
}

/**
 * The signed volume of an STL file's triangles, in the file's own cubic units. Positive when the triangles wind outward. A
 * closed mesh's volume is exact from its triangles (divergence theorem), so the orientation of the solid made from it can be
 * decided here, in JavaScript, without asking the kernel.
 */
export function signedVolumeOfStl(bytes: Uint8Array): number {
  const info = inspectStl(bytes);
  if (info.format === 'binary') {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let v = 0;
    for (let t = 0; t < info.triangles; t++) {
      const o = 84 + 50 * t + 12;
      v += tripleOf(dv, o);
    }
    return v / 6;
  }
  const text = decodeText(bytes);
  const nums = text.match(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/gi) ?? [];
  let v = 0;
  for (let t = 0; t + 2 < nums.length; t += 3) {
    const p = [0, 1, 2].map((k) => nums[t + k]!.trim().split(/\s+/).slice(1).map(Number));
    v += p[0]![0]! * (p[1]![1]! * p[2]![2]! - p[1]![2]! * p[2]![1]!) - p[0]![1]! * (p[1]![0]! * p[2]![2]! - p[1]![2]! * p[2]![0]!) + p[0]![2]! * (p[1]![0]! * p[2]![1]! - p[1]![1]! * p[2]![0]!);
  }
  return v / 6;
}

/** The scalar triple product of the three vertices stored at byte offset `o` (nine float32 values). */
function tripleOf(dv: DataView, o: number): number {
  const f = (i: number): number => dv.getFloat32(o + 4 * i, true);
  const ax = f(0), ay = f(1), az = f(2);
  const bx = f(3), by = f(4), bz = f(5);
  const cx = f(6), cy = f(7), cz = f(8);
  return ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
}

