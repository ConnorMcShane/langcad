// Minimal custom 2D sketch solver: Levenberg-Marquardt (Marquardt-scaled damping) on the
// stacked residual vector, dense numeric Jacobian (central differences), Cholesky normal
// equations. Rank analysis is done by row-wise modified Gram-Schmidt (a QR-style rank
// revealing pass), which also names the constraints that are linearly dependent (redundant).
// Conflicts are named with a deletion filter over minimal inconsistent subsets.
//
// This is a proof of concept for the assessment, not a production solver: normal equations
// square the condition number, and there is no sparse Jacobian, no DogLeg trust region and no
// Jacobi-SVD. See the report for the gaps.

import { constraintRows, maxAbs, type ConstraintDef, type Layout, type SketchDef } from './model.ts';

export interface DragTerm { index: number; target: number; weight: number; }
export interface SolveOptions {
  active?: Set<string>;   // constraint ids to include (default: all)
  drag?: DragTerm[];      // soft pulls on single variables (drag as weighted least squares)
  maxIter?: number;
}
export interface SolveResult {
  v: number[];
  converged: boolean;      // max |residual| below 1e-9
  iterations: number;
  maxAbsResidual: number;  // hard-constraint residual only
  timeMs: number;
}

export function residualVector(sk: SketchDef, lay: Layout, v: number[], active?: Set<string>, drag?: DragTerm[]) {
  const F: number[] = [];
  const owners: string[] = [];
  for (const c of sk.constraints) {
    if (active && !active.has(c.id)) continue;
    for (const r of constraintRows(c, sk, lay, v)) { F.push(r); owners.push(c.id); }
  }
  if (drag) for (const d of drag) { F.push(d.weight * (v[d.index] - d.target)); owners.push('__drag__'); }
  return { F, owners };
}

function jacobian(sk: SketchDef, lay: Layout, v: number[], active?: Set<string>): number[][] {
  const n = v.length;
  const m = residualVector(sk, lay, v, active).F.length;
  const J: number[][] = Array.from({ length: m }, () => new Array<number>(n).fill(0));
  for (let j = 0; j < n; j++) {
    const h = 1e-6 * Math.max(1, Math.abs(v[j]));
    const vp = v.slice(); vp[j] += h;
    const vm = v.slice(); vm[j] -= h;
    const Fp = residualVector(sk, lay, vp, active).F;
    const Fm = residualVector(sk, lay, vm, active).F;
    for (let i = 0; i < m; i++) J[i][j] = (Fp[i] - Fm[i]) / (2 * h);
  }
  return J;
}

// Cholesky solve of M x = b for symmetric positive definite M. Returns null if not SPD.
function choleskySolve(M: number[][], b: number[]): number[] | null {
  const n = b.length;
  const L: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let j = 0; j < n; j++) {
    let s = M[j][j];
    for (let k = 0; k < j; k++) s -= L[j][k] * L[j][k];
    if (!(s > 0)) return null;
    L[j][j] = Math.sqrt(s);
    for (let i = j + 1; i < n; i++) {
      let t = M[i][j];
      for (let k = 0; k < j; k++) t -= L[i][k] * L[j][k];
      L[i][j] = t / L[j][j];
    }
  }
  const y = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= L[i][k] * y[k];
    y[i] = s / L[i][i];
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < n; k++) s -= L[k][i] * x[k];
    x[i] = s / L[i][i];
  }
  return x;
}

export function solveLM(sk: SketchDef, lay: Layout, v0: number[], opts: SolveOptions = {}): SolveResult {
  const t0 = performance.now();
  const maxIter = opts.maxIter ?? 200;
  const active = opts.active;
  const drag = opts.drag;
  let v = v0.slice();
  let { F } = residualVector(sk, lay, v, active, drag);
  let cost = F.reduce((s, x) => s + x * x, 0);
  let lambda = 1e-3;
  let it = 0;
  while (it < maxIter) {
    if (maxAbs(F) < 1e-12) break;
    const J = jacobian(sk, lay, v, active);
    const n = v.length;
    // Normal equations A = J^T J, g = J^T F (hard rows only; drag rows are in F but not J)
    // Drag rows are handled by recomputing J including them via a direct term below.
    const Jd = drag ? drag : [];
    const A: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    const g = new Array<number>(n).fill(0);
    for (let i = 0; i < J.length; i++) {
      const row = J[i];
      const f = F[i];
      for (let a = 0; a < n; a++) {
        if (row[a] === 0) continue;
        g[a] += row[a] * f;
        for (let b = 0; b <= a; b++) A[a][b] += row[a] * row[b];
      }
    }
    // Drag rows: derivative of w*(v[idx]-target) wrt v[idx] is w (single-variable, diagonal).
    for (let k = 0; k < Jd.length; k++) {
      const d = Jd[k];
      const f = F[J.length + k];
      g[d.index] += d.weight * f;
      A[d.index][d.index] += d.weight * d.weight;
    }
    for (let a = 0; a < n; a++) for (let b = 0; b < a; b++) A[b][a] = A[a][b];

    let accepted = false;
    for (let tries = 0; tries < 30 && !accepted; tries++) {
      // Additive damping lambda*(1 + A_ii). Pure Marquardt scaling lambda*A_ii leaves the
      // null-space of under-constrained sketches (A_ii = 0) almost undamped, which made steps blow up.
      const M = A.map((r, i) => r.map((x, j) => (i === j ? x + lambda * (1 + A[i][i]) : x)));
      const dx = choleskySolve(M, g.map((x) => -x));
      if (!dx) { lambda *= 10; continue; }
      const vn = v.map((x, i) => x + dx[i]);
      const Fn = residualVector(sk, lay, vn, active, drag).F;
      const cn = Fn.reduce((s, x) => s + x * x, 0);
      if (cn < cost) {
        const decrease = cost - cn;
        v = vn; F = Fn; cost = cn;
        lambda = Math.max(lambda / 3, 1e-12);
        accepted = true;
        if (decrease <= 1e-16 * (1 + cost)) { it++; return finish(sk, lay, v, active, it, t0); }
      } else {
        lambda *= 4;
      }
    }
    it++;
    if (!accepted) break;
  }
  return finish(sk, lay, v, active, it, t0);
}

function finish(sk: SketchDef, lay: Layout, v: number[], active: Set<string> | undefined, iterations: number, t0: number): SolveResult {
  const hardMax = maxAbs(residualVector(sk, lay, v, active).F);
  return {
    v,
    converged: hardMax < 1e-9,
    iterations,
    maxAbsResidual: hardMax,
    timeMs: performance.now() - t0,
  };
}

export interface RankReport {
  rank: number;
  dof: number;              // n_variables - rank(J) at the given point
  redundant: string[];      // constraints whose rows are ALL linearly dependent on earlier constraints
  partiallyRedundant: string[];
}

// Row-wise modified Gram-Schmidt (two passes) over constraint rows, in declaration order.
export function rankAnalysis(sk: SketchDef, lay: Layout, v: number[], active?: Set<string>): RankReport {
  const J = jacobian(sk, lay, v, active);
  const owners = residualVector(sk, lay, v, active).owners;
  const basis: number[][] = [];
  const total = new Map<string, number>();
  const dep = new Map<string, number>();
  for (let i = 0; i < J.length; i++) {
    const o = owners[i];
    total.set(o, (total.get(o) ?? 0) + 1);
    const row = J[i];
    const nrm = Math.hypot(...row);
    if (nrm < 1e-12) { dep.set(o, (dep.get(o) ?? 0) + 1); continue; }
    const q = row.map((x) => x / nrm);
    for (let pass = 0; pass < 2; pass++) {
      for (const b of basis) {
        let d = 0;
        for (let k = 0; k < q.length; k++) d += q[k] * b[k];
        for (let k = 0; k < q.length; k++) q[k] -= d * b[k];
      }
    }
    const r = Math.hypot(...q);
    if (r > 1e-8) {
      basis.push(q.map((x) => x / r));
    } else {
      dep.set(o, (dep.get(o) ?? 0) + 1);
    }
  }
  const redundant: string[] = [];
  const partiallyRedundant: string[] = [];
  for (const [o, t] of total) {
    const d = dep.get(o) ?? 0;
    if (d === t) redundant.push(o);
    else if (d > 0) partiallyRedundant.push(o);
  }
  return { rank: basis.length, dof: lay.n - basis.length, redundant, partiallyRedundant };
}

// Deletion filter: returns the ids of a minimal inconsistent subset, or null if consistent.
export function conflictSet(sk: SketchDef, lay: Layout, v0: number[], tol = 1e-7): { consistent: boolean; minimal: string[] } {
  const all = new Set(sk.constraints.map((c: ConstraintDef) => c.id));
  const full = solveLM(sk, lay, v0, { active: all });
  if (full.maxAbsResidual < tol) return { consistent: true, minimal: [] };
  let S = new Set(all);
  for (const c of sk.constraints) {
    const trial = new Set(S);
    trial.delete(c.id);
    const r = solveLM(sk, lay, v0, { active: trial });
    if (r.maxAbsResidual >= tol) S = trial; // still inconsistent without c, so c is not needed
  }
  return { consistent: false, minimal: [...S] };
}
