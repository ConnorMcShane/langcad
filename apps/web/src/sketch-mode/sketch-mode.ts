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
import { acceptCopyPick, projectCopiedEdge } from '../sketch/tools/copy-edges';
import { REFERENCE_PLANES, type ReferenceId } from '../model/reference-geometry';
import { frameFromReferencePlane, frameOnFace, frameOnReference, type SketchPlaneFrame } from '../sketch/plane/frame';
import { faceFrameExtent, faceViewState } from '../sketch/camera/sketch-camera';
import type { FaceMark } from '../viewport/body-visual';
import { SketchController } from '../sketch/interaction/sketch-controller';
import type { SketchSolveStatus } from '../sketch/host/sketch-host';
import { DocumentSketchHost, type SketchDocumentPort, type SketchTarget } from '../modelling/document-sketch-host';
import { frameIdOfPlaneRef, planeRefOfFrame, nextSketchName } from '../modelling/document-sketch-host-map';
import type { WorkspaceStoreApi } from '../state/workspace-store';
import type { Id } from '../sketch/model/types';
import type { ToolKind } from '../sketch/tools/types';
import type { ModellingController } from '../modelling/modelling-controller';
import type { FacePlaneRef, PlaneRef, SketchFeature } from '@cad/document';
import { editorEntitiesOf } from '../modelling/sketch-parts';

/** The prompt while waiting for a plane. A flat face of the solid is also accepted (P3-07b); the prompt names planes only. */
export const PICK_MESSAGE = 'Pick a plane or a flat face';
/** Label of a sketch frame on a face, in the box. */
const FACE_LABEL = 'Face';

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
  /** What the active tool expects next, shown in the box while a tool is active. */
  readonly toolHint: string;
  readonly messageTone: 'info' | 'error';
  /** Bumps on every change of the sketch's toolbar mode, so the toolbar re-reads the session. */
  readonly toolVersion: number;
  /** Whether the sketch has an edit to undo, or to redo. Set from the sketch's own history. */
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly selectedText: { readonly id: Id; readonly value: string; readonly height: number; readonly rotation: number; readonly align: 'left' | 'center' | 'right'; readonly font: string } | null;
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
  toolHint: '',
  toolVersion: 0,
  canUndo: false,
  canRedo: false,
  selectedText: null,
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
  readonly modelling: SketchDocumentPort & Pick<ModellingController, 'undo' | 'redo' | 'store' | 'sketchOnFace' | 'faceSketchFrame' | 'getState' | 'changeSketchPlane' | 'topoRef'>;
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
  /** The finish that is running, if any (see settleFinish). */
  private inFlightFinish: Promise<boolean> | null = null;
  private unsubscribers: (() => void)[] = [];
  /** The viewport's selection filter before a plane pick turned the others off. Null when not picking. */
  private savedFilter: SelectionFilter | null = null;
  /** The sketch whose plane is being changed (P3-07b): the next plane or face picked becomes its plane. Null otherwise. */
  private replacing: Id | null = null;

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
    if (this.replacing) return 'picking';
    const selected = this.deps.workspace.getState().selection;
    for (const item of selected) {
      if (item.kind === 'offsetPlane') {
        this.beginOnReference(item.featureId);
        return this.phase() === 'sketching' ? 'started' : 'refused';
      }
      const frameId = frameOfSelection(item);
      if (frameId) {
        this.beginNew(frameId);
        return this.phase() === 'sketching' ? 'started' : 'refused';
      }
    }
    const face = selected.find((item): item is FaceItem => item.kind === 'face');
    if (face && this.beginOnFace(face)) return 'started';
    // A face that cannot take a sketch leaves the reason in the box, and the pick waits for another plane or face.
    this.enterPicking(face ? this.faceRefusal : null);
    return 'picking';
  }

  /**
   * Waits for a plane or a flat face. Faces are the only solid topology the viewport picks meanwhile: the edge, vertex and
   * body filters are off. A refusal (a curved face, say) is shown in place of the prompt.
   */
  private enterPicking(refusal: string | null = null, prompt: string = PICK_MESSAGE): void {
    const ws = this.deps.workspace.getState();
    if (!this.savedFilter) this.savedFilter = { ...ws.selectionFilter };
    ws.setSelectionFilter('face', true);
    ws.setSelectionFilter('edge', false);
    ws.setSelectionFilter('vertex', false);
    ws.setSelectionFilter('body', false);
    this.viewport?.setFaceChoice((bodyId, index) => this.choiceMark(bodyId, index));
    this.emit({
      phase: 'picking',
      message: refusal ?? prompt,
      messageTone: refusal ? 'error' : 'info',
      sketchId: null,
      name: '',
      planeLabel: '',
    });
  }

  /** While choosing: a hovered face that takes a sketch is a 'choice', one that does not is 'refused' (the document decides). */
  private choiceMark(bodyId: string, index: number): FaceMark | null {
    return this.deps.modelling.sketchOnFace(bodyId, index).ok ? 'choice' : 'refused';
  }

  /** The refusal of the last face tried, for the box. Set by beginOnFace and read once by startSketch. */
  private faceRefusal: string | null = null;

  private leavePicking(): void {
    this.viewport?.setFaceChoice(null);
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
    this.replacing = null;
    this.leavePicking();
    this.emit({ ...IDLE, toolVersion: this.state.toolVersion });
  }

  /**
   * Waits for a new plane for an existing sketch (P3-07b): the next origin plane, or flat face, picked becomes its plane, as
   * one undo step. Refused while another sketch is open. Escape stops waiting, and nothing changes.
   */
  choosePlaneFor(sketchId: Id): boolean {
    if (this.host || this.replacing) return false;
    const feature = this.deps.modelling.getState().document.features.find((f) => f.id === sketchId);
    if (!feature || feature.kind !== 'sketch') return false;
    this.replacing = sketchId;
    this.enterPicking(null, `Pick a new plane or a flat face for ${feature.name}`);
    return true;
  }

  /**
   * While a sketch waits for a plane (or is changing its plane), a reference plane row of the feature list is that plane.
   * Returns false when no plane is being chosen, so the row keeps its normal behaviour.
   */
  offerReferencePlane(featureId: Id): boolean {
    if (!this.replacing && this.phase() !== 'picking') return false;
    this.beginOnReference(featureId);
    return true;
  }

  /** Starts a sketch on an offset plane of the document, or moves the sketch being re-planed onto it. */
  private beginOnReference(featureId: Id): void {
    const state = this.deps.modelling.getState();
    const feature = state.document.features.find((f) => f.id === featureId);
    const built = state.planes.get(featureId);
    if (!feature || feature.kind !== 'referencePlane' || !built) {
      this.emit({ message: 'That plane is not built. Fix its error first.', messageTone: 'error' });
      return;
    }
    const plane: PlaneRef = { kind: 'referencePlane', featureId };
    if (this.replacing) {
      this.replacePlane(plane);
      return;
    }
    this.leavePicking();
    const sketchId = `sk_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    this.open({
      sketchId,
      isNew: true,
      name: nextSketchName(state.document.features),
      plane,
      frame: frameOnReference(featureId, feature.name, built),
      entities: [],
      constraints: [],
    });
  }

  /** Finishes a plane change: the sketch takes the plane, or the document's sentence is shown as a notice. */
  private replacePlane(plane: PlaneRef): void {
    const sketchId = this.replacing;
    if (!sketchId) return;
    this.replacing = null;
    this.leavePicking();
    this.deps.workspace.getState().clearSelection();
    this.emit({ ...IDLE, toolVersion: this.state.toolVersion });
    void this.deps.modelling.changeSketchPlane(sketchId, plane).then((res) => {
      const ws = this.deps.workspace.getState();
      if (res.ok) ws.setFeatureSelection(sketchId);
      else ws.showNotice(res.message);
    });
  }

  /**
   * Opens an existing sketch again, in sketch mode. Another open sketch is finished first. A sketch on a face opens on that
   * face as the body is now. When the face is gone, it opens on the plane it was last built on, with the reason in the box.
   */
  async editSketch(featureId: Id): Promise<boolean> {
    if (this.host) {
      const ok = await this.finish();
      if (!ok) return false;
    }
    const feature = this.deps.modelling.getState().document.features.find((f) => f.id === featureId);
    if (!feature || feature.kind !== 'sketch') return false;
    const sketch = feature as unknown as { constraints: SketchTarget['constraints']; plane: SketchTarget['plane']; name: string };
    // The editor shows the sketch's ellipses among its entities (P8-07). Other stored extras are not editable yet.
    const entities = editorEntitiesOf(feature as SketchFeature);
    let frame: SketchPlaneFrame;
    let note: string | null = null;
    if (sketch.plane.kind === 'face') {
      const plane: FacePlaneRef = sketch.plane;
      const now = this.deps.modelling.faceSketchFrame(plane);
      if (now.ok) {
        frame = frameOnFace(plane.face.key, FACE_LABEL, now.frame);
      } else {
        const last = this.deps.modelling.getState().sketches.get(featureId)?.frame;
        if (!last) {
          this.emit({ message: now.message, messageTone: 'error' });
          return false;
        }
        frame = frameOnFace(plane.face.key, FACE_LABEL, last);
        note = `${now.message} The sketch is shown on the plane it was last built on.`;
      }
    } else if (sketch.plane.kind === 'referencePlane') {
      // An offset plane: the document's frame for it now. A plane that is not built has no frame to draw on.
      const planeId = sketch.plane.featureId;
      const built = this.deps.modelling.getState().planes.get(planeId);
      const planeName = this.deps.modelling.getState().document.features.find((f) => f.id === planeId)?.name ?? 'Plane';
      if (!built) {
        this.emit({ message: 'The plane this sketch is on is not built. Fix its error first.', messageTone: 'error' });
        return false;
      }
      frame = frameOnReference(planeId, planeName, built);
    } else {
      const frameId = frameIdOfPlaneRef(sketch.plane);
      if (!frameId) return false;
      frame = frameFromReferencePlane(frameId);
    }
    this.open({
      sketchId: featureId,
      isNew: false,
      name: sketch.name,
      plane: sketch.plane,
      frame,
      entities,
      constraints: sketch.constraints,
    });
    if (note) this.emit({ message: note, messageTone: 'error' });
    return true;
  }

  /** Finishes the sketch: one document undo step. Returns false, with the reason shown, when it cannot finish. */
  async finish(): Promise<boolean> {
    const host = this.host;
    if (!host || this.state.finishing) return false;
    const run = this.runFinish(host);
    this.inFlightFinish = run;
    try {
      return await run;
    } finally {
      if (this.inFlightFinish === run) this.inFlightFinish = null;
    }
  }

  /** Resolves when a finish in progress has ended, at once when none is. A save waits for it, so the file holds the sketch. */
  settleFinish(): Promise<void> {
    return this.inFlightFinish ? this.inFlightFinish.then(() => undefined, () => undefined) : Promise.resolve();
  }

  private async runFinish(host: DocumentSketchHost): Promise<boolean> {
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

  editSelectedText(patch: { value: string; height: number; rotation: number; align: 'left' | 'center' | 'right' }): boolean {
    const host = this.host;
    const selected = this.state.selectedText;
    const entity = selected && host?.snapshot().entities.find((e) => e.id === selected.id);
    if (!host || !entity || entity.kind !== 'text') return false;
    const value = patch.value.trim();
    if (!value || value.length > 200 || /[\r\n]/.test(value)) { this.emit({ message: 'Text must be a single line of 1 to 200 characters.', messageTone: 'error' }); return false; }
    if (!Number.isFinite(patch.height) || patch.height <= 0 || !Number.isFinite(patch.rotation)) { this.emit({ message: 'Height must be positive and rotation must be a number.', messageTone: 'error' }); return false; }
    const { align: _, ...rest } = entity;
    const result = host.applyEdit({ removeIds: [entity.id], addEntities: [{ ...rest, value, height: patch.height, rotation: patch.rotation, ...(patch.align === 'left' ? {} : { align: patch.align }) }], addConstraints: [], droppedSizes: [] });
    if (!result.ok) { this.emit({ message: result.error, messageTone: 'error' }); return false; }
    this.emit({ message: null });
    return true;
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

  /** The frame of the open sketch (origin, x, y, normal), or null. For tests and debugging. */
  openFrame(): SketchPlaneFrame | null {
    return this.host?.info.frame ?? null;
  }

  /** The host's snapshot, for tests and debugging. */
  snapshot() {
    return this.host?.snapshot() ?? null;
  }

  private onSelection(selection: readonly SelectionItem[]): void {
    for (const item of selection) {
      if (item.kind === 'offsetPlane') {
        this.deps.workspace.getState().clearSelection();
        this.leavePicking();
        this.beginOnReference(item.featureId);
        return;
      }
      const frameId = frameOfSelection(item);
      if (frameId) {
        this.deps.workspace.getState().clearSelection();
        this.leavePicking();
        this.beginNew(frameId);
        return;
      }
      if (item.kind === 'face') {
        this.deps.workspace.getState().clearSelection();
        if (this.beginOnFace(item)) return;
        // Refused: the reason is in the box, and the pick keeps waiting.
        this.emit({ message: this.faceRefusal, messageTone: 'error' });
        return;
      }
    }
  }

  /**
   * Starts a new sketch on a flat face of a body. The document decides whether the face can take one (plane, name, frame);
   * a refusal leaves its sentence in `faceRefusal` and starts nothing. Returns true when the sketch opened.
   */
  private beginOnFace(item: FaceItem): boolean {
    const offer = this.deps.modelling.sketchOnFace(item.bodyId, item.index);
    if (!offer.ok) {
      this.faceRefusal = offer.reason;
      return false;
    }
    this.faceRefusal = null;
    if (this.replacing) {
      this.replacePlane(offer.plane);
      return true;
    }
    this.leavePicking();
    const features = this.deps.modelling.getState().document.features;
    const sketchId = `sk_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    this.open({
      sketchId,
      isNew: true,
      name: nextSketchName(features),
      plane: offer.plane,
      frame: frameOnFace(offer.faceKey, FACE_LABEL, offer.frame),
      entities: [],
      constraints: [],
    });
    return this.host !== null;
  }

  private beginNew(frameId: Exclude<ReferenceId, 'origin'>): void {
    const plane = planeRefOfFrame(frameId);
    if (!plane) return;
    if (this.replacing) {
      this.replacePlane(plane);
      return;
    }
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
    // The host is told when the document changes (a parameter edited over the sketch), so it solves again.
    const modelling = this.deps.modelling;
    const host = new DocumentSketchHost({ ...modelling, subscribe: (listener) => modelling.store.subscribe(() => listener()) }, target);
    this.host = host;
    if (!this.controller) {
      this.controller = new SketchController({
        viewport,
        host: container,
        canvas,
        theme: this.deps.workspace.getState().theme,
        onChange: (kind) => this.onControllerChange(kind),
        onCopyPick: (item) => this.onCopyPick(item),
      });
    }
    host.subscribe(() => this.refresh());
    this.deps.workspace.getState().setMode({ kind: 'sketch', sketchId: target.sketchId, isNew: target.isNew });
    this.deps.workspace.getState().clearSelection();
    this.controller.open(host);
    // The grid lies in the sketch plane, as the snap lattice does; the axis that points at the viewer is not drawn.
    viewport.setSketchPlane(host.info.frame);
    // A sketch on a face: the part is drawn quiet, the origin planes leave the view, the face is tinted, and the camera
    // turns to the face and fills the view with it (P3-07b). The controller's own view is replaced by this one.
    if (target.plane.kind === 'face') {
      const focus = { bodyId: target.plane.target, key: target.plane.face.key };
      viewport.setSketchFocus(focus);
      const points = viewport.faceVertices(focus.bodyId, focus.key);
      if (points && points.length > 0) {
        const { centre, radius } = faceFrameExtent(target.frame, points);
        viewport.animateCameraTo(faceViewState(target.frame, centre, radius, viewport.aspectRatio));
      }
    }
    this.emit({ phase: 'sketching', message: null, toolVersion: this.state.toolVersion + 1 });
    this.refresh();
  }

  /** Ends the sketch on screen: the camera goes back, the mode goes back to part, and the sketch is selected when kept. */
  private close(keptId: Id | null): void {
    this.controller?.close();
    this.viewport?.setSketchFocus(null);
    this.viewport?.setSketchPlane(null);
    this.host = null;
    const ws = this.deps.workspace.getState();
    ws.setMode({ kind: 'part' });
    if (keptId) ws.setFeatureSelection(keptId);
    this.emit({ ...IDLE, toolVersion: this.state.toolVersion + 1 });
  }

  /**
   * P4. A click in the view while the Copy edges tool is on. A straight body edge is copied into the sketch as a copied line;
   * anything else, and a curved edge, is refused in the box with the reason. The document decides the rest on its build.
   */
  private onCopyPick(item: SelectionItem | null): void {
    const host = this.host;
    const controller = this.controller;
    if (!host || !controller) return;
    const verdict = acceptCopyPick(item);
    if (!verdict.ok) {
      this.emit({ message: verdict.message, messageTone: 'error' });
      return;
    }
    const source = this.deps.modelling.topoRef(verdict.bodyId, 'edge', verdict.index);
    if (!source) {
      this.emit({ message: 'That edge is not in the model any more. Pick it again.', messageTone: 'error' });
      return;
    }
    const ends = projectCopiedEdge(source.fingerprint, host.info.frame);
    if (!ends.ok) {
      this.emit({ message: ends.message, messageTone: 'error' });
      return;
    }
    controller.copyEdge(source, ends.start, ends.end);
    this.emit({ message: null });
  }

  private onControllerChange(kind: 'state' | 'exit'): void {
    if (kind === 'exit') {
      this.onEscapeExit();
      return;
    }
    // A tool's refusal (in words) shows in the box message, and goes when the tool's error does.
    const view = this.controller?.view() ?? null;
    const error = view?.error ?? null;
    const changed = error !== this.toolError;
    this.toolError = error;
    this.emit({
      toolVersion: this.state.toolVersion + 1,
      toolHint: view?.hint ?? '',
      ...(changed ? { message: error, messageTone: 'error' as const } : {}),
    });
  }

  private refresh(): void {
    const host = this.host;
    if (!host) return;
    const snap = host.snapshot();
    const selected = snap.selection.length === 1 ? snap.entities.find((e) => e.id === snap.selection[0] && e.kind === 'text') : undefined;
    const selectedText = selected?.kind === 'text' ? { id: selected.id, value: selected.value, height: selected.height, rotation: selected.rotation, align: selected.align ?? ('left' as const), font: selected.font } : null;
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
      selectedText,
    });
  }

  private emit(patch: Partial<SketchModeState>): void {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l();
  }
}

type FaceItem = Extract<SelectionItem, { kind: 'face' }>;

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
    frame: () => m.openFrame(),
    planeToPixel: (p: { x: number; y: number }) => m.planeToPixel(p),
    tool: () => m.toolMode(),
  };
}
