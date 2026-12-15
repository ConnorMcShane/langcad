// Constraint analysis from the sparse Jacobian of the lowered system. Everything here is derived from rank:
//   - DOF = number of variables - rank(J)
//   - redundant: a constraint whose rows all lie in the span of earlier constraints' rows (in sketch order)
//   - partly redundant: some, not all, of its rows do
//   - mobility: an entity can move if the null space of J has a non-zero component on its variables
// Constraints are never counted to get DOF.
//
// Method: each residual row is sparse, so the Jacobian is sparse. The rows are split into connected components
// (variables joined when a row touches both). Within a component, rows are reduced one at a time against a fully
// reduced basis (Gauss-Jordan on sparse maps), in sketch order. That one pass gives rank, the order-based
// redundancy, and the null space (one vector per free column). Cost follows the fill of the elimination, not n^3.

import { allRows } from './equations';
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

/** Relative size below which a reduced row entry counts as zero. Rows are scaled to largest entry 1 first. */
const TOL = 1e-9;

export type Sparse = Map<number, number>;

/**
 * Incremental sparse row echelon: a fully reduced basis keyed by pivot column. Each added row is reduced against
 * the basis; a row that reduces to zero is dependent on the rows already added.
 */
export class Echelon {
  private readonly basis = new Map<number, Sparse>();
  /** Column -> pivots whose basis row holds that column. */
  private readonly occurs = new Map<number, Set<number>>();

  get rank(): number {
    return this.basis.size;
  }

  /** Adds a row (scaled so its largest entry is 1). Returns true when it adds rank. */
  add(input: Sparse): boolean {
    const row: Sparse = new Map(input);
    // The basis holds no other pivot columns, so one pass over the pivots present in the input is enough.
    const pivotsHere = [...row.keys()].filter((c) => this.basis.has(c));
    for (const p of pivotsHere) {
      const coef = row.get(p);
      if (coef === undefined || coef === 0) continue;
      for (const [c, v] of this.basis.get(p)!) {
        const nv = (row.get(c) ?? 0) - coef * v;
        if (Math.abs(nv) < TOL * 1e-3) row.delete(c);
        else row.set(c, nv);
      }
      row.delete(p);
    }
    let pivot = -1;
    let best = 0;
    for (const [c, v] of row) {
      if (Math.abs(v) > best) {
        best = Math.abs(v);
        pivot = c;
      }
    }
    if (pivot < 0 || best <= TOL) return false;
    const pv = row.get(pivot)!;
    for (const [c, v] of row) row.set(c, v / pv);
    row.set(pivot, 1);
    // The new pivot column leaves every existing basis row that held it.
    const holders = this.occurs.get(pivot);
    if (holders) {
      for (const q of [...holders]) {
        const br = this.basis.get(q)!;
        const coef = br.get(pivot)!;
        br.delete(pivot);
        for (const [c, v] of row) {
          if (c === pivot) continue;
          const had = br.has(c);
          const nv = (br.get(c) ?? 0) - coef * v;
          if (Math.abs(nv) < TOL * 1e-3) {
            if (had) {
              br.delete(c);
              this.occurs.get(c)?.delete(q);
            }
          } else {
            br.set(c, nv);
            if (!had) this.holdersOf(c).add(q);
          }
        }
      }
      this.occurs.delete(pivot);
    }
    this.basis.set(pivot, row);
    for (const c of row.keys()) if (c !== pivot) this.holdersOf(c).add(pivot);
    return true;
  }

  /** Null vector for a column that is not a pivot: its own unit entry plus the pivot coordinates it drives. */
  nullVector(f: number): Sparse | null {
    if (this.basis.has(f)) return null;
    const vec: Sparse = new Map([[f, 1]]);
    for (const q of this.occurs.get(f) ?? []) vec.set(q, -this.basis.get(q)!.get(f)!);
    return vec;
  }

  private holdersOf(c: number): Set<number> {
    let set = this.occurs.get(c);
    if (!set) this.occurs.set(c, (set = new Set<number>()));
    return set;
  }
}

/** Sparse rows of every equation at x, scaled to unit largest entry, with the constraint id of each. */
function sparseRows(m: Model, x: Float64Array): { cid: string; s: Sparse }[] {
  return allRows(m, x).map(({ cid, row }) => {
    const s: Sparse = new Map();
    for (let k = 0; k < row.cols.length; k++) s.set(row.cols[k]!, (s.get(row.cols[k]!) ?? 0) + row.vals[k]!);
    let big = 0;
    for (const v of s.values()) big = Math.max(big, Math.abs(v));
    if (big > 0) for (const [c, v] of s) s.set(c, v / big);
    return { cid, s };
  });
}

/**
 * True when every pin row (a sparse row such as a coordinate pin) adds rank to the system's Jacobian at x, and to
 * each other. Used to decide whether pins can drive the solve.
 */
export function pinsIndependent(m: Model, x: Float64Array, pins: readonly Sparse[]): boolean {
  const e = new Echelon();
  for (const { s } of sparseRows(m, x)) e.add(s);
  const base = e.rank;
  for (const p of pins) {
    const scaled: Sparse = new Map();
    let big = 0;
    for (const v of p.values()) big = Math.max(big, Math.abs(v));
    for (const [c, v] of p) scaled.set(c, v / big);
    if (!e.add(scaled)) return false;
  }
  return e.rank === base + pins.length;
}

/** Analysis of the system at variable vector x. */
export function analyse(m: Model, x: Float64Array): Analysis {
  const n = m.nVars;
  const rows = sparseRows(m, x);
  const R = rows.length;

  // Connected components over variables.
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  for (const { s } of rows) {
    let first = -1;
    for (const c of s.keys()) {
      if (first < 0) first = c;
      else parent[find(c)] = find(first);
    }
  }
  const dependent = new Uint8Array(R);
  const rowsOf = new Map<number, number[]>();
  for (let r = 0; r < R; r++) {
    const s = rows[r]!.s;
    if (s.size === 0) {
      dependent[r] = 1; // a row with no variables adds nothing to the system
      continue;
    }
    const root = find(s.keys().next().value as number);
    const list = rowsOf.get(root);
    if (list) list.push(r);
    else rowsOf.set(root, [r]);
  }
  const varsOf = new Map<number, number[]>();
  for (let v = 0; v < n; v++) {
    const root = find(v);
    const list = varsOf.get(root);
    if (list) list.push(v);
    else varsOf.set(root, [v]);
  }

  const nullVectors: Sparse[] = [];
  let rank = 0;
  for (const [root, vars] of varsOf) {
    const e = new Echelon();
    for (const r of rowsOf.get(root) ?? []) {
      if (!e.add(rows[r]!.s)) dependent[r] = 1;
    }
    rank += e.rank;
    for (const f of vars) {
      const vec = e.nullVector(f);
      if (vec) nullVectors.push(vec);
    }
  }

  // Redundancy in sketch order. Each row's dependence was decided against the rows before it in its component.
  const redundant: string[] = [];
  const partlyRedundant: string[] = [];
  if (rank < R) {
    const perCid = new Map<string, { total: number; dep: number }>();
    for (let r = 0; r < R; r++) {
      const cid = rows[r]!.cid;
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

  // Mobility: an entity's coordinates restricted to the null vectors. freeDof is the rank of that restriction.
  const touching = new Map<number, [number, number][]>();
  nullVectors.forEach((vec, k) => {
    for (const [v, val] of vec) {
      const list = touching.get(v);
      if (list) list.push([k, val]);
      else touching.set(v, [[k, val]]);
    }
  });
  const mobility: EntityMobility[] = [];
  for (const [entityId, vars] of m.entityVars) {
    const freeDof = entityRank(vars, touching);
    mobility.push({ entityId, movable: freeDof > 0, freeDof });
  }

  return { rank, dof: n - rank, rowCount: R, redundant, partlyRedundant, mobility };
}

/** Rank of the restriction of the null space to the given variables (rows = variables, columns = null vectors). */
function entityRank(vars: readonly number[], touching: ReadonlyMap<number, readonly [number, number][]>): number {
  // One shared column per null vector that touches the entity, so every row is aligned.
  const column = new Map<number, number>();
  const rows: [number, number][][] = [];
  for (const v of vars) {
    const hits = touching.get(v);
    if (!hits) continue;
    const row: [number, number][] = [];
    for (const [k, val] of hits) {
      let c = column.get(k);
      if (c === undefined) {
        c = column.size;
        column.set(k, c);
      }
      row.push([c, val]);
    }
    rows.push(row);
  }
  // Gram-Schmidt. An entity has at most a handful of variables, so this is tiny.
  const width = column.size;
  const basis: Float64Array[] = [];
  for (const row of rows) {
    const w = new Float64Array(width);
    for (const [c, val] of row) w[c] = val;
    for (const b of basis) {
      let d = 0;
      for (let i = 0; i < width; i++) d += w[i]! * b[i]!;
      for (let i = 0; i < width; i++) w[i] = w[i]! - d * b[i]!;
    }
    let nrm = 0;
    for (let i = 0; i < width; i++) nrm += w[i]! * w[i]!;
    nrm = Math.sqrt(nrm);
    if (nrm > TOL) {
      for (let i = 0; i < width; i++) w[i] = w[i]! / nrm;
      basis.push(w);
    }
  }
  return basis.length;
}
