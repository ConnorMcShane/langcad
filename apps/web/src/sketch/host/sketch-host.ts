/**
 * SketchHost: the one narrow interface between the sketcher and the document.
 *
 * Edits follow ADR-008 (docs/DECISIONS.md). A mutation is checked at once. If
 * it passes, it returns a ticket and the snapshot shows the change straight
 * away. The ticket later settles exactly once, as accepted or as rejected with
 * a message. A rejection rolls the snapshot back before it is reported. A drag
 * is transient frames until dragEnd, which makes one ticket.
 *
 * The sketcher never touches the document directly. The document mission
 * implements this interface, so every edit goes through the same modelling
 * transaction as the rest of the app (one ticket, one undo step).
 */
import type { Vec2 } from '../geometry/vec2';
import type { SizeScope } from '@cad/document';
import type { SketchPlaneFrame } from '../plane/frame';
import type { Id, SketchBatch, SketchConstraint, SketchEdit, SketchEntity } from '../model/types';

/**
 * Solver status of the whole sketch. `unsolved` means no solver is connected, and no state is claimed.
 * `notConverged` means the solver stopped before it settled. It is not a conflict and is shown differently.
 */
export type SketchSolveStatus = 'unsolved' | 'under' | 'fully' | 'over' | 'failed' | 'notConverged';

/** How much an entity can still move: free, partly constrained, fixed, or part of a conflict. */
export type Mobility = 'free' | 'partial' | 'fixed' | 'conflict';

export interface SketchDiagnostic {
  readonly severity: 'error' | 'warning' | 'info';
  readonly message: string;
  readonly constraintIds: readonly Id[];
  readonly entityIds: readonly Id[];
}

/** Solver results for the sketch. Empty maps when unsolved, so nothing is coloured. */
export interface SketchStates {
  readonly status: SketchSolveStatus;
  /** Degrees of freedom, or null when not analysed. */
  readonly dof: number | null;
  /** Per-entity mobility. Entities missing from the map have no solver result. */
  readonly mobility: Readonly<Record<Id, Mobility>>;
  readonly conflictConstraintIds: readonly Id[];
  readonly redundantConstraintIds: readonly Id[];
  readonly diagnostics: readonly SketchDiagnostic[];
  /** Solved point positions, when a solver has moved them. Null means use the stored coordinates. */
  readonly points: Readonly<Record<Id, Vec2>> | null;
  /** Solved radii of circles and arcs. Null when unsolved. */
  readonly radii: Readonly<Record<Id, number>> | null;
}

export const UNSOLVED: SketchStates = {
  status: 'unsolved',
  dof: null,
  mobility: {},
  conflictConstraintIds: [],
  redundantConstraintIds: [],
  diagnostics: [],
  points: null,
  radii: null,
};

export interface SketchSnapshot {
  /** Increases on every change, so the view can skip work when nothing moved. */
  readonly revision: number;
  readonly frame: SketchPlaneFrame;
  readonly entities: readonly SketchEntity[];
  readonly constraints: readonly SketchConstraint[];
  readonly states: SketchStates;
  readonly selection: readonly Id[];
  /** Tickets not yet settled. Shown as a quiet indicator, never as an error. */
  readonly pending: number;
  /** True while a drag frame is shown. Drag frames are not in the document. */
  readonly transient: boolean;
  /** Whether undo has an edit of this sketch to take back. The toolbar's Undo follows it. */
  readonly canUndo: boolean;
  /** Whether redo has an edit of this sketch to put back. */
  readonly canRedo: boolean;
}

export type TicketOutcome = { readonly status: 'accepted' } | { readonly status: 'rejected'; readonly error: string };

export interface SketchTicket {
  readonly id: number;
  /** Settles once: accepted, or rejected with a message after the snapshot has been rolled back. */
  readonly settled: Promise<TicketOutcome>;
}

/** Synchronous answer to a mutation: a ticket when the checks pass, or the reason they failed. */
export type SubmitResult = { readonly ok: true; readonly ticket: SketchTicket } | { readonly ok: false; readonly error: string };

export type HostResult = { readonly ok: true } | { readonly ok: false; readonly error: string };

export interface SketchHost {
  snapshot(): SketchSnapshot;
  /** Calls the listener after every change, including optimistic ones and rollbacks. Returns an unsubscribe function. */
  subscribe(listener: (snapshot: SketchSnapshot) => void): () => void;

  /** Adds entities and constraints as one ticket. Rejected synchronously when an id is taken or a reference is missing. */
  addEntities(batch: SketchBatch): SubmitResult;
  setConstruction(ids: readonly Id[], value: boolean): SubmitResult;
  /** Starts a drag of a point, line or circle, from where the pointer pressed (sketch mm). Checked at once. Frames from dragMove are transient. */
  dragBegin(id: Id, at?: Vec2): HostResult;
  /** Shows the point at p as a transient frame. Makes no ticket. */
  dragMove(p: Vec2): HostResult;
  /** Ends the drag and makes one ticket for the net move. */
  dragEnd(): SubmitResult;
  /** Replaces the expression of a dimensional constraint, for example "40 mm" or "width / 2". */
  editDimension(constraintId: Id, expr: string): SubmitResult;
  /** P3-03b. Moves a size's label by delta (sketch mm), as one ticket. A label is presentation: no size or solid changes. */
  moveLabel(constraintId: Id, delta: Vec2): SubmitResult;
  /** The named values a size may read (parameters of the document). Optional: a host without parameters leaves it out. */
  sizeScope?(): SizeScope;
  /** Deletes entities and constraints as one ticket. Entities that depend on a deleted point go with it. */
  deleteItems(ids: readonly Id[]): SubmitResult;
  /** Applies a modify edit (trim, extend) as one ticket: one undo step however many pieces it touches. */
  applyEdit(edit: SketchEdit): SubmitResult;
  setSelection(ids: readonly Id[]): void;
  /** Reverts the last settled edit, as one step. Optional: a host without history leaves it out. */
  undo?(): HostResult;
}
