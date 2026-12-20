/**
 * In-memory SketchHost for the dev page and tests. It follows ADR-008: each
 * edit is an operation checked against the optimistic state, queued as a
 * pending ticket, and confirmed or rolled back when the test (or a real
 * document) settles it. It has no solver, so its states are UNSOLVED unless a
 * fixture supplies them.
 *
 * `settle: 'immediate'` (the default) accepts every ticket at once.
 * `settle: 'manual'` leaves tickets pending until `settle()` is called, which
 * is how tests simulate late acceptance and late rejection.
 */
import { parseDimensionValue, unitForKind } from '../geometry/dimension-value';
import type { Vec2 } from '../geometry/vec2';
import type { SketchPlaneFrame } from '../plane/frame';
import type { Id, SketchBatch, SketchConstraint, SketchEdit, SketchEntity } from '../model/types';
import {
  UNSOLVED,
  type SketchHost,
  type SketchSnapshot,
  type SketchStates,
  type SketchTicket,
  type SubmitResult,
  type HostResult,
  type TicketOutcome,
} from './sketch-host';
import { validateBatch } from './validate';
import { applyEditTo, editProblem } from './apply-edit';

type Listener = (snapshot: SketchSnapshot) => void;

interface Model {
  readonly entities: readonly SketchEntity[];
  readonly constraints: readonly SketchConstraint[];
}

/** One edit. `check` runs against the optimistic state; `apply` returns the next state. */
interface Op {
  check(m: Model): string | null;
  apply(m: Model): Model;
}

interface Pending {
  readonly id: number;
  readonly op: Op;
  readonly resolve: (o: TicketOutcome) => void;
}

export interface MemoryHostOptions {
  readonly settle?: 'immediate' | 'manual';
}

export class MemorySketchHost implements SketchHost {
  private confirmed: Model;
  private current: Model;
  private pending: Pending[] = [];
  private nextTicket = 1;
  private selection: Id[] = [];
  private states: SketchStates = UNSOLVED;
  private revision = 0;
  private drag: { pointId: Id; start: Vec2; at: Vec2 } | null = null;
  private cached: SketchSnapshot;
  private readonly listeners = new Set<Listener>();
  private readonly settleMode: 'immediate' | 'manual';
  /** Confirmed models before each accepted edit, newest last. Undo pops one. */
  private history: Model[] = [];

  constructor(
    private readonly frame: SketchPlaneFrame,
    initial: { entities?: readonly SketchEntity[]; constraints?: readonly SketchConstraint[] } = {},
    options: MemoryHostOptions = {},
  ) {
    this.confirmed = { entities: [...(initial.entities ?? [])], constraints: [...(initial.constraints ?? [])] };
    this.current = this.confirmed;
    this.settleMode = options.settle ?? 'immediate';
    this.cached = this.build();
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

  /** Ids of tickets waiting to settle, oldest first. For tests of late outcomes. */
  pendingTicketIds(): readonly number[] {
    return this.pending.map((p) => p.id);
  }

  /**
   * Settles a ticket. Accepted tickets must settle oldest first, because each
   * builds on the one before. A rejection removes that edit, and later edits
   * are checked again against the rolled-back state; any that fail are rejected too.
   */
  settle(ticketId: number, outcome: TicketOutcome): void {
    const index = this.pending.findIndex((p) => p.id === ticketId);
    if (index < 0) throw new Error(`Ticket ${ticketId} is not pending.`);
    if (outcome.status === 'accepted') {
      if (index !== 0) throw new Error('Accepted tickets must settle oldest first.');
      const [done] = this.pending.splice(0, 1);
      this.history.push(this.confirmed);
      this.confirmed = done!.op.apply(this.confirmed);
      done!.resolve(outcome);
      this.rebuildCurrent();
      this.commit();
      return;
    }
    const [rejected] = this.pending.splice(index, 1);
    rejected!.resolve(outcome);
    this.rebuildCurrent();
    this.commit();
  }

  addEntities(batch: SketchBatch): SubmitResult {
    return this.submit({
      check: (m) => validateBatch(m, batch) ?? null,
      apply: (m) => ({ entities: [...m.entities, ...batch.entities], constraints: [...m.constraints, ...batch.constraints] }),
    });
  }

  setConstruction(ids: readonly Id[], value: boolean): SubmitResult {
    const set = new Set(ids);
    return this.submit({
      check: (m) => {
        const missing = ids.find((id) => !m.entities.some((e) => e.id === id));
        return missing ? `No entity ${missing} in the sketch.` : null;
      },
      apply: (m) => ({ entities: m.entities.map((e) => (set.has(e.id) ? { ...e, construction: value } : e)), constraints: m.constraints }),
    });
  }

  dragBegin(pointId: Id): HostResult {
    if (this.drag) return { ok: false, error: 'A drag is already in progress.' };
    const e = this.current.entities.find((x) => x.id === pointId);
    if (!e || e.kind !== 'point') return { ok: false, error: 'Only point entities can be dragged here.' };
    this.drag = { pointId, start: { x: e.x, y: e.y }, at: { x: e.x, y: e.y } };
    this.commit();
    return { ok: true };
  }

  dragMove(p: Vec2): HostResult {
    if (!this.drag) return { ok: false, error: 'No drag in progress.' };
    this.drag = { ...this.drag, at: p };
    this.commit();
    return { ok: true };
  }

  dragEnd(): SubmitResult {
    const drag = this.drag;
    if (!drag) return { ok: false, error: 'No drag in progress.' };
    this.drag = null;
    const { pointId, start, at } = drag;
    if (start.x === at.x && start.y === at.y) {
      this.commit();
      return this.acceptedTicket();
    }
    return this.submit({
      check: (m) => (m.entities.some((e) => e.id === pointId && e.kind === 'point') ? null : `Point ${pointId} is gone.`),
      apply: (m) => ({ entities: m.entities.map((e) => (e.id === pointId && e.kind === 'point' ? { ...e, x: at.x, y: at.y } : e)), constraints: m.constraints }),
    });
  }

  moveLabel(constraintId: Id, delta: Vec2): SubmitResult {
    return this.submit({
      check: (m) => (m.constraints.some((x) => x.id === constraintId && 'value' in x.constraint) ? null : `No dimension ${constraintId}.`),
      apply: (m) => ({
        entities: m.entities,
        constraints: m.constraints.map((x) =>
          x.id === constraintId ? { ...x, labelOffset: { dx: (x.labelOffset?.dx ?? 0) + delta.x, dy: (x.labelOffset?.dy ?? 0) + delta.y } } : x,
        ),
      }),
    });
  }

  editDimension(constraintId: Id, expr: string): SubmitResult {
    // The value is read by the document's expression language, in the unit of the dimension. The dev host has no parameters.
    const unitOf = (m: Model): 'mm' | 'deg' | null => {
      const c = m.constraints.find((x) => x.id === constraintId);
      if (!c || !('value' in c.constraint)) return null;
      return unitForKind(c.constraint.kind === 'angle' ? 'angle' : 'linear');
    };
    return this.submit({
      check: (m) => {
        const c = m.constraints.find((x) => x.id === constraintId);
        if (!c) return `No constraint ${constraintId}.`;
        const unit = unitOf(m);
        if (!unit) return 'That constraint has no dimension.';
        const parsed = parseDimensionValue(expr, unit);
        return parsed.ok ? null : parsed.error;
      },
      apply: (m) => {
        const c = m.constraints.find((x) => x.id === constraintId)!;
        const k = c.constraint as SketchConstraint['constraint'] & { value: { expr: string } };
        const unit = unitOf(m)!;
        const stored = parseDimensionValue(expr, unit);
        const storedExpr = stored.ok ? stored.expr : expr;
        return {
          entities: m.entities,
          constraints: m.constraints.map((x) => (x.id === constraintId ? { ...x, constraint: { ...k, value: { expr: storedExpr } } } : x)),
        };
      },
    });
  }

  deleteItems(ids: readonly Id[]): SubmitResult {
    const apply = (m: Model): Model => {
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
        constraints: m.constraints.flatMap((c) => {
          if (gone.has(c.id)) return [];
          if (c.constraint.kind === 'offset') {
            // ADR-013: a pair whose original or copy is gone leaves the offset; the rest keep it.
            const pairs = c.constraint.pairs.filter((p) => !gone.has(p.original) && !gone.has(p.copy));
            return pairs.length > 0 ? [{ ...c, constraint: { ...c.constraint, pairs } }] : [];
          }
          return constraintTouches(c, gone) ? [] : [c];
        }),
      };
    };
    return this.submit({
      check: (m) => {
        const after = apply(m);
        return after.entities.length + after.constraints.length === m.entities.length + m.constraints.length ? 'Nothing to delete.' : null;
      },
      apply,
    });
  }

  applyEdit(edit: SketchEdit): SubmitResult {
    return this.submit({
      check: (m) => editProblem(m, edit),
      apply: (m) => applyEditTo(m, edit),
    });
  }

  setSelection(ids: readonly Id[]): void {
    this.selection = [...ids];
    this.commit();
  }

  /** Reverts the last accepted edit. Refused while edits are pending, so no ticket is left without a state. */
  undo(): HostResult {
    if (this.pending.length > 0) return { ok: false, error: 'Wait for the pending change to finish before undoing.' };
    const previous = this.history.pop();
    if (!previous) return { ok: false, error: 'Nothing to undo.' };
    this.confirmed = previous;
    this.rebuildCurrent();
    this.commit();
    return { ok: true };
  }

  /** Fixture hook for the dev page and tests: supplies solver results. Not a solver. */
  setFixtureStates(states: SketchStates): void {
    this.states = states;
    this.commit();
  }

  private submit(spec: { check(m: Model): string | null; apply(m: Model): Model }): SubmitResult {
    const error = spec.check(this.current);
    if (error) return { ok: false, error };
    const op: Op = { check: spec.check, apply: spec.apply };
    const id = this.nextTicket++;
    let resolve!: (o: TicketOutcome) => void;
    const settled = new Promise<TicketOutcome>((r) => {
      resolve = r;
    });
    this.pending.push({ id, op, resolve });
    this.current = spec.apply(this.current);
    if (this.settleMode === 'immediate') {
      this.settle(id, { status: 'accepted' });
    } else {
      this.commit();
    }
    return { ok: true, ticket: { id, settled } satisfies SketchTicket };
  }

  private acceptedTicket(): SubmitResult {
    const id = this.nextTicket++;
    return { ok: true, ticket: { id, settled: Promise.resolve({ status: 'accepted' }) } };
  }

  /** Re-derives the optimistic state from the confirmed one. A pending edit that no longer checks is rejected. */
  private rebuildCurrent(): void {
    let m = this.confirmed;
    const keep: Pending[] = [];
    for (const p of this.pending) {
      const err = p.op.check(m);
      if (err) {
        p.resolve({ status: 'rejected', error: `Rejected after an earlier change: ${err}` });
        continue;
      }
      m = p.op.apply(m);
      keep.push(p);
    }
    this.pending = keep;
    this.current = m;
  }

  private build(): SketchSnapshot {
    const drag = this.drag;
    const entities = drag
      ? this.current.entities.map((e) => (e.id === drag.pointId && e.kind === 'point' ? { ...e, x: drag.at.x, y: drag.at.y } : e))
      : this.current.entities;
    return {
      revision: this.revision,
      frame: this.frame,
      canUndo: this.history.length > 0,
      canRedo: false,
      entities,
      constraints: this.current.constraints,
      states: this.states,
      selection: this.selection.filter((id) => entities.some((e) => e.id === id) || this.current.constraints.some((c) => c.id === id)),
      pending: this.pending.length,
      transient: drag !== null,
    };
  }

  private commit(): void {
    this.revision++;
    this.cached = this.build();
    for (const l of this.listeners) l(this.cached);
  }
}

/** Adds the unit when a bare number is typed, and writes the degree sign as `deg`, which the document grammar accepts. */
export function normaliseExpr(expr: string, unit: 'mm' | 'deg'): string {
  const trimmed = expr.trim().replace(/°/g, ' deg');
  return /[a-zA-Z]/.test(trimmed) ? trimmed.replace(/\s+/g, ' ') : `${trimmed} ${unit}`;
}

export function entityRefs(e: SketchEntity): Id[] {
  switch (e.kind) {
    case 'point':
      return [];
    case 'line':
      return [e.start, e.end];
    case 'circle':
      return [e.center];
    case 'arc':
      return [e.center, e.start, e.end];
    case 'spline':
      return [...e.controlPoints];
    case 'ellipse':
      return [e.center];
    case 'projectedEdge':
      return [e.start, e.end];
    case 'text':
      return [e.anchor];
  }
}

export function constraintTouches(c: SketchConstraint, gone: ReadonlySet<Id>): boolean {
  const k = c.constraint;
  const sel = (s: { entity: Id } | undefined) => (s ? gone.has(s.entity) : false);
  switch (k.kind) {
    case 'coincident':
      return sel(k.a) || sel(k.b);
    case 'midpoint':
      return sel(k.point) || gone.has(k.line);
    case 'symmetric':
      return sel(k.a) || sel(k.b) || (typeof k.about === 'string' ? gone.has(k.about) : sel(k.about));
    case 'fixed':
      return sel(k.point);
    case 'distance':
    case 'horizontalDistance':
    case 'verticalDistance':
      return sel(k.a) || sel(k.b);
    case 'horizontal':
    case 'vertical':
      return gone.has(k.line);
    case 'radius':
    case 'diameter':
      return gone.has(k.entity);
    case 'distanceToLine':
      return sel(k.a) || gone.has(k.line);
    case 'distanceBetweenLines':
      return gone.has(k.a) || gone.has(k.b);
    case 'pointOnCurve':
      return sel(k.point) || gone.has(k.curve);
    case 'offset':
      // Handled by deleteItems, which keeps the pairs that are left.
      return false;
    case 'angle':
    case 'parallel':
    case 'perpendicular':
    case 'tangent':
    case 'equal':
    case 'concentric':
    case 'collinear':
      return gone.has(k.a) || gone.has(k.b);
  }
}
