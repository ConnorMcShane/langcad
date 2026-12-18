// The full solve, following ADR-009. In order:
//   1. validate the input;
//   2. exact rules (rules.ts): a proved conflict gives status 'over', named by the rule, with no solver call;
//   3. planegcs from the drawn geometry, with perturbed restarts, verifying every residual on the returned geometry and
//      rejecting collapsed geometry; if a dimension changed since the last solve and the direct solve fails, the new
//      value is stepped in from the old one;
//   4. otherwise status 'failed' with suspects: a likely cause, labelled as such, never a proof.
// Every planegcs call is checked against the wall-time budget and against a newer request, so a solve stops between
// calls. The input sketch is never mutated, and a failed solve returns the input coordinates (`solved: false`).

import { analyse } from './analysis';
import { allRows, maxResidual } from './equations';
import { firstDegeneracy, MIN_SIZE, normaliseSweeps, VERIFY_TOL, type Degeneracy } from './geometry';
import { lower, type Model } from './model';
import { build, destroy, readVariables, runSolve, type PgModule, type PinSpec } from './planegcs';
import { findProof, type Proof } from './rules';
import { SKETCH_ORIGIN_ID, type EllipseShape } from './types';
import { perturbedModel, rng } from './starts';
import { isValid, validateSketch } from './validate';
import type {
  Diagnostic,
  Id,
  Point2,
  SketchConstraint,
  SketchEntity,
  SketchInput,
  SolveResult,
  SolveStatus,
  SolveTimings,
  Suspect,
} from './types';

export { VERIFY_TOL } from './geometry';

export interface SolveOptions {
  /** Set by the host after a WASM abort: the planegcs solve is skipped, and the result explains the failure. */
  readonly afterAbort?: boolean;
  /** Constraint ids just added or edited. They rank first among suspects. */
  readonly changed?: readonly Id[];
  /** The sketch as it was last solved. Dimensions that differ from it are stepped in if the direct solve fails. */
  readonly previous?: SketchInput;
  /** Returns true when a newer request has replaced this one. Checked between solver calls. */
  readonly superseded?: () => boolean;
  /** Wall-time bound in milliseconds. Default: budgetFor(sketch). */
  readonly budgetMs?: number;
}

/** Perturbed starts tried after the drawn geometry, when that does not converge. */
const SOLVE_RESTARTS = 4;
/** Steps used to move a dimension from its old value to its new one, when the direct solve fails. */
const STEPS = 4;
/** Wall-time budget per 100 entities (at least one unit). */
const MS_PER_100_ENTITIES = 300;
const MAX_SUSPECTS = 5;

const now = (): number => performance.now();

/** Wall-time budget for a sketch: 300 ms for up to 100 entities, scaled up in steps of 100 above that. */
export function budgetFor(sketch: SketchInput): number {
  return MS_PER_100_ENTITIES * Math.max(1, Math.ceil(sketch.entities.length / 100));
}

/** Thrown between solver calls when the solve must stop. Caught by solveSketch and turned into a result. */
class StopSignal extends Error {
  constructor(readonly reason: 'superseded' | 'time-limit') {
    super(reason);
  }
}

class Budget {
  private readonly deadline: number;
  constructor(
    readonly budgetMs: number,
    private readonly superseded?: () => boolean,
  ) {
    this.deadline = now() + budgetMs;
  }
  check(): void {
    if (this.superseded?.()) throw new StopSignal('superseded');
    if (now() > this.deadline) throw new StopSignal('time-limit');
  }
}

interface Attempt {
  readonly v: Float64Array;
  readonly resid: number;
  readonly conflicting: readonly string[];
  readonly tagToCid: ReadonlyMap<string, string>;
}

/** Dogleg from the given start, then Levenberg-Marquardt if the residual is not yet within tolerance. Keeps the better. */
function attempt(mod: PgModule, model: Model, pins: readonly PinSpec[], budget: Budget): Attempt {
  let best: Attempt | null = null;
  for (const alg of ['dogleg', 'levenberg-marquardt'] as const) {
    budget.check();
    const b = build(mod, model, pins, false);
    const run = runSolve(b, alg);
    const v = readVariables(b, model);
    const cur: Attempt = { v, resid: maxResidual(model, v), conflicting: run.conflicting, tagToCid: b.tagToCid };
    destroy(b);
    if (!best || cur.resid <= best.resid) best = cur;
    if (best.resid <= VERIFY_TOL) break;
  }
  return best!;
}

/** Temporary radius pins at the drawn radius of every curve whose radius collapsed, so the retry stays near the drawing. */
function drawnRadiusPins(model: Model, v: Float64Array): PinSpec[] {
  const pins: PinSpec[] = [];
  model.curves.forEach((c, i) => {
    if (!(v[c.r]! >= MIN_SIZE)) {
      pins.push({ kind: 'radius', name: `__drawn_r_${i}`, curve: i, value: model.x0[c.r]! });
    }
  });
  return pins;
}

interface Core {
  /** The best attempt, or null when no planegcs call was made. */
  readonly chosen: Attempt | null;
  /** A verified solution that collapses a curve: not a valid solution. */
  readonly degenerate: Degeneracy | null;
  /** True when a verified, non-degenerate solution was found. */
  readonly ok: boolean;
}

/** Solves one model from its drawn geometry, with restarts and the drawn-radius retry. */
function solveCore(mod: PgModule, model: Model, budget: Budget, afterAbort: boolean): Core {
  if (afterAbort) return { chosen: null, degenerate: null, ok: false };
  let a = attempt(mod, model, [], budget);
  const rnd = rng(4242);
  for (let k = 0; a.resid > VERIFY_TOL && k < SOLVE_RESTARTS; k++) {
    budget.check();
    const b = attempt(mod, perturbedModel(model, rnd), [], budget);
    if (b.resid < a.resid) a = b;
  }
  if (a.resid > VERIFY_TOL) return { chosen: a, degenerate: null, ok: false };
  normaliseSweeps(model, a.v as Float64Array);
  const degenerate = firstDegeneracy(model, a.v);
  if (!degenerate) return { chosen: a, degenerate: null, ok: true };
  // The equations hold but a curve collapsed (for example a slot without a radius dimension). Retry with the drawn radii
  // held by hard pins (soft pins were ignored by planegcs for arcs). The pins are not part of the verified sketch.
  const pins = drawnRadiusPins(model, a.v);
  if (pins.length > 0) {
    budget.check();
    const b = attempt(mod, model, pins, budget);
    if (b.resid <= VERIFY_TOL) {
      normaliseSweeps(model, b.v as Float64Array);
      const d2 = firstDegeneracy(model, b.v);
      if (!d2) return { chosen: b, degenerate: null, ok: true };
    }
  }
  return { chosen: a, degenerate, ok: false };
}

// ---------------------------------------------------------------------------------------------------------------------
// Dimension stepping

const DIMENSION_KINDS = new Set(['distance', 'horizontalDistance', 'verticalDistance', 'radius', 'diameter', 'angle']);

interface DimensionChange {
  readonly id: Id;
  readonly from: number;
  readonly to: number;
}

/** Dimensions that differ between the last solved sketch and this one, matched by constraint id. */
function dimensionChanges(prev: SketchInput, cur: SketchInput): DimensionChange[] {
  const before = new Map<Id, SketchConstraint>(prev.constraints.map((c) => [c.id, c] as const));
  const out: DimensionChange[] = [];
  for (const c of cur.constraints) {
    if (!c.enabled || !DIMENSION_KINDS.has(c.constraint.kind)) continue;
    const p = before.get(c.id);
    if (!p || !p.enabled || p.constraint.kind !== c.constraint.kind) continue;
    const from = (p.constraint as { value: number }).value;
    const to = (c.constraint as { value: number }).value;
    if (Math.abs(to - from) > 1e-12 * Math.max(1, Math.abs(to), Math.abs(from))) out.push({ id: c.id, from, to });
  }
  return out;
}

function withValues(sketch: SketchInput, values: ReadonlyMap<Id, number>): SketchInput {
  return {
    ...sketch,
    constraints: sketch.constraints.map((c) =>
      values.has(c.id)
        ? ({ ...c, constraint: { ...c.constraint, value: values.get(c.id)! } } as SketchConstraint)
        : c,
    ),
  };
}

/** The sketch with each point and circle moved to its solved position and radius. Arcs take their radius from points. */
function applyGeometry(sketch: SketchInput, model: Model, v: Float64Array): SketchInput {
  const xy = new Map(model.points.map((p) => [p.id, { x: v[p.xi]!, y: v[p.xi + 1]! }] as const));
  const rad = new Map(model.curves.filter((c) => c.kind === 'circle').map((c) => [c.id, v[c.r]!] as const));
  const entities: SketchEntity[] = sketch.entities.map((e) => {
    if (e.kind === 'point' && xy.has(e.id)) return { ...e, x: xy.get(e.id)!.x, y: xy.get(e.id)!.y };
    if (e.kind === 'circle' && rad.has(e.id)) return { ...e, radius: rad.get(e.id)! };
    return e;
  });
  return { ...sketch, entities };
}

// ---------------------------------------------------------------------------------------------------------------------
// Entry point

export function solveSketch(mod: PgModule, sketch: SketchInput, options: SolveOptions = {}): SolveResult {
  const t0 = now();
  const diagnostics: Diagnostic[] = validateSketch(sketch);
  if (!isValid(diagnostics)) {
    return failed(sketch, diagnostics, { lowerMs: 0, solveMs: 0, analyzeMs: 0, totalMs: now() - t0 });
  }
  const budget = new Budget(options.budgetMs ?? budgetFor(sketch), options.superseded);
  try {
    budget.check();
    const proof = findProof(sketch);
    if (proof) return overResult(sketch, diagnostics, proof, now() - t0);
    return solveOrExplain(mod, sketch, options, budget, diagnostics, t0);
  } catch (e) {
    if (e instanceof StopSignal) return stoppedResult(sketch, diagnostics, e.reason, budget.budgetMs, now() - t0);
    throw e;
  }
}

function solveOrExplain(
  mod: PgModule,
  sketch: SketchInput,
  options: SolveOptions,
  budget: Budget,
  diagnostics: Diagnostic[],
  t0: number,
): SolveResult {
  const afterAbort = options.afterAbort ?? false;
  const tl = now();
  const model0 = lower(sketch);
  const lowerMs = now() - tl;

  const ts = now();
  let step = { sketch, model: model0, core: solveCore(mod, model0, budget, afterAbort) };
  if (!step.core.ok && !afterAbort && options.previous) {
    const changes = dimensionChanges(options.previous, sketch);
    if (changes.length > 0) {
      // Each step solves from the geometry the previous step reached, so the solver follows the dimension.
      let base = sketch;
      for (let k = 1; k <= STEPS; k++) {
        const values = new Map(changes.map((c) => [c.id, c.from + ((c.to - c.from) * k) / STEPS] as const));
        const s2 = withValues(base, values);
        const m2 = lower(s2);
        const core = solveCore(mod, m2, budget, false);
        step = { sketch: s2, model: m2, core };
        if (!core.ok || !core.chosen) break;
        base = applyGeometry(s2, m2, core.chosen.v as Float64Array);
      }
    }
  }
  const solveMs = now() - ts;

  if (step.core.ok && step.core.chosen) {
    return solvedResult(sketch, step.model, step.core.chosen, diagnostics, { lowerMs, solveMs, t0 });
  }
  return failedSolve(sketch, step.model, step.core, options, diagnostics, { lowerMs, solveMs, t0 });
}

// ---------------------------------------------------------------------------------------------------------------------
// Results

function solvedResult(
  sketch: SketchInput,
  model: Model,
  chosen: Attempt,
  diagnostics: Diagnostic[],
  t: { lowerMs: number; solveMs: number; t0: number },
): SolveResult {
  const ta = now();
  const an = analyse(model, chosen.v);
  const analyzeMs = now() - ta;
  const dof = an.dof;
  const status: SolveStatus = dof > 0 ? 'under' : 'fully';

  const out = [...diagnostics];
  for (const cid of an.redundant) {
    out.push({
      severity: 'warning',
      code: 'redundant',
      message: `Constraint '${cid}' (${describe(findConstraint(sketch, cid))}) is redundant: the other constraints already imply it. Deleting it does not change the sketch.`,
      constraintIds: [cid],
      entityIds: [],
    });
  }
  for (const cid of an.partlyRedundant) {
    out.push({
      severity: 'warning',
      code: 'redundant',
      message: `Constraint '${cid}' (${describe(findConstraint(sketch, cid))}) is partly redundant: part of what it says is already implied by other constraints.`,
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
  } else {
    out.push({ severity: 'info', code: 'fully-constrained', message: 'The sketch is fully constrained: no entity can move without breaking a constraint.', constraintIds: [], entityIds: [] });
  }

  const { points, radii, ellipses } = geometryOf(model, chosen.v);
  return {
    status,
    solved: true,
    dof,
    consistent: true,
    redundant: an.redundant,
    partlyRedundant: an.partlyRedundant,
    conflicting: [],
    suspects: [],
    inactive: model.inactive,
    points,
    radii,
    ellipses,
    mobility: an.mobility,
    residualMax: chosen.resid,
    diagnostics: out,
    timings: { lowerMs: t.lowerMs, solveMs: t.solveMs, analyzeMs, totalMs: now() - t.t0 },
  };
}

/** Status 'over', from a proof. Nothing is solved: the input coordinates are returned unchanged. */
function overResult(sketch: SketchInput, diagnostics: Diagnostic[], proof: Proof, totalMs: number): SolveResult {
  const names = proof.ids.map((c) => `'${c}' (${describe(findConstraint(sketch, c))})`);
  const model = lower(sketch);
  const g = inputGeometry(sketch);
  return {
    status: 'over',
    solved: false,
    dof: null,
    consistent: false,
    redundant: [],
    partlyRedundant: [],
    conflicting: proof.ids,
    suspects: [],
    inactive: model.inactive,
    points: g.points,
    radii: g.radii,
    ellipses: g.ellipses,
    mobility: [],
    residualMax: maxResidual(model, model.x0),
    diagnostics: [
      ...diagnostics,
      {
        severity: 'error',
        code: 'conflict',
        message: `Constraints ${names.join(', ')} cannot all hold. ${proof.reason} Change the value of one, or delete one. The sketch is left unchanged.`,
        constraintIds: proof.ids,
        entityIds: [],
      },
    ],
    timings: { lowerMs: 0, solveMs: 0, analyzeMs: 0, totalMs },
  };
}

function failedSolve(
  sketch: SketchInput,
  model: Model,
  core: Core,
  options: SolveOptions,
  diagnostics: Diagnostic[],
  t: { lowerMs: number; solveMs: number; t0: number },
): SolveResult {
  const suspects = suspectsOf(sketch, model, core.chosen, options.changed ?? []);
  const g = inputGeometry(sketch);
  const out = [...diagnostics];
  const resid = core.chosen ? core.chosen.resid : NaN;
  if (core.degenerate) {
    out.push({
      severity: 'error',
      code: 'degenerate-geometry',
      message: `The best solution found collapses ${core.degenerate.id} (${core.degenerate.what}), which is not a valid solution. This does not prove a conflict. The sketch is left unchanged.`,
      constraintIds: suspects.map((s) => s.id),
      entityIds: [core.degenerate.id],
    });
  } else if (!core.chosen) {
    out.push({
      severity: 'error',
      code: 'solver-error',
      message: `The solver stopped unexpectedly on this sketch, so it could not solve it. This does not prove a conflict. The sketch is left unchanged.`,
      constraintIds: suspects.map((s) => s.id),
      entityIds: [],
    });
  } else {
    out.push({
      severity: 'error',
      code: 'not-converged',
      message: `The solver did not converge from the drawn geometry or from ${SOLVE_RESTARTS} other starting positions${Number.isFinite(resid) ? ` (largest remaining error ${resid.toExponential(2)})` : ''}. This does not prove a conflict. The sketch is left unchanged.`,
      constraintIds: suspects.map((s) => s.id),
      entityIds: [],
    });
  }
  return {
    status: 'failed',
    solved: false,
    dof: null,
    consistent: true,
    redundant: [],
    partlyRedundant: [],
    conflicting: [],
    suspects,
    inactive: model.inactive,
    points: g.points,
    radii: g.radii,
    ellipses: g.ellipses,
    mobility: [],
    residualMax: resid,
    diagnostics: out,
    timings: { lowerMs: t.lowerMs, solveMs: t.solveMs, analyzeMs: 0, totalMs: now() - t.t0 },
  };
}

/**
 * Likely causes of a failed solve, ranked: constraints the caller changed, then the constraints the solver reported as
 * unsatisfied, then the constraints with the largest remaining error. These are guesses, not proofs.
 */
function suspectsOf(sketch: SketchInput, model: Model, chosen: Attempt | null, changed: readonly Id[]): Suspect[] {
  const enabled = new Set(sketch.constraints.filter((c) => c.enabled).map((c) => c.id));
  const out: Suspect[] = [];
  const seen = new Set<Id>();
  const add = (id: Id, reason: string) => {
    if (!enabled.has(id) || seen.has(id)) return;
    seen.add(id);
    out.push({ id, reason });
  };
  for (const id of changed) add(id, 'changed in this edit');
  if (chosen) {
    for (const id of conflictIds(chosen.conflicting, chosen.tagToCid)) add(id, 'unsatisfied together with the others');
    const err = new Map<Id, number>();
    for (const { cid, row } of allRows(model, chosen.v)) {
      const id = cid.startsWith('#arc:') ? cid.slice('#arc:'.length) : cid;
      err.set(id, Math.max(err.get(id) ?? 0, Math.abs(row.value)));
    }
    [...err.entries()]
      .filter(([, e]) => e > VERIFY_TOL)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .forEach(([id]) => add(id, 'still off by the most after the solve'));
  }
  return out.slice(0, MAX_SUSPECTS);
}

/** Result when the solve was stopped between solver calls. The sketch is unchanged. */
function stoppedResult(sketch: SketchInput, diagnostics: Diagnostic[], reason: 'superseded' | 'time-limit', budgetMs: number, totalMs: number): SolveResult {
  const g = inputGeometry(sketch);
  const message =
    reason === 'superseded'
      ? 'A newer edit replaced this solve before it finished. This does not prove anything about the sketch. The sketch is left unchanged.'
      : `The solve stopped at its time limit (${budgetMs} ms) before it could decide. This does not prove a conflict. The sketch is left unchanged.`;
  return {
    status: 'failed',
    solved: false,
    dof: null,
    consistent: true,
    redundant: [],
    partlyRedundant: [],
    conflicting: [],
    suspects: [],
    inactive: sketch.constraints.filter((c) => !c.enabled).map((c) => c.id),
    points: g.points,
    radii: g.radii,
    ellipses: g.ellipses,
    mobility: [],
    residualMax: NaN,
    diagnostics: [
      ...diagnostics,
      reason === 'superseded'
        ? { severity: 'info', code: 'superseded', message, constraintIds: [], entityIds: [] }
        : { severity: 'error', code: 'time-limit', message, constraintIds: [], entityIds: [] },
    ],
    timings: { lowerMs: 0, solveMs: 0, analyzeMs: 0, totalMs },
  };
}

/** The result for a request replaced by a newer one before it started. */
export function supersededResult(sketch: SketchInput): SolveResult {
  return stoppedResult(sketch, [], 'superseded', 0, 0);
}

function findConstraint(sketch: SketchInput, id: Id): SketchConstraint | undefined {
  return sketch.constraints.find((c) => c.id === id);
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
export function geometryOf(model: Model, v: Float64Array): { points: Record<Id, Point2>; radii: Record<Id, number>; ellipses: Record<Id, EllipseShape> } {
  const points: Record<Id, Point2> = {};
  // The origin is not an entity, so it is not reported.
  for (const p of model.points) if (p.id !== SKETCH_ORIGIN_ID) points[p.id] = { x: v[p.xi]!, y: v[p.xi + 1]! };
  const radii: Record<Id, number> = {};
  for (const c of model.curves) radii[c.id] = v[c.r]!;
  const ellipses: Record<Id, EllipseShape> = {};
  for (const el of model.ellipses) ellipses[el.id] = { majorRadius: v[el.a]!, minorRadius: v[el.b]!, rotation: v[el.t]! };
  return { points, radii, ellipses };
}

function inputGeometry(sketch: SketchInput): { points: Record<Id, Point2>; radii: Record<Id, number>; ellipses: Record<Id, EllipseShape> } {
  const points: Record<Id, Point2> = {};
  const radii: Record<Id, number> = {};
  const ellipses: Record<Id, EllipseShape> = {};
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
    if (e.kind === 'ellipse') ellipses[e.id] = { majorRadius: e.majorRadius, minorRadius: e.minorRadius, rotation: e.rotation };
    if (e.kind === 'arc') {
      const c = byId.get(e.center), s = byId.get(e.start);
      if (c?.kind === 'point' && s?.kind === 'point') radii[e.id] = Math.hypot(s.x - c.x, s.y - c.y);
    }
  }
  return { points, radii, ellipses };
}

/** Result for input that failed validation: nothing is solved, and the input coordinates are returned unchanged. */
function failed(sketch: SketchInput, diagnostics: Diagnostic[], t: SolveTimings): SolveResult {
  const g = inputGeometry(sketch);
  return {
    status: 'failed',
    solved: false,
    dof: null,
    consistent: true,
    redundant: [],
    partlyRedundant: [],
    conflicting: [],
    suspects: [],
    inactive: sketch.constraints.filter((c) => !c.enabled).map((c) => c.id),
    points: g.points,
    radii: g.radii,
    ellipses: g.ellipses,
    mobility: [],
    residualMax: NaN,
    diagnostics,
    timings: t,
  };
}

/** Maps planegcs constraint tags back to sketch constraint ids (arc rules report under the arc's id). */
function conflictIds(conflictTags: readonly string[], tagToCid: ReadonlyMap<string, string>): Id[] {
  const out: Id[] = [];
  for (const tag of conflictTags) {
    const raw = tagToCid.get(tag);
    if (raw === undefined) continue;
    // The origin's implicit row is never a user constraint, so it is not reported.
    if (raw === '#origin') continue;
    const cid = raw.startsWith('#arc:') ? raw.slice('#arc:'.length) : raw;
    if (!out.includes(cid)) out.push(cid);
  }
  return out;
}
