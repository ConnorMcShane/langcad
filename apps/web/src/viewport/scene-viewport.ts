import {
  Box3,
  DirectionalLight,
  Group,
  HemisphereLight,
  Matrix4,
  OrthographicCamera,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import type { MeshBVH } from 'three-mesh-bvh';
import { EMPTY_PART_FIT_RADIUS, type ReferenceId } from '../model/reference-geometry';
import { remapItem, remapSelection, selectionKey, type SelectionItem, type TopologyKeys } from '../model/selection';
import type { Projection, WorkspaceStore, WorkspaceStoreApi } from '../state/workspace-store';
import {
  FOV_DEG,
  fitDistance,
  halfHeightAt,
  sphericalToOffset,
  stateForDirection,
  stateForView,
  wheelZoomFactor,
  worldPerPixel,
  type StandardView,
  type Vec3,
} from './camera-math';
import { CameraRig } from './camera-rig';
import { AdaptiveGrid } from './adaptive-grid';
import { bodyCatalog, type BodyCatalogStore } from './body-catalog';
import { AT_REST, type Pose } from '@cad/engine/moving';
import { BodyVisual, NO_HIGHLIGHT, type FaceMark } from './body-visual';
import { boundsOf, topologyCounts, topologyKeys, type DisplayMesh, type EdgeSegments } from './display-mesh';
import { buildHighlights } from './highlight';
import { OriginGraphics, type HighlightMap } from './origin-graphics';
import {
  clipRange,
  choosePick,
  clipSegmentKept,
  EDGE_TOLERANCE_PX,
  isKept,
  pointSegment2D,
  projectToScreen,
  resolvePick,
  VERTEX_TOLERANCE_PX,
  winsPick,
  type PickCandidates,
} from './pick-math';
import { createPickIndexBuilder, type PickIndexBuilder } from './picking/pick-index-builder';
import { attachPickIndex, raycastTriangles } from './picking/bvh-index';
import { pickIndexDeadline, positionBounds, rayBoundsEntry, type Bounds } from './picking/pending-guard';
import { isPointHidden, occluderOver, type EyeModel, type OccluderScene } from './occlusion';
import { rangeOwner } from './range-lookup';
import { ResourceTracker } from './resource-tracker';
import { ViewportInput, type Follow } from './viewport-input';
import { partColour, VIEWPORT_PALETTES, type ViewportPalette } from './viewport-palette';
import { cubeRotationRows, type Rows3 } from './view-cube-math';
import { SectionCap, type SectionPlane } from './section';
import { VisualResources } from './visual-resources';
import { OverlayStack, type ViewportOverlay } from './overlay-stack';
// Measure (P5-03): the drawn result, and the clicks that pick for it while the tool is on.
import { MeasureView } from './measure-view';
import { measureStore, type MeasureState } from '../measure/measure-store';
import { addMeasurePick } from '../measure/measure-controller';
import { showReadout } from '../measure/measure-format';
import type { Relation } from '@cad/document';
import type { OrbitState } from './camera-math';
import type { GridPlaneFrame } from './sketch-plane-view';

/**
 * Camera commands. `view` uses a named standard view, `orient` looks from any
 * direction (used by the view cube's edge and corner plates), and `fit` frames the content.
 */
export type ViewportCommand =
  | { type: 'view'; view: StandardView }
  | { type: 'orient'; direction: Vec3 }
  | { type: 'fit' }
  /** Moves the view's centre to a point, keeping the orientation and the distance (P7-05: a result's place in the list). */
  | { type: 'focus'; point: Vec3 };

export interface CameraFrame {
  /** World-to-view rotation rows, used by the DOM view cube. */
  rows: Rows3;
  projection: Projection;
}

export interface BodySnapshot {
  id: string;
  faces: number;
  edges: number;
  vertices: number;
  /** True once the BVH is attached, so faces under the pointer can be picked. */
  pickReady: boolean;
  error: string | null;
}

export interface ViewportSnapshot {
  projection: Projection;
  target: Vec3;
  position: Vec3;
  azimuth: number;
  polar: number;
  distance: number;
  animating: boolean;
  gridSpacing: number;
  /** Highlight state keyed by selectionKey. */
  highlights: HighlightMap;
  selection: string[];
  hover: string | null;
  bodies: BodySnapshot[];
  section: SectionPlane | null;
  /** Radius of the content, used for fit and as the model scale for picking slack. */
  contentRadius: number;
  /** Half-size the section cap is currently drawn to. It must cover the content. */
  capRadius: number;
  /** Axis colours in use, as 0xRRGGBB. */
  axisColors: { x: number; y: number; z: number };
}

/** GPU and scene counts, for the resource-growth test and the dev page. */
export interface ViewportResourceStats {
  geometries: number;
  textures: number;
  programs: number;
  bodies: number;
}

export class ViewportError extends Error {}

const INITIAL_DISTANCE = 260;
const NEAR_FACTOR = 0.001;
const FAR_FACTOR = 400;

interface BodyRecord {
  mesh: DisplayMesh;
  visual: BodyVisual;
  segments: EdgeSegments;
  faceStarts: Uint32Array;
  faceCounts: Uint32Array;
  /** Set when the BVH build finishes. Until then faces of this body cannot be picked. */
  bvh: MeshBVH | null;
  /** Bounds of the body's positions, used to refuse picks that would fall through behind it while its index builds. */
  bounds: Bounds | null;
  /** Cancels the time limit on the pick index build. */
  cancelDeadline: (() => void) | null;
  error: string | null;
}

/** How long a pick index may take to build before the body is reported as failed. */
const PICK_INDEX_TIMEOUT_MS = 30_000;

/** True when two orbit states are the same view (target, direction and distance), within a tiny tolerance. */
function sameOrbit(a: OrbitState, b: OrbitState): boolean {
  const e = 1e-6;
  return (
    Math.abs(a.target[0] - b.target[0]) < e &&
    Math.abs(a.target[1] - b.target[1]) < e &&
    Math.abs(a.target[2] - b.target[2]) < e &&
    Math.abs(a.azimuth - b.azimuth) < e &&
    Math.abs(a.polar - b.polar) < e &&
    Math.abs(a.distance - b.distance) < e
  );
}

/**
 * The 3D viewport. It is plain Three.js in a non-React class. It renders on
 * demand: a frame is drawn only after a camera, selection, hover, section or
 * theme change, or while a view transition runs. Bodies come from the body
 * catalog, and each body is added, replaced or removed on its own. Call
 * dispose() to release everything.
 */

const PICK_WORDS: Record<SelectionItem['kind'], string> = {
  face: 'a face',
  edge: 'an edge',
  vertex: 'a vertex',
  body: 'a body',
  reference: 'a plane',
  offsetPlane: 'a plane',
};

/** The status line text for a click that hit the wrong kind of item while a dialog waits for picks. */
export function pickRefusalText(want: 'edge' | 'face', got: SelectionItem['kind']): string {
  const wanted = want === 'face' ? 'a flat face' : 'an edge';
  return `That is ${PICK_WORDS[got]}. Pick ${wanted} of the part.`;
}

/** Takes hold of a part at a place on it. Gives back what follows the pointer, or null when the part cannot move. */
export type PartDrag = (bodyId: string, at: Vec3, project: (p: Vec3) => { x: number; y: number }) => Follow | null;

export class SceneViewport {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  /** Parent of every body, so bodies can be removed as a group if needed. */
  private readonly bodyRoot = new Group();
  private readonly perspective: PerspectiveCamera;
  private readonly orthographic: OrthographicCamera;
  private camera: PerspectiveCamera | OrthographicCamera;
  private readonly rig: CameraRig;
  private readonly grid: AdaptiveGrid;
  private readonly origin: OriginGraphics;
  private readonly tracker = new ResourceTracker();
  private readonly resources: VisualResources;
  private readonly section: SectionCap;
  private readonly builder: PickIndexBuilder;
  private readonly bodies = new Map<string, BodyRecord>();
  private partColours: ReadonlyMap<string, string> = new Map();
  /** Bodies that a joint has moved away from where they are drawn. */
  private moved: ReadonlyMap<string, Pose> = new Map();
  private readonly raycaster = new Raycaster();
  private readonly occluders: OccluderScene = occluderOver(() => this.readyBvhs());
  /** Distance along a ray to the nearest offset plane it crosses, or null. Set by the offset plane view. */
  private offsetPlanePick: ((origin: Vec3, dir: Vec3) => { featureId: string; distance: number } | null) | null = null;
  /** Depths along the ray of the last pick's candidates (debug checks read them), in model units. */
  private lastDepths: { offset: number | null; origin: number | null; body: number | null } = { offset: null, origin: null, body: null };

  /** The candidates of the last pick: offset plane, origin plane and body surface depths along the ray (null when absent). */
  pickDepths(xPx: number, yPx: number): { offset: number | null; origin: number | null; body: number | null; item: SelectionItem | null } {
    const item = this.pickAt(xPx, yPx);
    return { ...this.lastDepths, item };
  }

  private planeClick: ((featureId: string) => boolean) | null = null;

  /** The view before the last dialog move, and where that move took it. Null when none is pending. */
  private dialogView: { from: OrbitState; to: OrbitState } | null = null;
  private readonly scratchForward = new Vector3();
  private readonly ndc = new Vector2();
  private readonly viewProj = new Matrix4();
  private readonly input: ViewportInput;
  private readonly resizeObserver: ResizeObserver;
  private readonly unsubscribeStore: () => void;
  /** Bodies the tree hides. Mirrors the workspace store's list. */
  private hiddenBodies = new Set<string>();
  private readonly unsubscribeCatalog: () => void;
  /** Measure (P5-03): the drawn segment and its value, and the subscription that keeps them in step. */
  private readonly measureView: MeasureView;
  private readonly unsubscribeMeasure: () => void;
  private readonly cameraListeners = new Set<(frame: CameraFrame) => void>();
  private readonly gridListeners = new Set<(spacing: number) => void>();
  private readonly overlays = new OverlayStack();
  private partDrag: PartDrag | null = null;
  private interceptor: ((kind: 'down' | 'move' | 'up', e: PointerEvent) => boolean) | null = null;

  private frameId = 0;
  private width = 1;
  private height = 1;
  private projection: Projection;
  private palette: ViewportPalette;
  private highlightKeys: HighlightMap = {};
  private gridSpacing = 0;
  private disposed = false;
  private contentCenter: Vec3 = [0, 0, 0];
  private contentRadius = EMPTY_PART_FIT_RADIUS;
  private hoverAt: { x: number; y: number } | null = null;
  private hoverDirty = false;
  private sectionSnapshot: SectionPlane | null = null;
  private sectionActive = false;
  /** True while a sketch on a face is open: the bodies are drawn quiet, so the face's outline shows (P3-07b). */
  private quietBodies = false;
  /** The face a sketch is open on, or null. See setSketchFocus. */
  private sketchFocus: { readonly bodyId: string; readonly key: string } | null = null;
  /** Gives a hovered face its choice mark while placing a sketch. See setFaceChoice. */
  private faceChoice: ((bodyId: string, faceIndex: number) => FaceMark | null) | null = null;

  constructor(
    private readonly container: HTMLElement,
    private readonly store: WorkspaceStoreApi,
    private readonly catalog: BodyCatalogStore = bodyCatalog,
    options: { pickIndexBuilder?: PickIndexBuilder } = {},
  ) {
    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ antialias: true, alpha: true, stencil: true, powerPreference: 'high-performance' });
    } catch (err) {
      throw new ViewportError(
        `WebGL 2 is not available in this browser or GPU driver (${err instanceof Error ? err.message : String(err)}).`,
      );
    }
    this.renderer = renderer;
    this.renderer.setClearColor(0x000000, 0);
    // Per-material clipping planes (the section) are ignored unless this is on.
    this.renderer.localClippingEnabled = true;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.domElement.className = 'viewport-canvas';
    this.renderer.domElement.setAttribute('data-testid', 'viewport-canvas');
    this.renderer.domElement.setAttribute('aria-label', '3D viewport');
    this.renderer.domElement.setAttribute('role', 'img');
    container.appendChild(this.renderer.domElement);

    const state = store.getState();
    this.projection = state.projection;
    this.palette = VIEWPORT_PALETTES[state.theme];

    this.perspective = new PerspectiveCamera(FOV_DEG, 1, 0.1, 1e5);
    this.orthographic = new OrthographicCamera(-1, 1, 1, -1, 0.1, 1e5);
    this.camera = this.projection === 'perspective' ? this.perspective : this.orthographic;

    this.bodyRoot.name = 'bodies';
    this.scene.add(this.bodyRoot);
    this.addLights();
    this.rig = new CameraRig(stateForView('iso', [0, 0, 0], INITIAL_DISTANCE));
    this.grid = new AdaptiveGrid(this.scene, this.tracker, this.palette);
    this.origin = new OriginGraphics(this.scene, this.tracker, this.palette);
    this.resources = new VisualResources(this.palette);
    this.section = new SectionCap(this.scene, this.palette);
    this.builder = options.pickIndexBuilder ?? createPickIndexBuilder();

    this.input = new ViewportInput(this.renderer.domElement, {
      orbit: (dx, dy) => {
        this.rig.orbit(dx, dy, this.height);
        this.invalidate();
      },
      pan: (dx, dy) => {
        this.rig.pan(dx, dy, this.height);
        this.invalidate();
      },
      zoom: (deltaY, x, y) => {
        const anchor = this.pointOnTargetPlane(x, y);
        this.rig.zoomAbout(wheelZoomFactor(deltaY), anchor);
        this.invalidate();
      },
      click: (x, y, additive) => {
        const item = this.pickAt(x, y);
        const s = this.store.getState();
        // A dialog that is picking takes a click on an offset plane as the plane it asked for (a mirror's plane), if it can.
        if (item?.kind === 'offsetPlane' && s.pickKind !== null && this.planeClick?.(item.featureId)) return;
        // An origin plane is a pick for a dialog that takes planes (Split, Extrude up to a plane); the dialog decides.
        if (item?.kind === 'reference' && item.id.startsWith('plane-') && s.pickKind !== null && this.planeClick?.(item.id)) return;
        // A dialog that waits for picks adds to the selection, and only items of the kind it asked for.
        if (s.pickKind !== null) {
          // A click on the wrong kind says what is wanted, in the status line (a plane, an edge, a body).
          if (item && item.kind !== s.pickKind && !s.dialogResultShown) s.showNotice(pickRefusalText(s.pickKind, item.kind));
          // Picks go to the dialog, and only on the input body: the result has its own topology.
          if (!item || item.kind !== s.pickKind || item.key === undefined || s.dialogResultShown) return;
          const pick = { kind: item.kind, bodyId: item.bodyId, index: item.index, key: item.key };
          // A sweep that takes edges (P7-06) takes the clicked edge with its tangent chain; Shift adds or removes the chain.
          if (s.edgeChainOn) s.clickEdgeChain(pick, additive);
          else s.togglePick(pick);
          return;
        }
        // Measure is on: a face, edge or vertex is a pick for it, and nothing else in the scene changes.
        if (measureStore.getState().active) {
          if (item && (item.kind === 'face' || item.kind === 'edge' || item.kind === 'vertex')) {
            addMeasurePick({ kind: item.kind, bodyId: item.bodyId, index: item.index });
          }
          return;
        }
        if (additive) {
          if (item) s.toggleSelected(item);
        } else {
          s.select(item);
        }
      },
      hover: (x, y) => {
        this.hoverAt = { x, y };
        this.hoverDirty = true;
        this.invalidate();
      },
      leave: () => {
        this.hoverAt = null;
        this.hoverDirty = false;
        this.setHover(null);
      },
      dragStateChanged: (dragging) => {
        this.renderer.domElement.style.cursor = dragging ? 'grabbing' : '';
      },
      intercept: (kind, e) => this.interceptor?.(kind, e) ?? false,
      grab: (x, y) => this.grab(x, y),
    });

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();

    this.unsubscribeStore = store.subscribe((next, prev) => this.onStoreChange(next, prev));
    this.unsubscribeCatalog = catalog.subscribe((next, prev) => this.onCatalogChange(next.bodies, prev.bodies));
    this.measureView = new MeasureView(container);
    this.addOverlay(this.measureView);
    this.unsubscribeMeasure = measureStore.subscribe((next) => this.onMeasureChange(next));
    this.onCatalogChange(catalog.getState().bodies, {});
    this.applyHighlights();
    this.invalidate();
  }

  /** Measure (P5-03): draws the shortest segment of the relation between two picks, with its value. */
  /** Measure changed: the picks are highlighted and numbered, and the drawn value follows the relation. */
  private onMeasureChange(next: MeasureState): void {
    this.showMeasure(next.relation);
    this.measureView.setBadges(
      next.picks.flatMap((p, i) => {
        const g = p.geometry;
        if (!g) return [];
        const p3 = g.kind === 'face' ? g.centre : g.kind === 'edge' ? g.midpoint : g.point;
        return [{ n: i + 1, p: p3 }];
      }),
    );
    this.applyHighlights();
  }

  private showMeasure(relation: Relation | null): void {
    if (!relation || !relation.segment) {
      this.measureView.show(null, '');
      this.invalidate();
      return;
    }
    // The label names the one value that is drawn (an axis distance when an axis is involved, else the shortest).
    const r = relation.readouts.find((x) => x.drawn);
    this.measureView.show(relation.segment, r ? `${r.label} ${showReadout(r)}` : '');
    this.invalidate();
  }

  /** Adds an overlay drawn after the bodies. Returns a function that removes it. */
  addOverlay(overlay: ViewportOverlay): () => void {
    const remove = this.overlays.add(overlay);
    this.invalidate();
    return remove;
  }

  /**
   * Lets another controller take pointer events (the sketch while it draws).
   * Return true from the function to take an event. Pass null to clear it.
   */
  setPointerInterceptor(fn: ((kind: 'down' | 'move' | 'up', e: PointerEvent) => boolean) | null): void {
    this.interceptor = fn;
  }

  /**
   * True while a dialog takes the view's clicks for a face, an edge or a plane. The sketch region and point pickers
   * yield then, so a press on a sketch lying on that face reaches the pick (and does not orbit or get swallowed).
   */
  hasViewportPick(): boolean {
    return this.store.getState().pickKind !== null;
  }

  /** Current orbit state, so a temporary view (the sketch camera) can be restored afterwards. */
  get orbit(): OrbitState {
    return this.rig.state;
  }

  /**
   * Completes a camera turn that is still running, so a press lands where the view now shows the drawing. Returns true
   * when a turn was completed.
   */
  finishCameraTurn(): boolean {
    if (this.disposed || !this.rig.finish()) return false;
    this.invalidate();
    return true;
  }

  /** Animates the camera to an orbit state, as the standard views do. */
  animateCameraTo(state: OrbitState): void {
    if (this.disposed) return;
    this.rig.animateTo(state, performance.now());
    this.invalidate();
  }

  /** World units covered by one canvas pixel at the target depth. */
  get worldPerPixel(): number {
    return worldPerPixel(this.rig.state.distance, this.height);
  }

  /** Ray through a canvas pixel, in world space. */
  rayAt(xPx: number, yPx: number): { origin: Vec3; direction: Vec3 } {
    this.applyCamera();
    this.ndc.set((xPx / this.width) * 2 - 1, -(yPx / this.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const { origin, direction } = this.raycaster.ray;
    return { origin: [origin.x, origin.y, origin.z], direction: [direction.x, direction.y, direction.z] };
  }

  /**
   * Moves the view sideways, without turning it or changing its distance, so that the bodies lie right of `leftPx` (a
   * dialog covers the left of the view). Does nothing when they already do, or when there are no bodies. Returns true
   * when a move was started. Used when a dialog that picks points or faces opens, so what it needs is not covered.
   */
  clearLeftOf(leftPx: number): boolean {
    if (this.disposed) return false;
    this.dialogView = null;
    let min: [number, number, number] | null = null;
    let max: [number, number, number] | null = null;
    for (const rec of this.bodies.values()) {
      const b = boundsOf(rec.mesh);
      if (!b) continue;
      if (!min || !max) {
        min = [...b.min] as [number, number, number];
        max = [...b.max] as [number, number, number];
      } else {
        for (let k = 0; k < 3; k++) {
          min[k] = Math.min(min[k]!, b.min[k]!);
          max[k] = Math.max(max[k]!, b.max[k]!);
        }
      }
    }
    if (!min || !max) return false;
    this.applyCamera();
    let minX = Infinity;
    let maxX = -Infinity;
    for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) {
      const p = this.projectToCanvas([x, y, z]);
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
    }
    if (minX >= leftPx + 12) return false;
    const desired = leftPx + (this.width - leftPx) / 2;
    const dpx = desired - (minX + maxX) / 2;
    // Screen right is the camera's local x. Moving the target left moves the content right.
    const right = new Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
    const step = dpx * this.worldPerPixel;
    const state = this.rig.state;
    const target: [number, number, number] = [
      state.target[0] - right.x * step,
      state.target[1] - right.y * step,
      state.target[2] - right.z * step,
    ];
    const moved = { ...state, target: target as typeof state.target };
    this.dialogView = { from: this.rig.destination, to: moved };
    this.animateCameraTo(moved);
    return true;
  }

  /**
   * Puts the view back where it was before clearLeftOf moved it, if the user has not moved it since. Returns true when a
   * move back began. Used when a dialog that moved the view is cancelled. The record is used once.
   */
  restoreDialogView(): boolean {
    const rec = this.dialogView;
    this.dialogView = null;
    if (!rec || this.disposed) return false;
    if (!sameOrbit(this.rig.destination, rec.to)) return false;
    this.animateCameraTo(rec.from);
    return true;
  }

  /** Forgets the view move of a dialog that was kept (its OK), so a later cancel does not undo it. */
  forgetDialogView(): void {
    this.dialogView = null;
  }

  /** Schedules a frame. Overlays call this after their content changes. */
  invalidateFrame(): void {
    this.invalidate();
  }

  /**
   * Takes a click on an offset plane while a dialog is picking: returns true when the dialog took it (see ViewportPane).
   * Pass null to detach.
   */
  setPlaneClickHandler(fn: ((featureId: string) => boolean) | null): void {
    this.planeClick = fn;
  }

  /** Lets offset planes take a pick from an origin plane behind them. Pass null to detach. */
  setOffsetPlanePick(fn: ((origin: Vec3, dir: Vec3) => { featureId: string; distance: number } | null) | null): void {
    this.offsetPlanePick = fn;
  }

  /** Subscribes to camera frames, used by the DOM view cube. Returns an unsubscribe function. */
  onCameraFrame(listener: (frame: CameraFrame) => void): () => void {
    this.cameraListeners.add(listener);
    listener(this.cameraFrame());
    return () => {
      this.cameraListeners.delete(listener);
    };
  }

  onGridSpacing(listener: (spacing: number) => void): () => void {
    this.gridListeners.add(listener);
    listener(this.gridSpacing);
    return () => {
      this.gridListeners.delete(listener);
    };
  }

  /** Sets the bounds that "fit" frames. Body changes update it too. */
  setContentBounds(center: Vec3, radius: number): void {
    this.contentCenter = center;
    this.contentRadius = Math.max(radius, 1);
  }

  runCommand(command: ViewportCommand): void {
    if (this.disposed) return;
    if (command.type === 'focus') {
      // Keeps the orientation and the distance; the frame request starts the render loop that runs the move.
      this.rig.frame(command.point, this.rig.destination.distance, performance.now());
      this.invalidate();
      return;
    }
    if (command.type === 'fit') {
      const aspect = this.width / this.height;
      const { center, radius } = this.moved.size > 0 ? this.movedBounds() : { center: this.contentCenter, radius: this.contentRadius };
      this.rig.frame(center, fitDistance(radius, aspect), performance.now());
    } else {
      const current = this.rig.destination;
      const next =
        command.type === 'view'
          ? stateForView(command.view, current.target, current.distance)
          : stateForDirection(command.direction, current.target, current.distance);
      this.rig.animateTo(next, performance.now());
    }
    this.invalidate();
  }

  /**
   * Sets the single section plane, or clears it with null. Points with
   * dot(p, normal) > offset are removed, and the cut is capped.
   */
  setSection(section: SectionPlane | null): void {
    if (this.disposed) return;
    this.sectionSnapshot = section ? { normal: [...section.normal] as Vec3, offset: section.offset } : null;
    this.section.set(this.sectionSnapshot, this.contentRadius, this.contentCenter);
    const planes = this.section.clippingPlanes;
    const active = planes.length > 0;
    // Materials only need recompiling when clipping switches on or off, not when the plane moves.
    if (active !== this.sectionActive) {
      this.sectionActive = active;
      this.resources.setClippingPlanes(planes);
      for (const rec of this.bodies.values()) rec.visual.setClipping(planes);
    }
    for (const rec of this.bodies.values()) rec.visual.setSectionActive(active);
    this.invalidate();
  }

  get sectionPlane(): SectionPlane | null {
    return this.sectionSnapshot;
  }

  /** Canvas pixel position of a world point under the current camera. */
  projectToCanvas(point: Vec3): { x: number; y: number } {
    this.applyCamera();
    const v = new Vector3(point[0], point[1], point[2]).project(this.camera);
    return { x: ((v.x + 1) / 2) * this.width, y: ((1 - v.y) / 2) * this.height };
  }

  /**
   * The item under a canvas pixel, using the store's selection filter.
   * Priority: vertex, edge, face, body, then the origin and planes. Edges and
   * vertices are picked within a pixel tolerance, and only when no surface
   * is nearer along the ray. Returns null for empty space.
   */
  pickAt(xPx: number, yPx: number): SelectionItem | null {
    this.lastDepths = { offset: null, origin: null, body: null };
    if (this.disposed) return null;
    const filter = this.store.getState().selectionFilter;
    this.applyCamera();
    this.ndc.set((xPx / this.width) * 2 - 1, -(yPx / this.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const ray = this.raycaster.ray;
    const o: Vec3 = [ray.origin.x, ray.origin.y, ray.origin.z];
    const d: Vec3 = [ray.direction.x, ray.direction.y, ray.direction.z];
    this.viewProj.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    const vp = this.viewProj.elements;
    const section = this.sectionSnapshot;
    const range = section ? clipRange(o, d, section.normal, section.offset, 0, Infinity) : { near: 0, far: Infinity };
    const ctx: OcclusionContext = { vp, section, eye: this.eyeModel(), scene: this.occluders, modelScale: this.contentRadius };

    // Nearest surface along the ray. It occludes edges and vertices behind it.
    let surfaceDepth = Infinity;
    let surfaceSize = Infinity;
    let faceBody: string | null = null;
    let faceIndex = -1;
    // A body whose index is still building cannot be hit. Its bounds stand in, so nothing behind it can be picked.
    let pendingDepth = Infinity;
    if (range) {
      for (const [id, rec] of this.bodies) {
        if (this.hiddenBodies.has(id) || this.moved.has(id)) continue;
        if (!rec.bvh) {
          if (!rec.error && rec.bounds) pendingDepth = Math.min(pendingDepth, rayBoundsEntry(rec.bounds, o, d) ?? Infinity);
          continue;
        }
        const hit = raycastTriangles(rec.bvh, o, d, range.near, range.far);
        if (!hit) continue;
        const size = rec.bounds ? Math.hypot(...rec.bounds.max.map((v, k) => v - rec.bounds!.min[k]!)) : Infinity;
        if (!winsPick({ distance: hit.distance, size }, { distance: surfaceDepth, size: surfaceSize }, this.contentRadius)) continue;
        surfaceDepth = hit.distance;
        surfaceSize = size;
        faceBody = id;
        faceIndex = rangeOwner(rec.faceStarts, rec.faceCounts, hit.triangle);
      }
    }

    const candidates: PickCandidates = { vertex: null, edge: null, face: null, bodyId: null };
    if (faceBody && faceIndex >= 0) {
      candidates.face = this.topologyItem('face', faceBody, faceIndex);
      candidates.bodyId = faceBody;
    } else if (faceBody) {
      candidates.bodyId = faceBody;
    }

    if (filter.vertex) candidates.vertex = this.nearestVisibleVertex(xPx, yPx, ctx);
    if (filter.edge) candidates.edge = this.nearestVisibleEdge(xPx, yPx, ctx);

    const topo = resolvePick(candidates, filter);
    // Origin and planes are not topology. They are a fallback: picked only where no body is under the pointer, as the
    // origin planes always were. Among the planes the nearest one wins: an offset plane, or an origin plane.
    const bodyDepth = Math.min(faceBody !== null ? surfaceDepth : Infinity, pendingDepth);
    const nearest = this.nearestPlane(o, d, bodyDepth);
    if (topo && (topo.kind === 'vertex' || topo.kind === 'edge')) return topo;
    return choosePick(topo, nearest.plane, bodyDepth !== Infinity);
  }

  /**
   * The nearest plane along a ray: an origin plane or an offset plane, whichever is nearer. Records the candidate depths for
   * the debug checks. A body surface nearer than the plane is for the caller to compare.
   */
  private nearestPlane(o: Vec3, d: Vec3, bodyDepth: number): { plane: SelectionItem | null; depth: number } {
    this.raycaster.near = this.camera.near;
    this.raycaster.far = Infinity;
    // Planes are picked only where no body is under the pointer (see pickAt). Among them, the nearest along the ray wins.
    const ref = bodyDepth === Infinity ? this.origin.pick(this.raycaster) : null;
    let plane: SelectionItem | null = null;
    let depth = Infinity;
    const offset = this.offsetPlanePick ? this.offsetPlanePick(o, d) : null;
    if (offset) {
      plane = { kind: 'offsetPlane', featureId: offset.featureId };
      depth = offset.distance;
    }
    if (ref && ref.distance < depth) {
      plane = { kind: 'reference', id: ref.id as ReferenceId };
      depth = ref.distance;
    }
    this.lastDepths = {
      offset: offset ? offset.distance : null,
      origin: ref ? ref.distance : null,
      body: Number.isFinite(bodyDepth) ? bodyDepth : null,
    };
    return { plane, depth };
  }

  /** True once the body's BVH is ready, so its faces can be picked. */
  isPickReady(bodyId: string): boolean {
    return this.bodies.get(bodyId)?.bvh != null;
  }

  bodyIds(): string[] {
    return [...this.bodies.keys()];
  }

  /** GPU and scene counts. Renders once first, so newly allocated and freed objects are counted. */
  resourceStats(): ViewportResourceStats {
    this.applyCamera();
    this.renderer.render(this.scene, this.camera);
    const info = this.renderer.info;
    return {
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      programs: info.programs?.length ?? 0,
      bodies: this.bodies.size,
    };
  }

  snapshot(): ViewportSnapshot {
    const s = this.rig.state;
    const p = sphericalToOffset(s.azimuth, s.polar, s.distance);
    const state = this.store.getState();
    return {
      projection: this.projection,
      target: s.target,
      position: [s.target[0] + p[0], s.target[1] + p[1], s.target[2] + p[2]],
      azimuth: s.azimuth,
      polar: s.polar,
      distance: s.distance,
      animating: this.rig.animating,
      gridSpacing: this.gridSpacing,
      highlights: { ...this.highlightKeys },
      selection: state.selection.map(selectionKey),
      hover: state.hover ? selectionKey(state.hover) : null,
      bodies: [...this.bodies.values()].map((rec) => ({
        id: rec.mesh.bodyId,
        faces: rec.mesh.faces.length,
        edges: rec.mesh.edges.length,
        vertices: topologyCounts(rec.mesh).vertices,
        pickReady: rec.bvh !== null,
        error: rec.error,
      })),
      section: this.sectionSnapshot,
      contentRadius: this.contentRadius,
      capRadius: this.section.capRadius,
      axisColors: { x: this.palette.axisX, y: this.palette.axisY, z: this.palette.axisZ },
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.frameId) cancelAnimationFrame(this.frameId);
    this.frameId = 0;
    this.resizeObserver.disconnect();
    this.unsubscribeStore();
    this.unsubscribeCatalog();
    this.unsubscribeMeasure();
    this.input.dispose();
    this.cameraListeners.clear();
    this.gridListeners.clear();
    for (const rec of this.bodies.values()) rec.visual.dispose();
    this.bodies.clear();
    this.section.dispose();
    this.resources.dispose();
    this.overlays.dispose();
    this.interceptor = null;
    this.builder.dispose();
    this.tracker.disposeAll();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  private addLights(): void {
    const hemi = new HemisphereLight(0xffffff, 0x3b4256, 1.6);
    const key = new DirectionalLight(0xffffff, 1.5);
    key.position.set(0.55, -0.9, 1.3);
    key.target.position.set(0, 0, 0);
    const fill = new DirectionalLight(0xdbe6ff, 0.45);
    fill.position.set(-1, 0.6, -0.4);
    this.scene.add(hemi, key, key.target, fill);
  }

  /** Nearest visible vertex inside the pixel tolerance. */
  private nearestVisibleVertex(x: number, y: number, ctx: OcclusionContext): SelectionItem | null {
    const tol2 = VERTEX_TOLERANCE_PX * VERTEX_TOLERANCE_PX;
    const list: Candidate[] = [];
    for (const [id, rec] of this.bodies) {
      if (this.hiddenBodies.has(id) || this.moved.has(id)) continue;
      const v = rec.mesh.vertices;
      const n = v.length / 3;
      for (let i = 0; i < n; i++) {
        const px = v[i * 3]!;
        const py = v[i * 3 + 1]!;
        const pz = v[i * 3 + 2]!;
        const sp = projectToScreen(ctx.vp, px, py, pz, this.width, this.height);
        if (sp.w <= 0) continue;
        const dx = sp.sx - x;
        const dy = sp.sy - y;
        const d2 = dx * dx + dy * dy;
        if (d2 > tol2) continue;
        list.push({ item: this.topologyItem('vertex', id, i), d2, p: [px, py, pz], chord: rec.mesh.chordTolerance });
      }
    }
    return this.firstVisible(list, ctx);
  }

  /**
   * Nearest visible edge inside the pixel tolerance. A segment that crosses the
   * section is clipped to its kept part first, so the shown part stays pickable.
   */
  private nearestVisibleEdge(x: number, y: number, ctx: OcclusionContext): SelectionItem | null {
    const tol2 = EDGE_TOLERANCE_PX * EDGE_TOLERANCE_PX;
    const list: Candidate[] = [];
    const section = ctx.section;
    for (const [id, rec] of this.bodies) {
      if (this.hiddenBodies.has(id) || this.moved.has(id)) continue;
      const seg = rec.visual.segments;
      const pos = seg.positions;
      const count = pos.length / 6;
      for (let s = 0; s < count; s++) {
        const o6 = s * 6;
        let a: Vec3 = [pos[o6]!, pos[o6 + 1]!, pos[o6 + 2]!];
        let b: Vec3 = [pos[o6 + 3]!, pos[o6 + 4]!, pos[o6 + 5]!];
        if (section) {
          const kept = clipSegmentKept(a, b, section.normal, section.offset);
          if (!kept) continue;
          [a, b] = kept;
        }
        const pa = projectToScreen(ctx.vp, a[0], a[1], a[2], this.width, this.height);
        if (pa.w <= 0) continue;
        const pb = projectToScreen(ctx.vp, b[0], b[1], b[2], this.width, this.height);
        if (pb.w <= 0) continue;
        // Cheap reject: the segment's screen box must reach the pointer's tolerance.
        if (
          Math.max(pa.sx, pb.sx) < x - EDGE_TOLERANCE_PX ||
          Math.min(pa.sx, pb.sx) > x + EDGE_TOLERANCE_PX ||
          Math.max(pa.sy, pb.sy) < y - EDGE_TOLERANCE_PX ||
          Math.min(pa.sy, pb.sy) > y + EDGE_TOLERANCE_PX
        ) {
          continue;
        }
        const { dist2, t } = pointSegment2D(x, y, pa.sx, pa.sy, pb.sx, pb.sy);
        if (dist2 > tol2) continue;
        const edge = rangeOwner(seg.edgeFirstSegment, seg.edgeSegmentCount, s);
        if (edge < 0) continue;
        const p: Vec3 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
        list.push({ item: this.topologyItem('edge', id, edge), d2: dist2, p, chord: rec.mesh.chordTolerance });
      }
    }
    return this.firstVisible(list, ctx);
  }

  /**
   * The first visible candidate, nearest in pixels first. Every candidate is
   * tried in turn until one is visible, so a visible edge is never lost behind
   * nearer hidden ones. Points on the removed side of a section are skipped.
   */
  private firstVisible(list: Candidate[], ctx: OcclusionContext): SelectionItem | null {
    list.sort((a, b) => a.d2 - b.d2);
    for (const c of list) {
      if (ctx.section && !isKept(c.p, ctx.section.normal, ctx.section.offset)) continue;
      const hidden = isPointHidden(
        c.p,
        { eye: ctx.eye, modelScale: ctx.modelScale, chordTolerance: c.chord, section: ctx.section },
        ctx.scene,
      );
      if (!hidden) return c.item;
    }
    return null;
  }

  /** A topology item with its stable key, read from the body's current mesh. */
  private topologyItem(kind: 'face' | 'edge' | 'vertex', bodyId: string, index: number): SelectionItem {
    const mesh = this.bodies.get(bodyId)?.mesh;
    const key =
      kind === 'face' ? mesh?.faces[index]?.key : kind === 'edge' ? mesh?.edges[index]?.key : mesh?.vertexKeys?.[index];
    return { kind, bodyId, index, key };
  }

  /** The eye for occlusion: the camera position for perspective, and the near plane along the view for orthographic. */
  private eyeModel(): EyeModel {
    const p = this.camera.position;
    this.camera.getWorldDirection(this.scratchForward);
    return {
      perspective: this.camera === this.perspective,
      eye: [p.x, p.y, p.z],
      viewDir: [this.scratchForward.x, this.scratchForward.y, this.scratchForward.z],
      near: this.camera.near,
    };
  }

  /** Bodies whose index is ready. Bodies still building are not occluders. */
  private readyBvhs(): MeshBVH[] {
    const out: MeshBVH[] = [];
    for (const rec of this.bodies.values()) if (rec.bvh) out.push(rec.bvh);
    return out;
  }

  /**
   * Shows bodies in another place than they are drawn, for parts that move. A body that is not listed goes back. A moved body cannot be
   * picked: its faces and edges are not where the model has them.
   */
  setPoses(poses: ReadonlyMap<string, Pose>): void {
    if (this.disposed || (poses.size === 0 && this.moved.size === 0)) return;
    const before = this.moved;
    this.moved = new Map([...poses].filter(([, m]) => m.some((x, i) => Math.abs(x - AT_REST[i]!) > 1e-12)));
    for (const id of new Set([...before.keys(), ...this.moved.keys()])) this.place(id);
    this.hoverDirty = true;
    this.invalidate();
  }

  /** Lets the parts that can move be dragged. Null: every drag turns the view. */
  setPartDrag(fn: PartDrag | null): void {
    this.partDrag = fn;
  }

  /** The part under a pixel, where it is shown now, and the place on it in the coordinates it is drawn in. */
  private grab(xPx: number, yPx: number): Follow | null {
    if (this.disposed || !this.partDrag) return null;
    const { origin, direction } = this.rayAt(xPx, yPx);
    const section = this.sectionSnapshot;
    const range = section ? clipRange(origin, direction, section.normal, section.offset, 0, Infinity) : { near: 0, far: Infinity };
    if (!range) return null;
    let best: { readonly id: string; readonly far: number; readonly at: Vec3 } | null = null;
    for (const [id, rec] of this.bodies) {
      if (this.hiddenBodies.has(id) || !rec.bvh) continue;
      const back = new Matrix4().copy(rec.visual.root.matrix).invert();
      const o = new Vector3(...origin).applyMatrix4(back);
      const d = new Vector3(...direction).transformDirection(back);
      const hit = raycastTriangles(rec.bvh, [o.x, o.y, o.z], [d.x, d.y, d.z], range.near, range.far);
      if (hit && hit.distance < (best?.far ?? Infinity)) best = { id, far: hit.distance, at: [o.x + d.x * hit.distance, o.y + d.y * hit.distance, o.z + d.z * hit.distance] };
    }
    return best && this.partDrag(best.id, best.at, (p) => this.projectToCanvas(p));
  }

  private place(bodyId: string): void {
    const root = this.bodies.get(bodyId)?.visual.root;
    if (!root) return;
    const m = this.moved.get(bodyId) ?? AT_REST;
    root.matrixAutoUpdate = false;
    root.matrix.set(m[0]!, m[1]!, m[2]!, m[3]!, m[4]!, m[5]!, m[6]!, m[7]!, m[8]!, m[9]!, m[10]!, m[11]!, 0, 0, 0, 1);
    root.matrixWorldNeedsUpdate = true;
  }

  /** Hidden bodies are not drawn and cannot be picked. Their state is kept, so showing them again is immediate. */
  private syncHiddenBodies(hidden: readonly string[]): void {
    this.hiddenBodies = new Set(hidden);
    for (const [id, rec] of this.bodies) rec.visual.root.visible = !this.hiddenBodies.has(id);
    this.invalidate();
  }

  private onStoreChange(next: WorkspaceStore, prev: WorkspaceStore): void {
    if (next.dialogPicks !== prev.dialogPicks || next.dialogResultShown !== prev.dialogResultShown || next.pickKind !== prev.pickKind) {
      this.applyHighlights();
      this.invalidate();
    }
    if (next.originPlanes !== prev.originPlanes) {
      this.origin.setPlanesMode(next.originPlanes);
      this.invalidate();
    }
    if (next.hiddenBodies !== prev.hiddenBodies) this.syncHiddenBodies(next.hiddenBodies);
    if (next.projection !== prev.projection) {
      this.projection = next.projection;
      this.camera = this.projection === 'perspective' ? this.perspective : this.orthographic;
    }
    if (next.theme !== prev.theme) {
      this.palette = VIEWPORT_PALETTES[next.theme];
      this.resources.setPalette(this.palette);
      this.grid.setPalette(this.palette);
      this.origin.setPalette(this.palette);
      this.section.setPalette(this.palette);
      for (const rec of this.bodies.values()) rec.visual.setPalette(this.palette);
    }
    if (
      next.projection !== prev.projection ||
      next.theme !== prev.theme ||
      next.selection !== prev.selection ||
      next.hover !== prev.hover ||
      next.selectionFilter !== prev.selectionFilter
    ) {
      this.applyHighlights();
      this.invalidate();
    }
  }

  /** The colours the program gives to parts, as '#rrggbb'. The others have one each from the list of part colours. */
  setPartColours(colours: ReadonlyMap<string, string>): void {
    if (this.disposed) return;
    this.partColours = colours;
    this.tintBodies(Object.keys(this.catalog.getState().bodies));
    this.invalidate();
  }

  private tintBodies(ids: readonly string[]): void {
    const several = this.bodies.size > 1;
    ids.forEach((id, i) => {
      const own = this.partColours.get(id);
      this.bodies.get(id)?.visual.setTint(own ? Number.parseInt(own.slice(1), 16) : several ? partColour(i) : null, own !== undefined);
    });
  }

  /** Reconciles the scene with the catalog. Only bodies whose entry changed are touched. */
  private onCatalogChange(
    next: Readonly<Record<string, DisplayMesh>>,
    prev: Readonly<Record<string, DisplayMesh>>,
  ): void {
    if (this.disposed) return;
    for (const id of [...this.bodies.keys()]) {
      if (!(id in next)) this.removeBody(id);
    }
    for (const id of Object.keys(next)) {
      if (next[id] !== prev[id]) this.upsertBody(next[id]!);
    }
    this.tintBodies(Object.keys(next));
    this.afterBodiesChanged();
  }

  /**
   * The view while a sketch is open on a face (P3-07b): the bodies are drawn quiet (faint faces, edges as before), the
   * origin planes are out of view, and the face is tinted as the one being drawn on. Null restores the normal view.
   * The face is named by its stable key, so it is found again after a regeneration.
   */
  setSketchFocus(focus: { readonly bodyId: string; readonly key: string } | null): void {
    this.sketchFocus = focus;
    const quiet = focus !== null;
    if (quiet !== this.quietBodies) {
      this.quietBodies = quiet;
      for (const rec of this.bodies.values()) rec.visual.setQuiet(quiet);
    }
    this.origin.setSketchHidden(quiet);
    this.applyHighlights();
    this.invalidate();
  }

  /**
   * The sketch plane that is open, or null (P3-07b). While a sketch is open the grid lies in its plane, on the lattice the
   * sketch snaps to, and the axis that points at the viewer is not drawn. Every sketch calls this, on a face or a plane.
   */
  setSketchPlane(plane: GridPlaneFrame | null): void {
    this.grid.setPlane(plane);
    this.origin.setSketchNormal(plane ? plane.normal : null);
    this.invalidate();
  }

  /** The sketch plane the grid lies in, or null for the ground grid. For tests and debugging. */
  gridPlane(): GridPlaneFrame | null {
    return this.grid.sketchPlane;
  }

  /**
   * Marks the faces a choice is about while a sketch is being placed: `verdict` says, for a hovered face, whether it
   * takes a sketch ('choice') or refuses one ('refused'). Null turns the choice marks off.
   */
  setFaceChoice(verdict: ((bodyId: string, faceIndex: number) => FaceMark | null) | null): void {
    this.faceChoice = verdict;
    this.applyHighlights();
    this.invalidate();
  }

  /** World positions of a face's vertices, by the face's stable key, or null when the body or face is not shown. */
  faceVertices(bodyId: string, key: string): Vec3[] | null {
    const rec = this.bodies.get(bodyId);
    if (!rec) return null;
    const faceIndex = rec.mesh.faces.findIndex((f) => f.key === key);
    if (faceIndex < 0) return null;
    const face = rec.mesh.faces[faceIndex]!;
    const out: Vec3[] = [];
    const seen = new Set<number>();
    for (let t = face.firstTriangle; t < face.firstTriangle + face.triangleCount; t++) {
      for (let k = 0; k < 3; k++) {
        const v = rec.mesh.indices[t * 3 + k]!;
        if (seen.has(v)) continue;
        seen.add(v);
        out.push([rec.mesh.positions[v * 3]!, rec.mesh.positions[v * 3 + 1]!, rec.mesh.positions[v * 3 + 2]!]);
      }
    }
    return out;
  }

  /** Width over height of the view, for fitting a view to something. */
  get aspectRatio(): number {
    return this.height > 0 ? this.width / this.height : 1;
  }

  /** Replaces one body: its old GPU resources are freed first, then the new ones are allocated. */
  private upsertBody(mesh: DisplayMesh): void {
    this.removeBody(mesh.bodyId);
    const visual = new BodyVisual(mesh, this.resources, this.bodyRoot);
    const planes = this.section.clippingPlanes;
    visual.setClipping(planes);
    visual.setSectionActive(planes.length > 0);
    visual.setQuiet(this.quietBodies);
    visual.setFaceMarks(this.marksFor(mesh.bodyId, mesh));
    const { faceStarts, faceCounts } = faceRanges(mesh);
    const rec: BodyRecord = {
      mesh,
      visual,
      segments: visual.segments,
      faceStarts,
      faceCounts,
      bvh: null,
      bounds: positionBounds(mesh.positions),
      cancelDeadline: null,
      error: null,
    };
    visual.root.visible = !this.hiddenBodies.has(mesh.bodyId);
    this.bodies.set(mesh.bodyId, rec);
    if (this.moved.has(mesh.bodyId)) this.place(mesh.bodyId);
    rec.cancelDeadline = pickIndexDeadline(
      PICK_INDEX_TIMEOUT_MS,
      () => !this.disposed && this.bodies.get(mesh.bodyId) === rec && !rec.bvh && !rec.error,
      () => {
        rec.error = 'Picking index did not finish in time. The body cannot be picked.';
        this.invalidate();
      },
    );
    this.builder.build(mesh.bodyId, mesh.positions, mesh.indices).then(
      (data) => {
        rec.cancelDeadline?.();
        if (this.disposed || this.bodies.get(mesh.bodyId) !== rec) return;
        rec.bvh = attachPickIndex(visual.faceMesh.geometry, data);
        // The pointer may already be over the body: pick hover again now that its faces can be hit.
        this.hoverDirty = true;
        this.invalidate();
      },
      (err: unknown) => {
        rec.cancelDeadline?.();
        if (this.disposed || this.bodies.get(mesh.bodyId) !== rec) return;
        rec.error = err instanceof Error ? err.message : 'Picking index failed to build.';
        this.invalidate();
      },
    );
  }

  private removeBody(bodyId: string): void {
    const rec = this.bodies.get(bodyId);
    if (!rec) return;
    rec.cancelDeadline?.();
    rec.visual.dispose();
    this.bodies.delete(bodyId);
  }

  /**
   * Recomputes fit bounds, re-points selection and hover by key, refreshes the
   * section cap to the new content, and refreshes highlights.
   */
  private afterBodiesChanged(): void {
    this.updateContentBounds();
    const keys: Record<string, TopologyKeys> = {};
    for (const [id, rec] of this.bodies) keys[id] = topologyKeys(rec.mesh);
    const state = this.store.getState();
    const selection = remapSelection(state.selection, keys);
    if (selection !== state.selection) this.store.setState({ selection });
    if (state.hover) {
      const hover = remapItem(state.hover, keys);
      if (hover !== state.hover) this.store.setState({ hover });
    }
    // The cap is sized from the content, so it must grow when a body is replaced by a larger one.
    if (this.sectionSnapshot) this.section.set(this.sectionSnapshot, this.contentRadius, this.contentCenter);
    this.origin.setBodiesPresent(this.bodies.size > 0);
    this.applyHighlights();
    this.invalidate();
  }

  /** The bounds with each part where it is shown, for parts that are moved or drawn apart. */
  private movedBounds(): { center: Vec3; radius: number } {
    const all = new Box3();
    for (const [id, rec] of this.bodies) {
      const b = this.hiddenBodies.has(id) ? null : boundsOf(rec.mesh);
      if (b) all.union(new Box3(new Vector3(...b.min), new Vector3(...b.max)).applyMatrix4(rec.visual.root.matrix));
    }
    if (all.isEmpty()) return { center: this.contentCenter, radius: this.contentRadius };
    const c = all.getCenter(new Vector3());
    return { center: [c.x, c.y, c.z], radius: Math.max(all.getSize(new Vector3()).length() / 2, 1) };
  }

  private updateContentBounds(): void {
    let min: [number, number, number] | null = null;
    let max: [number, number, number] | null = null;
    for (const rec of this.bodies.values()) {
      const b = boundsOf(rec.mesh);
      if (!b) continue;
      if (!min || !max) {
        min = [...b.min] as [number, number, number];
        max = [...b.max] as [number, number, number];
      } else {
        for (let k = 0; k < 3; k++) {
          min[k] = Math.min(min[k]!, b.min[k]!);
          max[k] = Math.max(max[k]!, b.max[k]!);
        }
      }
    }
    if (!min || !max) {
      this.contentCenter = [0, 0, 0];
      this.contentRadius = EMPTY_PART_FIT_RADIUS;
      return;
    }
    this.contentCenter = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    const half = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2;
    this.contentRadius = Math.max(half, 1);
  }

  /** Pushes the store's selection and hover into every body and the origin. */
  private applyHighlights(): void {
    const s = this.store.getState();
    // Every vertex marker is shown only when vertices are the only kind being picked. Otherwise
    // markers appear just for hovered or selected bodies and vertices.
    const f = s.selectionFilter;
    const showVertices = f.vertex && !f.face && !f.edge && !f.body;
    // A dialog's picks are highlighted on the input body, which is the body shown while they can be changed.
    const picked: SelectionItem[] =
      s.pickKind !== null && !s.dialogResultShown ? s.dialogPicks.map((p) => ({ kind: p.kind, bodyId: p.bodyId, index: p.index, key: p.key })) : [];
    // Measure's picks are highlighted like a selection while Measure is on, until it stops or the part changes.
    const m = measureStore.getState();
    const measured: SelectionItem[] = m.active ? m.picks.map((p) => ({ kind: p.kind, bodyId: p.bodyId, index: p.index })) : [];
    const result = buildHighlights([...s.selection, ...picked, ...measured], s.hover, () => showVertices);
    for (const [id, rec] of this.bodies) {
      rec.visual.applyHighlight(result.bodies.get(id) ?? NO_HIGHLIGHT);
      rec.visual.setFaceMarks(this.marksFor(id));
    }
    this.highlightKeys = result.keys;
    this.origin.setHighlights(result.keys);
  }

  /** The face marks of one body: the sketch's face, and the hovered face while choosing. */
  private marksFor(bodyId: string, mesh: DisplayMesh | undefined = this.bodies.get(bodyId)?.mesh): ReadonlyMap<number, FaceMark> {
    const marks = new Map<number, FaceMark>();
    const focus = this.sketchFocus;
    if (focus && focus.bodyId === bodyId && mesh) {
      const index = mesh.faces.findIndex((f) => f.key === focus.key);
      if (index >= 0) marks.set(index, 'focus');
    }
    const hover = this.store.getState().hover;
    if (this.faceChoice && hover && hover.kind === 'face' && hover.bodyId === bodyId) {
      const mark = this.faceChoice(bodyId, hover.index);
      if (mark) marks.set(hover.index, mark);
    }
    return marks;
  }

  private setHover(item: SelectionItem | null): void {
    const refused = item?.kind === 'face' && this.faceChoice?.(item.bodyId, item.index) === 'refused';
    this.renderer.domElement.style.cursor = refused ? 'not-allowed' : item ? 'pointer' : '';
    const state = this.store.getState();
    const current = state.hover;
    const same = item && current ? selectionKey(item) === selectionKey(current) : item === current;
    if (!same) this.store.getState().setHover(item);
  }

  private resize(): void {
    if (this.disposed) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.width = w;
    this.height = h;
    const pr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.resources.setViewSize(w, h, pr);
    this.invalidate();
  }

  private invalidate(): void {
    if (this.frameId || this.disposed) return;
    this.frameId = requestAnimationFrame(this.tick);
  }

  private readonly tick = (now: number): void => {
    this.frameId = 0;
    if (this.disposed) return;
    if (this.hoverDirty) {
      this.hoverDirty = false;
      const at = this.hoverAt;
      this.setHover(at ? this.pickAt(at.x, at.y) : null);
    }
    this.rig.step(now);
    this.applyCamera();
    this.origin.orient(this.camera);
    this.renderer.render(this.scene, this.camera);
    this.overlays.render(this.renderer, { camera: this.camera, width: this.width, height: this.height, worldPerPixel: worldPerPixel(this.rig.state.distance, this.height) });
    const frame = this.cameraFrame();
    for (const listener of this.cameraListeners) listener(frame);
    if (this.rig.animating) this.invalidate();
  };

  /** Copies the rig state into the active camera and the grid. */
  private applyCamera(): void {
    const s = this.rig.state;
    const off = sphericalToOffset(s.azimuth, s.polar, s.distance);
    const cam = this.camera;
    cam.position.set(s.target[0] + off[0], s.target[1] + off[1], s.target[2] + off[2]);
    cam.up.set(0, 0, 1);
    cam.lookAt(s.target[0], s.target[1], s.target[2]);

    const aspect = this.width / this.height;
    const near = Math.max(0.05, s.distance * NEAR_FACTOR);
    const far = Math.max(2000, s.distance * FAR_FACTOR);
    if (cam instanceof PerspectiveCamera) {
      cam.aspect = aspect;
      cam.near = near;
      cam.far = far;
    } else {
      const hh = halfHeightAt(s.distance);
      const hw = hh * aspect;
      cam.left = -hw;
      cam.right = hw;
      cam.top = hh;
      cam.bottom = -hh;
      cam.near = near;
      cam.far = far;
    }
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();

    const spacing = this.grid.update({
      worldPerPixel: worldPerPixel(s.distance, this.height),
      target: s.target,
      distance: s.distance,
    });
    if (spacing !== null) {
      this.gridSpacing = spacing;
      for (const listener of this.gridListeners) listener(spacing);
    }
  }

  private cameraFrame(): CameraFrame {
    const s = this.rig.state;
    return { rows: cubeRotationRows(s.azimuth, s.polar), projection: this.projection };
  }

  /** World point under a canvas pixel, on the plane through the target facing the camera. */
  private pointOnTargetPlane(xPx: number, yPx: number): Vec3 {
    const s = this.rig.state;
    this.applyCamera();
    this.ndc.set((xPx / this.width) * 2 - 1, -(yPx / this.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const { origin, direction } = this.raycaster.ray;
    const off = sphericalToOffset(s.azimuth, s.polar, 1);
    const normal = new Vector3(off[0], off[1], off[2]);
    const planePoint = new Vector3(s.target[0], s.target[1], s.target[2]);
    const denom = direction.dot(normal);
    if (Math.abs(denom) < 1e-9) return s.target;
    const t = planePoint.clone().sub(origin).dot(normal) / denom;
    const hit = origin.clone().addScaledVector(direction, t);
    return [hit.x, hit.y, hit.z];
  }
}

/** Distance behind a point from which orthographic occlusion rays start. Far beyond any scene. */
/** What the pointer test needs, gathered once per pick. */
interface OcclusionContext {
  /** Column-major view-projection matrix. */
  vp: ArrayLike<number>;
  section: SectionPlane | null;
  eye: EyeModel;
  scene: OccluderScene;
  /** Model size, for the depth slack. */
  modelScale: number;
}

/** A pick candidate in pixels, with the world point to test for occlusion. */
interface Candidate {
  item: SelectionItem;
  /** Squared pixel distance to the pointer. */
  d2: number;
  /** World point to test for occlusion. */
  p: Vec3;
  /** Chord tolerance of the body, for the slack. */
  chord: number;
}

/** Per-face first triangle and count, as typed arrays, for range lookup. */
function faceRanges(mesh: DisplayMesh): { faceStarts: Uint32Array; faceCounts: Uint32Array } {
  const faceStarts = new Uint32Array(mesh.faces.length);
  const faceCounts = new Uint32Array(mesh.faces.length);
  for (let f = 0; f < mesh.faces.length; f++) {
    faceStarts[f] = mesh.faces[f]!.firstTriangle;
    faceCounts[f] = mesh.faces[f]!.triangleCount;
  }
  return { faceStarts, faceCounts };
}
