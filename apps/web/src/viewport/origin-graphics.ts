import type { OriginPlanesMode } from '../state/workspace-store';
import {
  BufferGeometry,
  CanvasTexture,
  ConeGeometry,
  DoubleSide,
  EdgesGeometry,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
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

export type Highlight = 'idle' | 'hover' | 'selected';
/** Highlight state keyed by selection key. Only reference keys are read here. */
export type HighlightMap = Readonly<Record<string, Highlight | undefined>>;

const ORIGIN_MARKER_RADIUS = 2.2;
const ARROW_LENGTH = 6;
const ARROW_RADIUS = 1.6;
const LABEL_OFFSET = 6;

type AxisName = 'x' | 'y' | 'z';

interface PlaneVisual {
  id: ReferencePlaneDef['id'];
  mesh: Mesh;
  fill: MeshBasicMaterial;
  edges: LineSegments;
  edgeMaterial: LineBasicMaterial;
  /** The plane's name, drawn at its top-left corner. It stays visible when the fill fades. */
  name: Sprite;
  nameVisual: LabelVisual;
}

/** Side of a default plane, in model units. The name sits this far in from the top-left corner. */
const PLANE_NAME_INSET = 7;
const PLANE_NAME_SCALE = 9;
/** Canvas width of a plane name, in pixels. */
const PLANE_NAME_WIDTH = 192;

interface AxisVisual {
  name: AxisName;
  line: LineBasicMaterial;
  cone: MeshBasicMaterial;
  label: LabelVisual;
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
          opacity: 0.07,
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
        new LineBasicMaterial({ color: planeFillColor(palette, def.id), transparent: true, opacity: 0.45, depthWrite: false }),
      );
      const edges = new LineSegments(edgeGeom, edgeMaterial);
      edges.renderOrder = 3;
      mesh.add(edges);

      // The name is part of the plane: it is a child of the plane, so it sits in the plane's own corner.
      // The canvas is wider than a label so that words such as "Front" are not clipped. Its scale keeps the height fixed.
      const nameLabel = this.buildLabel(def.label, planeFillColor(palette, def.id), new Vector3(-ORIGIN_PLANE_SIZE / 2 + PLANE_NAME_INSET, ORIGIN_PLANE_SIZE / 2 - PLANE_NAME_INSET, 0), PLANE_NAME_WIDTH);
      nameLabel.sprite.scale.set(PLANE_NAME_SCALE * (PLANE_NAME_WIDTH / 64), PLANE_NAME_SCALE, 1);
      nameLabel.sprite.center.set(0, 1);
      mesh.add(nameLabel.sprite);

      this.group.add(mesh);
      this.planes.push({ id: def.id, mesh, fill, edges, edgeMaterial, name: nameLabel.sprite, nameVisual: nameLabel.visual });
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
    for (const plane of this.planes) redrawLabel(plane.nameVisual, planeFillColor(palette, plane.id));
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
    if (this.planesMode === 'hide') return null;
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
      plane.fill.opacity = state === 'selected' ? 0.26 : state === 'hover' ? 0.17 : 0.07;
      const fading = this.planesMode === 'auto' && this.bodiesPresent && state === 'idle';
      plane.fill.visible = this.planesMode !== 'hide' && !fading;
      plane.edges.visible = this.planesMode !== 'hide';
      plane.edgeMaterial.color.setHex(state === 'idle' ? base : color);
      plane.edgeMaterial.opacity = state === 'idle' ? 0.45 : 0.95;
      plane.name.visible = this.planesMode !== 'hide';
    }
    const originState = map[ORIGIN_ID] ?? 'idle';
    this.markerMaterial.color.setHex(
      originState === 'idle' ? palette.originMarker : originState === 'hover' ? palette.hover : palette.highlight,
    );
    this.marker.scale.setScalar(originState === 'idle' ? 1 : 1.35);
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
      g.add(new LineSegments(lineGeom, lineMat));

      const coneGeom = this.tracker.track(new ConeGeometry(ARROW_RADIUS, ARROW_LENGTH, 12));
      const coneMat = this.tracker.track(new MeshBasicMaterial({ color }));
      const cone = new Mesh(coneGeom, coneMat);
      // ConeGeometry points along +Y, so rotate it onto the axis, then move it to the tip.
      cone.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), d);
      cone.position.copy(d.clone().multiplyScalar(L + ARROW_LENGTH / 2));
      g.add(cone);

      const label = this.buildLabel(axis.label, color, d.clone().multiplyScalar(L + ARROW_LENGTH + LABEL_OFFSET));
      g.add(label.sprite);
      this.axes.push({ name: axis.name, line: lineMat, cone: coneMat, label: label.visual });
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
    sprite.scale.setScalar(7);
    sprite.renderOrder = 5;
    const visual: LabelVisual = { text, canvas, texture, material };
    redrawLabel(visual, color);
    return { sprite, visual };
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
