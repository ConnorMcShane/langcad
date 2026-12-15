import {
  DoubleSide,
  Mesh,
  MeshStandardMaterial,
  NotEqualStencilFunc,
  Plane,
  PlaneGeometry,
  Quaternion,
  Vector3,
  type Scene,
} from 'three';
import type { Vec3 } from './camera-math';
import { ResourceTracker } from './resource-tracker';
import type { ViewportPalette } from './viewport-palette';

/**
 * One section plane. Points with `dot(p, normal) <= offset` are kept and the
 * rest are removed. `normal` is unit length. Flipping the section means
 * negating the normal and the offset, so the API has a single convention.
 */
export interface SectionPlane {
  normal: Vec3;
  offset: number;
}

/** The three.js plane that clips: a point survives when `normal·p + constant >= 0`. */
export function clippingPlaneFor(section: SectionPlane): Plane {
  return new Plane(new Vector3(-section.normal[0], -section.normal[1], -section.normal[2]), section.offset);
}

/**
 * The capped cut. One clipping plane is shared by every body. The cap is a
 * single plane drawn where the stencil count is non-zero, that is, where the
 * plane passes through solid material. The body stencil passes are in BodyVisual
 * and VisualResources.
 */
export class SectionCap {
  private readonly tracker = new ResourceTracker();
  private readonly material: MeshStandardMaterial;
  private readonly mesh: Mesh;
  private readonly scene: Scene;
  private section: SectionPlane | null = null;
  private readonly plane = new Plane();
  private coverRadius = 1;

  constructor(scene: Scene, palette: ViewportPalette) {
    this.scene = scene;
    this.material = this.tracker.track(
      new MeshStandardMaterial({
        color: palette.cap,
        roughness: 0.85,
        metalness: 0,
        side: DoubleSide,
        stencilWrite: true,
        stencilRef: 0,
        stencilFunc: NotEqualStencilFunc,
      }),
    );
    const geometry = this.tracker.track(new PlaneGeometry(1, 1));
    this.mesh = new Mesh(geometry, this.material);
    this.mesh.name = 'section-cap';
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
    this.scene.add(this.mesh);
  }

  get active(): boolean {
    return this.section !== null;
  }

  /** Half-size the cap is drawn to cover, in model units. The cap must be refreshed when the content grows. */
  get capRadius(): number {
    return this.coverRadius;
  }

  get current(): SectionPlane | null {
    return this.section;
  }

  /** The three.js clipping plane for the current section. Empty when no section is set. */
  get clippingPlanes(): Plane[] {
    return this.section ? [this.plane] : [];
  }

  /** Sets or clears the section. `extent` sizes the cap so it covers the content. */
  set(section: SectionPlane | null, extent: number, center: Vec3): void {
    this.section = section;
    if (!section) {
      this.mesh.visible = false;
      this.plane.set(new Vector3(0, 0, 1), 0);
      return;
    }
    const n = normalise(section.normal);
    this.section = { normal: n, offset: section.offset };
    const c = clippingPlaneFor(this.section);
    this.plane.copy(c);
    // The cap sits on the plane, centred on the content's projection onto it.
    const along = center[0] * n[0] + center[1] * n[1] + center[2] * n[2];
    const origin = new Vector3(
      n[0] * section.offset + (center[0] - along * n[0]),
      n[1] * section.offset + (center[1] - along * n[1]),
      n[2] * section.offset + (center[2] - along * n[2]),
    );
    this.mesh.position.copy(origin);
    this.mesh.quaternion.copy(new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), new Vector3(n[0], n[1], n[2])));
    this.coverRadius = Math.max(extent, 1);
    this.mesh.scale.setScalar(this.coverRadius * 2.5);
    this.mesh.visible = true;
  }

  setPalette(palette: ViewportPalette): void {
    this.material.color.setHex(palette.cap);
  }

  dispose(): void {
    this.scene.remove(this.mesh);
    this.tracker.disposeAll();
  }
}

function normalise(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}
