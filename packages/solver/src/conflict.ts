// Naming the constraints that cannot hold together.
//
// planegcs names conflicts only sometimes, and its failure path needs heap that grows with the whole system: an
// inconsistent sketch of about 300 entities exhausts the module's fixed heap. So conflicts are named on small
// subsystems, never on the whole sketch:
//   1. planegcs-named constraints, when present, are the candidate set.
//   2. Otherwise seeds are the enabled constraints most violated at the drawn geometry (largest first). Each seed's
//      neighbourhood (constraints sharing an entity with the set so far, grown one step at a time, capped in size)
//      is solved on its own. The first inconsistent neighbourhood is reduced by a deletion filter.
//   3. The deletion filter only drops a constraint when the rest stays inconsistent, so the result is always a
//      conflict. It is `minimal` only when the filter ran to completion within the budget.
// Every subsystem solve counts against a time and a solve budget. A subsystem never includes the rest of the sketch,
// so the cost depends on the neighbourhood size, not on the sketch size.

import { allRows, maxResidual } from './equations';
import { lower } from './model';
import { build, destroy, readVariables, runSolve, type PgModule } from './planegcs';
import { VERIFY_TOL } from './geometry';
import type { Id, SketchConstraint, SketchEntity, SketchInput } from './types';

/** Constraints in one neighbourhood at most. Larger neighbourhoods are not solved. */
export const MAX_NEIGHBOURHOOD = 40;
/** Seeds tried before giving up. */
const MAX_SEEDS = 12;

export interface ConflictReport {
  /** Constraint ids that cannot all hold together, in sketch order. */
  readonly ids: Id[];
  /** True when the deletion filter completed. Then no constraint in `ids` can be removed while the rest stays inconsistent. */
  readonly minimal: boolean;
  readonly method: 'solver' | 'neighbourhood';
  readonly solves: number;
  readonly ms: number;
}

export interface ConflictBudget {
  readonly budgetMs: number;
  readonly maxSolves: number;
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
      // parallel, perpendicular, tangent, equal, concentric, collinear, angle: two entity ids.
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
    return this.solves >= this.budget.maxSolves || performance.now() - this.t0 > this.budget.budgetMs;
  }

  get ms(): number {
    return performance.now() - this.t0;
  }

  /** The sketch restricted to the entities the constraints depend on. */
  subsketch(cs: readonly SketchConstraint[]): SketchInput {
    const ids = closure(this.byId, cs.flatMap((c) => refsOf(c.constraint)));
    return { entities: this.sketch.entities.filter((e) => ids.has(e.id)), constraints: cs };
  }

  /** True when the constraints cannot all hold: no solve reaches the verification tolerance (dogleg, then LM). */
  inconsistent(cs: readonly SketchConstraint[]): boolean {
    this.solves++;
    const model = lower(this.subsketch(cs));
    for (const alg of ['dogleg', 'levenberg-marquardt'] as const) {
      const b = build(this.mod, model);
      runSolve(b, alg);
      const r = maxResidual(model, readVariables(b, model));
      destroy(b);
      if (r <= VERIFY_TOL) return false;
    }
    return true;
  }

  /** Deletion filter over an inconsistent set. Returns the kept set and whether the filter completed. */
  reduce(core: readonly SketchConstraint[]): { keep: SketchConstraint[]; complete: boolean } {
    let keep = [...core];
    for (const cand of core) {
      if (this.exhausted()) return { keep, complete: false };
      const trial = keep.filter((c) => c !== cand);
      if (trial.length < keep.length && this.inconsistent(trial)) keep = trial;
    }
    return { keep, complete: true };
  }

  refs(c: SketchConstraint): Set<Id> {
    return closure(this.byId, refsOf(c.constraint));
  }
}

/**
 * Names a conflict in a sketch whose full solve failed. `solverNamed` are the constraint ids planegcs reported (may be
 * empty). Returns null when no inconsistent subset is found within the budget.
 */
export function nameConflict(
  mod: PgModule,
  sketch: SketchInput,
  solverNamed: readonly Id[],
  budget: ConflictBudget,
): ConflictReport | null {
  const search = new Search(mod, sketch, budget);
  const enabled = sketch.constraints.filter((c) => c.enabled);
  const report = (keep: readonly SketchConstraint[], method: ConflictReport['method'], minimal: boolean): ConflictReport => ({
    ids: enabled.filter((c) => keep.includes(c)).map((c) => c.id),
    minimal,
    method,
    solves: search.solves,
    ms: search.ms,
  });

  if (solverNamed.length > 0) {
    const named = enabled.filter((c) => solverNamed.includes(c.id));
    if (named.length > 0 && search.inconsistent(named)) {
      const { keep, complete } = search.reduce(named);
      return report(keep, 'solver', complete);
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
        const r = refs.get(c)!;
        let shares = false;
        for (const id of r) if (ents.has(id)) { shares = true; break; }
        if (shares) added.push(c);
      }
      if (added.length === 0) break;
      if (set.length + added.length > MAX_NEIGHBOURHOOD) break;
      for (const c of added) {
        inSet.add(c);
        set.push(c);
        for (const id of refs.get(c)!) ents.add(id);
      }
      if (search.inconsistent(set)) {
        const { keep, complete } = search.reduce(set);
        return report(keep, 'neighbourhood', complete);
      }
    }
  }
  return null;
}
