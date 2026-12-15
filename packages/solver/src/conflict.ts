// Naming the constraints that cannot hold together.
//
// Evidence rule. A set of constraints is reported as conflicting only when the solver has positive local evidence:
//   1. the drawn start and EVIDENCE_RESTARTS perturbed starts, then the incremental starts, each run with dogleg and with Levenberg-Marquardt, all end
//      without reaching the verification tolerance, and
//   2. the best of those end points is stationary: the gradient of the sum of squared residuals (J'r) is near zero
//      while the residual is not. Nothing can be done locally from there.
// This is local evidence, not a proof. A set that is consistent but very hard to reach from every start can still
// look stationary, which is why a conflict diagnostic says "appear to conflict". A set that does not meet both
// conditions is 'unknown' and is never reported as a conflict.
//
// planegcs names conflicts only sometimes, and its failure path needs heap that grows with the whole system. So
// conflicts are named on small subsystems only (at most MAX_NEIGHBOURHOOD constraints), never on the whole sketch:
//   1. planegcs-named constraints, when few enough, are the first candidate set.
//   2. Otherwise seeds are the enabled constraints most violated at the drawn geometry. Each seed's neighbourhood
//      (constraints sharing an entity with the set so far, grown one step at a time) is checked.
//   3. The first neighbourhood with the evidence is reduced by a deletion filter. A constraint is dropped only when
//      the rest is positively a conflict. `minimal` is true only when every decision was positive evidence.

import { allRows, maxResidual } from './equations';
import { lower, type Model } from './model';
import { build, destroy, readVariables, runSolve, type PgModule } from './planegcs';
import { firstDegeneracy, MIN_SIZE, normaliseSweeps, VERIFY_TOL } from './geometry';
import type { Id, SketchConstraint, SketchEntity, SketchInput } from './types';

/** Constraints in one checked set at most. Larger sets are not solved. */
export const MAX_NEIGHBOURHOOD = 40;
/** Seeds tried before giving up. */
const MAX_SEEDS = 12;
/**
 * Perturbed starts tried after the drawn one, per evidence check (each with dogleg and Levenberg-Marquardt). Several
 * starts were needed: with 5 or 12, planted-consistent sketches still produced stationary local minima and false
 * conflicts; with 24 the grid fuzz (300 cases) gives none.
 */
export const EVIDENCE_RESTARTS = 24;
/** Sets whose solutions (without one constraint each) start further evidence checks. */
const INCREMENTAL_STARTS = 12;
/**
 * Incremental starts cost one sub-set search per constraint, so they run only on sets this small. Large sets keep the
 * random starts alone, which keeps the 300-line conflict inside its time limit.
 */
const INCREMENTAL_MAX_CONSTRAINTS = 40;
/** Starts per sub-set when looking for its solution to seed the full set. */
const SUB_STARTS = 4;
/** A stable small number per constraint, to vary the sub-set starts. */
function k0(c: SketchConstraint): number {
  let h = 0;
  for (const ch of c.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}
/** Stationarity: |J'r| must be at most this times (1 + |J| |r|). */
const STATIONARY_TOL = 1e-6;

export interface ConflictReport {
  /** Constraint ids that cannot all hold together, in sketch order. */
  readonly ids: Id[];
  /** True when every removal in the deletion filter was decided by evidence and the filter completed. */
  readonly minimal: boolean;
  readonly method: 'solver' | 'neighbourhood';
  readonly solves: number;
  readonly ms: number;
}

export type NoConflictReason = 'solve-limit' | 'time-limit' | 'no-evidence';

export type NamingOutcome =
  | { readonly kind: 'conflict'; readonly report: ConflictReport }
  | { readonly kind: 'none'; readonly reason: NoConflictReason; readonly solves: number; readonly ms: number };

export interface ConflictBudget {
  readonly budgetMs: number;
  readonly maxSolves: number;
}

type Verdict = 'consistent' | 'conflict' | 'unknown';

/** Deterministic PRNG (mulberry32) for restart starts. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The same model with new starting values: points scattered over the drawing's extent, arc radii rescaled. */
export function perturbedModel(model: Model, rnd: () => number): Model {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of model.points) {
    minX = Math.min(minX, model.x0[p.xi]!);
    maxX = Math.max(maxX, model.x0[p.xi]!);
    minY = Math.min(minY, model.x0[p.xi + 1]!);
    maxY = Math.max(maxY, model.x0[p.xi + 1]!);
  }
  const scale = Math.max(10, Math.hypot(maxX - minX, maxY - minY));
  const x0 = Float64Array.from(model.x0);
  for (const p of model.points) {
    x0[p.xi] = x0[p.xi]! + (rnd() * 2 - 1) * scale;
    x0[p.xi + 1] = x0[p.xi + 1]! + (rnd() * 2 - 1) * scale;
  }
  for (const c of model.curves) {
    if (c.kind === 'arc') {
      x0[c.r] = x0[c.r]! * (0.5 + rnd());
      x0[c.asi] = rnd() * 2 * Math.PI;
      x0[c.aei] = x0[c.asi]! + rnd() * 2 * Math.PI;
    } else {
      x0[c.r] = x0[c.r]! * (0.5 + rnd());
    }
  }
  return {
    ...model,
    x0,
    points: model.points.map((p) => ({ ...p, x0: x0[p.xi]!, y0: x0[p.xi + 1]! })),
  };
}

function dot(a: Float64Array, b: Float64Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
}

/**
 * True when the gradient of the sum of squared residuals at v is near zero while the residual is not. Rows whose
 * constraint id satisfies `isSize` are not residuals of the sketch: they fix a size for the test (see collapsedVerdict).
 * Their gradients define the directions the stationarity is measured off, so a point is stationary on the set where
 * the sizes hold, whatever the multipliers on the size rows are.
 */
export function stationaryAt(model: Model, v: Float64Array, isSize?: (cid: string) => boolean): boolean {
  const n = model.nVars;
  const g = new Float64Array(n);
  const sizeGrads: Float64Array[] = [];
  let rn = 0;
  let jf = 0;
  for (const { cid, row } of allRows(model, v)) {
    rn += row.value * row.value;
    if (isSize?.(cid)) {
      const sg = new Float64Array(n);
      for (let k = 0; k < row.cols.length; k++) sg[row.cols[k]!] = sg[row.cols[k]!]! + row.vals[k]!;
      sizeGrads.push(sg);
    }
    for (let k = 0; k < row.cols.length; k++) {
      const val = row.vals[k]!;
      jf += val * val;
      if (!isSize?.(cid)) g[row.cols[k]!] = g[row.cols[k]!]! + row.value * val;
    }
  }
  // Orthonormal basis of the size gradients, then remove their span from the gradient.
  const basis: Float64Array[] = [];
  for (const sg of sizeGrads) {
    const w = Float64Array.from(sg);
    for (const q of basis) {
      const d = dot(w, q);
      for (let i = 0; i < n; i++) w[i] = w[i]! - d * q[i]!;
    }
    const wn = Math.sqrt(dot(w, w));
    if (wn > 1e-12 * (1 + Math.sqrt(dot(sg, sg)))) {
      for (let i = 0; i < n; i++) w[i] = w[i]! / wn;
      basis.push(w);
    }
  }
  for (const q of basis) {
    const d = dot(g, q);
    for (let i = 0; i < n; i++) g[i] = g[i]! - d * q[i]!;
  }
  return Math.sqrt(dot(g, g)) <= STATIONARY_TOL * (1 + Math.sqrt(jf) * Math.sqrt(rn));
}

/**
 * The same model started from another model's solution: points and curves are matched by id, and anything the other
 * model does not have keeps its drawn value.
 */
function startFromSolution(model: Model, sub: Model, vSub: Float64Array): Model {
  const x0 = Float64Array.from(model.x0);
  const pts = new Map(sub.points.map((p) => [p.id, p.xi] as const));
  for (const p of model.points) {
    const j = pts.get(p.id);
    if (j !== undefined) {
      x0[p.xi] = vSub[j]!;
      x0[p.xi + 1] = vSub[j + 1]!;
    }
  }
  const crv = new Map(sub.curves.map((c) => [c.id, c.r] as const));
  for (const c of model.curves) {
    const j = crv.get(c.id);
    if (j !== undefined) x0[c.r] = vSub[j]!;
  }
  return { ...model, x0, points: model.points.map((p) => ({ ...p, x0: x0[p.xi]!, y0: x0[p.xi + 1]! })) };
}

/** Sum of squared residuals at x. */
function costOf(model: Model, x: Float64Array): number {
  let f = 0;
  for (const { row } of allRows(model, x)) f += row.value * row.value;
  return f;
}

/** Solves M d = b by Gaussian elimination with partial pivoting. M is n by n, row-major, and is overwritten. */
function solveDense(M: Float64Array, b: Float64Array, n: number): Float64Array {
  const x = Float64Array.from(b);
  for (let k = 0; k < n; k++) {
    let p = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(M[i * n + k]!) > Math.abs(M[p * n + k]!)) p = i;
    if (p !== k) {
      for (let j = 0; j < n; j++) {
        const t = M[k * n + j]!;
        M[k * n + j] = M[p * n + j]!;
        M[p * n + j] = t;
      }
      const t = x[k]!;
      x[k] = x[p]!;
      x[p] = t;
    }
    const piv = M[k * n + k]!;
    if (piv === 0) continue;
    for (let i = k + 1; i < n; i++) {
      const f = M[i * n + k]! / piv;
      if (f === 0) continue;
      for (let j = k; j < n; j++) M[i * n + j] = M[i * n + j]! - f * M[k * n + j]!;
      x[i] = x[i]! - f * x[k]!;
    }
  }
  for (let i = n - 1; i >= 0; i--) {
    let s = x[i]!;
    for (let j = i + 1; j < n; j++) s -= M[i * n + j]! * x[j]!;
    const piv = M[i * n + i]!;
    x[i] = piv === 0 ? 0 : s / piv;
  }
  return x;
}

/**
 * A start where each collapsing size holds at its target: a line's end point sits at the target length in a random
 * direction from its start, a curve's radius is the target. Everything else keeps the collapsed values.
 */
function sizedStart(
  m: Model,
  collapsed: Float64Array,
  sizes: readonly { kind: 'distance' | 'radius'; entity: Id; a?: Id; b?: Id; drawn: number }[],
  target: SizeTarget,
  rnd: () => number,
): Float64Array {
  const x = Float64Array.from(collapsed);
  for (const z of sizes) {
    const t = target(z);
    if (z.kind === 'distance') {
      const ia = m.points[m.pointIndex.get(z.a!)!]!.xi;
      const ib = m.points[m.pointIndex.get(z.b!)!]!.xi;
      const phi = rnd() * 2 * Math.PI;
      x[ib] = x[ia]! + t * Math.cos(phi);
      x[ib + 1] = x[ia + 1]! + t * Math.sin(phi);
    } else {
      const ci = m.curveIndex.get(z.entity)!;
      x[m.curves[ci]!.r] = t;
    }
  }
  return x;
}

/**
 * Damped Gauss-Newton on the sum of squared residuals, from v. Dense, for sets of at most MAX_NEIGHBOURHOOD constraints.
 * Used to bring a candidate to a stationary point before the stationarity test: the solver's own stopping rule can
 * leave a residual gradient that is not zero, and the test must not depend on where the solver happened to stop.
 */
function refine(model: Model, v: Float64Array, iters = 30): Float64Array {
  const n = model.nVars;
  let x = Float64Array.from(v);
  let f = costOf(model, x);
  let mu = 1e-3;
  for (let it = 0; it < iters; it++) {
    const A = new Float64Array(n * n);
    const g = new Float64Array(n);
    for (const { row } of allRows(model, x)) {
      for (let i = 0; i < row.cols.length; i++) {
        const ci = row.cols[i]!;
        g[ci] = g[ci]! + row.vals[i]! * row.value;
        for (let j = 0; j < row.cols.length; j++) A[ci * n + row.cols[j]!] = A[ci * n + row.cols[j]!]! + row.vals[i]! * row.vals[j]!;
      }
    }
    let gn = 0;
    for (const q of g) gn += q * q;
    if (Math.sqrt(gn) < 1e-13) break;
    let accepted = false;
    for (let tries = 0; tries < 12 && !accepted; tries++) {
      const M = Float64Array.from(A);
      for (let i = 0; i < n; i++) M[i * n + i] = M[i * n + i]! + mu * (1 + A[i * n + i]!) + 1e-12;
      const rhs = Float64Array.from(g, (q) => -q);
      const d = solveDense(M, rhs, n);
      const xt = Float64Array.from(x, (xi, i) => xi + d[i]!);
      const ft = costOf(model, xt);
      if (Number.isFinite(ft) && ft < f) {
        x = xt;
        f = ft;
        mu = Math.max(mu * 0.3, 1e-12);
        accepted = true;
      } else {
        mu *= 10;
      }
    }
    if (!accepted) break;
  }
  return x;
}

/** Sizes tried on a ladder when a best end point collapses: the drawn size times each factor. */
/**
 * Size targets tried on the ladder: the drawn size times each relative factor, then absolute sizes in mm. The absolute
 * part matters because a drawn size can be far from a legitimate one (random starts draw long lines).
 */
const SIZE_FACTORS = [1e-3, 1, 0.5, 2, 0.1, 10, 0.02, 50];
const SIZE_ABSOLUTE_MM = [0.01, 0.1, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500];
type SizeTarget = (z: { drawn: number }) => number;
const SIZE_LADDER: SizeTarget[] = [
  ...SIZE_FACTORS.map((f) => (z: { drawn: number }) => f * z.drawn),
  ...SIZE_ABSOLUTE_MM.map((mm) => () => mm),
];
const SIZE_PREFIX = '__size';

/** Entity ids a constraint refers to directly (not through lines or circles). */
export function refsOf(k: SketchConstraint['constraint']): Id[] {
  const out: Id[] = [];
  const pick = (x: unknown) => {
    if (typeof x === 'string') out.push(x);
    else if (x && typeof x === 'object' && 'entity' in x) out.push((x as { entity: Id }).entity);
  };
  switch (k.kind) {
    case 'coincident':
      pick(k.a);
      if ('b' in k) pick(k.b);
      if ('curve' in k) pick(k.curve);
      break;
    case 'horizontal':
    case 'vertical':
      if ('line' in k) pick(k.line);
      else { pick(k.a); pick(k.b); }
      break;
    case 'midpoint': pick(k.point); pick(k.line); break;
    case 'symmetric': pick(k.a); pick(k.b); pick(k.about); break;
    case 'fixed': pick(k.point); break;
    case 'distance':
      pick(k.a);
      if ('line' in k) pick(k.line);
      else pick(k.b);
      break;
    case 'horizontalDistance':
    case 'verticalDistance':
      pick(k.a); pick(k.b);
      break;
    case 'radius':
    case 'diameter':
      pick(k.entity);
      break;
    default:
      pick((k as { a?: unknown }).a);
      pick((k as { b?: unknown }).b);
  }
  return out;
}

/** Entity ids a set of ids depends on: lines, circles and arcs bring their points; splines bring their control points. */
function closure(byId: ReadonlyMap<Id, SketchEntity>, ids: Iterable<Id>): Set<Id> {
  const out = new Set<Id>();
  const queue = [...ids];
  while (queue.length > 0) {
    const id = queue.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    const e = byId.get(id);
    if (!e) continue;
    if (e.kind === 'line') queue.push(e.start, e.end);
    else if (e.kind === 'circle') queue.push(e.center);
    else if (e.kind === 'arc') queue.push(e.center, e.start, e.end);
    else if (e.kind === 'spline') queue.push(...e.controlPoints);
  }
  return out;
}

class Search {
  solves = 0;
  limitHit: NoConflictReason | null = null;
  private readonly t0 = performance.now();
  private readonly byId: ReadonlyMap<Id, SketchEntity>;

  constructor(
    private readonly mod: PgModule,
    private readonly sketch: SketchInput,
    private readonly budget: ConflictBudget,
  ) {
    this.byId = new Map(sketch.entities.map((e) => [e.id, e] as const));
  }

  exhausted(): boolean {
    if (this.solves >= this.budget.maxSolves) {
      this.limitHit ??= 'solve-limit';
      return true;
    }
    if (performance.now() - this.t0 > this.budget.budgetMs) {
      this.limitHit ??= 'time-limit';
      return true;
    }
    return false;
  }

  get ms(): number {
    return performance.now() - this.t0;
  }

  refs(c: SketchConstraint): Set<Id> {
    return closure(this.byId, refsOf(c.constraint));
  }

  subsketch(cs: readonly SketchConstraint[]): SketchInput {
    const ids = closure(this.byId, cs.flatMap((c) => refsOf(c.constraint)));
    return { entities: this.sketch.entities.filter((e) => ids.has(e.id)), constraints: cs };
  }

  /** Damped Gauss-Newton refinement of an end point (see refine). */
  polish(model: Model, v: Float64Array): Float64Array {
    this.solves++;
    return refine(model, v);
  }

  /**
   * Evidence for a set: 'consistent' when some start converges, 'conflict' when none does and the best end point is
   * stationary, otherwise 'unknown'. The budget ends a check early with 'unknown'.
   */
  verdict(cs: readonly SketchConstraint[]): Verdict {
    const model = lower(this.subsketch(cs));
    const rnd = rng(cs.length * 7919 + 17);
    let best: { resid: number; v: Float64Array } | null = null;
    for (let k = 0; k <= EVIDENCE_RESTARTS; k++) {
      const m = k === 0 ? model : perturbedModel(model, rnd);
      for (const alg of ['dogleg', 'levenberg-marquardt'] as const) {
        if (this.exhausted()) return 'unknown';
        this.solves++;
        const b = build(this.mod, m);
        runSolve(b, alg);
        const v = readVariables(b, m);
        destroy(b);
        const r = maxResidual(model, v);
        const vn = Float64Array.from(v);
        normaliseSweeps(model, vn);
        // A converged end point that collapses a curve (zero-length line, zero radius) satisfies the equations but is not
        // a solution. It becomes the candidate for the collapse path.
        if (r <= VERIFY_TOL && firstDegeneracy(model, vn) === null) return 'consistent';
        if (!best || r < best.resid) best = { resid: r, v };
      }
    }
    // Incremental starts: the solution of the set without one constraint, used as the start for the full set. Random
    // starts can share one stationary local minimum; these starts sit near the constraints' common geometry.
    const incremental = cs.length <= INCREMENTAL_MAX_CONSTRAINTS ? cs.slice(0, INCREMENTAL_STARTS) : [];
    for (const c of incremental) {
      if (this.exhausted()) return 'unknown';
      const sub = cs.filter((x) => x !== c);
      const mSub0 = lower(this.subsketch(sub));
      // The sub-set's own solution, found from a few starts; the first non-degenerate one is used.
      let vSub: Float64Array | null = null;
      const subRnd = rng(cs.length * 104729 + k0(c));
      for (let j = 0; j < SUB_STARTS && vSub === null; j++) {
        const mSub = j === 0 ? mSub0 : perturbedModel(mSub0, subRnd);
        for (const alg of ['levenberg-marquardt', 'dogleg'] as const) {
          if (this.exhausted()) return 'unknown';
          this.solves++;
          const b0 = build(this.mod, mSub);
          runSolve(b0, alg);
          const v0 = readVariables(b0, mSub);
          destroy(b0);
          const vn0 = Float64Array.from(v0);
          normaliseSweeps(mSub0, vn0);
          if (maxResidual(mSub0, v0) <= VERIFY_TOL && firstDegeneracy(mSub0, vn0) === null) {
            vSub = v0;
            break;
          }
        }
      }
      if (vSub === null) continue;
      const start = startFromSolution(model, mSub0, vSub);
      for (const alg of ['dogleg', 'levenberg-marquardt'] as const) {
        if (this.exhausted()) return 'unknown';
        this.solves++;
        const b = build(this.mod, start);
        runSolve(b, alg);
        const v = readVariables(b, start);
        destroy(b);
        const vn = Float64Array.from(v);
        normaliseSweeps(model, vn);
        const r = maxResidual(model, v);
        if (r <= VERIFY_TOL && firstDegeneracy(model, vn) === null) return 'consistent';
        if (!best || r < best.resid) best = { resid: r, v };
      }
    }
    if (!best) return 'unknown';
    const vv = this.polish(model, best.v);
    normaliseSweeps(model, vv);
    const degenerate = firstDegeneracy(model, vv) !== null;
    if (!degenerate && maxResidual(model, vv) <= VERIFY_TOL) return 'consistent';
    if (!degenerate) return stationaryAt(model, vv) ? 'conflict' : 'unknown';
    return this.collapsedVerdict(cs, model, vv);
  }

  /**
   * The best end point collapses a line or a curve, where the Jacobian is singular and stationarity says nothing. The
   * collapsing sizes are fixed at the drawn size times each ladder factor (one factor for all of them at a time). For
   * every factor the sized system must have no solution, and its best end point must be non-degenerate and stationary
   * on the set where the sizes hold. The size rows are never reported: they are only a way to ask whether the
   * constraints can hold at a non-collapsed size. A factor that has a solution means the sizes must change, so no
   * conflict is claimed. The ladder samples sizes; it does not prove that no other size works.
   */
  private collapsedVerdict(cs: readonly SketchConstraint[], model: Model, v: Float64Array): Verdict {
    const sizes: { kind: 'distance' | 'radius'; entity: Id; a?: Id; b?: Id; drawn: number }[] = [];
    for (const l of model.lines) {
      const pa = model.points[l.a]!, pb = model.points[l.b]!;
      const len = Math.hypot(v[pb.xi]! - v[pa.xi]!, v[pb.xi + 1]! - v[pa.xi + 1]!);
      if (len < MIN_SIZE) {
        const drawn = Math.hypot(model.x0[pb.xi]! - model.x0[pa.xi]!, model.x0[pb.xi + 1]! - model.x0[pa.xi + 1]!);
        sizes.push({ kind: 'distance', entity: l.id, a: pa.id, b: pb.id, drawn });
      }
    }
    for (const c of model.curves) {
      if (!(v[c.r]! >= MIN_SIZE)) sizes.push({ kind: 'radius', entity: c.id, drawn: model.x0[c.r]! });
    }
    if (sizes.length === 0 || sizes.some((z) => !(z.drawn > MIN_SIZE))) return 'unknown';
    // A factor whose best end point still collapses is skipped: the sized geometry is not checkable there. At least one
    // factor must be checked non-degenerately, so a collapse alone is never enough.
    let checked = 0;
    for (const [k, target] of SIZE_LADDER.entries()) {
      if (this.exhausted()) return 'unknown';
      const extra: SketchConstraint[] = sizes.map((z, i) => ({
        id: `${SIZE_PREFIX}${i}`,
        enabled: true,
        constraint: z.kind === 'distance'
          ? { kind: 'distance', a: { entity: z.a!, point: 'self' }, b: { entity: z.b!, point: 'self' }, value: target(z) }
          : { kind: 'radius', entity: z.entity, value: target(z) },
      }));
      const m = lower(this.subsketch([...cs, ...extra]));
      let best: { resid: number; v: Float64Array } | null = null;
      for (const alg of ['dogleg', 'levenberg-marquardt'] as const) {
        if (this.exhausted()) return 'unknown';
        this.solves++;
        const b = build(this.mod, m);
        runSolve(b, alg);
        const v2 = readVariables(b, m);
        destroy(b);
        const r = maxResidual(m, v2);
        // A converged point is a sized solution only when it is non-degenerate: a collapsed line satisfies parallel and
        // perpendicular at zero residual, and that says nothing about the sized set.
        const vn2 = Float64Array.from(v2);
        normaliseSweeps(m, vn2);
        if (r <= VERIFY_TOL && firstDegeneracy(m, vn2) === null) return 'unknown';
        if (!best || r < best.resid) best = { resid: r, v: v2 };
      }
      if (!best) return 'unknown';
      let pv = this.polish(m, best.v);
      normaliseSweeps(m, pv);
      if (firstDegeneracy(m, pv) !== null) {
        // The least-squares minimum collapses. Restart from a geometry where each collapsing size holds at its target,
        // in a random direction, and refine from there; that minimum can be non-degenerate.
        pv = refine(m, sizedStart(m, best.v, sizes, target, rng(k * 131 + 7)), 60);
        normaliseSweeps(m, pv);
      }
      if (firstDegeneracy(m, pv) !== null) continue;
      if (maxResidual(m, pv) <= VERIFY_TOL) return 'unknown';
      if (!stationaryAt(m, pv, (cid) => cid.startsWith(SIZE_PREFIX))) return 'unknown';
      checked++;
    }
    return checked > 0 ? 'conflict' : 'unknown';
  }

  /**
   * Deletion filter over a set with evidence of conflict. A constraint is dropped only when the rest is a conflict by
   * evidence. Returns the kept set, and whether every decision was evidence and the filter completed.
   */
  reduce(core: readonly SketchConstraint[]): { keep: SketchConstraint[]; complete: boolean } {
    let keep = [...core];
    let complete = true;
    for (const cand of core) {
      if (this.exhausted()) return { keep, complete: false };
      const trial = keep.filter((c) => c !== cand);
      if (trial.length === keep.length) continue;
      const v = this.verdict(trial);
      if (v === 'conflict') keep = trial;
      else if (v === 'unknown') complete = false;
      // 'consistent': the candidate is needed, and it stays.
    }
    return { keep, complete };
  }
}

/** Names a conflict in a sketch whose full solve failed, or says why none was named. */
export function nameConflict(
  mod: PgModule,
  sketch: SketchInput,
  solverNamed: readonly Id[],
  budget: ConflictBudget,
): NamingOutcome {
  const search = new Search(mod, sketch, budget);
  const enabled = sketch.constraints.filter((c) => c.enabled);
  const found = (keep: readonly SketchConstraint[], method: ConflictReport['method'], minimal: boolean): NamingOutcome => ({
    kind: 'conflict',
    report: {
      ids: enabled.filter((c) => keep.includes(c)).map((c) => c.id),
      minimal,
      method,
      solves: search.solves,
      ms: search.ms,
    },
  });

  if (solverNamed.length > 0) {
    const named = enabled.filter((c) => solverNamed.includes(c.id));
    if (named.length > 0 && named.length <= MAX_NEIGHBOURHOOD && search.verdict(named) === 'conflict') {
      const { keep, complete } = search.reduce(named);
      return found(keep, 'solver', complete);
    }
  }

  // Seeds: the constraints most violated at the drawn geometry, most violated first (ties in sketch order).
  const model = lower(sketch);
  const worst = new Map<Id, number>();
  for (const { cid, row } of allRows(model, model.x0)) {
    const a = Math.abs(row.value);
    const v = Number.isNaN(a) ? Infinity : a;
    worst.set(cid, Math.max(worst.get(cid) ?? 0, v));
  }
  const seeds = enabled
    .map((c, i) => ({ c, i, w: worst.get(c.id) ?? 0 }))
    .sort((p, q) => q.w - p.w || p.i - q.i)
    .slice(0, MAX_SEEDS)
    .map((s) => s.c);

  const refs = new Map(enabled.map((c) => [c, search.refs(c)] as const));
  for (const seed of seeds) {
    if (search.exhausted()) break;
    const set: SketchConstraint[] = [seed];
    const inSet = new Set<SketchConstraint>(set);
    const ents = new Set<Id>(refs.get(seed));
    for (let step = 0; step < 8 && !search.exhausted(); step++) {
      const added: SketchConstraint[] = [];
      for (const c of enabled) {
        if (inSet.has(c)) continue;
        let shares = false;
        for (const id of refs.get(c)!) if (ents.has(id)) { shares = true; break; }
        if (shares) added.push(c);
      }
      if (added.length === 0) break;
      if (set.length + added.length > MAX_NEIGHBOURHOOD) break;
      for (const c of added) {
        inSet.add(c);
        set.push(c);
        for (const id of refs.get(c)!) ents.add(id);
      }
      if (search.verdict(set) === 'conflict') {
        const { keep, complete } = search.reduce(set);
        return found(keep, 'neighbourhood', complete);
      }
    }
  }
  return { kind: 'none', reason: search.limitHit ?? 'no-evidence', solves: search.solves, ms: search.ms };
}
