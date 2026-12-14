import {
  OrthographicCamera,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { EMPTY_PART_FIT_RADIUS, type ReferenceId } from '../model/reference-geometry';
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
import { OriginGraphics, type HighlightMap } from './origin-graphics';
import { ResourceTracker } from './resource-tracker';
import { ViewportInput } from './viewport-input';
import { VIEWPORT_PALETTES, type ViewportPalette } from './viewport-palette';
import { cubeRotationRows, type Rows3 } from './view-cube-math';

/**
 * Camera commands. `view` uses a named standard view, `orient` looks from any
 * direction (used by the view cube's edge and corner plates), and `fit` frames the content.
 */
export type ViewportCommand =
  | { type: 'view'; view: StandardView }
  | { type: 'orient'; direction: Vec3 }
  | { type: 'fit' };

export interface CameraFrame {
  /** World-to-view rotation rows, used by the DOM view cube. */
  rows: Rows3;
  projection: Projection;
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
  highlights: HighlightMap;
}

export class ViewportError extends Error {}

const INITIAL_DISTANCE = 260;
const NEAR_FACTOR = 0.001;
const FAR_FACTOR = 400;

/**
 * The 3D viewport. It is plain Three.js in a non-React class. It renders on
 * demand: a frame is drawn only after a camera, selection, hover or theme change,
 * or while a view transition runs. Call dispose() to release everything.
 */
export class SceneViewport {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly perspective: PerspectiveCamera;
  private readonly orthographic: OrthographicCamera;
  private camera: PerspectiveCamera | OrthographicCamera;
  private readonly rig: CameraRig;
  private readonly grid: AdaptiveGrid;
  private readonly origin: OriginGraphics;
  private readonly tracker = new ResourceTracker();
  private readonly raycaster = new Raycaster();
  private readonly ndc = new Vector2();
  private readonly input: ViewportInput;
  private readonly resizeObserver: ResizeObserver;
  private readonly unsubscribeStore: () => void;
  private readonly cameraListeners = new Set<(frame: CameraFrame) => void>();
  private readonly gridListeners = new Set<(spacing: number) => void>();

  private frameId = 0;
  private width = 1;
  private height = 1;
  private projection: Projection;
  private palette: ViewportPalette;
  private highlights: HighlightMap = {};
  private gridSpacing = 0;
  private disposed = false;
  private contentCenter: Vec3 = [0, 0, 0];
  private contentRadius = EMPTY_PART_FIT_RADIUS;

  constructor(
    private readonly container: HTMLElement,
    private readonly store: WorkspaceStoreApi,
  ) {
    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch (err) {
      throw new ViewportError(
        `WebGL 2 is not available in this browser or GPU driver (${err instanceof Error ? err.message : String(err)}).`,
      );
    }
    this.renderer = renderer;
    this.renderer.setClearColor(0x000000, 0);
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

    this.rig = new CameraRig(stateForView('iso', [0, 0, 0], INITIAL_DISTANCE));
    this.grid = new AdaptiveGrid(this.scene, this.tracker, this.palette);
    this.origin = new OriginGraphics(this.scene, this.tracker, this.palette);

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
      click: (x, y) => {
        const id = this.pick(x, y);
        this.store.getState().select(id);
      },
      hover: (x, y) => this.updateHover(this.pick(x, y)),
      leave: () => this.updateHover(null),
      dragStateChanged: (dragging) => {
        this.renderer.domElement.style.cursor = dragging ? 'grabbing' : '';
      },
    });

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();

    this.unsubscribeStore = store.subscribe((next, prev) => this.onStoreChange(next, prev));
    this.applyHighlights();
    this.invalidate();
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

  /** Sets the bounds that "fit" frames. Future model code calls this as geometry changes. */
  setContentBounds(center: Vec3, radius: number): void {
    this.contentCenter = center;
    this.contentRadius = Math.max(radius, 1);
  }

  runCommand(command: ViewportCommand): void {
    if (this.disposed) return;
    if (command.type === 'fit') {
      const aspect = this.width / this.height;
      const distance = fitDistance(this.contentRadius, aspect);
      this.rig.frame(this.contentCenter, distance, performance.now());
    } else {
      const current = this.rig.state;
      const next =
        command.type === 'view'
          ? stateForView(command.view, current.target, current.distance)
          : stateForDirection(command.direction, current.target, current.distance);
      this.rig.animateTo(next, performance.now());
    }
    this.invalidate();
  }

  /** Canvas pixel position of a world point under the current camera. */
  projectToCanvas(point: Vec3): { x: number; y: number } {
    this.applyCamera();
    const v = new Vector3(point[0], point[1], point[2]).project(this.camera);
    return { x: ((v.x + 1) / 2) * this.width, y: ((1 - v.y) / 2) * this.height };
  }

  snapshot(): ViewportSnapshot {
    const s = this.rig.state;
    const p = sphericalToOffset(s.azimuth, s.polar, s.distance);
    return {
      projection: this.projection,
      target: s.target,
      position: [s.target[0] + p[0], s.target[1] + p[1], s.target[2] + p[2]],
      azimuth: s.azimuth,
      polar: s.polar,
      distance: s.distance,
      animating: this.rig.animating,
      gridSpacing: this.gridSpacing,
      highlights: { ...this.highlights },
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.frameId) cancelAnimationFrame(this.frameId);
    this.frameId = 0;
    this.resizeObserver.disconnect();
    this.unsubscribeStore();
    this.input.dispose();
    this.cameraListeners.clear();
    this.gridListeners.clear();
    this.tracker.disposeAll();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  private onStoreChange(next: WorkspaceStore, prev: WorkspaceStore): void {
    if (next.projection !== prev.projection) {
      this.projection = next.projection;
      this.camera = this.projection === 'perspective' ? this.perspective : this.orthographic;
    }
    if (next.theme !== prev.theme) {
      this.palette = VIEWPORT_PALETTES[next.theme];
      this.grid.setPalette(this.palette);
      this.origin.setPalette(this.palette);
    }
    if (
      next.projection !== prev.projection ||
      next.theme !== prev.theme ||
      next.selection !== prev.selection ||
      next.hover !== prev.hover
    ) {
      this.applyHighlights(next.selection, next.hover);
      this.invalidate();
    }
  }

  private applyHighlights(
    selection: ReferenceId | null = this.store.getState().selection,
    hover: ReferenceId | null = this.store.getState().hover,
  ): void {
    const map: HighlightMap = {};
    if (hover) map[hover] = 'hover';
    if (selection) map[selection] = 'selected';
    this.highlights = map;
    this.origin.setHighlights(map);
  }

  private updateHover(id: ReferenceId | null): void {
    this.renderer.domElement.style.cursor = id ? 'pointer' : '';
    const state = this.store.getState();
    if (state.hover !== id) state.setHover(id);
  }

  private resize(): void {
    if (this.disposed) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.width = w;
    this.height = h;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
    this.invalidate();
  }

  private invalidate(): void {
    if (this.frameId || this.disposed) return;
    this.frameId = requestAnimationFrame(this.tick);
  }

  private readonly tick = (now: number): void => {
    this.frameId = 0;
    if (this.disposed) return;
    this.rig.step(now);
    this.applyCamera();
    this.renderer.render(this.scene, this.camera);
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

  /** Converts a canvas pixel to normalised device coordinates and raycasts with the current camera. */
  private pick(xPx: number, yPx: number): ReferenceId | null {
    if (this.disposed) return null;
    this.applyCamera();
    this.ndc.set((xPx / this.width) * 2 - 1, -(yPx / this.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    return this.origin.pick(this.raycaster);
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
