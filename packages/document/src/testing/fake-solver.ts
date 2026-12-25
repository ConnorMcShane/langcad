// A fake SketchSolver for tests: Levenberg-Marquardt over point coordinates and circle radii.
// It covers horizontal, vertical, coincident, fixed, equal, concentric, midpoint, parallel,
// perpendicular, angle, radius, diameter and the distance family. Any other constraint kind makes
// the result 'failed', which is the contract's answer for "cannot conclude".
//
// Status rules (see contracts/solver.ts):
//   solved      converged, consistent, no redundant constraints
//   redundant   converged, consistent, some constraint adds no new equation
//   conflicting the least-squares residual stays above tolerance; the conflicting list holds
//               the constraints whose residual is still large
//   failed      not converged and no conflict could be named

import type { FlatEntity } from '@cad/language';
import type { SolveRequest, SolveResult, SolverConstraint, SolverConstraintKind, SolverId, SolverPointSel, SketchSolver } from '../contracts/solver';

type Vars = Map<string, number>;

interface Row {
  readonly id: SolverId;
  readonly residual: (v: Vars) => number;
}

const SUPPORTED = new Set([
  'coincident',
  'horizontal',
  'vertical',
  'parallel',
  'perpendicular',
  'equal',
  'concentric',
  'midpoint',
  'fixed',
  'distance',
  'horizontalDistance',
  'verticalDistance',
  'angle',
  'radius',
  'diameter',
  'distanceToLine',
  'distanceBetweenLines',
  'pointOnCurve',
]);

/** The sketch origin's reserved id (see SKETCH_ORIGIN_ID in the schema). It is a fixed point at (0, 0), never an entity. */
const ORIGIN = '#origin';

function mentionsOrigin(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  if ((value as { entity?: unknown }).entity === ORIGIN) return true;
  return Object.values(value).some(mentionsOrigin);
}

const RESIDUAL_TOL = 1e-7;
const RANK_TOL = 1e-9;

export class FakeSolver implements SketchSolver {
  /** Number of solve calls, for tests that prove the solver was (or was not) used. */
  calls = 0;

  async solve(request: SolveRequest): Promise<SolveResult> {
    this.calls++;
    return solveSketch(request);
  }

  async dispose(): Promise<void> {
    // Nothing to release.
  }
}

function solveSketch(request: SolveRequest): SolveResult {
  const byId = new Map<SolverId, FlatEntity>(request.entities.map((e) => [e.id, e] as const));
  const initial: Vars = new Map();
  const pointIds: SolverId[] = [];
  const circleIds: SolverId[] = [];
  for (const e of request.entities) {
    if (e.kind === 'point') {
      pointIds.push(e.id);
      initial.set(`${e.id}.x`, e.x);
      initial.set(`${e.id}.y`, e.y);
    } else if (e.kind === 'circle') {
      circleIds.push(e.id);
      initial.set(`${e.id}.r`, e.radius);
    }
  }
  // The origin is a fixed point at (0, 0), used only when a constraint names it.
  const usesOrigin = request.constraints.some((c) => mentionsOrigin(c.constraint));
  if (usesOrigin) {
    pointIds.push(ORIGIN);
    initial.set(`${ORIGIN}.x`, 0);
    initial.set(`${ORIGIN}.y`, 0);
  }
  const resolvePoint = (sel: SolverPointSel): SolverId => {
    if (sel.entity === ORIGIN) return ORIGIN;
    const e = byId.get(sel.entity);
    if (!e) throw new Error(`unknown entity ${sel.entity}`);
    if (sel.point === 'self') return sel.entity;
    if (e.kind === 'line' && sel.point === 'start') return e.start;
    if (e.kind === 'line' && sel.point === 'end') return e.end;
    if ((e.kind === 'circle' || e.kind === 'arc') && sel.point === 'center') return e.center;
    throw new Error(`no point ${sel.point} on ${sel.entity}`);
  };
  const lineEnds = (id: SolverId): [SolverId, SolverId] => {
    const e = byId.get(id);
    if (!e || e.kind !== 'line') throw new Error(`${id} is not a line`);
    return [e.start, e.end];
  };
  const radiusOf = (id: SolverId, v: Vars): number => {
    const e = byId.get(id);
    if (e?.kind === 'circle') return v.get(`${id}.r`) ?? 0;
    if (e?.kind === 'arc') return Math.hypot(v.get(`${e.start}.x`)! - v.get(`${e.center}.x`)!, v.get(`${e.start}.y`)! - v.get(`${e.center}.y`)!);
    throw new Error(`${id} has no radius`);
  };
  const dirOf = (id: SolverId, v: Vars): [number, number] => {
    const [s, t] = lineEnds(id);
    return [v.get(`${t}.x`)! - v.get(`${s}.x`)!, v.get(`${t}.y`)! - v.get(`${s}.y`)!];
  };

  const rowsFor = (c: SolverConstraint): Row[] => {
    const k: SolverConstraintKind = c.constraint;
    const id = c.id;
    const X = (p: SolverId) => (v: Vars) => v.get(`${p}.x`)!;
    const Y = (p: SolverId) => (v: Vars) => v.get(`${p}.y`)!;
    const pair = (a: SolverId, b: SolverId): Row[] => [
      { id, residual: (v) => X(a)(v) - X(b)(v) },
      { id, residual: (v) => Y(a)(v) - Y(b)(v) },
    ];
    switch (k.kind) {
      case 'coincident':
        return pair(resolvePoint(k.a), resolvePoint(k.b));
      case 'fixed': {
        const p = resolvePoint(k.point);
        const x0 = initial.get(`${p}.x`)!;
        const y0 = initial.get(`${p}.y`)!;
        return [
          { id, residual: (v) => v.get(`${p}.x`)! - x0 },
          { id, residual: (v) => v.get(`${p}.y`)! - y0 },
        ];
      }
      case 'horizontal': {
        const [s, t] = lineEnds(k.line);
        return [{ id, residual: (v) => Y(t)(v) - Y(s)(v) }];
      }
      case 'vertical': {
        const [s, t] = lineEnds(k.line);
        return [{ id, residual: (v) => X(t)(v) - X(s)(v) }];
      }
      case 'parallel':
        return [{ id, residual: (v) => cross(dirOf(k.a, v), dirOf(k.b, v)) }];
      case 'perpendicular':
        return [{ id, residual: (v) => dot(dirOf(k.a, v), dirOf(k.b, v)) }];
      case 'angle':
        return [{ id, residual: (v) => angleBetween(dirOf(k.a, v), dirOf(k.b, v)) - k.value }];
      case 'equal':
        return [{ id, residual: (v) => lengthOrRadius(k.a, v) - lengthOrRadius(k.b, v) }];
      case 'concentric': {
        const ca = centerOf(k.a);
        const cb = centerOf(k.b);
        return pair(ca, cb);
      }
      case 'midpoint': {
        const p = resolvePoint(k.point);
        const [s, t] = lineEnds(k.line);
        return [
          { id, residual: (v) => v.get(`${p}.x`)! - (v.get(`${s}.x`)! + v.get(`${t}.x`)!) / 2 },
          { id, residual: (v) => v.get(`${p}.y`)! - (v.get(`${s}.y`)! + v.get(`${t}.y`)!) / 2 },
        ];
      }
      case 'distance': {
        const a = resolvePoint(k.a);
        const b = resolvePoint(k.b);
        return [{ id, residual: (v) => Math.hypot(X(b)(v) - X(a)(v), Y(b)(v) - Y(a)(v)) - k.value }];
      }
      case 'horizontalDistance': {
        const a = resolvePoint(k.a);
        const b = resolvePoint(k.b);
        return [{ id, residual: (v) => X(b)(v) - X(a)(v) - k.value }];
      }
      case 'verticalDistance': {
        const a = resolvePoint(k.a);
        const b = resolvePoint(k.b);
        return [{ id, residual: (v) => Y(b)(v) - Y(a)(v) - k.value }];
      }
      case 'radius':
        return [{ id, residual: (v) => radiusOf(k.entity, v) - k.value }];
      case 'diameter':
        return [{ id, residual: (v) => 2 * radiusOf(k.entity, v) - k.value }];
      case 'distanceToLine': {
        const p = resolvePoint(k.a);
        const [s, t] = lineEnds(k.line);
        const side = signedSide(p, s, t);
        return [{ id, residual: (v) => side(v) - k.value }];
      }
      case 'distanceBetweenLines': {
        // The start of b is measured to the line a; parallel is a separate row. The side is fixed from the start position.
        const [s, t] = lineEnds(k.a);
        const [bs] = lineEnds(k.b);
        const side = signedSide(bs, s, t);
        return [
          { id, residual: (v) => side(v) - k.value },
          { id, residual: (v) => cross(dirOf(k.a, v), dirOf(k.b, v)) },
        ];
      }
      case 'pointOnCurve': {
        const p = resolvePoint(k.point);
        if (byId.get(k.curve)?.kind !== 'line') throw new UnsupportedConstraint('pointOnCurve on a curve');
        const [s, t] = lineEnds(k.curve);
        return [{ id, residual: (v) => side2(p, s, t, v) }];
      }
      default:
        throw new UnsupportedConstraint(k.kind);
    }
  };

  /**
   * Signed distance of a point from the line s-t, with the side fixed by the start geometry (+1 when the point starts on
   * the line). Like the solver, a point keeps the side it starts on as the value changes.
   */
  function signedSide(p: SolverId, s: SolverId, t: SolverId): (v: Vars) => number {
    const start = (v: Vars) => side2(p, s, t, v);
    const sign = start(initial) >= 0 ? 1 : -1;
    return (v) => sign * side2(p, s, t, v);
  }
  function side2(p: SolverId, s: SolverId, t: SolverId, v: Vars): number {
    const dx = v.get(`${t}.x`)! - v.get(`${s}.x`)!;
    const dy = v.get(`${t}.y`)! - v.get(`${s}.y`)!;
    const wx = v.get(`${p}.x`)! - v.get(`${s}.x`)!;
    const wy = v.get(`${p}.y`)! - v.get(`${s}.y`)!;
    return (dx * wy - dy * wx) / Math.hypot(dx, dy);
  }
  function centerOf(id: SolverId): SolverId {
    const e = byId.get(id);
    if (e?.kind === 'circle' || e?.kind === 'arc') return e.center;
    throw new Error(`${id} has no center`);
  }
  function lengthOrRadius(id: SolverId, v: Vars): number {
    const e = byId.get(id);
    if (e?.kind === 'line') {
      const d = dirOf(id, v);
      return Math.hypot(d[0], d[1]);
    }
    return radiusOf(id, v);
  }

  let rows: Row[] = usesOrigin ? [{ id: ORIGIN, residual: (v) => v.get(`${ORIGIN}.x`)! }, { id: ORIGIN, residual: (v) => v.get(`${ORIGIN}.y`)! }] : [];
  try {
    for (const c of request.constraints) {
      if (!SUPPORTED.has(c.constraint.kind)) throw new UnsupportedConstraint(c.constraint.kind);
      rows = rows.concat(rowsFor(c));
    }
  } catch (err) {
    if (err instanceof UnsupportedConstraint) return failed();
    throw err;
  }

  // Variables: every point coordinate, every circle radius.
  const names: string[] = [];
  for (const p of pointIds) names.push(`${p}.x`, `${p}.y`);
  for (const c of circleIds) names.push(`${c}.r`);
  const x0 = names.map((n) => initial.get(n)!);
  const toVars = (x: number[]): Vars => new Map(names.map((n, i) => [n, x[i]!] as const));
  const residuals = (x: number[]): number[] => {
    const v = toVars(x);
    return rows.map((r) => r.residual(v));
  };
  const jacobian = (x: number[], r0: number[]): number[][] => {
    const h = 1e-7;
    const J: number[][] = r0.map(() => new Array<number>(x.length).fill(0));
    for (let j = 0; j < x.length; j++) {
      const xp = x.slice();
      const xm = x.slice();
      xp[j] = x[j]! + h;
      xm[j] = x[j]! - h;
      const rp = residuals(xp);
      const rm = residuals(xm);
      for (let i = 0; i < r0.length; i++) J[i]![j] = (rp[i]! - rm[i]!) / (2 * h);
    }
    return J;
  };

  const { x, cost, converged } = levenberg(x0, residuals, jacobian);
  const finalVars = toVars(x);
  const res = residuals(x);
  const perConstraint = new Map<SolverId, number>();
  rows.forEach((r, i) => perConstraint.set(r.id, Math.max(perConstraint.get(r.id) ?? 0, Math.abs(res[i]!))));
  const conflicting = [...perConstraint].filter(([, e]) => e > 1e-6).map(([id]) => id);

  const points: Record<SolverId, { x: number; y: number }> = {};
  for (const p of pointIds) if (p !== ORIGIN) points[p] = { x: finalVars.get(`${p}.x`)!, y: finalVars.get(`${p}.y`)! };
  const radii: Record<SolverId, number> = {};
  for (const e of request.entities) if (e.kind === 'circle' || e.kind === 'arc') radii[e.id] = radiusOf(e.id, finalVars);
  // P8-07: an ellipse's shape has no equation in the fake, so it comes back as it was sent.
  const ellipses: Record<SolverId, { majorRadius: number; minorRadius: number; rotation: number }> = {};
  for (const e of request.entities) if (e.kind === 'ellipse') ellipses[e.id] = { majorRadius: e.majorRadius, minorRadius: e.minorRadius, rotation: e.rotation };

  if (!converged || conflicting.length > 0) {
    if (conflicting.length > 0 && cost > RESIDUAL_TOL) {
      const cf = uniq(conflicting);
      return {
        status: 'conflicting',
        dof: -1,
        points,
        radii,
        ellipses,
        redundant: [],
        conflicting: cf,
        diagnostics: [{ code: 'CONFLICT', message: `conflicting constraints: ${cf.join(', ')}`, constraints: cf }],
        mobility: {},
      };
    }
    if (!converged) return failed();
  }

  // Jacobian at the solution, for the rank and for which variables are determined.
  const Jfinal = jacobian(x, res);
  const rank = matrixRank(Jfinal, x.length);
  const redundant = redundantConstraints(rows, Jfinal, x.length);
  const undetermined = undeterminedVariables(Jfinal, names);
  const mobility = mobilityOf(request.entities, undetermined);
  const diagnostics = redundant.map((id) => ({ code: 'REDUNDANT' as const, message: `constraint ${id} adds no new equation`, constraints: [id] }));
  return {
    status: redundant.length > 0 ? 'redundant' : 'solved',
    dof: x.length - rank,
    points,
    radii,
    ellipses,
    redundant,
    conflicting: [],
    diagnostics,
    mobility,
  };

  function failed(): SolveResult {
    return {
      status: 'failed',
      dof: -1,
      points: {},
      radii: {},
      redundant: [],
      conflicting: [],
      diagnostics: [{ code: 'NOT_CONVERGED', message: 'the solver did not converge', constraints: [] }],
      mobility: {},
    };
  }
}

class UnsupportedConstraint extends Error {
  constructor(kind: string) {
    super(`fake solver does not model ${kind}`);
  }
}

function dot(a: [number, number], b: [number, number]): number {
  return a[0] * b[0] + a[1] * b[1];
}

function cross(a: [number, number], b: [number, number]): number {
  return a[0] * b[1] - a[1] * b[0];
}

function angleBetween(a: [number, number], b: [number, number]): number {
  return Math.atan2(cross(a, b), dot(a, b));
}

function uniq<T>(xs: readonly T[]): T[] {
  return [...new Set(xs)];
}

/** Levenberg-Marquardt on the sum of squared residuals. */
function levenberg(
  x0: number[],
  residuals: (x: number[]) => number[],
  jacobian: (x: number[], r: number[]) => number[][],
): { x: number[]; cost: number; converged: boolean } {
  let x = x0.slice();
  let r = residuals(x);
  let cost = r.reduce((s, v) => s + v * v, 0);
  let lambda = 1e-3;
  if (r.length === 0 || cost < 1e-24) return { x, cost, converged: true };
  for (let iter = 0; iter < 300; iter++) {
    const J = jacobian(x, r);
    const n = x.length;
    const A: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    const g = new Array<number>(n).fill(0);
    for (let i = 0; i < r.length; i++) {
      for (let a = 0; a < n; a++) {
        g[a]! += J[i]![a]! * r[i]!;
        for (let b = 0; b < n; b++) A[a]![b]! += J[i]![a]! * J[i]![b]!;
      }
    }
    let improved = false;
    while (lambda < 1e12) {
      const M = A.map((row, a) => row.map((v, b) => (a === b ? v + lambda * (1 + v) : v)));
      const step = solveLinear(M, g.map((v) => -v));
      if (!step) {
        lambda *= 10;
        continue;
      }
      const xn = x.map((v, i) => v + step[i]!);
      const rn = residuals(xn);
      const costN = rn.reduce((s, v) => s + v * v, 0);
      if (costN < cost) {
        x = xn;
        r = rn;
        const drop = cost - costN;
        cost = costN;
        lambda = Math.max(lambda / 3, 1e-12);
        improved = drop > 1e-20;
        break;
      }
      lambda *= 4;
    }
    if (!improved || cost < 1e-24) break;
  }
  return { x, cost, converged: cost < 1e-14 };
}

/** Gaussian elimination with partial pivoting. Returns null for a singular system. */
function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[p]![c]!)) p = r;
    if (Math.abs(M[p]![c]!) < 1e-14) return null;
    [M[c], M[p]] = [M[p]!, M[c]!];
    for (let r = c + 1; r < n; r++) {
      const f = M[r]![c]! / M[c]![c]!;
      for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r]![n]!;
    for (let k = r + 1; k < n; k++) s -= M[r]![k]! * x[k]!;
    x[r] = s / M[r]![r]!;
  }
  return x;
}

/** Rank of a matrix given as rows, with `cols` columns. */
function matrixRank(rows: number[][], cols: number): number {
  const M = rows.map((r) => r.slice());
  let rank = 0;
  for (let c = 0; c < cols && rank < M.length; c++) {
    let p = rank;
    for (let r = rank + 1; r < M.length; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[p]![c]!)) p = r;
    if (Math.abs(M[p]![c]!) < RANK_TOL) continue;
    [M[rank], M[p]] = [M[p]!, M[rank]!];
    for (let r = rank + 1; r < M.length; r++) {
      const f = M[r]![c]! / M[rank]![c]!;
      for (let k = c; k < cols; k++) M[r]![k]! -= f * M[rank]![k]!;
    }
    rank++;
  }
  return rank;
}

/** Constraints whose equations add no rank over the constraints before them. */
function redundantConstraints(rows: readonly Row[], J: number[][], cols: number): SolverId[] {
  const out: SolverId[] = [];
  const accepted: number[][] = [];
  const seen = new Set<SolverId>();
  rows.forEach((row, i) => {
    const before = matrixRank(accepted, cols);
    const next = [...accepted, J[i]!];
    if (matrixRank(next, cols) === before && !seen.has(row.id)) {
      seen.add(row.id);
      out.push(row.id);
    }
    accepted.push(J[i]!);
  });
  return out;
}

/**
 * Variables that no constraint determines: the unit vector of the variable lies outside the row
 * space of the Jacobian at the solution. Gram-Schmidt on the rows gives an orthonormal row basis.
 */
function undeterminedVariables(J: number[][], names: readonly string[]): Set<string> {
  const basis: number[][] = [];
  for (const row of J) {
    const v = row.slice();
    for (const b of basis) {
      const d = v.reduce((acc, x, i) => acc + x * b[i]!, 0);
      for (let i = 0; i < v.length; i++) v[i] = v[i]! - d * b[i]!;
    }
    const norm = Math.hypot(...v);
    if (norm > 1e-9) basis.push(v.map((x) => x / norm));
  }
  const out = new Set<string>();
  names.forEach((name, j) => {
    const e: number[] = names.map((_, i) => (i === j ? 1 : 0));
    for (const b of basis) {
      const d = e.reduce((acc, x, i) => acc + x * b[i]!, 0);
      for (let i = 0; i < e.length; i++) e[i] = e[i]! - d * b[i]!;
    }
    if (Math.hypot(...e) > 1e-7) out.add(name);
  });
  return out;
}

/** Remaining degrees of freedom of each entity, from its own variables and its points'. */
function mobilityOf(entities: readonly FlatEntity[], undetermined: ReadonlySet<string>): Record<SolverId, number> {
  const pointDof = (id: SolverId): number => (undetermined.has(`${id}.x`) ? 1 : 0) + (undetermined.has(`${id}.y`) ? 1 : 0);
  const radiusDof = (id: SolverId): number => (undetermined.has(`${id}.r`) ? 1 : 0);
  const out: Record<SolverId, number> = {};
  for (const e of entities) {
    switch (e.kind) {
      case 'point':
        out[e.id] = pointDof(e.id);
        break;
      case 'line':
        out[e.id] = pointDof(e.start) + pointDof(e.end);
        break;
      case 'circle':
        out[e.id] = pointDof(e.center) + radiusDof(e.id);
        break;
      case 'arc':
        out[e.id] = pointDof(e.center) + pointDof(e.start) + pointDof(e.end) + radiusDof(e.id);
        break;
      case 'spline':
        out[e.id] = e.controlPoints.reduce((acc, p) => acc + pointDof(p), 0);
        break;
      case 'ellipse':
        // P8-07: the centre, and the major radius, minor radius and rotation (three free shape values, no equation).
        out[e.id] = pointDof(e.center) + 3;
        break;
    }
  }
  return out;
}

