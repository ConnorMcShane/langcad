import {
  type StencilOp,
  AlwaysStencilFunc,
  BackSide,
  CanvasTexture,
  DecrementWrapStencilOp,
  FrontSide,
  IncrementWrapStencilOp,
  MeshBasicMaterial,
  Plane,
  PointsMaterial,
  SRGBColorSpace,
  type Texture,
} from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { ResourceTracker } from './resource-tracker';
import type { ViewportPalette } from './viewport-palette';

/** Edge widths in CSS pixels. LineMaterial measures them on screen, so edges stay crisp at any zoom. */
export const EDGE_WIDTH_PX = { base: 1.3, highlight: 2.6 } as const;
/** Vertex marker diameters in CSS pixels. */
export const VERTEX_SIZE_PX = { base: 5, highlight: 9 } as const;

/**
 * Materials and textures shared by every body in one viewport. Each body
 * allocates only its own geometry and highlight texture. Everything here is
 * tracked, so dispose() releases it all.
 */
export class VisualResources {
  readonly tracker = new ResourceTracker();
  palette: ViewportPalette;

  readonly edgeMaterial: LineMaterial;
  readonly edgeHoverMaterial: LineMaterial;
  readonly edgeSelectMaterial: LineMaterial;

  readonly pointMaterial: PointsMaterial;
  readonly pointHoverMaterial: PointsMaterial;
  readonly pointSelectMaterial: PointsMaterial;

  /**
   * Section cap pass. Back faces count the stencil up and front faces count it
   * down, so a pixel inside a cut solid ends with a non-zero count. Neither writes colour or depth.
   */
  readonly stencilBack: MeshBasicMaterial;
  readonly stencilFront: MeshBasicMaterial;

  private readonly discTexture: Texture;
  private cssWidth = 1;
  private cssHeight = 1;
  private pixelRatio = 1;

  constructor(palette: ViewportPalette) {
    this.palette = palette;
    const t = this.tracker;
    // Highlight overlays sit on top of the base edge they replace: each layer is pulled a little
    // further toward the viewer, so the overlay wins the depth test instead of z-fighting.
    this.edgeMaterial = t.track(lineMaterial(palette.edge, EDGE_WIDTH_PX.base, -1, -2));
    this.edgeHoverMaterial = t.track(lineMaterial(palette.hover, EDGE_WIDTH_PX.highlight, -2, -8));
    this.edgeSelectMaterial = t.track(lineMaterial(palette.highlight, EDGE_WIDTH_PX.highlight, -2, -8));

    this.discTexture = t.track(discTexture());
    this.pointMaterial = t.track(pointsMaterial(palette.vertex, VERTEX_SIZE_PX.base, this.discTexture));
    this.pointHoverMaterial = t.track(pointsMaterial(palette.hover, VERTEX_SIZE_PX.highlight, this.discTexture));
    this.pointSelectMaterial = t.track(
      pointsMaterial(palette.highlight, VERTEX_SIZE_PX.highlight, this.discTexture),
    );

    this.stencilBack = t.track(stencilMaterial(BackSide, IncrementWrapStencilOp));
    this.stencilFront = t.track(stencilMaterial(FrontSide, DecrementWrapStencilOp));
  }

  /** Updates every colour from a palette. Called when the theme changes. */
  setPalette(palette: ViewportPalette): void {
    this.palette = palette;
    this.edgeMaterial.color.setHex(palette.edge);
    this.edgeHoverMaterial.color.setHex(palette.hover);
    this.edgeSelectMaterial.color.setHex(palette.highlight);
    this.pointMaterial.color.setHex(palette.vertex);
    this.pointHoverMaterial.color.setHex(palette.hover);
    this.pointSelectMaterial.color.setHex(palette.highlight);
  }

  /** Sets the drawing-buffer size that LineMaterial needs to convert pixel widths. */
  setViewSize(cssWidth: number, cssHeight: number, pixelRatio: number): void {
    this.cssWidth = cssWidth;
    this.cssHeight = cssHeight;
    this.pixelRatio = pixelRatio;
    for (const m of this.lineMaterials()) {
      m.resolution.set(cssWidth * pixelRatio, cssHeight * pixelRatio);
      m.linewidth = (m.userData.cssWidth as number) * pixelRatio;
    }
  }

  /** Applies the section clipping planes to every shared material that draws geometry. */
  setClippingPlanes(planes: Plane[]): void {
    const all = [
      ...this.lineMaterials(),
      this.pointMaterial,
      this.pointHoverMaterial,
      this.pointSelectMaterial,
      this.stencilBack,
      this.stencilFront,
    ];
    for (const m of all) {
      m.clippingPlanes = planes;
      m.needsUpdate = true;
    }
  }

  get viewSize(): { width: number; height: number; pixelRatio: number } {
    return { width: this.cssWidth, height: this.cssHeight, pixelRatio: this.pixelRatio };
  }

  dispose(): void {
    this.tracker.disposeAll();
  }

  private lineMaterials(): LineMaterial[] {
    return [this.edgeMaterial, this.edgeHoverMaterial, this.edgeSelectMaterial];
  }
}

function lineMaterial(color: number, cssWidth: number, offsetFactor: number, offsetUnits: number): LineMaterial {
  const m = new LineMaterial({ color, linewidth: cssWidth, worldUnits: false, transparent: false });
  m.userData.cssWidth = cssWidth;
  // Line overlays are triangles on screen, so a polygon offset moves them in depth.
  m.polygonOffset = true;
  m.polygonOffsetFactor = offsetFactor;
  m.polygonOffsetUnits = offsetUnits;
  return m;
}

function pointsMaterial(color: number, sizePx: number, map: Texture): PointsMaterial {
  return new PointsMaterial({
    color,
    size: sizePx,
    sizeAttenuation: false,
    map,
    alphaTest: 0.5,
    transparent: false,
  });
}

function stencilMaterial(side: typeof FrontSide | typeof BackSide, zPass: number): MeshBasicMaterial {
  // The typings' StencilOp union omits the wrapping operations, so the constant is cast where it is assigned.
  const op = zPass as StencilOp;
  return new MeshBasicMaterial({
    side,
    colorWrite: false,
    depthWrite: false,
    depthTest: false,
    stencilWrite: true,
    stencilFunc: AlwaysStencilFunc,
    stencilZPass: op,
    stencilFail: op,
    stencilZFail: op,
  });
}

/** Round dot for vertex markers, so they read as points rather than squares. */
function discTexture(): CanvasTexture {
  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 1, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  return tex;
}
