// Measures a built shape without knowing how it was made: where there is material, and where there is none. It works on the closed mesh
// of the bodies by counting surface crossings along a line, so it gives the same answer every time.

import type { TessellatedBody } from '@cad/document';

export type V3 = readonly [number, number, number];

/** Moves sample lines off the round numbers that edges like to lie on. */
const NUDGE = [0.000_137, 0.000_271] as const;

const ofMeshes = new WeakMap<TessellatedBody, Solid | null>();

export class Solid {
  readonly min: V3;
  readonly max: V3;
  private readonly n = 48;
  private binned: number[][] | undefined;
  private readonly views = new Map<string, Solid>();

  /** `tri` holds nine numbers for each triangle. */
  constructor(private readonly tri: Float64Array) {
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < tri.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const x = tri[i + k]!;
        if (x < min[k]!) min[k] = x;
        if (x > max[k]!) max[k] = x;
      }
    }
    this.min = min;
    this.max = max;
  }

  /** The triangles over each field of a raster, worked out when the first line is asked for: many shapes are only compared by their box. */
  private get bins(): number[][] {
    if (this.binned) return this.binned;
    const [bins, { tri, n }] = [Array.from({ length: this.n * this.n }, (): number[] => []), this];
    for (let t = 0; t < tri.length; t += 9) {
      const [ax, ay, bx, by, cx, cy] = [tri[t]!, tri[t + 1]!, tri[t + 3]!, tri[t + 4]!, tri[t + 6]!, tri[t + 7]!];
      const [i1, j0, j1] = [this.bin(Math.max(ax, bx, cx), 0), this.bin(Math.min(ay, by, cy), 1), this.bin(Math.max(ay, by, cy), 1)];
      for (let i = this.bin(Math.min(ax, bx, cx), 0); i <= i1; i++) for (let j = j0; j <= j1; j++) bins[i * n + j]!.push(t);
    }
    return (this.binned = bins);
  }

  /** The shape of one mesh. The same mesh gives the same shape, with all that is known of it. */
  static ofMesh(mesh: TessellatedBody): Solid | null {
    if (!ofMeshes.has(mesh)) ofMeshes.set(mesh, Solid.of([mesh]));
    return ofMeshes.get(mesh)!;
  }

  static of(meshes: Iterable<TessellatedBody>): Solid | null {
    const out: number[] = [];
    for (const m of meshes) for (const f of m.faces) for (const i of f.indices) out.push(f.positions[i * 3]!, f.positions[i * 3 + 1]!, f.positions[i * 3 + 2]!);
    return out.length === 0 ? null : new Solid(Float64Array.from(out));
  }

  /** The same shape after a move: each corner of it goes to where `to` puts it. */
  moved(to: (p: V3) => V3): Solid {
    const out = new Float64Array(this.tri.length);
    for (let i = 0; i < out.length; i += 3) out.set(to([this.tri[i]!, this.tri[i + 1]!, this.tri[i + 2]!]), i);
    return new Solid(out);
  }

  /** This shape turned to be looked at along a line, made once for each `key`. */
  seen(key: string, to: (p: V3) => V3): Solid {
    let r = this.views.get(key);
    if (!r) this.views.set(key, (r = this.moved(to)));
    return r;
  }

  /** The same surface in triangles with no side longer than this, so that it can be bent. */
  split(long: number): Solid {
    const out: number[] = [];
    const todo: number[][] = [];
    for (let t = 0; t < this.tri.length; t += 9) todo.push([...this.tri.subarray(t, t + 9)]);
    for (let t = todo.pop(); t; t = todo.pop()) {
      const v = [t.slice(0, 3), t.slice(3, 6), t.slice(6, 9)];
      const sides = [0, 1, 2].map((k) => Math.hypot(...v[k]!.map((x, c) => x - v[(k + 1) % 3]![c]!)));
      const k = sides.indexOf(Math.max(...sides));
      if (sides[k]! <= long) {
        out.push(...t);
        continue;
      }
      const [a, b, c] = [v[k]!, v[(k + 1) % 3]!, v[(k + 2) % 3]!];
      const half = a.map((x, i) => (x + b[i]!) / 2);
      todo.push([...a, ...half, ...c], [...half, ...b, ...c]);
    }
    return new Solid(Float64Array.from(out));
  }

  /** Without the triangles that are taller than this: those that a turn about an axis cut in two. */
  narrow(tall: number): Solid {
    const { tri } = this;
    const out: number[] = [];
    for (let t = 0; t < tri.length; t += 9) {
      const z = [tri[t + 2]!, tri[t + 5]!, tri[t + 8]!];
      if (Math.max(...z) - Math.min(...z) < tall) for (let i = t; i < t + 9; i++) out.push(tri[i]!);
    }
    return new Solid(Float64Array.from(out));
  }

  /** The same shape after a move given as a matrix, row by row. */
  posed(m: readonly number[]): Solid {
    const { tri } = this;
    const out = new Float64Array(tri.length);
    for (let i = 0; i < out.length; i += 3) {
      const [x, y, z] = [tri[i]!, tri[i + 1]!, tri[i + 2]!];
      for (let k = 0; k < 3; k++) out[i + k] = m[k * 4]! * x + m[k * 4 + 1]! * y + m[k * 4 + 2]! * z + m[k * 4 + 3]!;
    }
    return new Solid(out);
  }

  /** What of the surface lies over or under a field. Upright lines inside the field cross it at the same heights as the whole shape. */
  over(min: readonly number[], max: readonly number[], margin: number): Solid {
    const { tri } = this;
    const [x0, y0, x1, y1] = [min[0]! - margin, min[1]! - margin, max[0]! + margin, max[1]! + margin];
    const out: number[] = [];
    for (let t = 0; t < tri.length; t += 9) {
      const [ax, ay, bx, by, cx, cy] = [tri[t]!, tri[t + 1]!, tri[t + 3]!, tri[t + 4]!, tri[t + 6]!, tri[t + 7]!];
      if (Math.max(ax, bx, cx) < x0 || Math.min(ax, bx, cx) > x1 || Math.max(ay, by, cy) < y0 || Math.min(ay, by, cy) > y1) continue;
      for (let i = t; i < t + 9; i++) out.push(tri[i]!);
    }
    return new Solid(Float64Array.from(out));
  }

  /** The directions square to its largest flat faces, largest first: one of the two for each. Flats that are a small share of the surface do not count. */
  flats(share = 0.05, most = 4): V3[] {
    const { tri } = this;
    const found = new Map<string, { n: V3; area: number }>();
    let whole = 0;
    for (let t = 0; t < tri.length; t += 9) {
      const [a, b] = [3, 6].map((o) => [0, 1, 2].map((k) => tri[t + o + k]! - tri[t + k]!)) as [number[], number[]];
      const c = [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
      const area = Math.hypot(...c);
      if (area < 1e-9) continue;
      whole += area;
      const first = c.find((x) => Math.abs(x) > 1e-4 * area)!;
      const n = c.map((x) => (x * Math.sign(first)) / area) as unknown as V3;
      const key = n.map((x) => Math.round(x * 500) + 0).join();
      const at = found.get(key);
      if (at) at.area += area;
      else found.set(key, { n, area });
    }
    return [...found.values()].filter((f) => f.area >= share * whole).sort((a, b) => b.area - a.area).slice(0, most).map((f) => f.n);
  }

  get size(): V3 {
    return [0, 1, 2].map((k) => this.max[k]! - this.min[k]!) as unknown as V3;
  }

  private bin(v: number, k: 0 | 1): number {
    const w = this.max[k] - this.min[k];
    return Math.max(0, Math.min(this.n - 1, Math.floor(((v - this.min[k]) / (w || 1)) * this.n)));
  }

  /** The heights at which an upright line crosses the surface, lowest first. */
  crossings(px: number, py: number): number[] {
    const x = px + NUDGE[0];
    const y = py + NUDGE[1];
    if (x < this.min[0] || x > this.max[0] || y < this.min[1] || y > this.max[1]) return [];
    const out: number[] = [];
    const v = this.tri;
    for (const t of this.bins[this.bin(x, 0) * this.n + this.bin(y, 1)]!) {
      const ax = v[t]!, ay = v[t + 1]!, bx = v[t + 3]!, by = v[t + 4]!, cx = v[t + 6]!, cy = v[t + 7]!;
      const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (area === 0) continue;
      const u = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / area;
      const w = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / area;
      if (u < 0 || w < 0 || u + w > 1) continue;
      out.push(v[t + 2]! + u * (v[t + 5]! - v[t + 2]!) + w * (v[t + 8]! - v[t + 2]!));
    }
    // Most lines cross once or twice.
    if (out.length === 2) return out[0]! > out[1]! ? [out[1]!, out[0]!] : out;
    return out.length < 2 ? out : out.sort((a, b) => a - b);
  }

  has(p: V3): boolean {
    // Asked very often, and mostly for places outside.
    if (p[2] < this.min[2] || p[2] > this.max[2]) return false;
    let above = 0;
    for (const z of this.crossings(p[0], p[1])) if (z > p[2]) above++;
    return above % 2 === 1;
  }

  /** Material on a grid that starts at the lowest corner of the shape and is `box` large. */
  grid(box: V3, n: number): Uint8Array {
    const out = new Uint8Array(n * n * n);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const z = this.crossings(this.min[0] + ((i + 0.5) / n) * box[0], this.min[1] + ((j + 0.5) / n) * box[1]);
        let c = 0;
        for (let k = 0; k < n; k++) {
          const at = this.min[2] + ((k + 0.5) / n) * box[2];
          while (c < z.length && z[c]! <= at) c++;
          if (c % 2 === 1) out[(i * n + j) * n + k] = 1;
        }
      }
    }
    return out;
  }

  /** The same shape turned by whole quarter turns. */
  turned(m: readonly V3[]): Solid {
    const out = new Float64Array(this.tri.length);
    for (let i = 0; i < out.length; i += 3) for (let k = 0; k < 3; k++) out[i + k] = m[k]![0] * this.tri[i]! + m[k]![1] * this.tri[i + 1]! + m[k]![2] * this.tri[i + 2]!;
    return new Solid(out);
  }
}
