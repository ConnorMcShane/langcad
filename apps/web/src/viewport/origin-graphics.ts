import type { OriginPlanesMode } from '../state/workspace-store';
import {
  BufferGeometry,
  CanvasTexture,
  ConeGeometry,
  DoubleSide,
  EdgesGeometry,
  FrontSide,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PlaneGeometry,
  Raycaster,
  Scene,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector3,
  type Intersection,
} from 'three';
import {
  ORIGIN_AXIS_HALF_LENGTH,
  ORIGIN_ID,
  ORIGIN_PLANE_SIZE,
  REFERENCE_PLANES,
  type ReferenceId,
  type ReferencePlaneDef,
} from '../model/reference-geometry';
import type { ResourceTracker } from './resource-tracker';
import { planeFillColor, type ViewportPalette } from './viewport-palette';
import { axisPointsAtViewer, type AxisName as SketchAxisName, type Vec3 as PlaneVec3 } from './sketch-plane-view';

export type Highlight = 'idle' | 'hover' | 'selected';
/** Highlight state keyed by selection key. Only reference keys are read here. */
export type HighlightMap = Readonly<Record<string, Highlight | undefined>>;

const ORIGIN_MARKER_RADIUS = 0.8;
const ARROW_LENGTH = 2.6;
/** Scale of the origin marker during a sketch: small, so it does not cover the drawing. */
const SKETCH_MARKER_SCALE = 0.5;
const ARROW_RADIUS = 0.65;
const LABEL_OFFSET = 3.5;

type AxisName = 'x' | 'y' | 'z';

interface PlaneVisual {
  id: ReferencePlaneDef['id'];
  mesh: Mesh;
  fill: MeshBasicMaterial;
  edges: LineSegments;
  edgeMaterial: LineBasicMaterial;
  /** The name, lying in the plane at its top-left corner: one label on each side, so it reads correctly from both. */
  names: PlaneName[];
  /** The plane's normal in world space, for hiding the name when the plane is seen edge-on. */
  normal: Vector3;
  /** False while the plane is seen nearly edge-on: its names are hidden. Set by orient() on every frame. */
  facing: boolean;
}

/** A plane name as drawn in the plane: a flat label on the front or on the back of the plane. */
interface PlaneName {
  label: Mesh;
  texture: CanvasTexture;
  canvas: HTMLCanvasElement;
  text: string;
  /** Height of the label in model units. Its width follows the text, so the letters are not stretched. */
  height: number;
}

/** Name height in model units (the plane is 100 mm), and the gap from the plane's top and left edges. */
const PLANE_NAME_HEIGHT = 3.8;
const PLANE_NAME_INSET = 4;
/** A plane seen at a shallower angle than this (cosine of the angle to its normal) hides its name. */
const PLANE_NAME_MIN_COS = 0.22;
/** Fill opacity of a default plane: very light, fainter while a solid exists. */
const PLANE_FILL_OPACITY = 0.05;
const PLANE_FILL_OPACITY_WITH_SOLID = 0.02;

interface AxisVisual {
  name: AxisName;
  line: LineBasicMaterial;
  cone: MeshBasicMaterial;
  label: LabelVisual;
  /** The line, arrow and label of this axis, hidden together while a sketch looks along it. */
  parts: Object3D[];
}

interface LabelVisual {
  text: string;
  canvas: HTMLCanvasElement;
  texture: CanvasTexture;
  material: SpriteMaterial;
}

/**
 * Origin visuals: three axes with arrows and labels, the origin marker and the
 * three translucent origin planes. Pure Three.js, with no React and no store.
 * Colours come from the palette, so the labels are redrawn when the theme changes.
 */
export class OriginGraphics {
  readonly group = new Group();
  private readonly planes: PlaneVisual[] = [];
  private readonly axes: AxisVisual[] = [];
  private readonly marker: Mesh;
  private readonly markerMaterial: MeshBasicMaterial;
  private palette: ViewportPalette;
  private readonly tracker: ResourceTracker;
  private highlights: HighlightMap = {};
  private bodiesPresent = false;
  /** 'auto' fades the plane fills once a body exists; 'show' keeps them; 'hide' removes the planes from view and from picking. */
  private planesMode: OriginPlanesMode = 'auto';
  private sketchHidden = false;
  private sketchNormal: PlaneVec3 | null = null;

  constructor(scene: Scene, tracker: ResourceTracker, palette: ViewportPalette) {
    this.tracker = tracker;
    this.palette = palette;
    this.group.name = 'origin';

    this.group.add(this.buildAxes());
    this.marker = this.buildMarker();
    this.markerMaterial = this.marker.material as MeshBasicMaterial;
    this.group.add(this.marker);

    for (const def of REFERENCE_PLANES) {
      const geom = tracker.track(new PlaneGeometry(ORIGIN_PLANE_SIZE, ORIGIN_PLANE_SIZE));
      const fill = tracker.track(
        new MeshBasicMaterial({
          color: planeFillColor(palette, def.id),
          transparent: true,
          opacity: PLANE_FILL_OPACITY,
          side: DoubleSide,
          depthWrite: false,
        }),
      );
      const mesh = new Mesh(geom, fill);
      mesh.name = def.id;
      mesh.userData.referenceId = def.id;
      mesh.renderOrder = 2;
      orientPlane(mesh, def);

      const edgeGeom = tracker.track(new EdgesGeometry(geom));
      const edgeMaterial = tracker.track(
        new LineBasicMaterial({ color: planeFillColor(palette, def.id), transparent: true, opacity: 0.5, depthWrite: false }),
      );
      const edges = new LineSegments(edgeGeom, edgeMaterial);
      edges.renderOrder = 3;
      mesh.add(edges);

      // The name lies in the plane. One label faces the front; the other is turned half a turn about the plane's
      // vertical axis, so it faces the back and reads correctly from there too. Back-face culling shows only the side
      // that faces the eye, so the name is never mirrored.
      const names = [this.buildPlaneName(def.label, planeFillColor(palette, def.id), 0), this.buildPlaneName(def.label, planeFillColor(palette, def.id), Math.PI)];
      for (const n of names) mesh.add(n.label.parent as Group);

      this.group.add(mesh);
      this.planes.push({ id: def.id, mesh, fill, edges, edgeMaterial, names, normal: new Vector3(...def.frame.normal), facing: true });
    }

    scene.add(this.group);
  }

  /** Meshes that can be hit by the pointer: the origin marker and the three planes. */
  get pickables(): Mesh[] {
    return [this.marker, ...this.planes.map((p) => p.mesh)];
  }

  /** Applies a new palette: axis and label colours, plane fills and the origin marker. */
  setPalette(palette: ViewportPalette): void {
    this.palette = palette;
    for (const axis of this.axes) {
      const color = axisColor(palette, axis.name);
      axis.line.color.setHex(color);
      axis.cone.color.setHex(color);
      redrawLabel(axis.label, color);
    }
    for (const plane of this.planes) {
      for (const n of plane.names) redrawPlaneName(n, planeFillColor(palette, plane.id));
    }
    this.applyHighlights();
  }

  /**
   * Tells the origin whether any body exists. When one does, the plane fills are
   * hidden unless the plane is hovered or selected, so they never tint a solid.
   * The outlines stay, so the planes remain visible as faint reference edges.
   */
  setBodiesPresent(present: boolean): void {
    if (present === this.bodiesPresent) return;
    this.bodiesPresent = present;
    this.applyHighlights();
  }

  /**
   * The normal of the sketch plane that is open, or null. While a sketch is open, the axis that points at the viewer is not
   * drawn (its arrow would sit over the drawing), and the origin marker is small.
   */
  setSketchNormal(normal: PlaneVec3 | null): void {
    this.sketchNormal = normal;
    for (const axis of this.axes) {
      const hidden = normal !== null && axisPointsAtViewer(axis.name as SketchAxisName, normal);
      for (const part of axis.parts) part.visible = !hidden;
    }
    this.applyHighlights();
  }

  /** True while a sketch on a face is open (P3-07b): the planes are out of view and out of picking, whatever the user chose. */
  setSketchHidden(hidden: boolean): void {
    if (hidden === this.sketchHidden) return;
    this.sketchHidden = hidden;
    this.applyHighlights();
  }

  private planesHidden(): boolean {
    return this.planesMode === 'hide' || this.sketchHidden;
  }

  /** The user's choice from the feature tree: fade (auto), show or hide the origin planes. */
  setPlanesMode(mode: OriginPlanesMode): void {
    if (mode === this.planesMode) return;
    this.planesMode = mode;
    this.applyHighlights();
  }

  /** Applies hover and selection highlights. Ids that are not listed are idle. */
  setHighlights(map: HighlightMap): void {
    this.highlights = map;
    this.applyHighlights();
  }

  /** Returns the reference id under the ray and the distance to it, or null. */
  pick(raycaster: Raycaster): { id: ReferenceId; distance: number } | null {
    if (this.planesHidden()) return null;
    const hits: Intersection[] = raycaster.intersectObjects(this.pickables, false);
    const first = hits[0];
    if (!first) return null;
    if (first.object === this.marker) return { id: ORIGIN_ID, distance: first.distance };
    const id = first.object.userData.referenceId as ReferenceId | undefined;
    return id ? { id, distance: first.distance } : null;
  }

  private applyHighlights(): void {
    const map = this.highlights;
    const palette = this.palette;
    for (const plane of this.planes) {
      const state = map[plane.id] ?? 'idle';
      const base = planeFillColor(palette, plane.id);
      const color = state === 'selected' ? palette.highlight : state === 'hover' ? palette.hover : base;
      plane.fill.color.setHex(color);
      // Idle fills are very light, and fainter while a solid exists, so they never hide it. Hover and selection are
      // stronger, so the plane under the pointer is clear.
      const idle = this.planesMode === 'auto' && this.bodiesPresent ? PLANE_FILL_OPACITY_WITH_SOLID : PLANE_FILL_OPACITY;
      plane.fill.opacity = state === 'selected' ? 0.26 : state === 'hover' ? 0.14 : idle;
      // A sketch is looked at square on, so the planes that stand upright to it are only stripes of colour behind the drawing.
      const upright = this.sketchNormal !== null && Math.abs(plane.normal.dot(new Vector3(...this.sketchNormal))) < 0.05;
      plane.fill.visible = !this.planesHidden() && !upright;
      plane.edges.visible = !this.planesHidden() && !upright;
      plane.edgeMaterial.color.setHex(state === 'idle' ? base : color);
      plane.edgeMaterial.opacity = state === 'idle' ? (idle === PLANE_FILL_OPACITY ? 0.5 : 0.28) : 0.95;
      for (const n of plane.names) n.label.visible = plane.facing && !this.planesHidden();
    }
    const originState = map[ORIGIN_ID] ?? 'idle';
    this.markerMaterial.color.setHex(
      originState === 'idle' ? palette.originMarker : originState === 'hover' ? palette.hover : palette.highlight,
    );
    this.marker.scale.setScalar((this.sketchNormal ? SKETCH_MARKER_SCALE : 1) * (originState === 'idle' ? 1 : 1.35));
  }

  private buildAxes(): Group {
    const g = new Group();
    g.name = 'axes';
    const L = ORIGIN_AXIS_HALF_LENGTH;
    const axes: { name: AxisName; dir: Vector3; label: string }[] = [
      { name: 'x', dir: new Vector3(1, 0, 0), label: 'X' },
      { name: 'y', dir: new Vector3(0, 1, 0), label: 'Y' },
      { name: 'z', dir: new Vector3(0, 0, 1), label: 'Z' },
    ];

    for (const axis of axes) {
      const d = axis.dir;
      const color = axisColor(this.palette, axis.name);
      const positions = new Float32BufferAttribute([-d.x * L, -d.y * L, -d.z * L, d.x * L, d.y * L, d.z * L], 3);
      const lineGeom = this.tracker.track(new BufferGeometry());
      lineGeom.setAttribute('position', positions);
      const lineMat = this.tracker.track(new LineBasicMaterial({ color, transparent: true, opacity: 0.9 }));
      const line = new LineSegments(lineGeom, lineMat);
      g.add(line);

      const coneGeom = this.tracker.track(new ConeGeometry(ARROW_RADIUS, ARROW_LENGTH, 12));
      const coneMat = this.tracker.track(new MeshBasicMaterial({ color }));
      const cone = new Mesh(coneGeom, coneMat);
      // ConeGeometry points along +Y, so rotate it onto the axis, then move it to the tip.
      cone.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), d);
      cone.position.copy(d.clone().multiplyScalar(L + ARROW_LENGTH / 2));
      g.add(cone);

      const label = this.buildLabel(axis.label, color, d.clone().multiplyScalar(L + ARROW_LENGTH + LABEL_OFFSET));
      g.add(label.sprite);
      this.axes.push({ name: axis.name, line: lineMat, cone: coneMat, label: label.visual, parts: [line, cone, label.sprite] });
    }
    return g;
  }

  private buildLabel(text: string, color: number, position: Vector3, width = 64): { sprite: Sprite; visual: LabelVisual } {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = 64;
    const texture = this.tracker.track(new CanvasTexture(canvas));
    const material = this.tracker.track(
      new SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false }),
    );
    const sprite = new Sprite(material);
    sprite.position.copy(position);
    sprite.scale.setScalar(4.5);
    sprite.renderOrder = 5;
    const visual: LabelVisual = { text, canvas, texture, material };
    redrawLabel(visual, color);
    return { sprite, visual };
  }

  /**
   * Hides the name of a plane that is seen nearly edge-on, where its letters would be squashed. Called on every rendered
   * frame, with the camera the frame uses.
   */
  orient(camera: { position: Vector3 }): void {
    if (this.planesHidden()) return;
    const eye = camera.position.clone().normalize();
    for (const plane of this.planes) {
      plane.facing = Math.abs(eye.dot(plane.normal)) >= PLANE_NAME_MIN_COS;
      for (const n of plane.names) n.label.visible = plane.facing;
    }
  }

  /** One name label in the plane's top-left corner. `turn` is 0 for the front, Math.PI for the back. */
  private buildPlaneName(text: string, color: number, turn: number): PlaneName {
    const canvas = document.createElement('canvas');
    const texture = this.tracker.track(new CanvasTexture(canvas));
    const height = PLANE_NAME_HEIGHT;
    const width = measurePlaneName(canvas, text);
    const geom = this.tracker.track(new PlaneGeometry(height * width.aspect, height));
    const material = this.tracker.track(new MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, side: FrontSide }));
    const label = new Mesh(geom, material);
    label.renderOrder = 6;
    // Lift the label a little off the plane so the two do not flicker; the label's centre sits inside the corner.
    label.position.set(
      -ORIGIN_PLANE_SIZE / 2 + PLANE_NAME_INSET + (height * width.aspect) / 2,
      ORIGIN_PLANE_SIZE / 2 - PLANE_NAME_INSET - height / 2,
      0.05,
    );
    const holder = new Group();
    holder.rotation.y = turn;
    holder.add(label);
    const name: PlaneName = { label, texture, canvas, text, height };
    redrawPlaneName(name, color);
    return name;
  }

  private buildMarker(): Mesh {
    const geom = this.tracker.track(new SphereGeometry(ORIGIN_MARKER_RADIUS, 16, 12));
    const mat = this.tracker.track(new MeshBasicMaterial({ color: this.palette.originMarker }));
    const mesh = new Mesh(geom, mat);
    mesh.name = 'origin-marker';
    mesh.userData.referenceId = ORIGIN_ID;
    mesh.renderOrder = 4;
    return mesh;
  }
}

function axisColor(palette: ViewportPalette, axis: AxisName): number {
  return axis === 'x' ? palette.axisX : axis === 'y' ? palette.axisY : palette.axisZ;
}

/** Canvas size and aspect of a plane name: the canvas is as wide as its text, so the letters keep their shape. */
function measurePlaneName(canvas: HTMLCanvasElement, text: string): { aspect: number } {
  const ctx = canvas.getContext('2d');
  let textWidth = text.length * 24;
  if (ctx) {
    ctx.font = PLANE_NAME_FONT;
    textWidth = ctx.measureText(text).width;
  }
  const w = Math.ceil(textWidth + 16);
  canvas.width = w;
  canvas.height = 64;
  return { aspect: w / 64 };
}

const PLANE_NAME_FONT = '600 40px ui-sans-serif, system-ui, sans-serif';

/** Draws a plane name on its canvas in the plane's colour and marks the texture for upload. */
function redrawPlaneName(name: PlaneName, color: number): void {
  const ctx = name.canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, name.canvas.width, name.canvas.height);
    ctx.font = PLANE_NAME_FONT;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = `#${color.toString(16).padStart(6, '0')}`;
    ctx.fillText(name.text, 8, 34);
  }
  name.texture.needsUpdate = true;
}

/** Redraws a label's canvas in the given colour and marks the texture for upload. */
function redrawLabel(label: LabelVisual, color: number): void {
  const ctx = label.canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, label.canvas.width, label.canvas.height);
    ctx.font = '600 44px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = `#${color.toString(16).padStart(6, '0')}`;
    ctx.fillText(label.text, label.canvas.width / 2, 34);
  }
  label.texture.needsUpdate = true;
}

/**
 * Orients an origin plane so that its local x is the frame's x, its local y is
 * the frame's y and its local z is the frame's normal. The drawn square then
 * spans the two in-plane axes, and its normal points where the frame says.
 */
function orientPlane(mesh: Mesh, def: ReferencePlaneDef): void {
  const x = new Vector3(...def.frame.x);
  const y = new Vector3(...def.frame.y);
  const n = new Vector3(...def.frame.normal);
  mesh.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(x, y, n));
}
