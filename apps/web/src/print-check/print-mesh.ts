// The mesh the print checks read, and the geometry queries they need: triangle normals and areas, welded vertices, edge
// counts (is the surface closed?), connected lumps, and a grid that answers "what does a ray hit first?". Plain TypeScript,
// no kernel and no React. The mesh is the kernel's tessellation of one body, so every triangle names the face it came from.

export type Vec3 = readonly [number, number, number];

/** A body's tessellation as the kernel returns it. Positions and normals are per vertex; indices are three per triangle. */
export interface PrintMesh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint32Array;
  /** The face position of each triangle, in the body's face order. */
  readonly triangleFace: Uint32Array;
}

export function triangleCount(m: PrintMesh): number {
  return m.indices.length / 3;
}

export function vertexAt(m: PrintMesh, v: number): Vec3 {
  return [m.positions[3 * v]!, m.positions[3 * v + 1]!, m.positions[3 * v + 2]!];
}

export function normalAt(m: PrintMesh, v: number): Vec3 {
  return [m.normals[3 * v]!, m.normals[3 * v + 1]!, m.normals[3 * v + 2]!];
}

/** The unit geometric normal and the area of a triangle. The normal is zero for a degenerate triangle. */
export function triangleNormalArea(m: PrintMesh, t: number): { normal: Vec3; area: number } {
  const a = vertexAt(m, m.indices[3 * t]!);
  const b = vertexAt(m, m.indices[3 * t + 1]!);
  const c = vertexAt(m, m.indices[3 * t + 2]!);
  const u = sub(b, a);
  const v = sub(c, a);
  const cr = cross(u, v);
  const len = Math.hypot(cr[0], cr[1], cr[2]);
  if (len === 0) return { normal: [0, 0, 0], area: 0 };
  return { normal: [cr[0] / len, cr[1] / len, cr[2] / len], area: len / 2 };
}

export function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

export function scale(a: Vec3, k: number): Vec3 {
  return [a[0] * k, a[1] * k, a[2] * k];
}

export function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function length(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

export function unit(a: Vec3): Vec3 {
  const l = length(a);
  return l === 0 ? [0, 0, 0] : scale(a, 1 / l);
}

/** The box around the mesh. An empty mesh has no box: it is the origin, so the size is zero and nothing is inf. */
export function meshBounds(m: PrintMesh): { min: Vec3; max: Vec3 } {
  if (m.positions.length < 3) return { min: [0, 0, 0], max: [0, 0, 0] };
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = m.positions[i + k]!;
      if (v < min[k]!) min[k] = v;
      if (v > max[k]!) max[k] = v;
    }
  }
  return { min, max };
}

/** Vertices that sit at the same place share one id. Positions are compared to 0.1 micron. */
export interface Welded {
  /** Welded id of each vertex. */
  readonly ids: Uint32Array;
  readonly count: number;
}

export function weld(m: PrintMesh): Welded {
  const vertices = m.positions.length / 3;
  const ids = new Uint32Array(vertices);
  const seen = new Map<string, number>();
  for (let v = 0; v < vertices; v++) {
    const key = `${Math.round(m.positions[3 * v]! * 1e4)},${Math.round(m.positions[3 * v + 1]! * 1e4)},${Math.round(m.positions[3 * v + 2]! * 1e4)}`;
    let id = seen.get(key);
    if (id === undefined) {
      id = seen.size;
      seen.set(key, id);
    }
    ids[v] = id;
  }
  return { ids, count: seen.size };
}

/** How many edges are open (used by one triangle only) and how many are shared by more than two. A closed surface has neither. */
export function edgeStatus(m: PrintMesh, w: Welded): { boundary: number; nonManifold: number } {
  const counts = new Map<number, number>();
  const n = w.count;
  for (let t = 0; t < triangleCount(m); t++) {
    for (let k = 0; k < 3; k++) {
      const a = w.ids[m.indices[3 * t + k]!]!;
      const b = w.ids[m.indices[3 * t + ((k + 1) % 3)]!]!;
      if (a === b) continue;
      const key = Math.min(a, b) * n + Math.max(a, b);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  let boundary = 0;
  let nonManifold = 0;
  for (const c of counts.values()) {
    if (c === 1) boundary++;
    else if (c > 2) nonManifold++;
  }
  return { boundary, nonManifold };
}

/** The number of separate lumps: triangles joined through shared vertices. */
export function lumpCount(m: PrintMesh, w: Welded): number {
  const parent = new Uint32Array(w.count);
  for (let i = 0; i < w.count; i++) parent[i] = i;
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]!]!;
      x = parent[x]!;
    }
    return x;
  };
  for (let t = 0; t < triangleCount(m); t++) {
    const a = find(w.ids[m.indices[3 * t]!]!);
    const b = find(w.ids[m.indices[3 * t + 1]!]!);
    const c = find(w.ids[m.indices[3 * t + 2]!]!);
    parent[b] = a;
    parent[c] = a;
  }
  const roots = new Set<number>();
  for (let t = 0; t < triangleCount(m); t++) roots.add(find(w.ids[m.indices[3 * t]!]!));
  return roots.size;
}

/** A small deterministic random generator, so the same part gives the same samples every run. */
export function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
