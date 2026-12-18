// The mapping between the document's sketch contract (SketchSolver, packages/document) and the solver package's input and
// output (packages/solver). Pure: no worker, no React, no document imports beyond the contract types.
//
// Both directions are here, and both are tested (sketch-solver-mapping.test.ts):
//   toSolverSketch    a SolveRequest becomes a SketchInput. Every entity and constraint kind of the contract is mapped by
//                     name. A kind the solver cannot express is refused with SketchUnsupported, never dropped.
//   fromSolverResult  a solver SolveResult becomes the contract's SolveResult. Solver statuses map to contract statuses,
//                     diagnostics map by code, and suspects stay suspects. Every id in the result must be an id of the
//                     request; a result that names anything else is an error, not a guess.
//
// Ids are the document's ids in both directions. Nothing is renamed.

import type {
  SolveDiagnostic,
  SolveRequest,
  SolveResult,
  SolveStatus,
  SolverConstraint,
  SolverConstraintKind,
  SolverEntity,
  SolverPointSel,
} from '@cad/document';
import type { ConstraintKind, Diagnostic, DiagnosticCode, EntityMobility, PointSel, SketchConstraint, SketchEntity, SketchInput, SolveResult as SolverResult } from '@cad/solver';

/** The error the document layer recognises by name for a sketch the solver cannot handle. */
export function sketchUnsupported(reason: string): Error & { name: 'SketchUnsupported'; reason: string } {
  return Object.assign(new Error(reason), { name: 'SketchUnsupported' as const, reason });
}

function sel(s: SolverPointSel): PointSel {
  return { entity: s.entity, point: s.point };
}

function entityToSolver(e: SolverEntity): SketchEntity {
  const construction = e.construction ? { construction: true } : {};
  switch (e.kind) {
    case 'point':
      return { id: e.id, kind: 'point', x: e.x, y: e.y, ...construction };
    case 'line':
      return { id: e.id, kind: 'line', start: e.start, end: e.end, ...construction };
    case 'circle':
      return { id: e.id, kind: 'circle', center: e.center, radius: e.radius, ...construction };
    case 'arc':
      return { id: e.id, kind: 'arc', center: e.center, start: e.start, end: e.end, ...construction };
    case 'spline':
      return { id: e.id, kind: 'spline', controlPoints: [...e.controlPoints], ...construction };
    case 'ellipse':
      return { id: e.id, kind: 'ellipse', center: e.center, majorRadius: e.majorRadius, minorRadius: e.minorRadius, rotation: e.rotation, ...construction };
  }
  // A kind from a newer document: refused by name.
  throw sketchUnsupported(`${(e as { kind: string }).kind} entities are not supported by the sketch solver`);
}

function constraintToSolver(k: SolverConstraintKind): ConstraintKind {
  switch (k.kind) {
    case 'coincident':
      return { kind: 'coincident', a: sel(k.a), b: sel(k.b) };
    case 'horizontal':
      return { kind: 'horizontal', line: k.line };
    case 'vertical':
      return { kind: 'vertical', line: k.line };
    case 'parallel':
      return { kind: 'parallel', a: k.a, b: k.b };
    case 'perpendicular':
      return { kind: 'perpendicular', a: k.a, b: k.b };
    case 'tangent':
      return k.internal === undefined ? { kind: 'tangent', a: k.a, b: k.b } : { kind: 'tangent', a: k.a, b: k.b, internal: k.internal };
    case 'equal':
      return { kind: 'equal', a: k.a, b: k.b };
    case 'concentric':
      return { kind: 'concentric', a: k.a, b: k.b };
    case 'midpoint':
      return { kind: 'midpoint', point: sel(k.point), line: k.line };
    case 'symmetric':
      return { kind: 'symmetric', a: sel(k.a), b: sel(k.b), about: typeof k.about === 'string' ? k.about : sel(k.about) };
    case 'collinear':
      return { kind: 'collinear', a: k.a, b: k.b };
    case 'fixed':
      return { kind: 'fixed', point: sel(k.point) };
    case 'distance':
      return { kind: 'distance', a: sel(k.a), b: sel(k.b), value: k.value };
    case 'horizontalDistance':
      return { kind: 'horizontalDistance', a: sel(k.a), b: sel(k.b), value: k.value };
    case 'verticalDistance':
      return { kind: 'verticalDistance', a: sel(k.a), b: sel(k.b), value: k.value };
    case 'angle':
      return { kind: 'angle', a: k.a, b: k.b, value: k.value };
    case 'radius':
      return { kind: 'radius', entity: k.entity, value: k.value };
    case 'diameter':
      return { kind: 'diameter', entity: k.entity, value: k.value };
    // P3-03. A point to line size is the solver's distance to a line; two lines are its distance between lines (the solver
    // makes them parallel); a point on a curve is the solver's coincidence with a curve.
    case 'distanceToLine':
      return { kind: 'distance', a: sel(k.a), line: k.line, value: k.value };
    case 'distanceBetweenLines':
      return { kind: 'distance', a: k.a, b: k.b, value: k.value };
    case 'pointOnCurve':
      return { kind: 'coincident', a: sel(k.point), curve: k.curve };
  }
  // A kind the contract does not know (a newer document): refused by name, never dropped.
  throw sketchUnsupported(`the constraint kind '${(k as { kind: string }).kind}' is not supported by the sketch solver`);
}

/** The solver's input for one document request. Every constraint in a request is enabled. Throws SketchUnsupported. */
export function toSolverSketch(request: SolveRequest): SketchInput {
  const entities = request.entities.map(entityToSolver);
  const constraints: SketchConstraint[] = request.constraints.map((c: SolverConstraint) => ({ id: c.id, enabled: true, constraint: constraintToSolver(c.constraint) }));
  return { entities, constraints };
}

/** Diagnostic codes the contract carries. Others are informational and are not part of the contract's answer. */
const DIAGNOSTIC_CODE: Partial<Record<DiagnosticCode, SolveDiagnostic['code']>> = {
  conflict: 'CONFLICT',
  redundant: 'REDUNDANT',
  'not-converged': 'NOT_CONVERGED',
  'verification-failed': 'NOT_CONVERGED',
  'degenerate-geometry': 'NOT_CONVERGED',
  'solver-error': 'NOT_CONVERGED',
  'invalid-reference': 'INVALID_INPUT',
  'invalid-combination': 'INVALID_INPUT',
  'invalid-value': 'INVALID_INPUT',
  'arc-mismatch': 'INVALID_INPUT',
  'time-limit': 'TIME_LIMIT',
};

/** Why an input error is invalid, for the document's plain sentence. */
const INPUT_CAUSE: Partial<Record<DiagnosticCode, NonNullable<SolveDiagnostic['cause']>>> = {
  'invalid-reference': 'reference',
  'invalid-combination': 'combination',
  'invalid-value': 'value',
  'arc-mismatch': 'arc-endpoints',
};

function statusOf(res: SolverResult): SolveStatus {
  if (res.status === 'over') return 'conflicting';
  if (res.status === 'failed') return 'failed';
  return res.redundant.length > 0 || res.partlyRedundant.length > 0 ? 'redundant' : 'solved';
}

/** Thrown when a result names an id the request did not contain. That is a fault in the mapping, not a result. */
function unknownId(kind: string, id: string): Error {
  return new Error(`the sketch solver named ${kind} '${id}', which is not in the sketch that was sent`);
}

/**
 * The contract's result for a request. Ids are checked against the request: the solver may not invent one.
 * A failed solve keeps its suspects as suspects. Conflicts come only from a proved `over` status.
 */
export function fromSolverResult(res: SolverResult, request: SolveRequest): SolveResult {
  const constraintIds = new Set(request.constraints.map((c) => c.id));
  const entityIds = new Set(request.entities.map((e) => e.id));
  const checkConstraint = (id: string): string => {
    if (!constraintIds.has(id)) throw unknownId('constraint', id);
    return id;
  };
  const checkEntity = (id: string): string => {
    if (!entityIds.has(id)) throw unknownId('entity', id);
    return id;
  };
  const status = statusOf(res);

  const diagnostics: SolveDiagnostic[] = [];
  for (const d of res.diagnostics as readonly Diagnostic[]) {
    const code = DIAGNOSTIC_CODE[d.code];
    // An arc-mismatch warning is an accepted arc. Only the error (end points far off the radius) is an input error.
    if (!code || (d.code === 'arc-mismatch' && d.severity !== 'error')) continue;
    const cause = INPUT_CAUSE[d.code];
    diagnostics.push({
      code,
      message: d.message,
      constraints: d.constraintIds.map(checkConstraint),
      ...(d.entityIds.length > 0 ? { entities: d.entityIds.map(checkEntity) } : {}),
      ...(cause ? { cause } : {}),
    });
  }
  // Partly redundant constraints are redundancy findings too. They are reported, but not as fully redundant.
  for (const id of res.partlyRedundant) {
    if (!diagnostics.some((d) => d.code === 'REDUNDANT' && d.constraints.includes(checkConstraint(id)))) {
      diagnostics.push({ code: 'REDUNDANT', message: `Constraint '${id}' is partly redundant: part of what it says is already implied by other constraints.`, constraints: [id] });
    }
  }

  const mobility: Record<string, number> = {};
  for (const m of res.mobility as readonly EntityMobility[]) {
    if (!entityIds.has(m.entityId)) throw unknownId('entity', m.entityId);
    mobility[m.entityId] = m.freeDof;
  }

  const points: Record<string, { x: number; y: number }> = {};
  for (const [id, p] of Object.entries(res.points)) {
    if (!entityIds.has(id)) throw unknownId('point', id);
    points[id] = { x: p.x, y: p.y };
  }
  const radii: Record<string, number> = {};
  for (const [id, r] of Object.entries(res.radii)) {
    if (!entityIds.has(id)) throw unknownId('radius', id);
    radii[id] = r;
  }
  // P8-07. The solved shape of each ellipse. Its centre is in `points`.
  const ellipses: Record<string, { majorRadius: number; minorRadius: number; rotation: number }> = {};
  for (const [id, shape] of Object.entries(res.ellipses)) {
    if (!entityIds.has(id)) throw unknownId('ellipse', id);
    ellipses[id] = { majorRadius: shape.majorRadius, minorRadius: shape.minorRadius, rotation: shape.rotation };
  }

  const out: SolveResult = {
    status,
    dof: status === 'conflicting' || status === 'failed' ? -1 : (res.dof ?? -1),
    points,
    radii,
    ellipses,
    redundant: res.redundant.map(checkConstraint),
    conflicting: status === 'conflicting' ? res.conflicting.map(checkConstraint) : [],
    diagnostics,
    mobility,
  };
  if (status === 'failed') {
    return { ...out, suspects: res.suspects.map((s) => ({ id: checkConstraint(s.id), reason: s.reason })) };
  }
  return out;
}
