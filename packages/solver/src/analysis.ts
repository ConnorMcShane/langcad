// Constraint analysis from the Jacobian of the lowered system. Everything here is derived from rank:
//   - DOF = number of variables - rank(J)
//   - redundant: a constraint whose rows all lie in the span of earlier constraints' rows (in sketch order)
//   - partly redundant: some, not all, of its rows do
//   - mobility: an entity can move if the null space of J has a non-zero component on its variables
// Constraints are never counted to get DOF.

import { allRows } from './equations';
import { OrthoBasis, nullBasis, pivotedQR } from './linalg';
import type { EntityMobility } from './types';
import type { Model } from './model';

export interface Analysis {
  readonly rank: number;
  readonly dof: number;
  readonly rowCount: number;
  /** User constraints whose equations are all implied by earlier ones. Implicit arc rules are never listed. */
  readonly redundant: readonly string[];
  readonly partlyRedundant: readonly string[];
  readonly mobility: readonly EntityMobility[];
}

/** Dense Jacobian, row-normalised, with columns scaled to unit norm. Returns the scale used per column. */
export function scaledJacobian(m: Model, x: Float64Array): { J: Float64Array; rows: number; cols: number; cids: string[]; colScale: Float64Array } {
  const rows = allRows(m, x);
  const n = m.nVars;
  const M = rows.length;
  const J = new Float64Array(M * n);
  const cids: string[] = [];
  for (let r = 0; r < M; r++) {
    const { cid, row } = rows[r]!;
    cids.push(cid);
    for (let k = 0; k < row.cols.length; k++) J[r * n + row.cols[k]!] = J[r * n + row.cols[k]!]! + row.vals[k]!;
    let rn = 0;
    for (let j = 0; j < n; j++) rn += J[r * n + j]! ** 2;
    rn = Math.sqrt(rn);
    if (rn > 0) for (let j = 0; j < n; j++) J[r * n + j] = J[r * n + j]! / rn;
  }
  const colScale = new Float64Array(n);
  for (let j = 0; j < n; j++) {
    let s = 0;
    for (let r = 0; r < M; r++) s += J[r * n + j]! ** 2;
    colScale[j] = s > 0 ? Math.sqrt(s) : 1;
  }
  for (let r = 0; r < M; r++) for (let j = 0; j < n; j++) J[r * n + j] = J[r * n + j]! / colScale[j]!;
  return { J, rows: M, cols: n, cids, colScale };
}

export function analyse(m: Model, x: Float64Array): Analysis {
  const n = m.nVars;
  const { J, rows: M, cids, colScale } = scaledJacobian(m, x);
  const qr = pivotedQR(J, M, n);
  const rank = qr.rank;
  const dof = n - rank;

  // Redundancy, in sketch order. Only needed when there are more rows than rank.
  const redundant: string[] = [];
  const partlyRedundant: string[] = [];
  if (rank < M) {
    const basis = new OrthoBasis(n);
    const dependent: boolean[] = new Array<boolean>(M).fill(false);
    for (let r = 0; r < M; r++) {
      const row = J.subarray(r * n, (r + 1) * n);
      dependent[r] = !basis.tryAdd(Float64Array.from(row));
    }
    const perCid = new Map<string, { total: number; dep: number }>();
    for (let r = 0; r < M; r++) {
      const cid = cids[r]!;
      const e = perCid.get(cid) ?? { total: 0, dep: 0 };
      e.total++;
      if (dependent[r]) e.dep++;
      perCid.set(cid, e);
    }
    for (const [cid, e] of perCid) {
      if (cid.startsWith('#') || e.dep === 0) continue;
      if (e.dep === e.total) redundant.push(cid);
      else partlyRedundant.push(cid);
    }
  }

  // Mobility: null space of J, mapped back to unscaled variables.
  const N = nullBasis(qr);
  const k = N.length;
  for (const v of N) for (let j = 0; j < n; j++) v[j] = v[j]! / colScale[j]!;
  const mobility: EntityMobility[] = [];
  for (const [entityId, vars] of m.entityVars) {
    const basis = new OrthoBasis(k);
    for (const v of vars) {
      const rowVec = new Float64Array(k);
      for (let t = 0; t < k; t++) rowVec[t] = N[t]![v]!;
      basis.tryAdd(rowVec);
    }
    mobility.push({ entityId, movable: basis.size > 0, freeDof: basis.size });
  }

  return { rank, dof, rowCount: M, redundant, partlyRedundant, mobility };
}
