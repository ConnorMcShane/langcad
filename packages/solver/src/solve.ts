// The full solve: validate, lower, solve with planegcs, verify every residual on the returned geometry, check that the
// geometry is not degenerate, then analyse rank, DOF, redundancy and mobility. The input sketch is never mutated. On
// any failure the result carries the input coordinates with `solved: false`, so the caller's geometry stays as it was.
//
// Status: 'over' only when constraints conflict; 'under' or 'fully' from the degrees of freedom. Harmless redundancy is
// reported in `redundant` and `partlyRedundant` and never changes the status.

import { analyse } from './analysis';
import { nameConflict, type ConflictBudget } from './conflict';
import { maxResidual } from './equations';
import { firstDegeneracy, MIN_SIZE, normaliseSweeps, VERIFY_TOL, type Degeneracy } from './geometry';
import { lower, type Model } from './model';
import { build, destroy, readVariables, runSolve, type PgModule, type PinSpec } from './planegcs';
import { isValid, validateSketch } from './validate';
import type { Diagnostic, Id, Point2, SketchConstraint, SketchEntity, SketchInput, SolveResult, SolveStatus } from './types';

export { VERIFY_TOL } from './geometry';

export interface SolveOptions {
  /**
   * Set by the host after the full planegcs solve aborted (WASM out of memory on an inconsistent system). The full solve
   * is skipped and the conflict is named on small subsystems only, on a fresh module.
   */
  readonly afterAbort?: boolean;
}

/** Time and solver-call budget for naming a conflict. Solves are on subsystems of at most MAX_NEIGHBOURHOOD constraints. */
export const CONFLICT_BUDGET: ConflictBudget = { budgetMs: 400, maxSolves: 60 };

const now = (): number => performance.now();

interface Attempt {
  readonly v: Float64Array;
  readonly resid: number;
  readonly conflicting: readonly string[];
  readonly tagToCid: ReadonlyMap<string, string>;
}

/** Dogleg from the drawn geometry, then Levenberg-Marquardt if the residual is not yet within tolerance. Keeps the better. */
function attempt(mod: PgModule, model: Model, pins: readonly PinSpec[], temporaryPins: boolean): Attempt {
  let best: Attempt | null = null;
  for (const alg of ['dogleg', 'levenberg-marquardt'] as const) {
    const b = build(mod, model, pins, temporaryPins);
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

export function solveSketch(mod: PgModule, sketch: SketchInput, options: SolveOptions = {}): SolveResult {
  const t0 = now();
  const diagnostics: Diagnostic[] = validateSketch(sketch);
  if (!isValid(diagnostics)) {
    return failed(sketch, diagnostics, { lowerMs: 0, solveMs: 0, analyzeMs: 0, totalMs: now() - t0 });
  }

  const tl = now();
  const model = lower(sketch);
  const lowerMs = now() - tl;

  const ts = now();
  let chosen: Attempt | null = null;
  let degenerate: Degeneracy | null = null;
  if (!options.afterAbort) {
    let a = attempt(mod, model, [], false);
    if (a.resid <= VERIFY_TOL) {
      normaliseSweeps(model, a.v as Float64Array);
      degenerate = firstDegeneracy(model, a.v);
      if (degenerate) {
        // The solver found a valid equation solution that collapses a curve (for example a slot without a radius
        // dimension). Retry with the drawn radii held by hard pins (soft pins were ignored by planegcs for arcs), which
        // keeps the solution near the drawing. The pins are not part of the verified sketch: the residuals are the sketch's.
        const pins = drawnRadiusPins(model, a.v);
        if (pins.length > 0) {
          const b = attempt(mod, model, pins, false);
          if (b.resid <= VERIFY_TOL) {
            normaliseSweeps(model, b.v as Float64Array);
            const d2 = firstDegeneracy(model, b.v);
            if (!d2) { a = b; degenerate = null; } else degenerate = d2;
          }
        }
      }
    }
    chosen = a;
  }
  const solveMs = now() - ts;

  if (!chosen || chosen.resid > VERIFY_TOL || degenerate) {
    const resid = chosen ? chosen.resid : NaN;
    if (degenerate && chosen && chosen.resid <= VERIFY_TOL) {
      return degenerateResult(sketch, model, diagnostics, degenerate, { lowerMs, solveMs, t0 });
    }
    return inconsistentResult(mod, sketch, model, diagnostics, chosen, resid, { lowerMs, solveMs, t0 });
  }

  const v = chosen.v;
  const ta = now();
  const an = analyse(model, v);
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

  const { points, radii } = geometryOf(model, v);
  return {
    status,
    solved: true,
    dof,
    consistent: true,
    redundant: an.redundant,
    partlyRedundant: an.partlyRedundant,
    conflicting: [],
    conflictMinimal: null,
    inactive: model.inactive,
    points,
    radii,
    mobility: an.mobility,
    residualMax: chosen.resid,
    diagnostics: out,
    timings: { lowerMs, solveMs, analyzeMs, totalMs: now() - t0 },
  };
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
    conflictMinimal: null,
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

interface Timing {
  readonly lowerMs: number;
  readonly solveMs: number;
  readonly t0: number;
}

function degenerateResult(sketch: SketchInput, model: Model, diagnostics: Diagnostic[], d: Degeneracy, t: Timing): SolveResult {
  const g = inputGeometry(sketch);
  return {
    status: 'failed',
    solved: false,
    dof: null,
    consistent: true,
    redundant: [],
    partlyRedundant: [],
    conflicting: [],
    conflictMinimal: null,
    inactive: model.inactive,
    points: g.points,
    radii: g.radii,
    mobility: [],
    residualMax: NaN,
    diagnostics: [
      ...diagnostics,
      {
        severity: 'error',
        code: 'degenerate-geometry',
        message: `The constraints can only be met by collapsing ${d.id} (${d.what}). The sketch is left unchanged. Give ${d.id} a size, or change the constraints that force it to zero.`,
        constraintIds: [],
        entityIds: [d.id],
      },
    ],
    timings: { lowerMs: t.lowerMs, solveMs: t.solveMs, analyzeMs: 0, totalMs: now() - t.t0 },
  };
}

/**
 * Result for a system with no verified solution. The conflict is named on small subsystems (conflict.ts). When the
 * caller says the full solve aborted, the redundancy analysis is skipped: there is no solution to analyse.
 */
function inconsistentResult(
  mod: PgModule,
  sketch: SketchInput,
  model: Model,
  diagnostics: Diagnostic[],
  chosen: Attempt | null,
  resid: number,
  t: Timing,
): SolveResult {
  const g = inputGeometry(sketch);
  const out = [...diagnostics];
  const fromSolver = chosen ? conflictIds(chosen.conflicting, chosen.tagToCid) : [];
  const report = nameConflict(mod, sketch, fromSolver, CONFLICT_BUDGET);
  const conflicting = report ? report.ids : [];
  if (!report) {
    out.push({
      severity: 'error',
      code: 'not-converged',
      message: `The solver could not find a geometry that satisfies all constraints (largest remaining error ${Number.isFinite(resid) ? resid.toExponential(2) : 'unknown'}). No conflicting set was found within the time limit. The sketch is left unchanged.`,
      constraintIds: [],
      entityIds: [],
    });
  } else {
    const names = conflicting.map((c) => `'${c}' (${describe(findConstraint(sketch, c))})`);
    const note = report.minimal ? '' : ' This set may include constraints that are not needed for the conflict, because the search ran out of time.';
    out.push({
      severity: 'error',
      code: 'conflict',
      message: `Constraints ${names.join(', ')} conflict: no geometry satisfies all of them together. Change the value of one, or delete one. The sketch is left unchanged.${note}`,
      constraintIds: conflicting,
      entityIds: [],
    });
  }
  return {
    status: conflicting.length > 0 ? 'over' : 'failed',
    solved: false,
    dof: null,
    consistent: false,
    redundant: [],
    partlyRedundant: [],
    conflicting,
    conflictMinimal: report ? report.minimal : null,
    inactive: model.inactive,
    points: g.points,
    radii: g.radii,
    mobility: [],
    residualMax: resid,
    diagnostics: out,
    timings: { lowerMs: t.lowerMs, solveMs: t.solveMs, analyzeMs: 0, totalMs: now() - t.t0 },
  };
}
