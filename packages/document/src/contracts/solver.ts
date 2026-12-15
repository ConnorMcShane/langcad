// SketchSolver: the contract between the document layer and a 2D constraint solver (the
// planegcs binding in packages/solver, or a fake in tests). Owned by this package. A solver is
// structurally compatible with it and does not import this package.
//
// Input: plane-local entities in the schema's shapes, plus enabled constraints whose
// dimensions are already evaluated, so every length is mm and every angle is radians.
// Output: solved coordinates, degrees of freedom, a status, and the ids of redundant and
// conflicting constraints. Constraint ids are the document's ids, so results map back directly.

export type SolverId = string;

export interface SolverPointSel {
  readonly entity: SolverId;
  readonly point: 'self' | 'start' | 'end' | 'center';
}

export type SolverEntity =
  | { readonly id: SolverId; readonly kind: 'point'; readonly x: number; readonly y: number; readonly construction?: boolean }
  | { readonly id: SolverId; readonly kind: 'line'; readonly start: SolverId; readonly end: SolverId; readonly construction?: boolean }
  | { readonly id: SolverId; readonly kind: 'circle'; readonly center: SolverId; readonly radius: number; readonly construction?: boolean }
  | { readonly id: SolverId; readonly kind: 'arc'; readonly center: SolverId; readonly start: SolverId; readonly end: SolverId; readonly construction?: boolean }
  | { readonly id: SolverId; readonly kind: 'spline'; readonly controlPoints: readonly SolverId[]; readonly construction?: boolean };

/** The 18 constraint kinds of spec 6.3, with dimensions evaluated: `value` is mm or radians. */
export type SolverConstraintKind =
  | { readonly kind: 'coincident'; readonly a: SolverPointSel; readonly b: SolverPointSel }
  | { readonly kind: 'horizontal'; readonly line: SolverId }
  | { readonly kind: 'vertical'; readonly line: SolverId }
  | { readonly kind: 'parallel'; readonly a: SolverId; readonly b: SolverId }
  | { readonly kind: 'perpendicular'; readonly a: SolverId; readonly b: SolverId }
  | { readonly kind: 'tangent'; readonly a: SolverId; readonly b: SolverId }
  | { readonly kind: 'equal'; readonly a: SolverId; readonly b: SolverId }
  | { readonly kind: 'concentric'; readonly a: SolverId; readonly b: SolverId }
  | { readonly kind: 'midpoint'; readonly point: SolverPointSel; readonly line: SolverId }
  | { readonly kind: 'symmetric'; readonly a: SolverPointSel; readonly b: SolverPointSel; readonly about: SolverId | SolverPointSel }
  | { readonly kind: 'collinear'; readonly a: SolverId; readonly b: SolverId }
  | { readonly kind: 'fixed'; readonly point: SolverPointSel }
  | { readonly kind: 'distance'; readonly a: SolverPointSel; readonly b: SolverPointSel; readonly value: number }
  | { readonly kind: 'horizontalDistance'; readonly a: SolverPointSel; readonly b: SolverPointSel; readonly value: number }
  | { readonly kind: 'verticalDistance'; readonly a: SolverPointSel; readonly b: SolverPointSel; readonly value: number }
  | { readonly kind: 'angle'; readonly a: SolverId; readonly b: SolverId; readonly value: number }
  | { readonly kind: 'radius'; readonly entity: SolverId; readonly value: number }
  | { readonly kind: 'diameter'; readonly entity: SolverId; readonly value: number };

export interface SolverConstraint {
  readonly id: SolverId;
  readonly constraint: SolverConstraintKind;
}

export interface SolveRequest {
  readonly entities: readonly SolverEntity[];
  /** Enabled constraints only. Disabled constraints are references and are not sent. */
  readonly constraints: readonly SolverConstraint[];
}

/**
 * `solved`: converged and consistent, with no redundant constraints (dof may be above 0).
 * `redundant`: converged and consistent, with at least one redundant constraint.
 * `conflicting`: the constraints contradict each other; `conflicting` lists a conflicting set.
 * `failed`: the solver did not converge, so nothing can be concluded.
 */
export type SolveStatus = 'solved' | 'redundant' | 'conflicting' | 'failed';

/** A human-readable finding about the constraints. Redundancy is a finding, not an error state. */
export interface SolveDiagnostic {
  readonly code: 'REDUNDANT' | 'CONFLICT' | 'NOT_CONVERGED';
  readonly message: string;
  /** Constraint ids the finding is about. */
  readonly constraints: readonly SolverId[];
}

export interface SolveResult {
  readonly status: SolveStatus;
  /** Remaining degrees of freedom. -1 when conflicting or failed. */
  readonly dof: number;
  /** Solved x, y of every point entity. */
  readonly points: Readonly<Record<SolverId, { readonly x: number; readonly y: number }>>;
  /** Solved radius of every circle and arc entity. */
  readonly radii: Readonly<Record<SolverId, number>>;
  readonly redundant: readonly SolverId[];
  readonly conflicting: readonly SolverId[];
  readonly diagnostics: readonly SolveDiagnostic[];
  /** Remaining degrees of freedom per entity. 0 means the entity is fully determined. */
  readonly mobility: Readonly<Record<SolverId, number>>;
}

export interface SketchSolver {
  solve(request: SolveRequest, options?: { readonly signal?: AbortSignal }): Promise<SolveResult>;
  dispose(): Promise<void>;
}

/**
 * A solver that cannot handle a sketch throws this, rather than guessing a result. The interim solver
 * (apps/web) throws it for any constraint it cannot verify. Recognised by name, like kernel failures.
 * The document layer reports the feature as unsupported.
 */
export interface SketchUnsupportedError extends Error {
  readonly name: 'SketchUnsupported';
  readonly reason: string;
}

export function isSketchUnsupported(err: unknown): err is SketchUnsupportedError {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as { name?: unknown; reason?: unknown };
  return e.name === 'SketchUnsupported' && typeof e.reason === 'string';
}
