// Public, headless types for the sketch solver. Nothing here refers to planegcs, React, Three.js or the DOM.
//
// Entity and constraint shapes match poc/P0-08/src/schema.ts structurally (same kinds and field names),
// with two differences that the solver needs and the document layer maps across:
//   - every dimension is already evaluated: `value` is a plain number in millimetres or radians;
//   - `horizontal`, `vertical` and `coincident` also take a point pair, and `coincident` takes a curve
//     (point-on-curve), as spec 6.3 requires. `tangent` takes an optional `internal` flag.
// Units: lengths in mm, angles in radians. Coordinates are plane-local (x right, y up).

export type Id = string;

/**
 * The sketch origin: the point (0, 0) of the plane-local coordinates. A constraint refers to it as
 * `{ entity: SKETCH_ORIGIN_ID, point: 'self' }`. It is not one of `entities`, so it is never listed in `points`. It
 * exists only when an enabled constraint uses it, and then it is fixed by an implicit equation (its two variables and
 * that equation cancel in the degrees of freedom).
 */
export const SKETCH_ORIGIN_ID = '#origin';

export interface Point2 {
  readonly x: number;
  readonly y: number;
}

export type PointRole = 'self' | 'start' | 'end' | 'center';

/** A point of an entity: the point itself, a line end, or a circle/arc centre or end. */
export interface PointSel {
  readonly entity: Id;
  readonly point: PointRole;
}

export interface PointEntity {
  readonly id: Id;
  readonly kind: 'point';
  readonly x: number;
  readonly y: number;
  readonly construction?: boolean;
}

export interface LineEntity {
  readonly id: Id;
  readonly kind: 'line';
  readonly start: Id;
  readonly end: Id;
  readonly construction?: boolean;
}

export interface CircleEntity {
  readonly id: Id;
  readonly kind: 'circle';
  readonly center: Id;
  readonly radius: number;
  readonly construction?: boolean;
}

/** An arc is its centre and two end points. Its radius is the distance from the centre to the start point. */
export interface ArcEntity {
  readonly id: Id;
  readonly kind: 'arc';
  readonly center: Id;
  readonly start: Id;
  readonly end: Id;
  readonly construction?: boolean;
}

/** A spline contributes its control points as free points. Its shape is not part of the solve. */
export interface SplineEntity {
  readonly id: Id;
  readonly kind: 'spline';
  readonly controlPoints: readonly Id[];
  readonly construction?: boolean;
}

/**
 * An ellipse about `center` (a point of the sketch). Its radii are mm and `rotation` turns the major axis (radians, from the
 * sketch x axis). P8-07: the ellipse adds three variables (major radius, minor radius, rotation) and no equations, so it has
 * three free degrees of freedom until constraints on it exist (out of scope for P8-07). No constraint may name an ellipse.
 */
export interface EllipseEntity {
  readonly id: Id;
  readonly kind: 'ellipse';
  readonly center: Id;
  readonly majorRadius: number;
  readonly minorRadius: number;
  readonly rotation: number;
  readonly construction?: boolean;
}

export type SketchEntity = PointEntity | LineEntity | CircleEntity | ArcEntity | SplineEntity | EllipseEntity;

export type ConstraintKind =
  | { readonly kind: 'coincident'; readonly a: PointSel; readonly b: PointSel }
  | { readonly kind: 'coincident'; readonly a: PointSel; readonly curve: Id }
  | { readonly kind: 'horizontal'; readonly line: Id }
  | { readonly kind: 'horizontal'; readonly a: PointSel; readonly b: PointSel }
  | { readonly kind: 'vertical'; readonly line: Id }
  | { readonly kind: 'vertical'; readonly a: PointSel; readonly b: PointSel }
  | { readonly kind: 'parallel'; readonly a: Id; readonly b: Id }
  | { readonly kind: 'perpendicular'; readonly a: Id; readonly b: Id }
  | { readonly kind: 'tangent'; readonly a: Id; readonly b: Id; readonly internal?: boolean }
  | { readonly kind: 'equal'; readonly a: Id; readonly b: Id }
  | { readonly kind: 'concentric'; readonly a: Id; readonly b: Id }
  | { readonly kind: 'midpoint'; readonly point: PointSel; readonly line: Id }
  | { readonly kind: 'symmetric'; readonly a: PointSel; readonly b: PointSel; readonly about: Id | PointSel }
  | { readonly kind: 'collinear'; readonly a: Id; readonly b: Id }
  | { readonly kind: 'fixed'; readonly point: PointSel }
  | { readonly kind: 'distance'; readonly a: PointSel; readonly b: PointSel; readonly value: number }
  | { readonly kind: 'distance'; readonly a: PointSel; readonly line: Id; readonly value: number }
  | { readonly kind: 'distance'; readonly a: Id; readonly b: Id; readonly value: number }
  | { readonly kind: 'horizontalDistance'; readonly a: PointSel; readonly b: PointSel; readonly value: number }
  | { readonly kind: 'verticalDistance'; readonly a: PointSel; readonly b: PointSel; readonly value: number }
  | { readonly kind: 'angle'; readonly a: Id; readonly b: Id; readonly value: number }
  | { readonly kind: 'radius'; readonly entity: Id; readonly value: number }
  | { readonly kind: 'diameter'; readonly entity: Id; readonly value: number };

export interface SketchConstraint {
  readonly id: Id;
  /** `false` keeps the constraint as a reference: it is listed as inactive and not enforced. */
  readonly enabled: boolean;
  readonly constraint: ConstraintKind;
}

export interface SketchInput {
  readonly entities: readonly SketchEntity[];
  readonly constraints: readonly SketchConstraint[];
}

/**
 * 'fully': the constraints determine every coordinate. 'under': some freedom remains (see `dof`).
 * 'over': some constraints cannot all hold, proved by an exact rule (see `conflicting`). Redundant constraints never make
 *          the status 'over', and a failed solve is never 'over' (ADR-009).
 * 'failed': no valid solution was found and nothing was proved (see `suspects`), or the input was invalid, or the solve
 *           was stopped by its time limit or by a newer request.
 */
export type SolveStatus = 'under' | 'fully' | 'over' | 'failed';

export type DiagnosticCode =
  | 'invalid-reference'
  | 'invalid-combination'
  | 'invalid-value'
  | 'degenerate-geometry'
  | 'conflict'
  | 'redundant'
  | 'under-constrained'
  | 'fully-constrained'
  | 'not-converged'
  | 'time-limit'
  | 'verification-failed'
  | 'solver-error'
  | 'not-solved'
  | 'drag-stalled'
  | 'drag-pins-temporary'
  | 'inactive'
  | 'arc-mismatch'
  | 'superseded';

export interface Diagnostic {
  readonly severity: 'error' | 'warning' | 'info';
  readonly code: DiagnosticCode;
  /** Plain-language explanation, written for a user, naming the ids involved. */
  readonly message: string;
  readonly constraintIds: readonly Id[];
  readonly entityIds: readonly Id[];
}

export interface EntityMobility {
  readonly entityId: Id;
  /** True when at least one of the entity's coordinates can still change without breaking a constraint. */
  readonly movable: boolean;
  /** Number of independent motions the entity still has (0 for a fixed entity). */
  readonly freeDof: number;
}

export interface SolveTimings {
  readonly lowerMs: number;
  readonly solveMs: number;
  readonly analyzeMs: number;
  readonly totalMs: number;
}

/** Constraint that a failed solve points at. A guess, labelled as such. */
export interface Suspect {
  readonly id: Id;
  readonly reason: string;
}

/** Optional context for a solve request. Neither changes what is solved, only how a failure is explained and retried. */
export interface SolveRequestOptions {
  /** Constraint ids just added or edited. They rank first among suspects. */
  readonly changed?: readonly Id[];
  /** The sketch as it was last solved. A dimension that differs from it is stepped from its old value if the direct solve fails. */
  readonly previous?: SketchInput;
}

/** The shape of an ellipse, as the solver returns it: radii in mm and the major axis's angle in radians. */
export interface EllipseShape {
  readonly majorRadius: number;
  readonly minorRadius: number;
  readonly rotation: number;
}

export interface SolveResult {
  readonly status: SolveStatus;
  /** True when `points` and `radii` hold a valid solution that the caller may apply. */
  readonly solved: boolean;
  /** Degrees of freedom: variables minus the rank of the constraint Jacobian at the solution. Null when not analysed. */
  readonly dof: number | null;
  /** False when the constraints have no common solution. */
  readonly consistent: boolean;
  /** Constraints whose equations follow from earlier constraints. Removing them changes nothing. */
  readonly redundant: readonly Id[];
  /** Constraints with some, but not all, of their equations redundant. */
  readonly partlyRedundant: readonly Id[];
  /**
   * Constraints that cannot all hold, proved by an exact rule (ADR-009). Non-empty only when status is 'over'. The set is
   * minimal for the rule that proved it. No numerical search is involved, so a failed solve never fills this field.
   */
  readonly conflicting: readonly Id[];
  /**
   * Constraints that are likely behind a failed solve, most likely first. Only for status 'failed', and only a guess:
   * it is never a proof. Ranked: constraints passed as `changed`, then constraints the solver reported as unsatisfied,
   * then the largest remaining error at the last attempt.
   */
  readonly suspects: readonly Suspect[];
  readonly inactive: readonly Id[];
  /** Solved coordinates of every point (including spline control points), or the input values when not solved. */
  readonly points: Readonly<Record<Id, Point2>>;
  /** Solved radii of every circle and arc, or the input values when not solved. */
  readonly radii: Readonly<Record<Id, number>>;
  /** Solved shape of every ellipse (its centre is in `points`), or the input values when not solved. */
  readonly ellipses: Readonly<Record<Id, EllipseShape>>;
  readonly mobility: readonly EntityMobility[];
  /** Largest absolute residual over all enabled constraints at the returned geometry. */
  readonly residualMax: number;
  readonly diagnostics: readonly Diagnostic[];
  readonly timings: SolveTimings;
}

export type DragHandle =
  | { readonly kind: 'point'; readonly point: Id }
  | { readonly kind: 'line'; readonly line: Id }
  | { readonly kind: 'circleRadius'; readonly circle: Id }
  | { readonly kind: 'arc'; readonly arc: Id };

export type PinMode = 'driving' | 'temporary';

export interface DragFrame {
  /** 'ok': the geometry follows the pointer. 'stalled': the pointer moved further than the sketch can follow, geometry held at the last valid position. */
  readonly status: 'ok' | 'stalled';
  readonly solved: true;
  readonly pinMode: PinMode;
  readonly points: Readonly<Record<Id, Point2>>;
  readonly radii: Readonly<Record<Id, number>>;
  /** Number of solver calls made for this pointer move (more than one when the move was split into sub-steps). */
  readonly steps: number;
  readonly maxDisplacement: number;
  readonly diagnostics: readonly Diagnostic[];
  readonly ms: number;
}

export interface DragStarted {
  readonly ok: true;
  readonly pinMode: PinMode;
  readonly diagnostics: readonly Diagnostic[];
}

export interface DragRefused {
  readonly ok: false;
  readonly diagnostics: readonly Diagnostic[];
}

export interface SuggestTolerances {
  /** Length tolerance in mm, for coincidence, equal length and equal radius. */
  readonly distance: number;
  /** Angle tolerance in radians, for horizontal, vertical, parallel, perpendicular and tangent. */
  readonly angle: number;
}

export interface ConstraintSuggestion {
  readonly kind: 'horizontal' | 'vertical' | 'coincident' | 'tangent' | 'parallel' | 'perpendicular' | 'equal';
  /** Ready to add to the sketch. The caller chooses the id. */
  readonly constraint: ConstraintKind;
  readonly entityIds: readonly Id[];
  /** Size of the mismatch that was accepted (mm or radians). Smaller means a better fit. */
  readonly error: number;
  readonly reason: string;
}
