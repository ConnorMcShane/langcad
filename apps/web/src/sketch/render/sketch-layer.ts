/**
 * WebGL drawing of one sketch. It is a viewport overlay: the geometry lives in
 * plane coordinates and the group is placed on the sketch frame, so the camera
 * never triggers a rebuild. Lines have screen-space width (LineMaterial), points
 * are pixel-sized, and closed regions are shaded. Everything is drawn above the
 * bodies with depth cleared.
 *
 * Rebuilds happen only when the sketch, its states, the selection or the
 * palette change. Pointer previews rebuild the small preview group alone.
 */
import {
  BufferGeometry,
  DoubleSide,
  Vector3,
  Float32BufferAttribute,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Path,
  Points,
  PointsMaterial,
  Shape,
  ShapeGeometry,
  Vector2,
  type Object3D,
} from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { OverlayView, ViewportOverlay } from '../../viewport/overlay-stack';
import { sampleCurve, type Curve } from '../geometry/curves';
import { ellipseOutline } from '../geometry/ellipse';
import { sampleSpline } from '../geometry/spline';
import type { DimensionGraphic } from '../geometry/dimensions';
import type { ResolvedSketch } from '../geometry/resolve';
import { findRegions, type SketchRegion } from '../geometry/regions';
import type { Vec2 } from '../geometry/vec2';
import type { SketchPlaneFrame } from '../plane/frame';
import type { SketchStates } from '../host/sketch-host';
import type { Id } from '../model/types';
import type { SketchPreview } from '../tools/types';
import type { SketchPalette } from './palette';

export interface LayerInput {
  readonly frame: SketchPlaneFrame;
  readonly sketch: ResolvedSketch;
  readonly states: SketchStates;
  readonly selection: ReadonlySet<Id>;
  readonly hover: Id | null;
  readonly dimensions: readonly DimensionGraphic[];
}

/** Collects segments into one buffer per colour batch. */
class SegmentBatch {
  readonly positions: number[] = [];
  readonly colors: number[] = [];

  add(a: Vec2, b: Vec2, colour: number): void {
    const c = colourOf(colour);
    this.positions.push(a.x, a.y, 0, b.x, b.y, 0);
    this.colors.push(c[0], c[1], c[2], c[0], c[1], c[2]);
  }

  get empty(): boolean {
    return this.positions.length === 0;
  }
}

function colourOf(hex: number): [number, number, number] {
  return [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
}

const polylineOf = (curve: Curve): Vec2[] => sampleCurve(curve, 0.02);

export class SketchLayer implements ViewportOverlay {
  readonly object = new Group();
  private readonly content = new Group();
  private readonly previewGroup = new Group();
  private readonly materials: {
    solid: LineMaterial;
    emph: LineMaterial;
    dashed: LineMaterial;
    dim: LineMaterial;
    preview: LineMaterial;
    removal: LineMaterial;
    guide: LineMaterial;
  };
  private readonly points: PointsMaterial;
  /** Picked positions a tool marks: larger than the sketch's own points, in the accent colour. */
  private readonly marks: PointsMaterial;
  private readonly fill: MeshBasicMaterial;
  private input: LayerInput | null = null;
  private regions: SketchRegion[] = [];
  private lastSize = { w: 0, h: 0 };
  private palette: SketchPalette;

  constructor(palette: SketchPalette) {
    this.palette = palette;
    this.object.add(this.content, this.previewGroup);
    const mk = (over: Partial<ConstructorParameters<typeof LineMaterial>[0]>) =>
      new LineMaterial({ vertexColors: true, linewidth: 2, transparent: true, depthTest: false, depthWrite: false, ...over });
    this.materials = {
      solid: mk({ linewidth: 2 }),
      emph: mk({ linewidth: 3.2 }),
      dashed: mk({ linewidth: 1, dashed: true, dashSize: 6, gapSize: 4 }),
      dim: mk({ linewidth: 1 }),
      preview: mk({ linewidth: 2.2 }),
      removal: mk({ linewidth: 4.2 }),
      guide: mk({ linewidth: 1, dashed: true, dashSize: 5, gapSize: 4 }),
    };
    this.points = new PointsMaterial({ vertexColors: true, size: 6, sizeAttenuation: false, transparent: true, depthTest: false, depthWrite: false });
    this.marks = new PointsMaterial({ color: palette.selected, size: 14, sizeAttenuation: false, transparent: true, depthTest: false, depthWrite: false });
    this.fill = new MeshBasicMaterial({ color: palette.region, transparent: true, opacity: palette.regionAlpha, side: DoubleSide, depthWrite: false, depthTest: false });
  }

  setPalette(palette: SketchPalette): void {
    this.palette = palette;
    this.marks.color.setHex(palette.selected);
    this.fill.color.setHex(palette.region);
    this.fill.opacity = palette.regionAlpha;
    if (this.input) this.rebuild(this.input);
  }

  setFrame(frame: SketchPlaneFrame): void {
    const m = new Matrix4().makeBasis(
      new Vector3(frame.x[0], frame.x[1], frame.x[2]),
      new Vector3(frame.y[0], frame.y[1], frame.y[2]),
      new Vector3(frame.normal[0], frame.normal[1], frame.normal[2]),
    );
    m.setPosition(frame.origin[0], frame.origin[1], frame.origin[2]);
    this.object.matrixAutoUpdate = false;
    this.object.matrix.copy(m);
  }

  /** Rebuilds all sketch geometry from the given inputs. */
  rebuild(input: LayerInput): void {
    this.input = input;
    this.setFrame(input.frame);
    this.clearGroup(this.content);
    this.regions = findRegions(input.sketch);
    const solid = new SegmentBatch();
    const emph = new SegmentBatch();
    const dashed = new SegmentBatch();
    const dims = new SegmentBatch();
    for (const rc of input.sketch.curves) {
      const colour = this.entityColour(rc.entityId, rc.construction, input);
      const emphasised = input.selection.has(rc.entityId) || input.hover === rc.entityId || input.states.mobility[rc.entityId] === 'conflict';
      const batch = rc.construction ? dashed : emphasised ? emph : solid;
      const pts = polylineOf(rc.curve);
      for (let i = 0; i + 1 < pts.length; i++) batch.add(pts[i]!, pts[i + 1]!, colour);
    }
    // P8-07: ellipses are drawn as closed outlines, in the same batches as the curves.
    for (const el of input.sketch.ellipses) {
      const colour = this.entityColour(el.entityId, el.construction, input);
      const emphasised = input.selection.has(el.entityId) || input.hover === el.entityId || input.states.mobility[el.entityId] === 'conflict';
      const batch = el.construction ? dashed : emphasised ? emph : solid;
      const pts = ellipseOutline({ centre: el.centre, majorRadius: el.majorRadius, minorRadius: el.minorRadius, rotation: el.rotation });
      for (let i = 0; i < pts.length; i++) batch.add(pts[i]!, pts[(i + 1) % pts.length]!, colour);
    }
    for (const spline of input.sketch.splines) {
      const colour = this.entityColour(spline.entityId, spline.construction, input);
      const emphasised = input.selection.has(spline.entityId) || input.hover === spline.entityId || input.states.mobility[spline.entityId] === 'conflict';
      const batch = spline.construction ? dashed : emphasised ? emph : solid;
      const pts = sampleSpline(spline.points);
      for (let i = 0; i + 1 < pts.length; i++) batch.add(pts[i]!, pts[i + 1]!, colour);
    }
    for (const text of input.sketch.texts) {
      const colour = this.entityColour(text.entityId, text.construction, input);
      const emphasised = input.selection.has(text.entityId) || input.hover === text.entityId;
      const batch = emphasised ? emph : solid;
      for (const contour of text.contours) for (let i = 0; i + 1 < contour.length; i++) batch.add(contour[i]!, contour[i + 1]!, colour);
    }
    for (const d of input.dimensions) {
      for (const line of d.lines) {
        for (let i = 0; i + 1 < line.length; i++) dims.add(line[i]!, line[i + 1]!, this.palette.dimension);
      }
    }
    this.addBatch(this.content, solid, this.materials.solid, false);
    this.addBatch(this.content, emph, this.materials.emph, false);
    this.addBatch(this.content, dashed, this.materials.dashed, true);
    this.addBatch(this.content, dims, this.materials.dim, false);
    this.addPoints(input);
    this.addRegions();
  }

  /** The tool's preview: the geometry being drawn, its points and the inference lines. */
  setPreview(preview: SketchPreview): void {
    this.clearGroup(this.previewGroup);
    const solid = new SegmentBatch();
    const guide = new SegmentBatch();
    for (const c of preview.curves) {
      const pts = polylineOf(c);
      for (let i = 0; i + 1 < pts.length; i++) solid.add(pts[i]!, pts[i + 1]!, this.palette.preview);
    }
    for (const g of preview.guides) guide.add(g.from, g.to, this.palette.guide);
    // Geometry a tool is about to use (picked, or under the pointer) is drawn emphasised.
    const emph = new SegmentBatch();
    const curves = this.input?.sketch.curveById;
    for (const id of preview.highlights ?? []) {
      const rc = curves?.get(id);
      if (!rc) continue;
      const pts = polylineOf(rc.curve);
      for (let i = 0; i + 1 < pts.length; i++) emph.add(pts[i]!, pts[i + 1]!, this.palette.preview);
    }
    // Pieces that will go: their own colour and weight, so a whole line is never mistaken for the removal.
    const removal = new SegmentBatch();
    for (const c of preview.removals ?? []) {
      const pts = polylineOf(c);
      for (let i = 0; i + 1 < pts.length; i++) removal.add(pts[i]!, pts[i + 1]!, this.palette.removal);
    }
    this.addBatch(this.previewGroup, solid, this.materials.preview, false);
    this.addBatch(this.previewGroup, emph, this.materials.emph, false);
    this.addBatch(this.previewGroup, removal, this.materials.removal, false);
    this.addBatch(this.previewGroup, guide, this.materials.guide, true);
    if (preview.marks?.length) {
      const pos: number[] = [];
      for (const p of preview.marks) pos.push(p.x, p.y, 0);
      const g = new BufferGeometry();
      g.setAttribute('position', new Float32BufferAttribute(pos, 3));
      this.previewGroup.add(new Points(g, this.marks));
    }
    if (preview.points.length) {
      const pos: number[] = [];
      const col: number[] = [];
      const c = colourOf(this.palette.preview);
      for (const p of preview.points) {
        pos.push(p.x, p.y, 0);
        col.push(c[0], c[1], c[2]);
      }
      const g = new BufferGeometry();
      g.setAttribute('position', new Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new Float32BufferAttribute(col, 3));
      const p = new Points(g, this.points);
      this.previewGroup.add(p);
    }
  }

  /** Keeps the screen-space line widths and dash lengths right for the current view. */
  update(view: OverlayView): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(view.width * dpr);
    const h = Math.round(view.height * dpr);
    if (w !== this.lastSize.w || h !== this.lastSize.h) {
      this.lastSize = { w, h };
      for (const m of Object.values(this.materials)) m.resolution.set(w, h);
    }
    // Dashes are six and four pixels long, however far the sketch is zoomed.
    const pxInMm = view.worldPerPixel;
    this.materials.dashed.dashSize = 6 * pxInMm;
    this.materials.dashed.gapSize = 4 * pxInMm;
    this.materials.guide.dashSize = 5 * pxInMm;
    this.materials.guide.gapSize = 4 * pxInMm;
  }

  /** Frees everything the layer created. The layer can be rebuilt after this, but is normally discarded. */
  dispose(): void {
    this.clearGroup(this.content);
    this.clearGroup(this.previewGroup);
    for (const m of Object.values(this.materials)) m.dispose();
    this.points.dispose();
    this.fill.dispose();
    this.object.removeFromParent();
    this.input = null;
  }

  /** Shaded regions, for the test hook and the dev page. */
  regionKeys(): string[] {
    return this.regions.map((r) => r.key);
  }

  private entityColour(id: Id, construction: boolean, input: LayerInput): number {
    const p = this.palette;
    if (input.selection.has(id)) return p.selected;
    if (input.hover === id) return p.hover;
    const mobility = input.states.mobility[id];
    if (mobility === 'conflict') return p.conflict;
    if (construction) return p.construction;
    if (mobility === 'fixed') return p.fully;
    if (mobility === 'free' || mobility === 'partial') return p.under;
    return p.ink;
  }

  private addPoints(input: LayerInput): void {
    const pos: number[] = [];
    const col: number[] = [];
    for (const [id, p] of input.sketch.points) {
      const meta = input.sketch.pointEntities.get(id);
      const colour = this.entityColour(id, meta?.construction === true, input);
      const c = colourOf(colour);
      pos.push(p.x, p.y, 0);
      col.push(c[0], c[1], c[2]);
    }
    if (pos.length === 0) return;
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new Float32BufferAttribute(col, 3));
    this.content.add(new Points(g, this.points));
  }

  private addRegions(): void {
    for (const r of this.regions) {
      const shape = new Shape(r.outer.map((p) => new Vector2(p.x, p.y)));
      for (const hole of r.holes) shape.holes.push(new Path(hole.map((p) => new Vector2(p.x, p.y))));
      const g = new ShapeGeometry(shape);
      const mesh = new Mesh(g, this.fill);
      mesh.renderOrder = -1;
      this.content.add(mesh);
    }
  }

  private addBatch(parent: Group, batch: SegmentBatch, material: LineMaterial, dashed: boolean): void {
    if (batch.empty) return;
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(batch.positions);
    geometry.setColors(batch.colors);
    const seg = new LineSegments2(geometry, material);
    if (dashed) seg.computeLineDistances();
    seg.renderOrder = 1;
    parent.add(seg);
  }

  /** Removes a group's children and frees their geometry. Materials are shared and stay alive. */
  private clearGroup(group: Group): void {
    const children: Object3D[] = [...group.children];
    group.clear();
    for (const c of children) {
      c.traverse((o) => {
        const g = (o as { geometry?: { dispose(): void } }).geometry;
        g?.dispose();
      });
    }
  }
}
