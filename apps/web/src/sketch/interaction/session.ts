/**
 * Headless sketch session. It owns the active tool and selection, routes pointer
 * and keyboard events through the snap engine into the tools, and sends their
 * commits to the host. It has no DOM, React or Three.js. The controller turns
 * browser events into the calls below and draws `view()`.
 */
import { resolveSketch, type ResolvedSketch } from '../geometry/resolve';
import type { Vec2 } from '../geometry/vec2';
import { freeSnap, relationWords, resolveSnap, SNAP_LABELS } from '../snap/engine';
import { buildSnapScene } from '../snap/scene';
import type { Anchor, SnapResult, SnapScene, SnapSettings } from '../snap/types';
import type { DeferredConstraint, Id, IdSource, SketchBatch, SketchConstraintKind, SketchEntity } from '../model/types';
import type { HostResult, SketchHost, SketchSnapshot, SketchTicket, SubmitResult, TicketOutcome } from '../host/sketch-host';
import { createTool, toolForKey, toolInfo } from '../tools/catalog';
import type { NumericHud } from '../tools/numeric';
import { EMPTY_PREVIEW, type PointerSample, type SketchPreview, type SketchTool, type ToolKind, type ToolResult, type ValueBoxView } from '../tools/types';
import { createIdSource } from '../model/types';
import { NO_SIZE_SCOPE, type SizeScope, type TopoRef } from '@cad/document';

export type SketchMode = ToolKind | 'select';

/** Per-event pointer data, from the controller. */
export interface PointerInput {
  /** Cursor on the sketch plane, in mm. */
  readonly cursor: Vec2;
  /** Snap reach in mm: the pixel tolerance at the current zoom. */
  readonly tolerance: number;
  /** True while the snap suppress modifier (Alt) is held. */
  readonly suppress: boolean;
  /** True while Cmd or Ctrl is held: the drawing adds no relations (the snap still places the point). */
  readonly plain?: boolean;
  /** Sketch entity under the pointer, from the pixel picker. */
  readonly hit: Id | null;
  /** Shift held: adds to the selection instead of replacing it. */
  readonly additive: boolean;
}

/** Keys the session understands. Letters and digits are passed as `char`. */
export type SessionKey =
  | { readonly key: 'Escape' }
  | { readonly key: 'Enter' }
  | { readonly key: 'Backspace' }
  | { readonly key: 'Delete' }
  | { readonly key: 'Tab' }
  | { readonly key: 'char'; readonly ch: string; readonly shift: boolean };

/** What the controller should do after a key. */
export type KeyAction = 'none' | 'exit';

export interface SessionView {
  readonly mode: SketchMode;
  readonly toolName: string;
  readonly stage: string;
  readonly hint: string;
  readonly hud: NumericHud | null;
  readonly error: string | null;
  readonly preview: SketchPreview;
  readonly snap: SnapResult;
  readonly snapLabel: string;
  /** What the snap would add, in words (empty when it adds nothing). Shown with the snap's name at the pointer. */
  readonly snapRelations: string;
  readonly hover: Id | null;
  readonly selection: readonly Id[];
  readonly dragging: boolean;
  readonly cursor: Vec2 | null;
  /** The sketch's solver status, for the status bar. */
  readonly status: string;
  /** Edits the host has not settled yet. */
  readonly pending: number;
  /** Relations the schema cannot hold yet, and a size saved while no solver is connected. Null when there is nothing to say. */
  readonly notice: string | null;
  /** The value box for a dimension that has just been placed, or null. */
  readonly valueBox: ValueBoxView | null;
}

/** Shown after a size changes while no solver is connected, so the shape is not taken to have moved. */
export const SIZE_SAVED_NOTICE = 'Size saved. The shape will not move until the solver is connected.';

/** Tools that pick a curve by where the pointer is, so a snap mark over the sketch would only be noise. */
const CURVE_PICKING = new Set<string>(['trim', 'extend']);

const DIMENSIONAL = new Set<SketchConstraintKind['kind']>([
  'distance',
  'horizontalDistance',
  'verticalDistance',
  'distanceToLine',
  'distanceBetweenLines',
  'offset',
  'angle',
  'radius',
  'diameter',
]);

export interface SessionOptions {
  readonly ids?: IdSource;
  readonly settings?: Partial<SnapSettings>;
}

/** The tools that draw lines: only they continue the end of a line or an arc (see continuationCandidates). */
const LINE_TOOLS = new Set<string>(['line', 'polyline']);

const ALL_SNAPS = new Set<SnapResult['kind']>([
  'endpoint',
  'centre',
  'origin',
  'intersection',
  'midpoint',
  'quadrant',
  'tangent',
  'continuation',
  'onCurve',
  'alignment',
  'parallel',
  'perpendicular',
  'grid',
]);

export class SketchSession {
  private readonly ids: IdSource;
  private settings: SnapSettings;
  private tool: SketchTool | null = null;
  private mode: SketchMode = 'select';
  private cursor: Vec2 | null = null;
  private snap: SnapResult = freeSnap({ x: 0, y: 0 });
  /** Cmd or Ctrl was held at the last pointer event: the drawing adds no relations. */
  private plain = false;
  private hover: Id | null = null;
  private error: string | null = null;
  private notice: string | null = null;
  /** True once a dimension was added or edited in this sketch. The notice shows while no solver is connected. */
  private sizeChanged = false;
  /** Tickets made by the current tool. A rejection of one of them resets the tool. */
  private toolTickets: SketchTicket[] = [];
  private dragPoint: Id | null = null;
  private selection: Id[] = [];
  private snapshot: SketchSnapshot;
  private resolvedCache: { revision: number; sketch: ResolvedSketch } | null = null;
  private sceneCache: { revision: number; scene: SnapScene } | null = null;
  private readonly listeners = new Set<() => void>();
  private unsubscribeHost: () => void = () => undefined;
  private lastSignature = '';

  constructor(
    private readonly host: SketchHost,
    options: SessionOptions = {},
  ) {
    this.ids = options.ids ?? this.freshIds(host);
    this.settings = {
      grid: options.settings?.grid ?? null,
      enabled: options.settings?.enabled ?? ALL_SNAPS,
    };
    this.snapshot = host.snapshot();
    this.selection = [...this.snapshot.selection];
    this.unsubscribeHost = host.subscribe((s) => this.onHostChange(s));
  }

  /** Called on every UI-visible change. Pointer moves call it only when the preview is what changed. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    this.unsubscribeHost();
    this.listeners.clear();
  }

  /** Grid pitch in mm for grid snapping, or null for no grid. */
  setGrid(spacing: number | null): void {
    this.settings = { ...this.settings, grid: spacing };
  }

  setSnapsEnabled(kinds: ReadonlySet<SnapResult['kind']>): void {
    this.settings = { ...this.settings, enabled: kinds };
  }

  /** Current geometry, cached per host revision. Tools and the renderer both read it. */
  resolved(): ResolvedSketch {
    const rev = this.snapshot.revision;
    if (!this.resolvedCache || this.resolvedCache.revision !== rev) {
      const states = this.snapshot.states;
      this.resolvedCache = { revision: rev, sketch: resolveSketch(this.snapshot.entities, states.points) };
    }
    return this.resolvedCache.sketch;
  }

  private scene(): SnapScene {
    const rev = this.snapshot.revision;
    if (!this.sceneCache || this.sceneCache.revision !== rev) {
      this.sceneCache = { revision: rev, scene: buildSnapScene(this.resolved()) };
    }
    return this.sceneCache.scene;
  }

  currentSnapshot(): SketchSnapshot {
    return this.snapshot;
  }

  getMode(): SketchMode {
    return this.mode;
  }

  /** Switches to a tool, or back to select. Any tool in progress is dropped. */
  /**
   * Ids that never collide with ids the host already holds. The counter is
   * shared across tools; a candidate is skipped while the host has it.
   */
  private freshIds(host: SketchHost): IdSource {
    const base = createIdSource(1);
    return {
      next: (prefix: string): Id => {
        const snap = host.snapshot();
        const taken = new Set<string>([
          ...snap.entities.map((e) => e.id),
          ...snap.constraints.map((c) => c.id),
        ]);
        let id = base.next(prefix);
        while (taken.has(id)) id = base.next(prefix);
        return id;
      },
    };
  }

  /**
   * P4. Copies a body edge into the sketch: two point entities at the edge's projected ends, and the copied edge that joins
   * them. One host operation, so undo takes all three back. The document pins the points on each build.
   */
  copyEdge(source: TopoRef, start: Vec2, end: Vec2): void {
    const a: SketchEntity = { id: this.ids.next('p'), kind: 'point', x: start.x, y: start.y };
    const b: SketchEntity = { id: this.ids.next('p'), kind: 'point', x: end.x, y: end.y };
    const copied: SketchEntity = { id: this.ids.next('ce'), kind: 'projectedEdge', source, start: a.id, end: b.id };
    this.applyResult({ commit: { kind: 'add', batch: { entities: [a, b, copied], constraints: [], deferred: [] } } });
    this.notifyIfChanged();
  }

  setMode(mode: SketchMode): void {
    this.tool = mode === 'select' ? null : this.makeTool(mode);
    this.mode = mode;
    this.error = null;
    this.notice = null;
    this.toolTickets = [];
    this.dragPoint = null;
    // A constraint method chosen with geometry selected takes the selection as its picks.
    if (this.tool?.preselect && this.selection.length > 0) this.applyResult(this.tool.preselect(this.selection));
    this.notifyIfChanged();
  }

  pointerMove(input: PointerInput): void {
    this.cursor = input.cursor;
    if (this.dragPoint !== null) {
      this.hostReport(this.host.dragMove(input.cursor));
      this.notifyIfChanged();
      return;
    }
    if (this.tool) {
      this.snap = this.resolve(input);
      this.tool.handle({ type: 'move', sample: this.sample(input) });
    } else {
      this.snap = freeSnap(input.cursor);
      this.hover = input.hit;
    }
    this.notifyIfChanged();
  }

  pointerDown(input: PointerInput): void {
    this.cursor = input.cursor;
    if (!this.tool) {
      this.selectAt(input);
      this.notifyIfChanged();
      return;
    }
    this.snap = this.resolve(input);
    const result = this.tool.handle({ type: 'press', sample: this.sample(input) });
    this.applyResult(result);
    this.notifyIfChanged();
  }

  pointerUp(input: PointerInput): void {
    if (this.dragPoint === null) {
      this.cursor = input.cursor;
      this.snap = this.resolve(input);
      this.releaseTool(this.sample(input));
      return;
    }
    this.cursor = input.cursor;
    this.endDrag();
  }

  /**
   * Ends a point drag as one ticket. Used on release, and when the pointer is lost before a release. A tool that
   * acts on a drag (trim) is told of the release too, so its drag ends and commits.
   */
  endDrag(): void {
    if (this.dragPoint === null) {
      if (this.cursor) this.releaseTool(this.sample({ cursor: this.cursor, tolerance: 0, suppress: false, hit: null, additive: false }));
      return;
    }
    this.track(this.host.dragEnd(), false);
    this.dragPoint = null;
    this.notifyIfChanged();
  }

  /** Tells the tool the button was released. A release that changes nothing leaves the current message alone. */
  private releaseTool(sample: PointerSample): void {
    if (!this.tool) return;
    const result = this.tool.handle({ type: 'release', sample });
    if (result.commit || result.cancelled || result.error !== undefined) this.applyResult(result);
    this.notifyIfChanged();
  }

  doubleClick(input: PointerInput): void {
    this.cursor = input.cursor;
    if (!this.tool) return;
    this.applyResult(this.tool.handle({ type: 'finish' }));
    this.notifyIfChanged();
  }

  /** Handles a key. Returns 'exit' when Escape should close the sketch. */
  key(key: SessionKey): KeyAction {
    let action: KeyAction = 'none';
    if (key.key === 'char') {
      if (this.tool && this.isEntryChar(key.ch)) {
        this.applyResult(this.tool.handle({ type: 'char', ch: key.ch }));
      } else if (!this.tool || this.typedNothing()) {
        // Letters switch tools only when no number is being typed, so they never clash with numeric entry.
        const kind = toolForKey(key.ch, key.shift);
        if (kind) this.setMode(kind);
      }
      this.notifyIfChanged();
      return action;
    }
    if (this.tool) {
      switch (key.key) {
        case 'Escape': {
          const result = this.tool.handle({ type: 'escape' });
          if (result.cancelled) this.setMode('select');
          else this.applyResult(result);
          break;
        }
        case 'Enter':
          this.applyResult(this.tool.handle({ type: 'enter' }));
          break;
        case 'Backspace':
          this.applyResult(this.tool.handle({ type: 'backspace' }));
          break;
        case 'Tab':
          this.applyResult(this.tool.handle({ type: 'next' }));
          break;
        case 'Delete':
          break;
      }
    } else {
      switch (key.key) {
        case 'Escape':
          if (this.selection.length > 0) this.setSelection([]);
          else action = 'exit';
          break;
        case 'Delete':
        case 'Backspace':
          this.deleteSelection();
          break;
        default:
          break;
      }
    }
    this.notifyIfChanged();
    return action;
  }

  setSelection(ids: readonly Id[]): void {
    this.selection = [...ids];
    this.host.setSelection(this.selection);
    this.notifyIfChanged();
  }

  /** P3-03b. Moves a size's label by a drag. One ticket, so one undo step; the size itself does not change. */
  moveDimensionLabel(constraintId: Id, delta: Vec2): SubmitResult {
    const result = this.host.moveLabel(constraintId, delta);
    this.track(result, false);
    this.notifyIfChanged();
    return result;
  }

  editDimension(constraintId: Id, expr: string): SubmitResult {
    const result = this.host.editDimension(constraintId, expr);
    if (result.ok) this.sizeChanged = true;
    this.track(result, false);
    this.notifyIfChanged();
    return result;
  }

  /** Commits the value box of the dimension tool. Returns the refusal to show in the box, or null when accepted. */
  commitDimensionValue(text: string): string | null {
    if (!this.tool) return null;
    this.applyResult(this.tool.handle({ type: 'value', text }));
    this.notifyIfChanged();
    return this.error;
  }

  /** Escape or a click away from the value box: nothing is added. */
  cancelDimensionValue(): void {
    if (!this.tool) return;
    this.applyResult(this.tool.handle({ type: 'escape' }));
    this.notifyIfChanged();
  }

  /** Reverts the last accepted edit, if the host keeps a history. */
  undo(): HostResult {
    if (!this.host.undo) return { ok: false, error: 'Undo is not available for this sketch.' };
    const result = this.host.undo();
    this.error = result.ok ? null : result.error;
    this.notifyIfChanged();
    return result;
  }

  deleteSelection(): HostResult {
    if (this.selection.length === 0) return { ok: false, error: 'Select something to delete first.' };
    const result = this.host.deleteItems(this.selection);
    this.track(result, false);
    if (result.ok) this.setSelection([]);
    this.notifyIfChanged();
    return result;
  }

  view(): SessionView {
    const info = this.mode === 'select' ? null : toolInfo(this.mode);
    const preview = this.tool ? this.tool.preview() : EMPTY_PREVIEW;
    const states = this.snapshot.states;
    return {
      mode: this.mode,
      toolName: info ? info.label : 'Select',
      stage: this.tool ? this.tool.stage() : 'Idle',
      hint: this.tool ? this.tool.hint() : this.selection.length ? 'Drag a point to move it. Delete removes the selection. Esc clears it.' : 'Choose a tool, or click geometry to select it.',
      hud: this.tool ? this.tool.hud() : null,
      error: this.error,
      preview,
      snap: this.snap,
      snapLabel: this.snap.kind === 'none' ? '' : SNAP_LABELS[this.snap.kind],
      snapRelations: this.snapRelations(),
      hover: this.hover,
      selection: this.selection,
      dragging: this.dragPoint !== null,
      cursor: this.cursor,
      status: this.statusLine(states),
      pending: this.snapshot.pending,
      notice: this.noticeText(states.status),
      valueBox: this.tool?.valueBox?.() ?? null,
    };
  }

  /** The deferred-relation notice and the size notice, joined. The size notice needs the solver to be missing. */
  private statusLine(states: SketchSnapshot['states']): string {
    const empty = emptyStatus(this.snapshot.entities.length, states.status);
    const base = empty ?? statusText(states.status, states.dof);
    return this.snapshot.pending > 0 && !empty ? `${base}, updating` : base;
  }

  private noticeText(status: SketchSnapshot['states']['status']): string | null {
    const parts: string[] = [];
    if (this.notice) parts.push(this.notice);
    if (this.sizeChanged && status === 'unsolved') parts.push(SIZE_SAVED_NOTICE);
    return parts.length ? parts.join(' ') : null;
  }

  /** Text for the tool's current anchors, used by the snap engine. */
  private anchors(): readonly Anchor[] {
    return this.tool ? this.tool.anchors() : [];
  }

  private resolve(input: PointerInput): SnapResult {
    this.plain = input.plain === true;
    const snap = resolveSnap({
      cursor: input.cursor,
      tolerance: input.tolerance,
      scene: this.scene(),
      anchors: this.anchors(),
      settings: this.settings,
      // Trim and Extend pick a curve, not a point: no snap mark is shown over the sketch for them.
      suppressed: input.suppress || (this.tool !== null && CURVE_PICKING.has(this.tool.kind)),
      continuations: this.tool !== null && LINE_TOOLS.has(this.tool.kind),
    });
    // Cmd or Ctrl held: the point is still placed by the snap, but no relation is suggested or added.
    return this.plain && snap.implies.length > 0 ? { ...snap, implies: [] } : snap;
  }

  /** The relations the pointer would add, in words: "Coincident + Midpoint". "No relations" while Cmd or Ctrl is held. */
  private snapRelations(): string {
    if (this.snap.kind === 'none') return '';
    if (this.plain) return 'No relations';
    return relationWords(this.snap.implies) ?? '';
  }

  private sample(input: PointerInput): PointerSample {
    return { cursor: input.cursor, point: this.snap.point, snap: this.snap, hitEntity: input.hit };
  }

  private applyResult(result: ToolResult): void {
    this.error = result.error ?? null;
    if (result.commit) {
      const c = result.commit;
      if (c.kind === 'add') this.noticeFor(c.batch);
      const r =
        c.kind === 'add'
          ? this.host.addEntities(c.batch)
          : c.kind === 'edit'
            ? this.host.editDimension(c.id, c.expr)
            : c.kind === 'replace'
              ? this.host.applyEdit(c.edit)
              : this.host.setConstruction(c.ids, c.value);
      if (r.ok && c.kind === 'replace' && c.edit.droppedSizes.length > 0) {
        const list = c.edit.droppedSizes.map((d) => d.label).join(', ');
        this.notice = `${c.label} dropped the ${c.edit.droppedSizes.length === 1 ? 'size' : 'sizes'} ${list}, because the geometry ${c.edit.droppedSizes.length === 1 ? 'it measured' : 'they measured'} changed.`;
      }
      // The snap was found before the commit changed the sketch: it is found again, so no mark stays on geometry that is gone.
      if (this.cursor) this.snap = this.resolve({ cursor: this.cursor, tolerance: 0, suppress: false, hit: null, additive: false });
      if (r.ok && c.kind === 'edit') this.sizeChanged = true;
      if (r.ok && c.kind === 'add' && c.batch.constraints.some((k) => DIMENSIONAL.has(k.constraint.kind))) this.sizeChanged = true;
      this.track(r, true);
    }
    if (result.cancelled) this.setMode('select');
  }

  /** Records the relations of a batch that the schema cannot keep yet, so the user sees them as not kept. */
  private noticeFor(batch: SketchBatch): void {
    const seen = new Set<string>();
    const parts: string[] = [];
    for (const d of batch.deferred) {
      const text = deferredText(d);
      if (!seen.has(text)) {
        seen.add(text);
        parts.push(text);
      }
    }
    this.notice = parts.length ? `Not kept: ${parts.join('; ')}. The schema cannot hold this relation yet.` : null;
  }

  /**
   * Records a host answer. A synchronous refusal is shown at once. An accepted
   * ticket is dropped from the tool's list. A rejected ticket that the current
   * tool built on resets that tool, so no stale chain is left behind.
   */
  private track(result: SubmitResult, fromTool: boolean): void {
    if (!result.ok) {
      this.error = result.error;
      this.notifyIfChanged();
      return;
    }
    this.error = null;
    const ticket = result.ticket;
    if (fromTool) this.toolTickets = [...this.toolTickets, ticket];
    void ticket.settled.then((outcome) => this.onSettled(ticket, outcome));
    this.notifyIfChanged();
  }

  private onSettled(ticket: SketchTicket, outcome: TicketOutcome): void {
    if (outcome.status === 'accepted') {
      this.toolTickets = this.toolTickets.filter((t) => t !== ticket);
      this.notifyIfChanged();
      return;
    }
    const builtOn = this.toolTickets.includes(ticket);
    if (builtOn && this.tool) {
      const mode = this.mode;
      this.tool = this.makeTool(mode as ToolKind);
      this.toolTickets = [];
    }
    this.error = outcome.error;
    this.notifyIfChanged();
  }

  /** The named values a size may read, from the host. Empty for a host without parameters. */
  sizeScope(): SizeScope {
    return this.host.sizeScope?.() ?? NO_SIZE_SCOPE;
  }

  private makeTool(mode: ToolKind) {
    return createTool(mode, {
      ids: this.ids,
      sketch: () => this.resolved(),
      constraints: () => this.host.snapshot().constraints,
      sizeScope: () => this.sizeScope(),
    });
  }

  private hostReport(result: HostResult): void {
    this.error = result.ok ? null : result.error;
  }

  private selectAt(input: PointerInput): void {
    const hit = input.hit;
    const e = hit ? this.resolved().entities.get(hit) : undefined;
    if (hit && (e?.kind === 'point' || e?.kind === 'line' || e?.kind === 'circle')) {
      // Dragging starts on a press so it follows the pointer from the first move. A fixed shape refuses, with the reason.
      const r = this.host.dragBegin(hit, input.cursor);
      this.hostReport(r);
      if (r.ok) this.dragPoint = hit;
    }
    if (!hit) {
      this.setSelection(input.additive ? this.selection : []);
      return;
    }
    if (input.additive) {
      this.setSelection(this.selection.includes(hit) ? this.selection.filter((x) => x !== hit) : [...this.selection, hit]);
    } else if (!this.selection.includes(hit) || this.selection.length !== 1) {
      this.setSelection([hit]);
    }
  }

  private isEntryChar(ch: string): boolean {
    // A tool whose active field takes names and formulas takes its letters; other tools take digits, a point and a minus.
    if (this.tool?.acceptsChar) return this.tool.acceptsChar(ch);
    return /^[0-9.\-]$/.test(ch);
  }

  private typedNothing(): boolean {
    const hud = this.tool?.hud();
    return !hud || hud.fields.every((f) => f.text === '');
  }

  private onHostChange(snapshot: SketchSnapshot): void {
    this.snapshot = snapshot;
    // Keep only the selection the host still knows about.
    // Dimensions are selectable too, so their constraint ids are known as well.
    const known = new Set([...snapshot.entities.map((e) => e.id), ...snapshot.constraints.map((c) => c.id)]);
    this.selection = this.selection.filter((id) => known.has(id));
    this.notifyIfChanged();
  }

  private notifyIfChanged(): void {
    const sig = this.signature();
    if (sig === this.lastSignature) return;
    this.lastSignature = sig;
    for (const l of this.listeners) l();
  }

  /** The fields the toolbar and status bar show. Pointer moves that leave them alone do not notify. */
  private signature(): string {
    const v = this.view();
    const hud = v.hud ? v.hud.fields.map((f) => `${f.label}=${f.text}${f.active ? '*' : ''}`).join(',') : '';
    const box = v.valueBox ? `${v.valueBox.id}:${v.valueBox.error ?? ''}:${v.valueBox.text}` : '';
    // The preview is part of the view: a tool that previews what its pointer is over (Mirror's copy on the axis) redraws when it changes.
    const preview = JSON.stringify(v.preview);
    return [v.mode, v.stage, v.hint, v.error ?? '', hud, v.selection.join(','), v.dragging, v.snapLabel, v.snapRelations, v.hover ?? '', v.status, v.notice ?? '', box, preview].join('|');
  }
}

/** An empty sketch says so, rather than "Fully constrained". Real solver outcomes (failed, not converged) keep their text. */
function emptyStatus(entities: number, status: SketchSnapshot['states']['status']): string | null {
  return entities === 0 && (status === 'fully' || status === 'under') ? 'Empty sketch' : null;
}

function statusText(status: SketchSnapshot['states']['status'], dof: number | null): string {
  switch (status) {
    case 'unsolved':
      return 'No solver connected';
    case 'under':
      return dof === null ? 'Under-constrained' : `Under-constrained, ${dof} DoF`;
    case 'fully':
      return 'Fully constrained';
    case 'over':
      return 'Over-constrained';
    case 'failed':
      return 'Solve failed';
    case 'notConverged':
      return 'Solver has not converged';
  }
}

function deferredText(d: DeferredConstraint): string {
  return d.kind === 'onEntity' ? 'point on curve' : 'point at origin';
}
