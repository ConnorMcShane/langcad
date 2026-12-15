/**
 * In-memory SketchHost for the dev page and tests. It stores coordinates
 * directly and has no solver, so its states are UNSOLVED unless a fixture
 * supplies them. Dragging moves the point and does not re-solve constraints.
 */
import { parseLiteral } from '../geometry/dimensions';
import type { Vec2 } from '../geometry/vec2';
import type { SketchPlaneFrame } from '../plane/frame';
import type { Id, SketchBatch, SketchConstraint, SketchEntity } from '../model/types';
import { UNSOLVED, type HostResult, type SketchHost, type SketchSnapshot, type SketchStates } from './sketch-host';
import { validateBatch } from './validate';

type Listener = (snapshot: SketchSnapshot) => void;

export class MemorySketchHost implements SketchHost {
  private entities: SketchEntity[];
  private constraints: SketchConstraint[];
  private selection: Id[] = [];
  private states: SketchStates = UNSOLVED;
  private revision = 0;
  private drag: { pointId: Id } | null = null;
  private cached: SketchSnapshot;
  private readonly listeners = new Set<Listener>();

  constructor(
    private readonly frame: SketchPlaneFrame,
    initial: { entities?: readonly SketchEntity[]; constraints?: readonly SketchConstraint[] } = {},
  ) {
    this.entities = [...(initial.entities ?? [])];
    this.constraints = [...(initial.constraints ?? [])];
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

  addEntities(batch: SketchBatch): HostResult {
    const error = validateBatch({ entities: this.entities, constraints: this.constraints }, batch);
    if (error) return { ok: false, error };
    this.entities = [...this.entities, ...batch.entities];
    this.constraints = [...this.constraints, ...batch.constraints];
    this.commit();
    return { ok: true };
  }

  setConstruction(ids: readonly Id[], value: boolean): HostResult {
    const set = new Set(ids);
    const missing = ids.filter((id) => !this.entities.some((e) => e.id === id));
    if (missing.length) return { ok: false, error: `No entity ${missing[0]} in the sketch.` };
    this.entities = this.entities.map((e) => (set.has(e.id) ? { ...e, construction: value } : e));
    this.commit();
    return { ok: true };
  }

  dragBegin(pointId: Id): HostResult {
    if (this.drag) return { ok: false, error: 'A drag is already in progress.' };
    const e = this.entities.find((x) => x.id === pointId);
    if (!e || e.kind !== 'point') return { ok: false, error: 'Only point entities can be dragged here.' };
    this.drag = { pointId };
    return { ok: true };
  }

  dragMove(p: Vec2): HostResult {
    if (!this.drag) return { ok: false, error: 'No drag in progress.' };
    const id = this.drag.pointId;
    this.entities = this.entities.map((e) => (e.id === id && e.kind === 'point' ? { ...e, x: p.x, y: p.y } : e));
    this.commit();
    return { ok: true };
  }

  dragEnd(): HostResult {
    if (!this.drag) return { ok: false, error: 'No drag in progress.' };
    this.drag = null;
    return { ok: true };
  }

  editDimension(constraintId: Id, expr: string): HostResult {
    const c = this.constraints.find((x) => x.id === constraintId);
    if (!c) return { ok: false, error: `No constraint ${constraintId}.` };
    const k = c.constraint;
    if (!('value' in k)) return { ok: false, error: 'That constraint has no dimension.' };
    const lit = parseLiteral(expr);
    if (!lit) return { ok: false, error: 'Enter a number, optionally with a unit, such as 40 mm.' };
    if (lit.value <= 0) return { ok: false, error: 'A dimension must be greater than zero.' };
    // A bare number takes the unit of its dimension: degrees for angles, millimetres otherwise.
    const unit = k.kind === 'angle' ? 'deg' : 'mm';
    const stored = /[a-zA-Z°]/.test(expr) ? expr.trim() : `${expr.trim()} ${unit}`;
    this.constraints = this.constraints.map((x) => (x.id === constraintId ? { ...x, constraint: { ...k, value: { expr: stored } } } : x));
    this.commit();
    return { ok: true };
  }

  deleteItems(ids: readonly Id[]): HostResult {
    const gone = new Set(ids);
    // Cascade: a point takes with it the lines, circles and arcs that use it.
    let changed = true;
    while (changed) {
      changed = false;
      for (const e of this.entities) {
        if (gone.has(e.id)) continue;
        const refs = entityRefs(e);
        if (refs.some((r) => gone.has(r))) {
          gone.add(e.id);
          changed = true;
        }
      }
    }
    const before = this.entities.length + this.constraints.length;
    this.entities = this.entities.filter((e) => !gone.has(e.id));
    this.constraints = this.constraints.filter((c) => !gone.has(c.id) && !constraintTouches(c, gone));
    if (this.entities.length + this.constraints.length === before) return { ok: false, error: 'Nothing to delete.' };
    this.selection = this.selection.filter((id) => !gone.has(id));
    this.commit();
    return { ok: true };
  }

  setSelection(ids: readonly Id[]): void {
    this.selection = [...ids];
    this.commit();
  }

  /** Fixture hook for the dev page: supplies solver states so the colours can be checked. Not a solver. */
  setFixtureStates(states: SketchStates): void {
    this.states = states;
    this.commit();
  }

  private build(): SketchSnapshot {
    return {
      revision: this.revision,
      frame: this.frame,
      entities: this.entities,
      constraints: this.constraints,
      states: this.states,
      selection: this.selection,
    };
  }

  private commit(): void {
    this.revision++;
    this.cached = this.build();
    for (const l of this.listeners) l(this.cached);
  }
}

function entityRefs(e: SketchEntity): Id[] {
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
  }
}

function constraintTouches(c: SketchConstraint, gone: ReadonlySet<Id>): boolean {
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
