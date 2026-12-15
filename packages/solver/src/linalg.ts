// Dense linear algebra for the constraint Jacobian. Sizes here are a few hundred to about a thousand, so
// dense Householder QR with column pivoting is accurate and fast enough, and it gives both the rank and a
// null-space basis. Columns and rows are equilibrated first so the rank tolerance means the same thing for
// millimetre coordinates and radian angles.

export const RANK_TOL = 1e-9;

export interface PivotedQR {
  readonly rank: number;
  /** perm[j] is the original column at pivoted position j. */
  readonly perm: Int32Array;
  /** Upper-triangular factor (m x n, row-major). Only the leading rank x n block is meaningful. */
  readonly R: Float64Array;
  readonly m: number;
  readonly n: number;
}

/** Householder QR with column pivoting, applied to a copy of A (row-major, m x n). */
export function pivotedQR(A: Float64Array, m: number, n: number): PivotedQR {
  const R = Float64Array.from(A);
  const perm = new Int32Array(n);
  for (let j = 0; j < n; j++) perm[j] = j;
  const steps = Math.min(m, n);
  let r00 = 0;
  let rank = 0;
  for (let k = 0; k < steps; k++) {
    // Pivot: the remaining column with the largest norm below row k.
    let best = -1, bestNorm = 0;
    for (let j = k; j < n; j++) {
      let s = 0;
      for (let i = k; i < m; i++) {
        const v = R[i * n + j]!;
        s += v * v;
      }
      if (s > bestNorm) {
        bestNorm = s;
        best = j;
      }
    }
    if (best < 0 || bestNorm === 0) break;
    if (best !== k) {
      for (let i = 0; i < m; i++) {
        const a = R[i * n + k]!;
        R[i * n + k] = R[i * n + best]!;
        R[i * n + best] = a;
      }
      const t = perm[k]!;
      perm[k] = perm[best]!;
      perm[best] = t;
    }
    const norm = Math.sqrt(bestNorm);
    const alpha = R[k * n + k]! > 0 ? -norm : norm;
    // Householder vector v = x - alpha e1, stored in column k below and including the diagonal.
    const v = new Float64Array(m - k);
    for (let i = k; i < m; i++) v[i - k] = R[i * n + k]!;
    v[0] = v[0]! - alpha;
    let vn = 0;
    for (let i = 0; i < v.length; i++) vn += v[i]! * v[i]!;
    if (vn > 0) {
      for (let j = k; j < n; j++) {
        let dot = 0;
        for (let i = k; i < m; i++) dot += v[i - k]! * R[i * n + j]!;
        const f = (2 * dot) / vn;
        for (let i = k; i < m; i++) R[i * n + j] = R[i * n + j]! - f * v[i - k]!;
      }
    }
    for (let i = k + 1; i < m; i++) R[i * n + k] = 0;
    const diag = Math.abs(R[k * n + k]!);
    if (k === 0) r00 = diag;
    if (r00 === 0 || diag <= RANK_TOL * r00) break;
    rank = k + 1;
  }
  return { rank, perm, R, m, n };
}

/**
 * Null-space basis of the matrix whose pivoted QR is `qr`, as k = n - rank vectors of length n in the
 * original column order. Each vector is returned as a dense array.
 */
export function nullBasis(qr: PivotedQR): Float64Array[] {
  const { rank: r, perm, R, n } = qr;
  const out: Float64Array[] = [];
  for (let j = r; j < n; j++) {
    // Pivoted-order null vector with a 1 at position j and back-substituted entries above it.
    const z = new Float64Array(n);
    z[j] = 1;
    for (let i = r - 1; i >= 0; i--) {
      let s = R[i * n + j]!;
      for (let q = i + 1; q < r; q++) s += R[i * n + q]! * z[q]!;
      z[i] = -s / R[i * n + i]!;
    }
    const orig = new Float64Array(n);
    for (let p = 0; p < n; p++) orig[perm[p]!] = z[p]!;
    out.push(orig);
  }
  return out;
}

/** Incremental orthonormal basis for rank tests of vectors, with two passes of Gram-Schmidt. */
export class OrthoBasis {
  private readonly basis: Float64Array[] = [];
  private readonly dim: number;
  constructor(dim: number) {
    this.dim = dim;
  }
  get size(): number {
    return this.basis.length;
  }
  /** Adds v if it is independent of the basis (relative tolerance). Returns true if it was added. */
  tryAdd(v: Float64Array, tol = RANK_TOL): boolean {
    const w = Float64Array.from(v);
    const norm0 = norm(w);
    if (norm0 === 0) return false;
    for (let pass = 0; pass < 2; pass++) {
      for (const b of this.basis) {
        let d = 0;
        for (let i = 0; i < this.dim; i++) d += b[i]! * w[i]!;
        for (let i = 0; i < this.dim; i++) w[i] = w[i]! - d * b[i]!;
      }
    }
    const rem = norm(w);
    if (rem <= tol * norm0) return false;
    for (let i = 0; i < this.dim; i++) w[i] = w[i]! / rem;
    this.basis.push(w);
    return true;
  }
}

export function norm(v: Float64Array): number {
  let s = 0;
  for (let i = 0; i < v.length; i++) s += v[i]! * v[i]!;
  return Math.sqrt(s);
}
