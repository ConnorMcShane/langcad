// A sparse uniform grid over a mesh's triangles, for two questions: the first surface a ray meets, and whether a point is
// inside the closed surface. Plain TypeScript. Rays are walked cell by cell (Amanatides and Woo), so a query reads only
// the triangles near the ray.
import { meshBounds, triangleCount, vertexAt, type PrintMesh, type Vec3 } from './print-mesh';

/** Hits closer than this (mm) are the surface the ray starts on, not another one. */
export const MIN_HIT_T = 1e-3;

export class TriangleGrid {
  readonly #m: PrintMesh;
  readonly #min: Vec3;
  readonly #cell: number;
  readonly #dims: readonly [number, number, number];
  readonly #cells = new Map<number, number[]>();

  constructor(m: PrintMesh) {
    this.#m = m;
    const { min, max } = meshBounds(m);
    this.#min = min;
    const diag = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) || 1;
    // About a hundred cells across the diagonal, and never finer than the typical triangle: most cells hold one or two triangles.
    const triangles = triangleCount(m);
    let area = 0;
    for (let t = 0; t < triangles; t++) area += triangleAreaOf(m, t);
    const meanEdge = triangles > 0 ? Math.sqrt((2 * area) / triangles) : 1;
    this.#cell = Math.max(diag / 100, meanEdge);
    this.#dims = [
      Math.max(1, Math.ceil((max[0] - min[0]) / this.#cell) + 1),
      Math.max(1, Math.ceil((max[1] - min[1]) / this.#cell) + 1),
      Math.max(1, Math.ceil((max[2] - min[2]) / this.#cell) + 1),
    ];
    for (let t = 0; t < triangles; t++) {
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      for (let k = 0; k < 3; k++) {
        const p = vertexAt(m, m.indices[3 * t + k]!);
        for (let a = 0; a < 3; a++) {
          if (p[a]! < lo[a]!) lo[a] = p[a]!;
          if (p[a]! > hi[a]!) hi[a] = p[a]!;
        }
      }
      const i0 = this.#index(lo[0]!, 0), i1 = this.#index(hi[0]!, 0);
      const j0 = this.#index(lo[1]!, 1), j1 = this.#index(hi[1]!, 1);
      const k0 = this.#index(lo[2]!, 2), k1 = this.#index(hi[2]!, 2);
      for (let k = k0; k <= k1; k++) {
        for (let j = j0; j <= j1; j++) {
          for (let i = i0; i <= i1; i++) {
            const key = this.#key(i, j, k);
            let list = this.#cells.get(key);
            if (!list) {
              list = [];
              this.#cells.set(key, list);
            }
            list.push(t);
          }
        }
      }
    }
  }

  #index(v: number, axis: 0 | 1 | 2): number {
    const i = Math.floor((v - this.#min[axis]) / this.#cell);
    return Math.min(this.#dims[axis] - 1, Math.max(0, i));
  }

  #key(i: number, j: number, k: number): number {
    return (k * this.#dims[1] + j) * this.#dims[0] + i;
  }

  /**
   * The distance along the unit direction `d` from `o` to the first triangle hit at more than `minT`, or Infinity when the
   * ray leaves the part without a hit. Both faces of a triangle count.
   */
  firstHit(o: Vec3, d: Vec3, minT = MIN_HIT_T): number {
    // Where the ray enters the grid box (slab test). A ray that misses the box misses the part.
    let t0 = 0;
    let t1 = Infinity;
    const gridMax: Vec3 = [
      this.#min[0] + this.#dims[0] * this.#cell,
      this.#min[1] + this.#dims[1] * this.#cell,
      this.#min[2] + this.#dims[2] * this.#cell,
    ];
    for (let a = 0; a < 3; a++) {
      const da = d[a]!;
      if (Math.abs(da) < 1e-15) {
        if (o[a]! < this.#min[a]! || o[a]! > gridMax[a]!) return Infinity;
        continue;
      }
      let ta = (this.#min[a]! - o[a]!) / da;
      let tb = (gridMax[a]! - o[a]!) / da;
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta);
      t1 = Math.min(t1, tb);
      if (t0 > t1) return Infinity;
    }
    const start: Vec3 = [o[0] + d[0] * t0, o[1] + d[1] * t0, o[2] + d[2] * t0];
    const cell: [number, number, number] = [this.#index(start[0]!, 0), this.#index(start[1]!, 1), this.#index(start[2]!, 2)];
    const step: [number, number, number] = [0, 0, 0];
    const tMax: [number, number, number] = [Infinity, Infinity, Infinity];
    const tDelta: [number, number, number] = [Infinity, Infinity, Infinity];
    for (let a = 0; a < 3; a++) {
      const da = d[a]!;
      if (Math.abs(da) < 1e-15) continue;
      step[a] = da > 0 ? 1 : -1;
      const boundary = this.#min[a]! + (cell[a]! + (da > 0 ? 1 : 0)) * this.#cell;
      tMax[a] = t0 + (boundary - start[a]!) / da;
      tDelta[a] = this.#cell / Math.abs(da);
    }
    let best = Infinity;
    for (;;) {
      const list = this.#cells.get(this.#key(cell[0], cell[1], cell[2]));
      if (list) {
        for (const t of list) {
          const h = this.#rayTriangle(o, d, t);
          if (h > minT && h < best) best = h;
        }
      }
      // The nearest exit from this cell. Once a hit is nearer than it, no later cell can hold a nearer one.
      const axis = tMax[0] <= tMax[1] && tMax[0] <= tMax[2] ? 0 : tMax[1] <= tMax[2] ? 1 : 2;
      const exit = tMax[axis]!;
      if (best <= exit || exit > t1) break;
      cell[axis] += step[axis]!;
      if (cell[axis] < 0 || cell[axis] >= this.#dims[axis]) break;
      tMax[axis] += tDelta[axis]!;
    }
    return best;
  }

  /** True when the point is inside the closed surface, by counting crossings of a ray along an arbitrary direction. */
  contains(p: Vec3): boolean {
    const d: Vec3 = unitVector([0.4311, 0.7193, 0.5523]);
    let crossings = 0;
    let from = 0;
    // Count every crossing beyond the point; a grazing hit at an edge would be ambiguous, so the count is taken as a parity.
    for (;;) {
      const h = this.firstHit([p[0] + d[0] * from, p[1] + d[1] * from, p[2] + d[2] * from], d, MIN_HIT_T);
      if (!Number.isFinite(h)) break;
      crossings++;
      from += h + MIN_HIT_T;
      if (crossings > 100000) break;
    }
    return crossings % 2 === 1;
  }

  /** Möller-Trumbore: the distance along d to triangle t, or Infinity. */
  #rayTriangle(o: Vec3, d: Vec3, t: number): number {
    const m = this.#m;
    const a = vertexAt(m, m.indices[3 * t]!);
    const b = vertexAt(m, m.indices[3 * t + 1]!);
    const c = vertexAt(m, m.indices[3 * t + 2]!);
    const e1: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const e2: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const p: Vec3 = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
    const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
    if (Math.abs(det) < 1e-14) return Infinity;
    const inv = 1 / det;
    const s: Vec3 = [o[0] - a[0], o[1] - a[1], o[2] - a[2]];
    const u = (s[0] * p[0] + s[1] * p[1] + s[2] * p[2]) * inv;
    if (u < -1e-9 || u > 1 + 1e-9) return Infinity;
    const q: Vec3 = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
    const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) * inv;
    if (v < -1e-9 || u + v > 1 + 1e-9) return Infinity;
    const h = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) * inv;
    return h;
  }
}

function triangleAreaOf(m: PrintMesh, t: number): number {
  const a = vertexAt(m, m.indices[3 * t]!);
  const b = vertexAt(m, m.indices[3 * t + 1]!);
  const c = vertexAt(m, m.indices[3 * t + 2]!);
  const u: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
}

function unitVector(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
}
