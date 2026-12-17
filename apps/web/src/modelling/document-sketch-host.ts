// DocumentSketchHost (P3-02): the SketchHost of a sketch being drawn in the app. No React.
//
// How an edit travels (ADR-008):
//   - A tool action is an operation. It is checked at once against the optimistic model, shown at once, and its ticket
//     settles later. Several operations are pending at once, applied in order on the confirmed model.
//   - Every model the host wants solved is sent to the document as a PREVIEW of the sketch feature (modelling controller).
//     The document's regenerator solves it with the same expressions and solver that an extrude uses. The solved points,
//     radii and degrees of freedom come back in the preview. One preview is in flight at a time; a newer request waits
//     for it and replaces the one after (latest wins).
//   - When a preview is accepted, the operations it included are settled as accepted, and the solved coordinates are
//     written into the entities, so what is drawn is what the document stores.
//   - When a proved conflict (or any refusal that is not "the solver could not decide") comes back, the newest operation
//     is removed, its ticket is rejected with the reason, and the snapshot is already back to the last good model.
//   - A drag is transient: its frames are previews that are never stored (dragStates). dragEnd makes one operation.
//   - Finish commits the preview of the confirmed model as one document undo step. Cancel discards the preview, so the
//     document is exactly as it was. Undo and redo inside the sketch step through the host's own accepted operations.
import { addFeature, editFeature, type Feature, type ModelDocument, type PlaneRef, type SketchFeature, type SketchOutput, type SizeScope } from '@cad/document';
import { sizeScopeOf } from './size-scope';
import { normaliseExpr, entityRefs, constraintTouches } from '../sketch/host/memory-host';
import { UNSOLVED, type HostResult, type SketchHost, type SketchSnapshot, type SketchStates, type SketchTicket, type SubmitResult, type TicketOutcome } from '../sketch/host/sketch-host';
import type { SketchPlaneFrame } from '../sketch/plane/frame';
import type { Vec2 } from '../sketch/geometry/vec2';
import type { Id, SketchBatch, SketchConstraint, SketchEdit, SketchEntity } from '../sketch/model/types';
import { validateBatch } from '../sketch/host/validate';
import { applyEditTo, editProblem } from '../sketch/host/apply-edit';
import { parseDimensionValue, unitForKind } from '../sketch/geometry/dimension-value';
import type { PreviewOutcome, ModellingController } from './modelling-controller';
import {
  NOT_DECIDED_CODES,
  dragPreviewModel,
  withSolvedFrame,
  moveModel,
  type DragGrab,
  statesFromSolve,
  undecidedStatus,
  writeBackSolved,
  type SketchModel,
} from './document-sketch-host-map';

/** The parameter state a size's value is read from. */
function paramsOf(s: { paramValues: unknown; paramIssues: unknown }): { values: unknown; issues: unknown } {
  return { values: s.paramValues, issues: s.paramIssues };
}

/** The part of the modelling controller the host uses. Structural, so tests can pass the real controller. */
export type SketchDocumentPort = Pick<ModellingController, 'preview' | 'discardPreview' | 'getState' | 'edit'> & {
  /** Told when the document changes (a parameter edited over the open sketch, or an undo). Optional for simple ports. */
  subscribe?(listener: () => void): () => void;
};

/** The sketch being edited. `isNew` is true when the sketch is not in the document yet. */
export interface SketchTarget {
  readonly sketchId: Id;
  readonly isNew: boolean;
  readonly name: string;
  readonly plane: PlaneRef;
  readonly frame: SketchPlaneFrame;
  readonly entities: readonly SketchEntity[];
  readonly constraints: readonly SketchConstraint[];
}

export type FinishResult = { readonly ok: true } | { readonly ok: false; readonly message: string };

/** One edit of the sketch, with its ticket. */
interface Op {
  readonly id: number;
  readonly kind: 'edit' | 'undo' | 'redo';
  readonly check: (m: SketchModel) => string | null;
  readonly apply: (m: SketchModel) => SketchModel;
  /** Puts back what an undo or redo took, when the operation is refused. */
  readonly restore?: () => void;
  /** The release of a drag. Unless it solves, the sketch stays as it was before the drag, and says so. */
  readonly drag?: boolean;
  /** A size added or changed. It must reduce the sketch's free ways to move, and must settle, or it is refused with the reason. */
  readonly size?: 'add' | 'edit';
  readonly resolve: (o: TicketOutcome) => void;
  readonly settled: Promise<TicketOutcome>;
}

/** What one preview was asked for. */
interface Want {
  readonly rev: number;
  readonly model: SketchModel;
  readonly ops: readonly Op[];
  readonly drag: boolean;
  /** The drag frame pins its moved points at the pointer. A pinned frame that fails is sent again unpinned. */
  readonly pinned: boolean;
}

type Listener = (s: SketchSnapshot) => void;

/**
 * The change a sketch feature makes to the document: added when new, its entities and constraints replaced otherwise.
 * A preview (`full` false) evaluates only the features up to and including the sketch, so the solid before the sketch
 * is the one shown and nothing after it is rebuilt on every frame. Finish uses `full` true: the whole document is
 * regenerated once, as one undo step.
 */
function documentChange(target: SketchTarget, model: SketchModel, full: boolean): (doc: ModelDocument) => ModelDocument {
  return (doc) => {
    const index = doc.features.findIndex((f) => f.id === target.sketchId);
    let next: ModelDocument;
    if (index >= 0) {
      const replaced = editFeature(doc, target.sketchId, (f) => ({ ...f, entities: [...model.entities], constraints: [...model.constraints] }) as Feature);
      next = full ? replaced : { ...replaced, features: replaced.features.slice(0, index + 1) };
    } else {
      const feature: SketchFeature = {
        id: target.sketchId,
        kind: 'sketch',
        name: target.name,
        suppressed: false,
        plane: target.plane,
        entities: [...model.entities] as SketchFeature['entities'],
        constraints: [...model.constraints] as SketchFeature['constraints'],
      };
      next = addFeature(doc, feature);
    }
    return next;
  };
}

/** The message for a failed feature state, in plain words. Conflicts keep the solver's sentence, which names the constraints. */
function failureOf(fe: { state: string; message?: string; code?: string }): { code: string; message: string; constraintIds: readonly Id[] } {
  if (fe.state === 'error') {
    return { code: fe.code ?? 'INTERNAL', message: fe.message ?? 'The sketch cannot be solved.', constraintIds: [] };
  }
  if (fe.state === 'unsupported') return { code: 'UNSUPPORTED', message: 'The sketch uses a relation this version cannot solve.', constraintIds: [] };
  return { code: 'BLOCKED', message: 'The sketch cannot be solved until the problem it depends on is fixed.', constraintIds: [] };
}

/** The constraint kinds that are sizes (labelled values). A size is checked when it is added or changed. */
const SIZE_KINDS = new Set<string>(['distance', 'horizontalDistance', 'verticalDistance', 'distanceToLine', 'distanceBetweenLines', 'angle', 'radius', 'diameter']);

export class DocumentSketchHost implements SketchHost {
  private confirmed: SketchModel;
  private initialModel: SketchModel;
  private current: SketchModel;
  private pending: Op[] = [];
  private history: SketchModel[] = [];
  private redoStack: SketchModel[] = [];
  private states: SketchStates = UNSOLVED;
  private dragStates: SketchStates | null = null;
  private drag: DragGrab | null = null;
  private selection: Id[] = [];
  private rev = 0;
  private sentRev = -1;
  /** Set when a pinned drag frame failed at this pointer position: the next frame for it is sent unpinned. */
  private pinBlocked = false;
  private sending = false;
  private lastSent: { model: SketchModel; ok: boolean } | null = null;
  private nextTicket = 1;
  private disposed = false;
  private finished = false;
  private idleWaiters: (() => void)[] = [];
  /** Undo and redo pressed while work is pending. Each runs, in order, when the sketch is idle. */
  private queued: ('undo' | 'redo')[] = [];
  /** A problem in a feature after the sketch, found by the full rebuild on Finish. Null when none. */
  dependantProblem: string | null = null;
  private cached: SketchSnapshot;
  private revision = 0;
  private readonly listeners = new Set<Listener>();
  /** The document the sketch last solved against. A new document (a parameter changed) sends the sketch again. */
  private seenDocument: ModelDocument;
  private unsubscribeDocument: (() => void) | null = null;
  /** The parameter values and issues the sizes were last read with (P3-03b: a run may change them without a new document). */
  private seenParams: { values: unknown; issues: unknown } = { values: null, issues: null };

  constructor(
    private readonly port: SketchDocumentPort,
    private readonly target: SketchTarget,
  ) {
    this.confirmed = { entities: [...target.entities], constraints: [...target.constraints] };
    this.initialModel = this.confirmed;
    this.current = this.confirmed;
    this.seenDocument = port.getState().document;
    this.seenParams = paramsOf(port.getState());
    this.unsubscribeDocument = port.subscribe?.(() => this.documentChanged()) ?? null;
    this.cached = this.build();
    // Solved once on open, so the states (and the status in the box) are the solver's, even for an empty sketch.
    this.touch();
  }

  /**
   * The document changed while the sketch is open: a parameter was edited, or an undo was run. The sketch's preview was
   * dropped with it, so the sketch is solved again against the new document, and its sizes follow the new values.
   */
  private documentChanged(): void {
    if (this.disposed || this.finished) return;
    const state = this.port.getState();
    if (state.document === this.seenDocument) {
      // The document is the same, but a run may have finished with new parameter values (the store announces the run
      // after the edit). A size reads its value from those, so the labels are read again now; otherwise they stay on
      // the old value until something else changes the sketch.
      const params = paramsOf(state);
      if (params.values !== this.seenParams.values || params.issues !== this.seenParams.issues) {
        this.seenParams = params;
        this.notify();
      }
      return;
    }
    this.seenDocument = state.document;
    this.seenParams = paramsOf(state);
    this.touch();
  }

  private stopWatchingDocument(): void {
    this.unsubscribeDocument?.();
    this.unsubscribeDocument = null;
  }

  get sketchId(): Id {
    return this.target.sketchId;
  }

  get isFinished(): boolean {
    return this.finished;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  /** The name and plane of the sketch, for the box at the top of the viewport. */
  get info(): { readonly name: string; readonly frame: SketchPlaneFrame; readonly isNew: boolean } {
    return { name: this.target.name, frame: this.target.frame, isNew: this.target.isNew };
  }

  snapshot(): SketchSnapshot {
    return this.cached;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  addEntities(batch: SketchBatch): SubmitResult {
    const sized = batch.constraints.some((c) => SIZE_KINDS.has(c.constraint.kind));
    // A size on geometry already in the sketch must remove a way to move; a batch that brings its own geometry is only checked for settling.
    const size: 'add' | 'edit' | false = !sized ? false : batch.entities.length === 0 ? 'add' : 'edit';
    return this.submit('edit', (m) => validateBatch(m, batch) ?? null, (m) => ({
      entities: [...m.entities, ...batch.entities],
      constraints: [...m.constraints, ...batch.constraints],
    }), false, size);
  }

  setConstruction(ids: readonly Id[], value: boolean): SubmitResult {
    const set = new Set(ids);
    return this.submit(
      'edit',
      (m) => {
        const missing = ids.find((id) => !m.entities.some((e) => e.id === id));
        return missing ? `No entity ${missing} in the sketch.` : null;
      },
      (m) => ({ entities: m.entities.map((e) => (set.has(e.id) ? { ...e, construction: value } : e)), constraints: m.constraints }),
    );
  }

  /** The named values of the document's latest committed run. Sizes read them, so a parameter change reaches a size. */
  sizeScope(): SizeScope {
    const s = this.port.getState();
    return sizeScopeOf(s.document, s.paramValues, s.paramIssues);
  }

  moveLabel(constraintId: Id, delta: Vec2): SubmitResult {
    if (this.disposed) return { ok: false, error: 'The sketch is closed.' };
    // A drag that did not move makes no ticket, so it adds no undo step.
    if (delta.x === 0 && delta.y === 0) return { ok: true, ticket: this.acceptedTicket() };
    return this.submit(
      'edit',
      (m) => (m.constraints.some((x) => x.id === constraintId && 'value' in x.constraint) ? null : `No dimension ${constraintId} in the sketch.`),
      (m) => ({
        entities: m.entities,
        constraints: m.constraints.map((x) =>
          x.id === constraintId ? { ...x, labelOffset: { dx: (x.labelOffset?.dx ?? 0) + delta.x, dy: (x.labelOffset?.dy ?? 0) + delta.y } } : x,
        ),
      }),
    );
  }

  editDimension(constraintId: Id, expr: string): SubmitResult {
    const unitOf = (m: SketchModel) => {
      const c = m.constraints.find((x) => x.id === constraintId);
      if (!c || !('value' in c.constraint)) return null;
      return unitForKind(c.constraint.kind === 'angle' ? 'angle' : 'linear') === 'deg' ? 'deg' : 'mm';
    };
    if (expr.trim() === '') return { ok: false, error: 'Type a value for the dimension.' };
    // The same rule as placing a dimension: a value that is zero, negative or not a length or angle is refused here,
    // with its reason, so the shape keeps its last good state instead of failing to solve.
    const target = this.current.constraints.find((x) => x.id === constraintId);
    const parsed = parseDimensionValue(expr, target && 'value' in target.constraint && target.constraint.kind === 'angle' ? 'deg' : 'mm', this.sizeScope());
    if (!parsed.ok) return { ok: false, error: parsed.error };
    return this.submit(
      'edit',
      (m) => {
        if (!m.constraints.some((x) => x.id === constraintId)) return `No dimension ${constraintId} in the sketch.`;
        return unitOf(m) ? null : 'That constraint has no dimension.';
      },
      (m) => {
        const unit = unitOf(m) ?? 'mm';
        const text = normaliseExpr(expr, unit);
        return {
          entities: m.entities,
          constraints: m.constraints.map((x) => {
            if (x.id !== constraintId) return x;
            return { ...x, constraint: { ...x.constraint, value: { expr: text } } } as SketchConstraint;
          }),
        };
      },
      false,
      'edit',
    );
  }

  deleteItems(ids: readonly Id[]): SubmitResult {
    const apply = (m: SketchModel): SketchModel => {
      const gone = new Set(ids);
      let changed = true;
      while (changed) {
        changed = false;
        for (const e of m.entities) {
          if (gone.has(e.id)) continue;
          if (entityRefs(e).some((r) => gone.has(r))) {
            gone.add(e.id);
            changed = true;
          }
        }
      }
      return {
        entities: m.entities.filter((e) => !gone.has(e.id)),
        constraints: m.constraints.filter((c) => !gone.has(c.id) && !constraintTouches(c, gone)),
      };
    };
    return this.submit(
      'edit',
      (m) => {
        const after = apply(m);
        return after.entities.length + after.constraints.length === m.entities.length + m.constraints.length ? 'Nothing to delete.' : null;
      },
      apply,
    );
  }

  /**
   * Grabs a point, a line or a circle. A point moves to the cursor; a line moves with it; a circle's radius follows it.
   * A grab that the constraints fix is refused, with the reason, so the shape does not seem to ignore the mouse.
   */
  dragBegin(id: Id, at?: Vec2): HostResult {
    if (this.drag) return { ok: false, error: 'A drag is already in progress.' };
    const entity = this.current.entities.find((x) => x.id === id);
    if (!entity) return { ok: false, error: 'Nothing to drag there.' };
    const point = (pid: Id) => {
      const p = this.current.entities.find((x) => x.id === pid);
      return p && p.kind === 'point' ? { x: p.x, y: p.y } : null;
    };
    const mobility = this.dragStates?.mobility ?? this.states.mobility;
    let starts: Record<Id, Vec2> = {};
    let centreId: Id | undefined;
    switch (entity.kind) {
      case 'point': {
        const at = point(entity.id);
        if (!at) return { ok: false, error: 'Nothing to drag there.' };
        starts = { [entity.id]: at };
        break;
      }
      case 'line': {
        const a = point(entity.start);
        const b = point(entity.end);
        if (!a || !b) return { ok: false, error: 'Nothing to drag there.' };
        starts = { [entity.start]: a, [entity.end]: b };
        break;
      }
      case 'circle': {
        const c = point(entity.center);
        if (!c) return { ok: false, error: 'Nothing to drag there.' };
        starts = { [entity.center]: c };
        centreId = entity.center;
        break;
      }
      default:
        return { ok: false, error: 'This kind of geometry cannot be dragged. Change it with its dimensions.' };
    }
    starts = this.withCoincident(starts);
    if (mobility[id] === 'fixed') {
      const what = entity.kind === 'point' ? 'This point' : entity.kind === 'line' ? 'This line' : 'This circle';
      return { ok: false, error: `${what} cannot move: its constraints fix it. Remove a constraint to move it.` };
    }
    // The press is where the pointer went down. Without it, the first endpoint stands in for it.
    const first = Object.values(starts)[0] ?? { x: 0, y: 0 };
    const press = at ? { x: at.x, y: at.y } : first;
    this.drag = { kind: entity.kind, id, press, cursor: press, starts, ...(centreId ? { centreId } : {}) };
    this.notify();
    return { ok: true };
  }

  /** The grab's points with every point coincident with them, so the whole joint moves and the solver keeps its shape. */
  private withCoincident(starts: Record<Id, Vec2>): Record<Id, Vec2> {
    const out: Record<Id, Vec2> = { ...starts };
    const queue = Object.keys(starts);
    const pointAt = (pid: Id): Vec2 | null => {
      const p = this.current.entities.find((x) => x.id === pid);
      return p && p.kind === 'point' ? { x: p.x, y: p.y } : null;
    };
    while (queue.length > 0) {
      const pid = queue.shift()!;
      for (const c of this.current.constraints) {
        if (!c.enabled || c.constraint.kind !== 'coincident') continue;
        const pair = [c.constraint.a.entity, c.constraint.b.entity];
        if (!pair.includes(pid)) continue;
        const other = pair[0] === pid ? pair[1]! : pair[0]!;
        if (out[other]) continue;
        const at = pointAt(other);
        if (!at) continue;
        out[other] = at;
        queue.push(other);
      }
    }
    return out;
  }

  dragMove(p: Vec2): HostResult {
    if (!this.drag) return { ok: false, error: 'No drag in progress.' };
    this.drag = { ...this.drag, cursor: { x: p.x, y: p.y } };
    this.pinBlocked = false;
    this.rev++;
    this.notify();
    void this.pump();
    return { ok: true };
  }

  dragEnd(): SubmitResult {
    const drag = this.drag;
    if (!drag) return { ok: false, error: 'No drag in progress.' };
    const frame = this.dragStates;
    this.drag = null;
    this.dragStates = null;
    const moved = drag.cursor.x !== drag.press.x || drag.cursor.y !== drag.press.y;
    if (!moved) {
      this.rev++;
      this.notify();
      void this.pump();
      return { ok: true, ticket: this.acceptedTicket() };
    }
    const final = drag;
    return this.submit(
      'edit',
      (m) => (m.entities.some((e) => e.id === final.id) ? null : `${final.id} is gone.`),
      (m) => withSolvedFrame(moveModel(m, final), frame?.points ?? null, frame?.radii ?? null),
      true,
    );
  }

  applyEdit(edit: SketchEdit): SubmitResult {
    return this.submit(
      'edit',
      (m) => editProblem(m, edit),
      (m) => applyEditTo(m, edit),
    );
  }

  setSelection(ids: readonly Id[]): void {
    this.selection = [...ids];
    this.notify();
  }

  /** Reverts the last accepted edit inside this sketch. Refused while an edit is still being checked. */
  /**
   * Reverts the last accepted edit. While an edit is still being solved, the undo waits in a queue and runs when the
   * sketch is idle, so a press is never lost. Refused only when there is nothing to undo.
   */
  undo(): HostResult {
    if (this.disposed) return { ok: false, error: 'The sketch is closed.' };
    if (!this.isIdle()) {
      if (this.history.length + this.pendingUndoCount() === 0) return { ok: false, error: 'Nothing to undo in this sketch.' };
      this.queued.push('undo');
      return { ok: true };
    }
    return this.runUndo();
  }

  redo(): HostResult {
    if (this.disposed) return { ok: false, error: 'The sketch is closed.' };
    if (!this.isIdle()) {
      if (this.redoStack.length === 0) return { ok: false, error: 'Nothing to redo in this sketch.' };
      this.queued.push('redo');
      return { ok: true };
    }
    return this.runRedo();
  }

  private pendingUndoCount(): number {
    return this.queued.filter((q) => q === 'undo').length;
  }

  private runUndo(): HostResult {
    const target = this.history.pop();
    if (!target) return { ok: false, error: 'Nothing to undo in this sketch.' };
    this.addOp('undo', () => null, () => target, () => this.history.push(target));
    return { ok: true };
  }

  private runRedo(): HostResult {
    const target = this.redoStack.pop();
    if (!target) return { ok: false, error: 'Nothing to redo in this sketch.' };
    this.addOp('redo', () => null, () => target, () => this.redoStack.push(target));
    return { ok: true };
  }

  /**
   * Makes the sketch one undo step in the document and closes it. Waits for pending work. Refuses a sketch that does not
   * solve, so a broken sketch is never committed without the user seeing why.
   */
  async finish(): Promise<FinishResult> {
    if (this.disposed) return { ok: false, message: 'The sketch is already closed.' };
    await this.whenIdle();
    if (this.drag) return { ok: false, message: 'Finish the drag first.' };
    const status = this.states.status;
    if (status === 'over' || status === 'failed' || status === 'notConverged') {
      return { ok: false, message: this.states.diagnostics[0]?.message ?? 'The sketch does not solve yet. Fix it, or cancel.' };
    }
    if (!this.lastSent || !this.lastSent.ok || this.lastSent.model !== this.confirmed) {
      const outcome = await this.port.preview('Edit sketch', documentChange(this.target, this.confirmed, false));
      if (outcome.status === 'refused') return { ok: false, message: outcome.message };
      if (outcome.status === 'shown') {
        const fe = outcome.preview.features[this.target.sketchId];
        if (fe && fe.state !== 'ok') return { ok: false, message: failureOf(fe).message };
      }
      if (outcome.status === 'superseded') return { ok: false, message: 'The sketch changed while it was checked. Try Finish again.' };
    }
    // The sketch is checked. Discard the preview and make the change as one edit: the whole document is regenerated
    // once, so features after the sketch are rebuilt too. A problem there is reported, not hidden.
    this.stopWatchingDocument();
    this.port.discardPreview();
    const changed = this.target.isNew || this.changedSinceStart();
    if (changed) {
      const ok = await this.port.edit('Edit sketch', documentChange(this.target, this.confirmed, true));
      if (!ok) return { ok: false, message: this.port.getState().error?.message ?? 'The sketch could not be kept.' };
    }
    this.dependantProblem = this.port.getState().error?.message ?? null;
    this.finished = true;
    this.disposed = true;
    this.notify();
    return { ok: true };
  }

  /** Drops the sketch: the document preview is discarded and pending tickets are rejected. The document is not changed. */
  discard(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopWatchingDocument();
    this.port.discardPreview();
    for (const op of this.pending) op.resolve({ status: 'rejected', error: 'The sketch was cancelled.' });
    this.pending = [];
    this.current = this.confirmed;
    this.notify();
  }

  /** Whether the sketch differs from how it was when it opened (an edit was accepted). */
  changedSinceStart(): boolean {
    return this.history.length > 0 || this.confirmed !== this.initialModel;
  }

  private submit(kind: 'edit', check: (m: SketchModel) => string | null, apply: (m: SketchModel) => SketchModel, drag = false, size: 'add' | 'edit' | false = false): SubmitResult {
    if (this.disposed) return { ok: false, error: 'The sketch is closed.' };
    const error = check(this.current);
    if (error) return { ok: false, error };
    const op = this.addOp(kind, check, apply, undefined, drag, size);
    return { ok: true, ticket: { id: op.id, settled: op.settled } satisfies SketchTicket };
  }

  private addOp(kind: Op['kind'], check: (m: SketchModel) => string | null, apply: (m: SketchModel) => SketchModel, restore?: () => void, drag = false, size: 'add' | 'edit' | false = false): Op {
    let resolve!: (o: TicketOutcome) => void;
    const settled = new Promise<TicketOutcome>((r) => {
      resolve = r;
    });
    const op: Op = { id: this.nextTicket++, kind, check, apply, resolve, settled, ...(restore ? { restore } : {}), ...(drag ? { drag } : {}), ...(size ? { size } : {}) };
    this.pending.push(op);
    this.touch();
    return op;
  }

  private acceptedTicket(): SketchTicket {
    const id = this.nextTicket++;
    return { id, settled: Promise.resolve({ status: 'accepted' }) };
  }

  /** Recomputes the optimistic model from the confirmed one, then asks for a solve. */
  private touch(): void {
    this.current = this.fold();
    this.rev++;
    this.notify();
    void this.pump();
  }

  /** Applies the pending operations in order. One that no longer checks is rejected, with the reason. */
  private fold(): SketchModel {
    let m = this.confirmed;
    const keep: Op[] = [];
    for (const op of this.pending) {
      const err = op.check(m);
      if (err) {
        op.restore?.();
        op.resolve({ status: 'rejected', error: err });
        continue;
      }
      m = op.apply(m);
      keep.push(op);
    }
    this.pending = keep;
    return m;
  }

  /** The loop that sends the newest wanted model to the document, one at a time. */
  private async pump(): Promise<void> {
    if (this.sending || this.disposed) {
      this.checkIdle();
      return;
    }
    if (this.sentRev === this.rev) {
      this.checkIdle();
      return;
    }
    const want: Want = {
      rev: this.rev,
      model: this.drag ? (this.pinBlocked ? moveModel(this.current, this.drag) : dragPreviewModel(this.current, this.drag)) : this.current,
      ops: [...this.pending],
      drag: this.drag !== null,
      pinned: this.drag !== null && !this.pinBlocked,
    };
    this.sentRev = want.rev;
    this.sending = true;
    let outcome: PreviewOutcome;
    try {
      outcome = await this.port.preview('Edit sketch', documentChange(this.target, want.model, false));
    } catch (err) {
      outcome = { status: 'refused', code: 'INTERNAL', message: err instanceof Error ? err.message : String(err) };
    }
    this.sending = false;
    if (this.disposed) {
      // The sketch was cancelled while this preview was in flight. Its result must not stay on the document.
      this.port.discardPreview();
      this.checkIdle();
      return;
    }
    this.apply(want, outcome);
    void this.pump();
  }

  /** Uses the document's answer for one wanted model. */
  private apply(want: Want, outcome: PreviewOutcome): void {
    const id = this.target.sketchId;
    if (outcome.status === 'superseded') return;
    let out: SketchOutput | undefined;
    let fail: { code: string; message: string; constraintIds: readonly Id[] } | null = null;
    switch (outcome.status) {
      case 'unchanged':
        out = this.port.getState().sketches.get(id);
        if (!out) fail = { code: 'INTERNAL', message: 'The sketch did not solve.', constraintIds: [] };
        break;
      case 'refused':
        fail = { code: outcome.code, message: outcome.message, constraintIds: [] };
        break;
      case 'shown': {
        const fe = outcome.preview.features[id];
        if (fe && fe.state !== 'ok') {
          fail = fe.state === 'error'
            ? { code: fe.code, message: fe.message, constraintIds: fe.constraintIds ?? [] }
            : failureOf(fe);
        } else {
          out = outcome.preview.sketches.get(id);
          if (!out) fail = { code: 'INTERNAL', message: 'The sketch did not solve.', constraintIds: [] };
        }
        break;
      }
    }

    // A pinned point that the solve leaves short of the pointer (the sketch holds it elsewhere, and the solve settles on
    // another valid pose) is treated as a failed pin: the frame is sent again unpinned, as above.
    if (want.drag && want.pinned && !fail && out && this.drag?.kind === 'point') {
      // The pinned position is the one this frame was sent with (the grabbed point's place in the wanted model).
      const pinned = want.model.entities.find((e) => e.id === this.drag?.id);
      const at = out.points[this.drag.id];
      if (pinned?.kind === 'point' && (!at || Math.hypot(at.x - pinned.x, at.y - pinned.y) > 0.01)) {
        fail = { code: 'PIN', message: 'the pinned point was not held at the pointer', constraintIds: [] };
      }
    }
    if (want.drag && want.pinned && fail) {
      // The pins conflict with the sketch here (a constrained point cannot be at the pointer). The same pointer is sent
      // again without them, and the solve decides where the point goes, as it did before pins.
      this.pinBlocked = true;
      this.sentRev = -1;
      return;
    }
    if (want.drag) {
      // A drag frame is transient. A frame that did not solve leaves the last good frame on screen.
      if (out && !fail) this.dragStates = { ...statesFromSolve(out, want.model.entities), points: out.points, radii: out.radii ?? null };
      this.lastSent = { model: want.model, ok: !fail };
      this.notify();
      return;
    }

    // A size is refused when it does not settle, or when it adds nothing: its label would be a second way of saying what
    // the sketch already fixes (a copy's width set by its original, for example).
    const sized = want.ops.some((o) => o.size);
    if (!fail && out && want.ops.some((o) => o.size === 'add') && this.states.dof !== null) {
      const after = statesFromSolve(out, want.model.entities).dof;
      if (after !== null && after >= this.states.dof) {
        fail = { code: 'SIZE_REDUNDANT', message: 'the sketch already fixes that: its other sizes and relations (a mirror included) set it.', constraintIds: [] };
      }
    }
    // A drag release that does not solve is undone: the sketch goes back to the last solved state, and says it could not move.
    const dragged = want.ops.some((o) => o.drag);
    if (fail) {
      if (NOT_DECIDED_CODES.has(fail.code) && !dragged && !sized) {
        // The solver could not decide: the edits stand as typed, nothing is proved, and the status says so.
        this.accept(want.ops, null);
        this.states = { ...this.states, status: undecidedStatus(fail.code), diagnostics: [{ severity: 'warning', message: fail.message, constraintIds: [], entityIds: [] }], points: null, radii: null };
        this.lastSent = { model: want.model, ok: false };
        this.touchDisplay();
        return;
      }
      // A proved conflict or a refusal: the newest edit is removed and its ticket says why. The rest are checked again.
      const newest = want.ops[want.ops.length - 1];
      this.lastSent = { model: want.model, ok: false };
      if (newest) {
        this.pending = this.pending.filter((o) => o !== newest);
        newest.restore?.();
        const reason = NOT_DECIDED_CODES.has(fail.code) ? 'the solver did not settle there.' : fail.message;
        newest.resolve({ status: 'rejected', error: newest.drag ? `Could not move there: ${reason}` : newest.size ? `That size cannot be set: ${reason}` : reason });
      }
      this.current = this.fold();
      // Another pass is needed only when an edit was removed. Without one the same model would be sent again and refused again,
      // without end, so the pass stops here and the refusal stays on screen.
      if (newest) this.rev++;
      this.notify();
      return;
    }

    if (out) {
      this.accept(want.ops, out);
      this.states = statesFromSolve(out, this.confirmed.entities);
      this.lastSent = { model: want.model, ok: true };
      this.touchDisplay();
    }
  }

  /** Settles the operations as accepted, in order. With a solve, the solved coordinates are written into the stored model. */
  private accept(ops: readonly Op[], out: SketchOutput | null): void {
    const settle = new Set(ops);
    let m = this.confirmed;
    for (const op of ops) {
      const before = m;
      m = op.apply(m);
      if (op.kind === 'edit') {
        this.history.push(before);
        this.redoStack = [];
      } else if (op.kind === 'undo') {
        this.redoStack.push(before);
      } else {
        this.history.push(before);
      }
    }
    if (out) m = writeBackSolved(m, out.points, out.radii);
    this.confirmed = m;
    this.pending = this.pending.filter((o) => !settle.has(o));
    for (const op of ops) op.resolve({ status: 'accepted' });
    this.current = this.fold();
  }

  private touchDisplay(): void {
    this.current = this.fold();
    this.notify();
    this.checkIdle();
  }

  private whenIdle(): Promise<void> {
    if (this.isIdle()) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private isIdle(): boolean {
    return !this.sending && this.sentRev === this.rev && this.pending.length === 0 && this.drag === null;
  }

  private checkIdle(): void {
    if (!this.isIdle()) return;
    // Queued undo and redo run first, one at a time: each one makes the sketch busy until it is solved.
    const next = this.queued.shift();
    if (next) {
      if (next === 'undo') this.runUndo();
      else this.runRedo();
      return;
    }
    if (this.idleWaiters.length === 0) return;
    const ready = this.idleWaiters;
    this.idleWaiters = [];
    for (const r of ready) r();
  }

  private build(): SketchSnapshot {
    const dragging = this.drag !== null;
    return {
      revision: this.revision,
      frame: this.target.frame,
      entities: this.current.entities,
      constraints: this.current.constraints,
      states: dragging && this.dragStates ? this.dragStates : this.states,
      selection: this.selection.filter((id) => this.current.entities.some((e) => e.id === id) || this.current.constraints.some((c) => c.id === id)),
      pending: this.pending.length,
      transient: dragging,
      canUndo: this.history.length > 0,
      canRedo: this.redoStack.length > 0,
    };
  }

  private notify(): void {
    this.revision++;
    this.cached = this.build();
    for (const l of this.listeners) l(this.cached);
  }
}
