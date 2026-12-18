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
  | { readonly id: SolverId; readonly kind: 'spline'; readonly controlPoints: readonly SolverId[]; readonly construction?: boolean }
  /** P8-07. An ellipse about `center` (a point of the sketch). Radii in mm; `rotation` in radians. Its shape has no equation yet. */
  | { readonly id: SolverId; readonly kind: 'ellipse'; readonly center: SolverId; readonly majorRadius: number; readonly minorRadius: number; readonly rotation: number; readonly construction?: boolean };

/** The 18 constraint kinds of spec 6.3, with dimensions evaluated: `value` is mm or radians. */
export type SolverConstraintKind =
  | { readonly kind: 'coincident'; readonly a: SolverPointSel; readonly b: SolverPointSel }
  | { readonly kind: 'horizontal'; readonly line: SolverId }
  | { readonly kind: 'vertical'; readonly line: SolverId }
  | { readonly kind: 'parallel'; readonly a: SolverId; readonly b: SolverId }
  | { readonly kind: 'perpendicular'; readonly a: SolverId; readonly b: SolverId }
  /**
   * `internal`: for two radial curves (circles or arcs), whether they touch from inside (true) or outside (false).
   * Absent, the solver treats the tangency as external. The document layer sets it from the stored geometry: centres
   * closer than the larger radius are internal. Only the flag decides which tangency is solved.
   */
  | { readonly kind: 'tangent'; readonly a: SolverId; readonly b: SolverId; readonly internal?: boolean }
  | { readonly kind: 'equal'; readonly a: SolverId; readonly b: SolverId }
  | { readonly kind: 'concentric'; readonly a: SolverId; readonly b: SolverId }
  | { readonly kind: 'midpoint'; readonly point: SolverPointSel; readonly line: SolverId }
  | { readonly kind: 'symmetric'; readonly a: SolverPointSel; readonly b: SolverPointSel; readonly about: SolverId | SolverPointSel }
  | { readonly kind: 'collinear'; readonly a: SolverId; readonly b: SolverId }
  | { readonly kind: 'fixed'; readonly point: SolverPointSel }
  | { readonly kind: 'distance'; readonly a: SolverPointSel; readonly b: SolverPointSel; readonly value: number }
  /** Horizontal and vertical distances are positive: `a` is at the left (or lower) end, `b` at the right (or upper) end. */
  | { readonly kind: 'horizontalDistance'; readonly a: SolverPointSel; readonly b: SolverPointSel; readonly value: number }
  | { readonly kind: 'verticalDistance'; readonly a: SolverPointSel; readonly b: SolverPointSel; readonly value: number }
  /**
   * `value` is radians, measured from the direction of line `a` (start to end) to the direction of line `b`, counter-
   * clockwise positive in the sketch plane (x right, y up). The result is taken in (-pi, pi]: a negative value turns
   * clockwise. Reversing either line's direction changes the angle by pi.
   */
  | { readonly kind: 'angle'; readonly a: SolverId; readonly b: SolverId; readonly value: number }
  | { readonly kind: 'radius'; readonly entity: SolverId; readonly value: number }
  | { readonly kind: 'diameter'; readonly entity: SolverId; readonly value: number }
  /** The perpendicular distance from a point to a line, on the side the point is on (value >= 0 and > 0 in the document). */
  | { readonly kind: 'distanceToLine'; readonly a: SolverPointSel; readonly line: SolverId; readonly value: number }
  /** The distance between two parallel lines, from the start of `b` to `a`. Makes the lines parallel. */
  | { readonly kind: 'distanceBetweenLines'; readonly a: SolverId; readonly b: SolverId; readonly value: number }
  /** A point lies on a line, a circle or an arc. */
  | { readonly kind: 'pointOnCurve'; readonly point: SolverPointSel; readonly curve: SolverId };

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
  /**
   * INVALID_INPUT: the sketch is malformed (for example a constraint names an entity that is not in it).
   * TIME_LIMIT: the solver stopped at its own time limit before it could decide. Not a proof and not a failure to
   * converge on this geometry: the same sketch may solve with more time, so the result is never remembered.
   */
  readonly code: 'REDUNDANT' | 'CONFLICT' | 'NOT_CONVERGED' | 'INVALID_INPUT' | 'TIME_LIMIT';
  /** The solver's own wording: technical, for the detail of a message. The app writes its own sentences from the fields below. */
  readonly message: string;
  /** Constraint ids the finding is about. */
  readonly constraints: readonly SolverId[];
  /** Entity ids the finding is about, when it is about entities (for example an arc whose end points are off its radius). */
  readonly entities?: readonly SolverId[];
  /** For INVALID_INPUT: why the sketch is not valid as drawn. */
  readonly cause?: 'reference' | 'combination' | 'value' | 'arc-endpoints';
}

/** A constraint that may be behind a failed solve. A guess, never a proof (ADR-009): it is shown as likely, not as a conflict. */
export interface SolveSuspect {
  readonly id: SolverId;
  readonly reason: string;
}

export interface SolveResult {
  readonly status: SolveStatus;
  /** Remaining degrees of freedom. -1 when conflicting or failed. */
  readonly dof: number;
  /** Solved x, y of every point entity. */
  readonly points: Readonly<Record<SolverId, { readonly x: number; readonly y: number }>>;
  /** Solved radius of every circle and arc entity. */
  readonly radii: Readonly<Record<SolverId, number>>;
  /** P8-07. Solved shape of every ellipse entity (its centre is in `points`). Absent from a solver that builds no ellipses. */
  readonly ellipses?: Readonly<Record<SolverId, { readonly majorRadius: number; readonly minorRadius: number; readonly rotation: number }>>;
  readonly redundant: readonly SolverId[];
  readonly conflicting: readonly SolverId[];
  readonly diagnostics: readonly SolveDiagnostic[];
  /** Remaining degrees of freedom per entity. 0 means the entity is fully determined. */
  readonly mobility: Readonly<Record<SolverId, number>>;
  /**
   * Only for status 'failed': constraints that are likely behind the failure, most likely first. Guesses, not proofs.
   * Absent when the solver does not rank them.
   */
  readonly suspects?: readonly SolveSuspect[];
}

/** Options for one solve. None of them changes the solved coordinates; they only let a failed solve say more. */
export interface SolveOptions {
  /** Aborting cancels the solve. The caller treats an AbortError as superseded (see regen). */
  readonly signal?: AbortSignal;
  /** Constraint ids added or edited since the sketch was last solved. They rank first among suspects. */
  readonly changed?: readonly SolverId[];
}

export interface SketchSolver {
  solve(request: SolveRequest, options?: SolveOptions): Promise<SolveResult>;
  dispose(): Promise<void>;
}

/**
 * A solver that cannot handle a sketch throws this, rather than guessing a result. The app's adapter (apps/web) throws it
 * for a constraint kind the solver package cannot express, naming the kind.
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

/**
 * The solver could not answer in time or stopped unexpectedly. The sketch is unchanged. Not a conflict: nothing was
 * proved about the constraints. `TIMED_OUT`: the solve ran past its limit and the solver was restarted.
 * `WORKER_FAILED`: the solver stopped, or did not start. Recognised by name and reason.
 */
export interface SketchSolverFailure extends Error {
  readonly name: 'SketchSolverFailure';
  readonly reason: 'TIMED_OUT' | 'WORKER_FAILED';
  /** The limit that was exceeded, in ms, for TIMED_OUT. */
  readonly limitMs?: number;
}

export function isSketchSolverFailure(err: unknown): err is SketchSolverFailure {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as { name?: unknown; reason?: unknown };
  return e.name === 'SketchSolverFailure' && (e.reason === 'TIMED_OUT' || e.reason === 'WORKER_FAILED');
}
