// The full solve: validate, lower, solve with planegcs, verify every residual on the returned geometry, then
// analyse rank, DOF, redundancy and mobility. The input sketch is never mutated. On any failure the result
// carries the input coordinates with `solved: false`, so the caller's geometry stays as it was.

import { analyse } from './analysis';
import { maxResidual } from './equations';
import { lower, type Model } from './model';
import { build, destroy, readVariables, runSolve, type PgModule } from './planegcs';
import { isValid, validateSketch } from './validate';
import type { Diagnostic, Id, Point2, SketchConstraint, SketchEntity, SketchInput, SolveResult, SolveStatus } from './types';

/** Acceptance threshold for residuals at a returned solution: mm for lengths, radians for angles, dimensionless for ratios. */
export const VERIFY_TOL = 1e-6;

const now = (): number => performance.now();

export function solveSketch(mod: PgModule, sketch: SketchInput): SolveResult {
  const t0 = now();
  const diagnostics: Diagnostic[] = validateSketch(sketch);
  if (!isValid(diagnostics)) {
    return failed(sketch, diagnostics, { lowerMs: 0, solveMs: 0, analyzeMs: 0, totalMs: now() - t0 });
  }

  const tl = now();
  const model = lower(sketch);
  const lowerMs = now() - tl;

  const ts = now();
  let built = build(mod, model);
  let run = runSolve(built, 'dogleg');
  let v = readVariables(built, model);
  let resid = maxResidual(model, v);
  let tagToCid = built.tagToCid;
  destroy(built);
  if (!(resid <= VERIFY_TOL)) {
    // Second attempt from the same start with Levenberg-Marquardt. Accepted only if it is no worse.
    built = build(mod, model);
    const run2 = runSolve(built, 'levenberg-marquardt');
    const v2 = readVariables(built, model);
    const r2 = maxResidual(model, v2);
    if (r2 <= resid) {
      run = run2;
      v = v2;
      resid = r2;
      tagToCid = built.tagToCid;
    }
    destroy(built);
  }
  const solveMs = now() - ts;

  const consistent = resid <= VERIFY_TOL;
  if (!consistent) {
    // planegcs names conflicts only sometimes. When it does not, isolate them from the sketch itself.
    const fromSolver = conflictIds(run.conflicting, tagToCid);
    const named = fromSolver.length > 0 ? fromSolver : isolateConflict(mod, sketch);
    return inconsistentResult(sketch, model, diagnostics, named, resid, v, { lowerMs, solveMs, t0 });
  }

  const ta = now();
  const an = analyse(model, v);
  const analyzeMs = now() - ta;

  const redundant = an.redundant;
  const partly = an.partlyRedundant;
  const dof = an.dof;

  let status: SolveStatus;
  if (redundant.length > 0 || partly.length > 0) status = 'over';
  else if (dof > 0) status = 'under';
  else status = 'fully';

  const out = [...diagnostics];
  for (const cid of redundant) {
    const sc = sketch.constraints.find((c) => c.id === cid);
    out.push({
      severity: 'warning',
      code: 'redundant',
      message: `Constraint '${cid}' (${describe(sc)}) is redundant: the other constraints already imply it. Deleting it does not change the sketch.`,
      constraintIds: [cid],
      entityIds: [],
    });
  }
  for (const cid of partly) {
    const sc = sketch.constraints.find((c) => c.id === cid);
    out.push({
      severity: 'warning',
      code: 'redundant',
      message: `Constraint '${cid}' (${describe(sc)}) is partly redundant: part of what it says is already implied by other constraints.`,
      constraintIds: [cid],
      entityIds: [],
    });
  }
  if (status === 'under') {
    const movable = an.mobility.filter((m) => m.movable).map((m) => m.entityId);
    const shown = movable.slice(0, 20);
    out.push({
      severity: 'info',
      code: 'under-constrained',
      message: `The sketch has ${dof} degree${dof === 1 ? '' : 's'} of freedom. Still movable: ${shown.join(', ')}${movable.length > shown.length ? ` and ${movable.length - shown.length} more` : ''}.`,
      constraintIds: [],
      entityIds: movable,
    });
  } else if (status === 'fully') {
    out.push({ severity: 'info', code: 'fully-constrained', message: 'The sketch is fully constrained: no entity can move without breaking a constraint.', constraintIds: [], entityIds: [] });
  }

  const { points, radii } = geometryOf(model, v);
  return {
    status,
    solved: true,
    dof,
    consistent: true,
    redundant,
    partlyRedundant: partly,
    conflicting: [],
    inactive: model.inactive,
    points,
    radii,
    mobility: an.mobility,
    residualMax: resid,
    diagnostics: out,
    timings: { lowerMs, solveMs, analyzeMs, totalMs: now() - t0 },
  };
}

export function describe(sc: SketchConstraint | undefined): string {
  if (!sc) return 'unknown';
  const k = sc.constraint;
  switch (k.kind) {
    case 'distance': return `distance ${k.value} mm`;
    case 'horizontalDistance': return `horizontal distance ${k.value} mm`;
    case 'verticalDistance': return `vertical distance ${k.value} mm`;
    case 'radius': return `radius ${k.value} mm`;
    case 'diameter': return `diameter ${k.value} mm`;
    case 'angle': return `angle ${((k.value * 180) / Math.PI).toFixed(3)} degrees`;
    default: return k.kind;
  }
}

/** Coordinates of every point and radius of every circle and arc, from a variable vector. */
export function geometryOf(model: Model, v: Float64Array): { points: Record<Id, Point2>; radii: Record<Id, number> } {
  const points: Record<Id, Point2> = {};
  for (const p of model.points) points[p.id] = { x: v[p.xi]!, y: v[p.xi + 1]! };
  const radii: Record<Id, number> = {};
  for (const c of model.curves) radii[c.id] = v[c.r]!;
  return { points, radii };
}

function inputGeometry(sketch: SketchInput): { points: Record<Id, Point2>; radii: Record<Id, number> } {
  const points: Record<Id, Point2> = {};
  const radii: Record<Id, number> = {};
  const byId = new Map<Id, SketchEntity>(sketch.entities.map((e) => [e.id, e] as const));
  for (const e of sketch.entities) {
    if (e.kind === 'point') points[e.id] = { x: e.x, y: e.y };
    if (e.kind === 'spline') {
      for (const cp of e.controlPoints) {
        const p = byId.get(cp);
        if (p && p.kind === 'point') points[cp] = { x: p.x, y: p.y };
      }
    }
    if (e.kind === 'circle') radii[e.id] = e.radius;
    if (e.kind === 'arc') {
      const c = byId.get(e.center), s = byId.get(e.start);
      if (c?.kind === 'point' && s?.kind === 'point') radii[e.id] = Math.hypot(s.x - c.x, s.y - c.y);
    }
  }
  return { points, radii };
}

/** Result for input that failed validation: nothing is solved, and the input coordinates are returned unchanged. */
function failed(sketch: SketchInput, diagnostics: Diagnostic[], timings: SolveResult['timings']): SolveResult {
  const g = inputGeometry(sketch);
  return {
    status: 'failed',
    solved: false,
    dof: null,
    consistent: true,
    redundant: [],
    partlyRedundant: [],
    conflicting: [],
    inactive: sketch.constraints.filter((c) => !c.enabled).map((c) => c.id),
    points: g.points,
    radii: g.radii,
    mobility: [],
    residualMax: NaN,
    diagnostics,
    timings,
  };
}

/** Maps planegcs constraint tags back to sketch constraint ids (arc rules report under the arc's id). */
function conflictIds(conflictTags: readonly string[], tagToCid: ReadonlyMap<string, string>): Id[] {
  const out: Id[] = [];
  for (const tag of conflictTags) {
    const raw = tagToCid.get(tag);
    if (raw === undefined) continue;
    const cid = raw.startsWith('#arc:') ? raw.slice('#arc:'.length) : raw;
    if (!out.includes(cid)) out.push(cid);
  }
  return out;
}

/** Largest residual of the sketch with only the given constraints enforced (dogleg, then Levenberg-Marquardt). */
function residualWith(mod: PgModule, sketch: SketchInput, cs: readonly SketchConstraint[]): number {
  const model = lower({ entities: sketch.entities, constraints: cs });
  let best = Infinity;
  for (const alg of ['dogleg', 'levenberg-marquardt'] as const) {
    const b = build(mod, model);
    runSolve(b, alg);
    best = Math.min(best, maxResidual(model, readVariables(b, model)));
    destroy(b);
    if (best <= VERIFY_TOL) break;
  }
  return best;
}

/** Solver calls allowed for isolating a conflict when planegcs does not name one. Bounds the cost on big sketches. */
const CONFLICT_BUDGET = 25;

/**
 * Names constraints that cannot hold together. The smallest inconsistent prefix of the enabled constraints is found by
 * bisection; its last constraint is necessary. A deletion filter then drops constraints whose removal keeps the set
 * inconsistent. Every intermediate set is inconsistent, so the result is always a conflict; it is minimal unless the
 * budget runs out first.
 */
function isolateConflict(mod: PgModule, sketch: SketchInput): Id[] {
  const enabled = sketch.constraints.filter((c) => c.enabled);
  const bad = (cs: readonly SketchConstraint[]) => residualWith(mod, sketch, cs) > VERIFY_TOL;
  if (!bad(enabled)) return [];
  let lo = 0;
  let hi = enabled.length;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (bad(enabled.slice(0, mid))) hi = mid;
    else lo = mid;
  }
  let keep = enabled.slice(0, hi);
  let budget = CONFLICT_BUDGET;
  const candidates = keep.slice(0, -1);
  for (const cand of candidates) {
    if (budget-- <= 0) break;
    const trial = keep.filter((c) => c !== cand);
    if (bad(trial)) keep = trial;
  }
  return keep.map((c) => c.id);
}

function inconsistentResult(
  sketch: SketchInput,
  model: Model,
  diagnostics: Diagnostic[],
  conflicting: Id[],
  resid: number,
  v: Float64Array,
  t: { lowerMs: number; solveMs: number; t0: number },
): SolveResult {
  const g = inputGeometry(sketch);
  const out = [...diagnostics];
  if (conflicting.length === 0) {
    out.push({
      severity: 'error',
      code: 'not-converged',
      message: `The solver could not find a geometry that satisfies all constraints (largest remaining error ${resid.toExponential(2)}). The sketch is left unchanged.`,
      constraintIds: [],
      entityIds: [],
    });
  } else {
    const names = conflicting.map((c) => `'${c}' (${describe(sketch.constraints.find((s) => s.id === c))})`);
    out.push({
      severity: 'error',
      code: 'conflict',
      message: `Constraints ${names.join(', ')} conflict: no geometry satisfies all of them together. Change the value of one, or delete one. The sketch is left unchanged.`,
      constraintIds: conflicting,
      entityIds: [],
    });
  }
  // Redundancy is a property of the Jacobian, so it is still reported. Conflicting constraints are excluded from it.
  const an = analyse(model, v);
  const redundant = an.redundant.filter((c) => !conflicting.includes(c));
  const partly = an.partlyRedundant.filter((c) => !conflicting.includes(c));
  const status: SolveStatus = conflicting.length > 0 ? 'over' : 'failed';
  return {
    status,
    solved: false,
    dof: null,
    consistent: false,
    redundant,
    partlyRedundant: partly,
    conflicting,
    inactive: model.inactive,
    points: g.points,
    radii: g.radii,
    mobility: [],
    residualMax: resid,
    diagnostics: out,
    timings: { lowerMs: t.lowerMs, solveMs: t.solveMs, analyzeMs: 0, totalMs: performance.now() - t.t0 },
  };
}
