// INTERIM sketch solver. It does not solve anything. Until packages/solver (planegcs) lands, this is the
// SketchSolver the app injects, and it is named for what it is.
//
// It accepts a sketch only when the geometry already stored in the sketch satisfies every enabled constraint.
// Then it returns the stored coordinates unchanged. A sketch with a constraint it cannot check, or with a
// constraint the stored geometry does not satisfy, is refused with SketchUnsupportedError. Nothing is moved, and
// nothing is guessed, so a sketch that needs solving is reported rather than silently changed.
//
// What the result means. The document contract's status 'solved' means converged and consistent. This solver
// converges nothing: it checks the stored geometry against the constraints and returns it. So 'solved' here means
// only "every enabled constraint holds for the stored geometry". The contract has no status for that, so the app
// says it in the status line (features/part/PartControls.tsx). The contract needs a value for it: see the report.
//
// Degrees of freedom and mobility are estimates from counts (unknowns minus equations). They are exact only when
// the constraints are independent, and this solver cannot detect redundancy, so it reports none.
//
// This file is not the test fake. The fake is packages/document/src/testing/fake-solver.ts, which tests use.

import type { SketchSolver, SolveRequest, SolveResult, SolverConstraint, SolverConstraintKind, SolverEntity, SolverPointSel } from '@cad/document';

/** Tolerance for "already satisfied", in mm (or radians for angles). Stored geometry is exact, so this is generous. */
const TOL = 1e-6;

/** Equations each supported constraint kind contributes to the degree-of-freedom estimate. */
const EQUATIONS: Readonly<Partial<Record<SolverConstraintKind['kind'], number>>> = {
  coincident: 2,
  horizontal: 1,
  vertical: 1,
  fixed: 2,
  distance: 1,
  horizontalDistance: 1,
  verticalDistance: 1,
  radius: 1,
  diameter: 1,
};

interface Pt {
  readonly x: number;
  readonly y: number;
}

/** Thrown inside the check. Converted to SketchUnsupportedError at the boundary. */
class Refusal extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(reason);
    this.reason = reason;
  }
}

export class InterimSketchSolver implements SketchSolver {
  /** How many sketches this solver accepted, and how many it refused. For diagnostics and tests. */
  accepted = 0;
  refused = 0;

  async solve(request: SolveRequest): Promise<SolveResult> {
    try {
      const result = checkStored(request);
      this.accepted++;
      return result;
    } catch (err) {
      this.refused++;
      if (err instanceof Refusal) {
        throw Object.assign(new Error(`the interim solver cannot handle this sketch: ${err.reason}`), { name: 'SketchUnsupported', reason: err.reason });
      }
      throw err;
    }
  }

  async dispose(): Promise<void> {
    /* no state to release */
  }
}

/** Accepts the sketch when every enabled constraint holds on the stored geometry. Throws Refusal otherwise. */
function checkStored(request: SolveRequest): SolveResult {
  const byId = new Map<string, SolverEntity>(request.entities.map((e) => [e.id, e] as const));
  for (const c of request.constraints) {
    if (!holds(c, byId)) throw new Refusal(`constraint ${c.id} (${c.constraint.kind}) is not satisfied by the stored geometry`);
  }

  const points: Record<string, Pt> = {};
  const radii: Record<string, number> = {};
  for (const e of request.entities) {
    if (e.kind === 'point') points[e.id] = { x: e.x, y: e.y };
    if (e.kind === 'circle') radii[e.id] = e.radius;
    if (e.kind === 'arc') radii[e.id] = radiusOf(byId, e.id);
  }

  const { dof, mobility } = estimateDof(request, byId);
  return { status: 'solved', dof, points, radii, redundant: [], conflicting: [], diagnostics: [], mobility };
}

/** Whether one enabled constraint holds on the stored geometry. Kinds this solver cannot check are refused. */
function holds(c: SolverConstraint, byId: ReadonlyMap<string, SolverEntity>): boolean {
  const k = c.constraint;
  switch (k.kind) {
    case 'coincident': {
      const a = pointOf(byId, k.a);
      const b = pointOf(byId, k.b);
      return near(a, b);
    }
    case 'horizontal': {
      const [s, e] = endsOf(byId, k.line);
      return Math.abs(s.y - e.y) <= TOL;
    }
    case 'vertical': {
      const [s, e] = endsOf(byId, k.line);
      return Math.abs(s.x - e.x) <= TOL;
    }
    case 'fixed':
      // A fixed point is fixed where it is stored: the stored position always satisfies it.
      pointOf(byId, k.point);
      return true;
    case 'distance': {
      const a = pointOf(byId, k.a);
      const b = pointOf(byId, k.b);
      return Math.abs(Math.hypot(b.x - a.x, b.y - a.y) - k.value) <= TOL;
    }
    case 'horizontalDistance': {
      const a = pointOf(byId, k.a);
      const b = pointOf(byId, k.b);
      return Math.abs(b.x - a.x - k.value) <= TOL;
    }
    case 'verticalDistance': {
      const a = pointOf(byId, k.a);
      const b = pointOf(byId, k.b);
      return Math.abs(b.y - a.y - k.value) <= TOL;
    }
    case 'radius':
      return Math.abs(radiusOf(byId, k.entity) - k.value) <= TOL;
    case 'diameter':
      return Math.abs(2 * radiusOf(byId, k.entity) - k.value) <= TOL;
    default:
      throw new Refusal(`${k.kind} constraints are not checked by the interim solver`);
  }
}

function near(a: Pt, b: Pt): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) <= TOL;
}

/** The position a point selection names. Refuses a role the entity does not have. */
function pointOf(byId: ReadonlyMap<string, SolverEntity>, sel: SolverPointSel): Pt {
  const e = byId.get(sel.entity);
  if (!e) throw new Refusal(`point reference ${sel.entity} is not in the sketch`);
  switch (e.kind) {
    case 'point':
      if (sel.point !== 'self') throw new Refusal(`a point has no ${sel.point} role`);
      return { x: e.x, y: e.y };
    case 'line':
      if (sel.point === 'start') return pointOf(byId, { entity: e.start, point: 'self' });
      if (sel.point === 'end') return pointOf(byId, { entity: e.end, point: 'self' });
      throw new Refusal(`a line has no ${sel.point} role`);
    case 'arc':
      if (sel.point === 'center') return pointOf(byId, { entity: e.center, point: 'self' });
      if (sel.point === 'start') return pointOf(byId, { entity: e.start, point: 'self' });
      if (sel.point === 'end') return pointOf(byId, { entity: e.end, point: 'self' });
      throw new Refusal(`an arc has no ${sel.point} role`);
    case 'circle':
      if (sel.point === 'center') return pointOf(byId, { entity: e.center, point: 'self' });
      throw new Refusal(`a circle has no ${sel.point} role`);
    case 'spline':
      throw new Refusal('splines are not checked by the interim solver');
  }
}

function endsOf(byId: ReadonlyMap<string, SolverEntity>, id: string): [Pt, Pt] {
  const e = byId.get(id);
  if (!e || e.kind !== 'line') throw new Refusal(`${id} is not a line`);
  return [pointOf(byId, { entity: e.start, point: 'self' }), pointOf(byId, { entity: e.end, point: 'self' })];
}

function radiusOf(byId: ReadonlyMap<string, SolverEntity>, id: string): number {
  const e = byId.get(id);
  if (!e) throw new Refusal(`entity ${id} is not in the sketch`);
  if (e.kind === 'circle') return e.radius;
  if (e.kind === 'arc') {
    const c = pointOf(byId, { entity: e.center, point: 'self' });
    const s = pointOf(byId, { entity: e.start, point: 'self' });
    return Math.hypot(s.x - c.x, s.y - c.y);
  }
  throw new Refusal(`${id} has no radius`);
}

/** Unknowns (two per point, one per circle or arc radius) minus the equations of the enabled constraints. */
function estimateDof(request: SolveRequest, byId: ReadonlyMap<string, SolverEntity>): { dof: number; mobility: Record<string, number> } {
  let unknowns = 0;
  const mobility: Record<string, number> = {};
  for (const e of request.entities) {
    if (e.kind === 'point') {
      unknowns += 2;
      mobility[e.id] = 2;
    } else if (e.kind === 'circle' || e.kind === 'arc') {
      unknowns += 1;
      mobility[e.id] = 1;
    } else {
      mobility[e.id] = 0;
    }
  }
  let equations = 0;
  for (const c of request.constraints) {
    equations += EQUATIONS[c.constraint.kind] ?? 0;
    for (const id of constrainedEntities(c.constraint)) {
      if (mobility[id] !== undefined && byId.has(id)) mobility[id] = Math.max(0, mobility[id] - 1);
    }
  }
  return { dof: Math.max(0, unknowns - equations), mobility };
}

function constrainedEntities(k: SolverConstraintKind): string[] {
  const sel = (s: SolverPointSel | undefined) => (s ? [s.entity] : []);
  switch (k.kind) {
    case 'coincident':
      return [...sel(k.a), ...sel(k.b)];
    case 'distance':
    case 'horizontalDistance':
    case 'verticalDistance':
      return [...sel(k.a), ...sel(k.b)];
    case 'fixed':
      return sel(k.point);
    case 'horizontal':
    case 'vertical':
      return [k.line];
    case 'radius':
    case 'diameter':
      return [k.entity];
    default:
      return [];
  }
}
