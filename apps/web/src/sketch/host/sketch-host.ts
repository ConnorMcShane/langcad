/**
 * SketchHost: the one narrow interface between the sketcher and the document.
 *
 * In: a snapshot of the current sketch (geometry, constraints, solver states,
 * selection) and a subscription for changes.
 * Out: add entities with their constraints, set construction, drag a point
 * (begin, move, end), edit a dimension, delete items, and set the selection.
 *
 * The sketcher never touches the document directly. The later document mission
 * implements this interface, so every edit goes through the same modelling
 * transaction as the rest of the app (one undo step per command).
 */
import type { Vec2 } from '../geometry/vec2';
import type { SketchPlaneFrame } from '../plane/frame';
import type { Id, SketchBatch, SketchConstraint, SketchEntity } from '../model/types';

/** Solver status of the whole sketch. `unsolved` means no solver is connected, and no state is claimed. */
export type SketchSolveStatus = 'unsolved' | 'under' | 'fully' | 'over' | 'failed';

export interface SketchDiagnostic {
  readonly severity: 'error' | 'warning' | 'info';
  readonly message: string;
  readonly constraintIds: readonly Id[];
  readonly entityIds: readonly Id[];
}

/** Solver states for colouring. Empty lists when unsolved. */
export interface SketchStates {
  readonly status: SketchSolveStatus;
  /** Degrees of freedom, or null when not analysed. */
  readonly dof: number | null;
  /** Entities with free motion left. */
  readonly underEntityIds: readonly Id[];
  /** Entities fixed by constraints. */
  readonly fullEntityIds: readonly Id[];
  /** Entities involved in a conflict. */
  readonly conflictEntityIds: readonly Id[];
  readonly conflictConstraintIds: readonly Id[];
  readonly redundantConstraintIds: readonly Id[];
  readonly diagnostics: readonly SketchDiagnostic[];
  /** Solved point positions, when a solver has moved them. Null means use the stored coordinates. */
  readonly points: Readonly<Record<Id, Vec2>> | null;
}

export const UNSOLVED: SketchStates = {
  status: 'unsolved',
  dof: null,
  underEntityIds: [],
  fullEntityIds: [],
  conflictEntityIds: [],
  conflictConstraintIds: [],
  redundantConstraintIds: [],
  diagnostics: [],
  points: null,
};

export interface SketchSnapshot {
  /** Increases on every change, so the view can skip work when nothing moved. */
  readonly revision: number;
  readonly frame: SketchPlaneFrame;
  readonly entities: readonly SketchEntity[];
  readonly constraints: readonly SketchConstraint[];
  readonly states: SketchStates;
  readonly selection: readonly Id[];
}

export type HostResult = { readonly ok: true } | { readonly ok: false; readonly error: string };

export interface SketchHost {
  snapshot(): SketchSnapshot;
  /** Calls the listener after every change. Returns an unsubscribe function. */
  subscribe(listener: (snapshot: SketchSnapshot) => void): () => void;

  /** Adds entities and constraints as one step. Rejected when an id is taken or a reference is missing. */
  addEntities(batch: SketchBatch): HostResult;
  setConstruction(ids: readonly Id[], value: boolean): HostResult;
  /** Starts dragging a point entity. The pointer then moves it with dragMove. */
  dragBegin(pointId: Id): HostResult;
  dragMove(p: Vec2): HostResult;
  /** Ends the drag as one step. */
  dragEnd(): HostResult;
  /** Replaces the expression of a dimensional constraint, for example "40 mm". */
  editDimension(constraintId: Id, expr: string): HostResult;
  /** Deletes entities and constraints. Entities that depend on a deleted point go with it. */
  deleteItems(ids: readonly Id[]): HostResult;
  setSelection(ids: readonly Id[]): void;
}
