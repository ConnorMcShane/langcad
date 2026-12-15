// Naming the constraints that cannot hold together.
//
// Evidence rule. A set of constraints is reported as conflicting only when the solver has positive local evidence:
//   1. the drawn start and RESTARTS perturbed starts, each run with dogleg and with Levenberg-Marquardt, all end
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
import { VERIFY_TOL } from './geometry';
import type { Id, SketchConstraint, SketchEntity, SketchInput } from './types';

/** Constraints in one checked set at most. Larger sets are not solved. */
export const MAX_NEIGHBOURHOOD = 40;
/** Seeds tried before giving up. */
const MAX_SEEDS = 12;
/** Perturbed starts tried after the drawn one, per check. */
export const RESTARTS = 4;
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

/** True when the gradient of the sum of squared residuals at v is near zero while the residual is not. */
export function stationaryAt(model: Model, v: Float64Array): boolean {
  const g = new Float64Array(model.nVars);
  let rn = 0;
  let jf = 0;
  for (const { row } of allRows(model, v)) {
    rn += row.value * row.value;
    for (let k = 0; k < row.cols.length; k++) {
      const val = row.vals[k]!;
      g[row.cols[k]!] = g[row.cols[k]!]! + row.value * val;
      jf += val * val;
    }
  }
  let gn = 0;
  for (const x of g) gn += x * x;
  return Math.sqrt(gn) <= STATIONARY_TOL * (1 + Math.sqrt(jf) * Math.sqrt(rn));
}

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

  /**
   * Evidence for a set: 'consistent' when some start converges, 'conflict' when none does and the best end point is
   * stationary, otherwise 'unknown'. The budget ends a check early with 'unknown'.
   */
  verdict(cs: readonly SketchConstraint[]): Verdict {
    const model = lower(this.subsketch(cs));
    const rnd = rng(cs.length * 7919 + 17);
    let best: { resid: number; v: Float64Array } | null = null;
    for (let k = 0; k <= RESTARTS; k++) {
      const m = k === 0 ? model : perturbedModel(model, rnd);
      for (const alg of ['dogleg', 'levenberg-marquardt'] as const) {
        if (this.exhausted()) return 'unknown';
        this.solves++;
        const b = build(this.mod, m);
        runSolve(b, alg);
        const v = readVariables(b, m);
        destroy(b);
        const r = maxResidual(model, v);
        if (r <= VERIFY_TOL) return 'consistent';
        if (!best || r < best.resid) best = { resid: r, v };
      }
    }
    return best && stationaryAt(model, best.v) ? 'conflict' : 'unknown';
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
