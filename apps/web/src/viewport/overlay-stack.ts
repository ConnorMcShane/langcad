/**
 * Overlays are extra scene objects drawn after the bodies, with depth cleared,
 * so that a sketch stays readable on top of the model. The viewport owns one
 * stack. Each overlay gets the camera and pixel scale on every rendered frame.
 */
import { Scene, type Camera, type Object3D, type WebGLRenderer } from 'three';
import type { Vec3 } from './camera-math';

export interface OverlayView {
  readonly camera: Camera;
  readonly width: number;
  readonly height: number;
  /** World units covered by one canvas pixel at the target depth. */
  readonly worldPerPixel: number;
}

export interface ViewportOverlay {
  readonly object: Object3D;
  /** Called on every rendered frame, before the overlay is drawn. */
  update?(view: OverlayView): void;
  /** Releases the overlay's GPU objects and listeners. Called when the viewport is disposed. */
  dispose?(): void;
}

export class OverlayStack {
  private readonly scene = new Scene();
  private readonly overlays = new Set<ViewportOverlay>();

  add(overlay: ViewportOverlay): () => void {
    this.overlays.add(overlay);
    this.scene.add(overlay.object);
    return () => this.remove(overlay);
  }

  remove(overlay: ViewportOverlay): void {
    if (!this.overlays.delete(overlay)) return;
    this.scene.remove(overlay.object);
  }

  get size(): number {
    return this.overlays.size;
  }

  render(renderer: WebGLRenderer, view: OverlayView): void {
    if (this.overlays.size === 0) return;
    for (const o of this.overlays) o.update?.(view);
    // Draw over the scene without clearing it: only depth is reset, so the model and grid stay visible behind.
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(this.scene, view.camera);
    renderer.autoClear = autoClear;
  }

  dispose(): void {
    const all = [...this.overlays];
    this.overlays.clear();
    for (const o of all) o.dispose?.();
    this.scene.clear();
  }
}

/** Canvas pixel position of a world point, for overlays that position DOM elements. */
export function projectWorld(view: OverlayView, p: Vec3): { x: number; y: number } {
  const v = { x: p[0], y: p[1], z: p[2] };
  // Project through the camera's own matrices, which SceneViewport keeps current on every frame.
  const cam = view.camera as Camera & { matrixWorldInverse: { elements: number[] }; projectionMatrix: { elements: number[] } };
  const e = cam.matrixWorldInverse.elements;
  const pm = cam.projectionMatrix.elements;
  const x = e[0]! * v.x + e[4]! * v.y + e[8]! * v.z + e[12]!;
  const y = e[1]! * v.x + e[5]! * v.y + e[9]! * v.z + e[13]!;
  const z = e[2]! * v.x + e[6]! * v.y + e[10]! * v.z + e[14]!;
  const w = e[3]! * v.x + e[7]! * v.y + e[11]! * v.z + e[15]!;
  const cx = pm[0]! * x + pm[4]! * y + pm[8]! * z + pm[12]! * w;
  const cy = pm[1]! * x + pm[5]! * y + pm[9]! * z + pm[13]! * w;
  const cw = pm[3]! * x + pm[7]! * y + pm[11]! * z + pm[15]! * w;
  const nx = cx / cw;
  const ny = cy / cw;
  return { x: ((nx + 1) / 2) * view.width, y: ((1 - ny) / 2) * view.height };
}
