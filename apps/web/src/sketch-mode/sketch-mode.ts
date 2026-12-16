// Sketch mode (P3-02): starting, editing, finishing and cancelling a sketch in the app. Plain TypeScript with no React:
// the React pieces (SketchBox, SketchToolbarRow) read getState() through useSyncExternalStore.
//
// Phases: idle (part modelling), picking (Sketch was pressed without a plane: the next plane or flat face picked starts
// it), and sketching (a DocumentSketchHost is open in the SketchController on the viewport).
//
// Finish is one document undo step (the host commits its preview). Cancel discards it, so the document is unchanged.
// Escape with work in the sketch finishes it, so nothing is lost silently. Escape with nothing drawn cancels.

import type { SceneViewport } from '../viewport/scene-viewport';
import type { SelectionFilter, SelectionItem } from '../model/selection';
import { REFERENCE_PLANES, type ReferenceId } from '../model/reference-geometry';
import { frameFromReferencePlane } from '../sketch/plane/frame';
import { SketchController } from '../sketch/interaction/sketch-controller';
import type { SketchSolveStatus } from '../sketch/host/sketch-host';
import { DocumentSketchHost, type SketchDocumentPort, type SketchTarget } from '../modelling/document-sketch-host';
import { frameIdOfPlaneRef, planeRefOfFrame, nextSketchName } from '../modelling/document-sketch-host-map';
import type { WorkspaceStoreApi } from '../state/workspace-store';
import type { Id } from '../sketch/model/types';
import type { ToolKind } from '../sketch/tools/types';
import type { ModellingController } from '../modelling/modelling-controller';

/** The prompt while waiting for a plane. Faces are not offered until the document supports sketches on them (P3-07). */
export const PICK_MESSAGE = 'Pick a plane';
export const FACE_NOT_SUPPORTED = 'Sketches on a face of the solid are not supported yet. Pick a plane.';

export type SketchPhase = 'idle' | 'picking' | 'sketching';

export interface SketchModeState {
  readonly phase: SketchPhase;
  /** The sketch being drawn, or null. */
  readonly sketchId: Id | null;
  readonly name: string;
  /** Plane name for the box, e.g. "Top". */
  readonly planeLabel: string;
  /** Short status: "Fully defined", "3 ways to move", and so on. */
  readonly status: string;
  readonly statusTone: 'ok' | 'free' | 'warn' | 'idle';
  readonly pending: number;
  readonly finishing: boolean;
  /** A message for the box: pick prompt, refusal, or the reason a Finish was refused. */
  readonly message: string | null;
  readonly messageTone: 'info' | 'error';
  /** Bumps on every change of the sketch's toolbar mode, so the toolbar re-reads the session. */
  readonly toolVersion: number;
  /** Whether the sketch has an edit to undo, or to redo. Set from the sketch's own history. */
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

type Listener = () => void;

const IDLE: SketchModeState = {
  phase: 'idle',
  sketchId: null,
  name: '',
  planeLabel: '',
  status: '',
  statusTone: 'idle',
  pending: 0,
  finishing: false,
  message: null,
  messageTone: 'info',
  toolVersion: 0,
  canUndo: false,
  canRedo: false,
};

/** The short status the box shows for a solver state. Plain words; no solver names. */
export function statusFor(status: SketchSolveStatus, dof: number | null, pending: number): { text: string; tone: SketchModeState['statusTone'] } {
  const updating = pending > 0 ? ', updating' : '';
  switch (status) {
    case 'fully':
      return { text: `Fully defined${updating}`, tone: 'ok' };
    case 'under':
      return { text: `${dof ?? '?'} ${dof === 1 ? 'way' : 'ways'} to move${updating}`, tone: 'free' };
    case 'over':
      return { text: 'Conflict: the dimensions contradict each other', tone: 'warn' };
    case 'notConverged':
      return { text: 'Solver has not converged', tone: 'warn' };
    case 'failed':
      return { text: 'Solve failed', tone: 'warn' };
    case 'unsolved':
      return { text: 'Not solved', tone: 'idle' };
  }
}

export interface SketchModeDeps {
  readonly workspace: WorkspaceStoreApi;
  readonly modelling: SketchDocumentPort & Pick<ModellingController, 'undo' | 'redo' | 'store'>;
}

export class SketchModeManager {
  private state: SketchModeState = IDLE;
  private readonly listeners = new Set<Listener>();
  private viewport: SceneViewport | null = null;
  private container: HTMLElement | null = null;
  private controller: SketchController | null = null;
  /** The tool's refusal currently shown in the box, so that it is cleared when the tool clears it. */
  private toolError: string | null = null;
  private host: DocumentSketchHost | null = null;
  private unsubscribers: (() => void)[] = [];
  /** The viewport's selection filter before a plane pick turned the others off. Null when not picking. */
  private savedFilter: SelectionFilter | null = null;

  constructor(private readonly deps: SketchModeDeps) {}

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getState = (): SketchModeState => this.state;

  /** The session's toolbar mode for the sketch, or 'select'. */
  toolMode(): string {
    return this.controller?.view()?.mode ?? 'select';
  }

  /** Chooses a sketch tool, through the session. */
  pickTool(kind: ToolKind): void {
    this.controller?.current?.setMode(kind);
    this.emit({ toolVersion: this.state.toolVersion + 1 });
  }

  /** Attaches to the viewport the app shows. The controller is made when a sketch starts. */
  attach(viewport: SceneViewport, container: HTMLElement): void {
    this.viewport = viewport;
    this.container = container;
    this.unsubscribers.push(
      this.deps.workspace.subscribe((s, prev) => {
        if (s.theme !== prev.theme) this.controller?.setTheme(s.theme);
        if (this.state.phase === 'picking' && s.selection !== prev.selection) this.onSelection(s.selection);
      }),
    );
    if (import.meta.env.DEV) installDebugHook(this);
  }

  detach(viewport: SceneViewport): void {
    if (this.viewport !== viewport) return;
    if (this.host) this.cancel();
    for (const u of this.unsubscribers.splice(0)) u();
    this.viewport = null;
    this.container = null;
    this.controller = null;
  }

  /** The Sketch command. Uses a selected plane, asks for one, or says why it cannot. */
  startSketch(): 'started' | 'picking' | 'refused' {
    if (this.host) return 'refused';
    const selected = this.deps.workspace.getState().selection;
    for (const item of selected) {
      const frameId = frameOfSelection(item);
      if (frameId) {
        this.beginNew(frameId);
        return this.phase() === 'sketching' ? 'started' : 'refused';
      }
    }
    this.enterPicking();
    return 'picking';
  }

  /** Waits for a plane. Faces cannot be picked meanwhile: the viewport's face, edge, vertex and body filters are off. */
  private enterPicking(): void {
    const ws = this.deps.workspace.getState();
    if (!this.savedFilter) this.savedFilter = { ...ws.selectionFilter };
    ws.setSelectionFilter('face', false);
    ws.setSelectionFilter('edge', false);
    ws.setSelectionFilter('vertex', false);
    ws.setSelectionFilter('body', false);
    this.emit({ phase: 'picking', message: PICK_MESSAGE, messageTone: 'info', sketchId: null, name: '', planeLabel: '' });
  }

  private leavePicking(): void {
    if (this.savedFilter) {
      const saved = this.savedFilter;
      this.savedFilter = null;
      const ws = this.deps.workspace.getState();
      for (const kind of ['face', 'edge', 'vertex', 'body'] as const) ws.setSelectionFilter(kind, saved[kind]);
    }
  }

  /** Stops waiting for a plane. Nothing changes. */
  cancelPick(): void {
    if (this.state.phase !== 'picking') return;
    this.leavePicking();
    this.emit({ ...IDLE, toolVersion: this.state.toolVersion });
  }

  /** Opens an existing sketch again, in sketch mode. Another open sketch is finished first. */
  async editSketch(featureId: Id): Promise<boolean> {
    if (this.host) {
      const ok = await this.finish();
      if (!ok) return false;
    }
    const feature = this.deps.modelling.getState().document.features.find((f) => f.id === featureId);
    if (!feature || feature.kind !== 'sketch') return false;
    const sketch = feature as unknown as { entities: SketchTarget['entities']; constraints: SketchTarget['constraints']; plane: SketchTarget['plane']; name: string };
    const frameId = frameIdOfPlaneRef(sketch.plane);
    if (!frameId) {
      this.emit({ message: FACE_NOT_SUPPORTED, messageTone: 'error' });
      return false;
    }
    this.open({
      sketchId: featureId,
      isNew: false,
      name: sketch.name,
      plane: sketch.plane,
      frame: frameFromReferencePlane(frameId),
      entities: sketch.entities,
      constraints: sketch.constraints,
    });
    return true;
  }

  /** Finishes the sketch: one document undo step. Returns false, with the reason shown, when it cannot finish. */
  async finish(): Promise<boolean> {
    const host = this.host;
    if (!host || this.state.finishing) return false;
    this.emit({ finishing: true, message: null });
    const result = await host.finish();
    if (!result.ok) {
      this.emit({ finishing: false, message: result.message, messageTone: 'error' });
      return false;
    }
    const id = host.sketchId;
    const name = this.state.name;
    this.close(id);
    const error = this.deps.modelling.getState().error;
    const notice = error ? `${name} added. Note: ${error.message}` : `${name} added. Extrude it to make a solid.`;
    this.deps.workspace.getState().showNotice(notice);
    // The note is for the next step only: the first change to the document (an extrude, an undo, a removal) clears it.
    const workspace = this.deps.workspace;
    const revision = this.deps.modelling.getState().revision;
    const off = this.deps.modelling.store.subscribe((s) => {
      if (s.revision === revision) return;
      off();
      if (workspace.getState().notice === notice) workspace.getState().clearNotice();
    });
    return true;
  }

  /** Discards the sketch. The document is left exactly as it was. */
  cancel(): void {
    const host = this.host;
    if (!host) {
      this.cancelPick();
      return;
    }
    host.discard();
    this.close(null);
    this.deps.workspace.getState().showNotice('Sketch cancelled. Nothing was added.');
  }

  /** Undo: inside an open sketch it steps back through the sketch's own actions; otherwise the document's history. */
  async undo(): Promise<boolean> {
    if (!this.host) return this.deps.modelling.undo();
    const r = this.host.undo();
    if (!r.ok) this.emit({ message: r.error, messageTone: 'error' });
    return r.ok;
  }

  async redo(): Promise<boolean> {
    if (!this.host) return this.deps.modelling.redo();
    const r = this.host.redo();
    if (!r.ok) this.emit({ message: r.error, messageTone: 'error' });
    return r.ok;
  }

  /** The session's Escape: with nothing drawn, cancel; with work, finish so nothing is lost silently. */
  onEscapeExit(): void {
    const host = this.host;
    if (!host) return;
    const snap = host.snapshot();
    if (snap.entities.length === 0) this.cancel();
    else void this.finish();
  }

  /** Clears a message the user has seen. */
  dismissMessage(): void {
    this.emit({ message: null });
  }

  /** Phase, for the toolbar and shortcuts. */
  phase(): SketchPhase {
    return this.state.phase;
  }

  get active(): boolean {
    return this.host !== null;
  }

  /** The controller's canvas position of a sketch-plane point (client pixels). For tests. */
  planeToPixel(p: { x: number; y: number }): { x: number; y: number } | null {
    return this.controller?.planeToPixel(p) ?? null;
  }

  /**
   * True when the open sketch has changes that are not in the document: a new sketch with entities, or an existing sketch
   * that was changed since it was opened. An existing sketch opened and left alone has none.
   */
  hasUnsavedWork(): boolean {
    const host = this.host;
    if (!host) return false;
    return host.info.isNew ? host.snapshot().entities.length > 0 : host.changedSinceStart();
  }

  /** The host's snapshot, for tests and debugging. */
  snapshot() {
    return this.host?.snapshot() ?? null;
  }

  private onSelection(selection: readonly SelectionItem[]): void {
    for (const item of selection) {
      const frameId = frameOfSelection(item);
      if (frameId) {
        this.deps.workspace.getState().clearSelection();
        this.leavePicking();
        this.beginNew(frameId);
        return;
      }
    }
  }

  private beginNew(frameId: Exclude<ReferenceId, 'origin'>): void {
    const plane = planeRefOfFrame(frameId);
    if (!plane) return;
    const features = this.deps.modelling.getState().document.features;
    const sketchId = `sk_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    this.open({
      sketchId,
      isNew: true,
      name: nextSketchName(features),
      plane,
      frame: frameFromReferencePlane(frameId),
      entities: [],
      constraints: [],
    });
  }

  private open(target: SketchTarget): void {
    const viewport = this.viewport;
    const container = this.container;
    if (!viewport || !container) return;
    const canvas = container.querySelector('canvas');
    if (!canvas) return;
    const host = new DocumentSketchHost(this.deps.modelling, target);
    this.host = host;
    if (!this.controller) {
      this.controller = new SketchController({
        viewport,
        host: container,
        canvas,
        theme: this.deps.workspace.getState().theme,
        onChange: (kind) => this.onControllerChange(kind),
      });
    }
    host.subscribe(() => this.refresh());
    this.deps.workspace.getState().setMode({ kind: 'sketch', sketchId: target.sketchId, isNew: target.isNew });
    this.deps.workspace.getState().clearSelection();
    this.controller.open(host);
    this.emit({ phase: 'sketching', message: null, toolVersion: this.state.toolVersion + 1 });
    this.refresh();
  }

  /** Ends the sketch on screen: the camera goes back, the mode goes back to part, and the sketch is selected when kept. */
  private close(keptId: Id | null): void {
    this.controller?.close();
    this.host = null;
    const ws = this.deps.workspace.getState();
    ws.setMode({ kind: 'part' });
    if (keptId) ws.setFeatureSelection(keptId);
    this.emit({ ...IDLE, toolVersion: this.state.toolVersion + 1 });
  }

  private onControllerChange(kind: 'state' | 'exit'): void {
    if (kind === 'exit') {
      this.onEscapeExit();
      return;
    }
    // A tool's refusal (in words) shows in the box message, and goes when the tool's error does.
    const error = this.controller?.view()?.error ?? null;
    const changed = error !== this.toolError;
    this.toolError = error;
    this.emit({ toolVersion: this.state.toolVersion + 1, ...(changed ? { message: error, messageTone: 'error' as const } : {}) });
  }

  private refresh(): void {
    const host = this.host;
    if (!host) return;
    const snap = host.snapshot();
    // An empty sketch has nothing to solve: it says so, rather than "Fully defined".
    const status = snap.entities.length === 0 ? { text: 'Empty sketch', tone: 'idle' as const } : statusFor(snap.states.status, snap.states.dof, snap.pending);
    const plane = REFERENCE_PLANES.find((p) => p.id === host.info.frame.id);
    this.emit({
      phase: 'sketching',
      sketchId: host.sketchId,
      name: host.info.name,
      planeLabel: plane ? plane.label : host.info.frame.label,
      status: status.text,
      statusTone: status.tone,
      pending: snap.pending,
      canUndo: snap.canUndo,
      canRedo: snap.canRedo,
    });
  }

  private emit(patch: Partial<SketchModeState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }
}

/** The sketch frame id of a selected reference plane, or null for anything else. */
export function frameOfSelection(item: SelectionItem): Exclude<ReferenceId, 'origin'> | null {
  if (item.kind !== 'reference') return null;
  return item.id === 'plane-xy' || item.id === 'plane-xz' || item.id === 'plane-yz' ? item.id : null;
}

/** Development hook for the browser checks: a few reads of the sketch mode. Not part of the product. */
function installDebugHook(m: SketchModeManager): void {
  const w = window as unknown as { __sketchMode?: unknown };
  w.__sketchMode = {
    state: () => m.getState(),
    snapshot: () => m.snapshot(),
    planeToPixel: (p: { x: number; y: number }) => m.planeToPixel(p),
    tool: () => m.toolMode(),
  };
}
