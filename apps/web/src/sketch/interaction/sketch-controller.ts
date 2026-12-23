/**
 * Glue between the browser, the viewport and the headless session. It is the
 * only sketch code that touches DOM events and the Three.js scene. Opening a
 * sketch moves the camera to look at its plane, and closing it restores the
 * previous view. React hears about changes through `onChange` and only when the
 * UI-visible state changes, so pointer moves never re-render React.
 */
import { NO_SIZE_SCOPE, type TopoRef } from '@cad/document';
import type { SelectionItem } from '../../model/selection';
import type { Vec2 } from '../geometry/vec2';
import type { SceneViewport } from '../../viewport/scene-viewport';
import type { OrbitState, Vec3 } from '../../viewport/camera-math';
import { projectWorld, type OverlayView, type ViewportOverlay } from '../../viewport/overlay-stack';
import type { Theme } from '../../state/workspace-store';
import { sketchViewState } from '../camera/sketch-camera';
import { dimensionGraphics, constraintBadges } from '../geometry/dimensions';
import { planeToWorld, rayToPlane } from '../plane/frame';
import type { SketchHost, SketchSnapshot } from '../host/sketch-host';
import type { Id } from '../model/types';
import { pickSketch } from '../render/picking';
import { SketchAnnotations } from '../render/annotations';
import { SketchLayer } from '../render/sketch-layer';
import { SKETCH_PALETTES } from '../render/palette';
import { MAX_PICK_PX, TOLERANCE_PX } from './constants';
import { SketchSession, type PointerInput, type SessionKey, type SessionView } from './session';

export interface SketchControllerOptions {
  readonly viewport: SceneViewport;
  /** Element the canvas sits in. Annotations are added to it. */
  readonly host: HTMLElement;
  readonly canvas: HTMLElement;
  readonly theme: Theme;
  /** Called when the UI-visible state changes, and when Escape asks to leave the sketch. */
  readonly onChange: (kind: 'state' | 'exit') => void;
  /** P4. A left click while the Copy edges tool is on: the body item under the pointer (null when none), judged by the owner. */
  readonly onCopyPick?: (item: SelectionItem | null) => void;
}

export class SketchController {
  private host: SketchHost | null = null;
  private session: SketchSession | null = null;
  private layer: SketchLayer | null = null;
  private annotations: SketchAnnotations | null = null;
  /** Kept here, not in the annotation layer, so it survives reopening a sketch. */
  private symbolsShown = true;
  private removeOverlay: (() => void) | null = null;
  private restoreOrbit: OrbitState | null = null;
  private teardown: (() => void)[] = [];
  private grabbed = false;
  private lastView: OverlayView | null = null;
  private theme: Theme;

  constructor(private readonly opts: SketchControllerOptions) {
    this.theme = opts.theme;
  }

  get isOpen(): boolean {
    return this.session !== null;
  }

  /** The session the UI reads. Null when no sketch is open. */
  get current(): SketchSession | null {
    return this.session;
  }

  view(): SessionView | null {
    return this.session?.view() ?? null;
  }

  /**
   * Opens a sketch on the host's plane and turns the camera to face it. When a
   * sketch is already open (a plane switch), only the plane changes: the view
   * saved at the first open is kept, so closing still returns to it.
   */
  open(host: SketchHost): void {
    const { viewport } = this.opts;
    const wasOpen = this.session !== null;
    this.teardownSession();
    if (!wasOpen) this.restoreOrbit = cloneOrbit(viewport.orbit);
    this.host = host;
    const snapshot = host.snapshot();
    viewport.animateCameraTo(sketchViewState(snapshot.frame, viewport.orbit));

    const palette = SKETCH_PALETTES[this.theme];
    this.layer = new SketchLayer(palette);
    this.annotations = new SketchAnnotations(this.opts.host, {
      onEdit: (id, expr) => {
        const r = this.session?.editDimension(id, expr);
        return r && !r.ok ? r.error : null;
      },
      onLabelClick: (id) => this.onLabelClick(id),
      onLabelDrag: (id, delta) => {
        const r = this.session?.moveDimensionLabel(id, delta);
        return r && !r.ok ? r.error : null;
      },
      onBadgeClick: (id, client) => {
        // Geometry wins: a click within pick distance of a point or curve selects it, and the symbol only when nothing is there.
        const geometry = this.geometryAtClient(client.x, client.y);
        this.session?.setSelection([geometry ?? id]);
        this.refreshPreview();
      },
      onLabelDoubleClick: (id) => {
        this.annotations?.beginEdit(id);
        this.refreshPreview();
      },
      onValueCommit: (text) => this.session?.commitDimensionValue(text) ?? null,
      onValueCancel: () => {
        this.session?.cancelDimensionValue();
      },
      sizeScope: () => this.session?.sizeScope() ?? NO_SIZE_SCOPE,
    });
    this.annotations.setSymbolsShown(this.symbolsShown);
    const annotations = this.annotations;
    const layer = this.layer;
    const overlay: ViewportOverlay = {
      object: layer.object,
      update: (view) => {
        this.lastView = view;
        layer.update(view);
        annotations.place(view);
      },
      // Viewport disposal closes the sketch, which removes its listeners and releases its objects.
      dispose: () => this.close(),
    };
    this.removeOverlay = viewport.addOverlay(overlay);
    viewport.setPointerInterceptor((kind, e) => this.intercept(kind, e));

    this.session = new SketchSession(host);
    const session = this.session;
    const offSession = session.subscribe(() => this.onSessionChange());
    const offHost = host.subscribe(() => this.rebuild());
    const offGrid = viewport.onGridSpacing((spacing) => session.setGrid(spacing));
    const key = (e: KeyboardEvent) => this.onKey(e);
    const dbl = (e: MouseEvent) => this.onDouble(e);
    const lost = () => this.endGrab(null);
    // Capture phase: the sketch's keys are claimed before the application's single-key commands (T, S, P, A) see them.
    window.addEventListener('keydown', key, true);
    this.opts.canvas.addEventListener('dblclick', dbl);
    this.opts.canvas.addEventListener('lostpointercapture', lost);
    this.teardown = [
      offSession,
      offHost,
      offGrid,
      () => window.removeEventListener('keydown', key, true),
      () => this.opts.canvas.removeEventListener('dblclick', dbl),
      () => this.opts.canvas.removeEventListener('lostpointercapture', lost),
    ];
    this.rebuild();
    this.onSessionChange();
  }

  /** Closes the sketch, removes its layer and returns the camera to the view from before it opened. */
  close(): void {
    if (!this.session) return;
    this.teardownSession();
    if (this.restoreOrbit) this.opts.viewport.animateCameraTo(this.restoreOrbit);
    this.restoreOrbit = null;
    this.opts.onChange('state');
  }

  /** Removes the session, its overlay and its listeners. The camera is left alone. */
  private teardownSession(): void {
    if (!this.session) return;
    for (const f of this.teardown) f();
    this.teardown = [];
    this.opts.viewport.setPointerInterceptor(null);
    this.removeOverlay?.();
    this.removeOverlay = null;
    this.layer?.dispose();
    this.annotations?.dispose();
    this.session.dispose();
    this.layer = null;
    this.annotations = null;
    this.session = null;
    this.host = null;
    this.grabbed = false;
  }

  setTheme(theme: Theme): void {
    this.theme = theme;
    this.layer?.setPalette(SKETCH_PALETTES[theme]);
    this.opts.viewport.invalidateFrame();
  }

  /**
   * Routes the viewport's pointer events. Left button goes to the sketch; middle
   * and right keep orbiting and panning. A press captures the pointer, so a drag
   * keeps its events when the pointer leaves the canvas, and it ends on release.
   */
  private intercept(kind: 'down' | 'move' | 'up', e: PointerEvent): boolean {
    const session = this.session;
    if (!session) return false;
    // A press while the camera is still turning to the plane: the turn completes first, so the press is placed on the
    // drawing as the user now sees it, not on the view the turn was leaving.
    if (kind === 'down') this.opts.viewport.finishCameraTurn();
    if (kind === 'move') {
      // A grab whose button was released outside the canvas ends here, not on some later move.
      if (this.grabbed && (e.buttons & 1) === 0) {
        this.endGrab(e);
        return true;
      }
      if (e.buttons & 6) return false;
      const input = this.inputFrom(e);
      if (input) session.pointerMove(input);
      this.refreshPreview();
      return true;
    }
    if (kind === 'down' && session.getMode() === 'copyEdges') {
      // P4: the Copy edges tool takes the view's clicks: the body edge under the pointer is what it copies.
      if (e.button !== 0) return false;
      const rect = this.opts.canvas.getBoundingClientRect();
      const item = this.opts.viewport.pickAt(e.clientX - rect.left, e.clientY - rect.top);
      this.opts.onCopyPick?.(item);
      return true;
    }
    if (kind === 'down') {
      if (e.button !== 0) return false;
      const input = this.inputFrom(e);
      if (!input) return false;
      this.grabbed = true;
      this.opts.canvas.setPointerCapture?.(e.pointerId);
      session.pointerDown(input);
      this.refreshPreview();
      return true;
    }
    if (!this.grabbed) return false;
    this.endGrab(e);
    return true;
  }

  /** P4. Copies a body edge into the sketch (see SketchSession.copyEdge) and refreshes the drawing. */
  copyEdge(source: TopoRef, start: Vec2, end: Vec2): void {
    this.session?.copyEdge(source, start, end);
    this.refreshPreview();
  }

  /** Ends a press: the session sees the release and the capture is let go. */
  private endGrab(e: PointerEvent | null): void {
    const session = this.session;
    if (!this.grabbed || !session) return;
    this.grabbed = false;
    const input = e ? this.inputFrom(e) : null;
    if (input) session.pointerUp(input);
    else session.endDrag();
    this.refreshPreview();
  }

  private onDouble(e: MouseEvent): void {
    const session = this.session;
    if (!session) return;
    const input = this.inputFrom(e);
    if (input) session.doubleClick(input);
    this.refreshPreview();
  }

  /** The id of the point or curve under a client position, within pick distance. Null when nothing is there. */
  private geometryAtClient(clientX: number, clientY: number): Id | null {
    const session = this.session;
    if (!session) return null;
    const rect = this.opts.canvas.getBoundingClientRect();
    const px = { x: clientX - rect.left, y: clientY - rect.top };
    return pickSketch(session.resolved(), (p) => this.project(p), px, MAX_PICK_PX)?.entityId ?? null;
  }

  /** Builds the session's pointer input from a browser event. Null when the pointer is not over the sketch plane. */
  private inputFrom(e: MouseEvent): PointerInput | null {
    const host = this.host;
    if (!host) return null;
    const rect = this.opts.canvas.getBoundingClientRect();
    const px = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    const ray = this.opts.viewport.rayAt(px.x, px.y);
    const hit = rayToPlane(host.snapshot().frame, ray.origin, ray.direction);
    if (!hit) return null;
    const session = this.session!;
    const picked = pickSketch(session.resolved(), (p) => this.project(p), px, MAX_PICK_PX);
    return {
      cursor: hit.point,
      tolerance: TOLERANCE_PX * this.opts.viewport.worldPerPixel,
      suppress: e.altKey,
      plain: e.ctrlKey || e.metaKey,
      hit: picked?.entityId ?? null,
      additive: e.shiftKey,
    };
  }

  /** Client (window) pixels of a sketch-plane point: where a pointer over that point would be. For tests and the dev page. */
  planeToPixel(p: { x: number; y: number }): { x: number; y: number } | null {
    if (!this.host) return null;
    const c = this.project(p);
    const rect = this.opts.canvas.getBoundingClientRect();
    return { x: c.x + rect.left, y: c.y + rect.top };
  }

  /** Canvas pixels of a sketch-plane point, from the last rendered frame. */
  private project(p: { x: number; y: number }): { x: number; y: number } {
    const host = this.host;
    const view = this.lastView;
    if (!host) return { x: 0, y: 0 };
    const world = planeToWorld(host.snapshot().frame, p);
    if (view) return projectWorld(view, world);
    return this.opts.viewport.projectToCanvas(world);
  }

  /**
   * A label click: with the Dimension tool, it opens the label for editing; otherwise
   * it selects the dimension, so Enter or Delete can act on it.
   */
  /** Shows or hides every constraint symbol, from one toggle. Hidden symbols stay in the document. */
  setSymbolsShown(shown: boolean): void {
    this.symbolsShown = shown;
    this.annotations?.setSymbolsShown(shown);
    this.opts.viewport.invalidateFrame();
  }

  private onLabelClick(id: Id): void {
    const session = this.session;
    if (!session) return;
    if (session.getMode() === 'dimension') {
      this.annotations?.beginEdit(id);
      this.refreshPreview();
      return;
    }
    session.setSelection([id]);
  }

  /** True when focus is on the page or the drawing itself, not in another control, menu or dialog. */
  private drawingHasFocus(target: HTMLElement | null): boolean {
    if (!target) return true;
    if (target === document.body || target === document.documentElement) return true;
    if (target === this.opts.canvas) return true;
    return false;
  }

  private onKey(e: KeyboardEvent): void {
    const session = this.session;
    if (!session || e.defaultPrevented) return;
    const target = e.target as HTMLElement | null;
    // Keys in a text box are the box's own. Keys in a menu belong to the menu.
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
    // A menu that is open takes its own keys, Escape included (it closes the menu). Enter and Space on a control
    // activate that control.
    if (target?.closest?.('[role="menu"]')) return;
    // A placed size is waiting for its value: keys that reach no box are its keys, so a digit cannot fall through to a
    // global shortcut (0 to 6 are camera views) and Enter is not lost.
    if (this.annotations?.hasPendingValue() && this.drawingHasFocus(target) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.key.length === 1) {
        e.preventDefault();
        e.stopPropagation();
        this.annotations.typeIntoValue(e.key);
        this.refreshPreview();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        this.annotations.submitPendingValue();
        this.refreshPreview();
        return;
      }
    }
    if (document.querySelector('[role="menu"]') && e.key === 'Escape') return;
    // A toolbar button activates on Enter and Space. A dimension label is a button too, and Enter edits it.
    if (target?.closest?.('button, [role="menuitem"]') && !target.closest('.sk-dim') && (e.key === 'Enter' || e.key === ' ')) return;
    // Cmd or Ctrl+Z undoes one sketch step. It is claimed here, in the capture phase, so the application's undo
    // command (which routes to the same sketch) does not also run.
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      session.undo();
      this.refreshPreview();
      return;
    }
    if (e.ctrlKey || e.metaKey) return;
    if (e.key === 'Enter' && session.getMode() === 'select') {
      // Enter on a selected dimension edits it.
      const sel = session.view().selection;
      if (sel.length === 1 && this.annotations?.hasLabel(sel[0]!)) {
        e.preventDefault();
        this.annotations.beginEdit(sel[0]!);
        this.refreshPreview();
        return;
      }
    }
    let key: SessionKey | null = null;
    switch (e.key) {
      case 'Escape':
        key = { key: 'Escape' };
        break;
      case 'Enter':
        key = { key: 'Enter' };
        break;
      case 'Backspace':
        key = { key: 'Backspace' };
        break;
      case 'Delete':
        key = { key: 'Delete' };
        break;
      case 'Tab':
        key = { key: 'Tab' };
        break;
      default:
        if (e.key.length === 1) key = { key: 'char', ch: e.key, shift: e.shiftKey };
    }
    if (!key) return;
    if (key.key === 'char' && e.altKey) return;
    e.preventDefault();
    const action = session.key(key);
    this.refreshPreview();
    if (action === 'exit') this.opts.onChange('exit');
  }

  private onSessionChange(): void {
    this.opts.onChange('state');
    this.refreshPreview();
  }

  /** Rebuilds the sketch geometry and annotations. Runs when the host changes. */
  private rebuild(): void {
    const session = this.session;
    const host = this.host;
    if (!session || !host || !this.layer || !this.annotations) return;
    const snapshot: SketchSnapshot = host.snapshot();
    const sketch = session.resolved();
    const dims = dimensionGraphics(sketch, snapshot.constraints, session.sizeScope());
    const badges = constraintBadges(sketch, snapshot.constraints);
    const view = session.view();
    this.layer.rebuild({
      frame: snapshot.frame,
      sketch,
      states: snapshot.states,
      selection: new Set(view.selection),
      hover: view.hover,
      dimensions: dims,
    });
    this.annotations.setContent(snapshot.frame, dims, badges, [...sketch.points.values()]);
    this.refreshPreview();
  }

  /** Updates the preview, snap marker and HUD. Cheap enough to run on every pointer move. */
  private refreshPreview(): void {
    const session = this.session;
    const layer = this.layer;
    const annotations = this.annotations;
    if (!session || !layer || !annotations) return;
    const view = session.view();
    layer.setPreview(view.preview);
    annotations.setSnap(view.snap, view.snapLabel, view.snapRelations);
    annotations.setHud(view.hud);
    annotations.setSelection(view.selection);
    annotations.setEmphasis(view.hover ? [view.hover, ...view.selection] : view.selection);
    annotations.setToolActive(session.getMode() !== 'select');
    annotations.setValueBox(view.valueBox);
    annotations.setCursor(this.cursorPx(view));
    this.opts.viewport.invalidateFrame();
  }

  private cursorPx(view: SessionView): { x: number; y: number } | null {
    if (!view.cursor || !this.host) return null;
    return this.project(view.cursor);
  }
}

/** A copy of a camera state. The viewport's own state object is live and changes during animations. */
function cloneOrbit(o: OrbitState): OrbitState {
  const target: Vec3 = [o.target[0], o.target[1], o.target[2]];
  return { ...o, target };
}
