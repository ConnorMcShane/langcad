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


/** More pieces than this are loose triangles, not parts. */
const MAX_PIECES = 500;

/** The triangles of an STL as nine numbers each. */
function trianglesOfStl(bytes: Uint8Array): Float64Array {
  const info = inspectStl(bytes);
  if (info.format === 'binary') {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const out = new Float64Array(info.triangles * 9);
    for (let i = 0; i < out.length; i++) out[i] = dv.getFloat32(84 + 50 * Math.floor(i / 9) + 12 + 4 * (i % 9), true);
    return out;
  }
  return Float64Array.from((decodeText(bytes).match(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/gi) ?? []).flatMap((v) => v.trim().split(/\s+/).slice(1).map(Number)));
}

/** One separate piece of a mesh, as an STL of its own. */
export interface MeshPiece {
  readonly stl: Uint8Array;
  /** A piece wound the other way than the largest one, within the box of these pieces (by index): perhaps a hollow space in one of them. */
  readonly within: readonly number[];
}

/** The separate pieces of a mesh, the largest first: triangles that share an edge are in one piece. Undefined when the mesh is one piece. */
export function piecesOfStl(bytes: Uint8Array): MeshPiece[] | undefined {
  const t = trianglesOfStl(bytes);
  const count = Math.floor(t.length / 9);
  const root = Int32Array.from({ length: count }, (_, i) => i);
  const find = (i: number): number => {
    let r = i;
    while (root[r] !== r) r = root[r] = root[root[r]!]!;
    return r;
  };
  const corners = new Map<string, number>();
  const corner = (o: number): number => {
    // Adding 0 turns -0 into 0.
    const k = `${t[o]! + 0},${t[o + 1]! + 0},${t[o + 2]! + 0}`;
    let n = corners.get(k);
    if (n === undefined) corners.set(k, (n = corners.size));
    return n;
  };
  const edges = new Map<number, number>();
  for (let i = 0; i < count; i++) {
    const c = [corner(9 * i), corner(9 * i + 3), corner(9 * i + 6)];
    for (let e = 0; e < 3; e++) {
      const a = c[e]!, b = c[(e + 1) % 3]!;
      const key = Math.min(a, b) * 2 ** 26 + Math.max(a, b);
      const other = edges.get(key);
      if (other === undefined) edges.set(key, i);
      else root[find(i)] = find(other);
    }
  }
  const pieces = new Map<number, number[]>();
  for (let i = 0; i < count; i++) {
    const r = find(i);
    const list = pieces.get(r);
    if (list) list.push(i);
    else pieces.set(r, [i]);
  }
  if (pieces.size < 2 || pieces.size > MAX_PIECES) return undefined;
  const made = [...pieces.values()].map((list) => {
    const own = new Float64Array(list.length * 9);
    list.forEach((i, k) => own.set(t.subarray(9 * i, 9 * i + 9), 9 * k));
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    own.forEach((v, k) => {
      min[k % 3] = Math.min(min[k % 3]!, v);
      max[k % 3] = Math.max(max[k % 3]!, v);
    });
    const stl = binaryStl(own);
    return { stl, min, max, volume: signedVolumeOfStl(stl) };
  });
  made.sort((a, b) => Math.abs(b.volume) - Math.abs(a.volume));
  const outward = made[0]!.volume > 0;
  const inside = (a: (typeof made)[number], b: (typeof made)[number]): boolean => a.min.every((v, k) => v >= b.min[k]! && a.max[k]! <= b.max[k]!);
  return made.map((m) => ({
    stl: m.stl,
    within: m.volume > 0 === outward ? [] : made.flatMap((o, k) => (o.volume > 0 === outward && inside(m, o) ? [k] : [])),
  }));
}
