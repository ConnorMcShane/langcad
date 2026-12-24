// Measures a built shape without knowing how it was made: where there is material, and where there is none. It works on the closed mesh
// of the bodies by counting surface crossings along a line, so it gives the same answer every time.

import type { TessellatedBody } from '@cad/document';

export type V3 = readonly [number, number, number];

/** Moves sample lines off the round numbers that edges like to lie on. */
const NUDGE = [0.000_137, 0.000_271] as const;

export class Solid {
  readonly min: V3;
  readonly max: V3;
  private readonly bins: number[][];
  private readonly n = 48;

  /** `tri` holds nine numbers for each triangle. */
  constructor(private readonly tri: Float64Array) {
    const min: [number, number, number] = [Infinity, Infinity, Infinity];
    const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < tri.length; i++) {
      const k = i % 3;
      min[k] = Math.min(min[k]!, tri[i]!);
      max[k] = Math.max(max[k]!, tri[i]!);
    }
    this.min = min;
    this.max = max;
    this.bins = Array.from({ length: this.n * this.n }, () => []);
    for (let t = 0; t < tri.length; t += 9) {
      const x = [tri[t]!, tri[t + 3]!, tri[t + 6]!];
      const y = [tri[t + 1]!, tri[t + 4]!, tri[t + 7]!];
      for (let i = this.bin(Math.min(...x), 0); i <= this.bin(Math.max(...x), 0); i++) for (let j = this.bin(Math.min(...y), 1); j <= this.bin(Math.max(...y), 1); j++) this.bins[i * this.n + j]!.push(t);
    }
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
    return out.sort((a, b) => a - b);
  }

  has(p: V3): boolean {
    return this.crossings(p[0], p[1]).filter((z) => z > p[2]).length % 2 === 1;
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
