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
  AXIS_COLORS,
  ORIGIN_AXIS_HALF_LENGTH,
  ORIGIN_ID,
  ORIGIN_PLANE_SIZE,
  REFERENCE_PLANES,
  type ReferenceId,
} from '../model/reference-geometry';
import type { ResourceTracker } from './resource-tracker';
import type { ViewportPalette } from './viewport-palette';

export type Highlight = 'idle' | 'hover' | 'selected';
export type HighlightMap = Partial<Record<ReferenceId, Highlight>>;

const ORIGIN_MARKER_RADIUS = 2.2;
const ARROW_LENGTH = 6;
const ARROW_RADIUS = 1.6;

interface PlaneVisual {
  id: Exclude<ReferenceId, 'origin'>;
  mesh: Mesh;
  fill: MeshBasicMaterial;
  edges: LineSegments;
  edgeMaterial: LineBasicMaterial;
  baseColor: number;
}

/**
 * Origin visuals: three axes with arrows and labels, the origin marker and the
 * three translucent origin planes. Pure Three.js, with no React and no store.
 */
export class OriginGraphics {
  readonly group = new Group();
  private readonly planes: PlaneVisual[] = [];
  private readonly marker: Mesh;
  private readonly markerMaterial: MeshBasicMaterial;
  private palette: ViewportPalette;
  private readonly tracker: ResourceTracker;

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
          color: def.color,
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
      orientPlane(mesh, def.id);

      const edgeGeom = tracker.track(new EdgesGeometry(geom));
      const edgeMaterial = tracker.track(
        new LineBasicMaterial({ color: def.color, transparent: true, opacity: 0.45, depthWrite: false }),
      );
      const edges = new LineSegments(edgeGeom, edgeMaterial);
      edges.renderOrder = 3;
      mesh.add(edges);

      this.group.add(mesh);
      this.planes.push({ id: def.id, mesh, fill, edges, edgeMaterial, baseColor: def.color });
    }

    scene.add(this.group);
  }

  /** Meshes that can be hit by the pointer, used for hover and click picking. */
  get pickables(): Mesh[] {
    return [this.marker, ...this.planes.map((p) => p.mesh)];
  }

  setPalette(palette: ViewportPalette): void {
    this.palette = palette;
  }

  /** Applies hover and selection highlights. Ids that are not listed are idle. */
  setHighlights(map: HighlightMap): void {
    for (const plane of this.planes) {
      const state = map[plane.id] ?? 'idle';
      const accent = state === 'selected';
      const color = accent ? this.palette.highlight : plane.baseColor;
      plane.fill.color.setHex(color);
      plane.fill.opacity = state === 'selected' ? 0.26 : state === 'hover' ? 0.17 : 0.07;
      plane.edgeMaterial.color.setHex(color);
      plane.edgeMaterial.opacity = state === 'idle' ? 0.45 : 0.95;
    }
    const originState = map[ORIGIN_ID] ?? 'idle';
    this.markerMaterial.color.setHex(
      originState === 'idle' ? this.palette.originMarker : this.palette.highlight,
    );
    this.marker.scale.setScalar(originState === 'idle' ? 1 : 1.35);
  }

  /** Returns the reference id under the ray, nearest first, or null. */
  pick(raycaster: Raycaster): ReferenceId | null {
    const hits: Intersection[] = raycaster.intersectObjects(this.pickables, false);
    const first = hits[0];
    if (!first) return null;
    if (first.object === this.marker) return ORIGIN_ID;
    const id = first.object.userData.referenceId as ReferenceId | undefined;
    return id ?? null;
  }

  private buildAxes(): Group {
    const g = new Group();
    g.name = 'axes';
    const L = ORIGIN_AXIS_HALF_LENGTH;
    const axes: { dir: Vector3; color: number; label: string }[] = [
      { dir: new Vector3(1, 0, 0), color: AXIS_COLORS.x, label: 'X' },
      { dir: new Vector3(0, 1, 0), color: AXIS_COLORS.y, label: 'Y' },
      { dir: new Vector3(0, 0, 1), color: AXIS_COLORS.z, label: 'Z' },
    ];

    for (const axis of axes) {
      const d = axis.dir;
      const positions = new Float32BufferAttribute([-d.x * L, -d.y * L, -d.z * L, d.x * L, d.y * L, d.z * L], 3);
      const lineGeom = this.tracker.track(new BufferGeometry());
      lineGeom.setAttribute('position', positions);
      const lineMat = this.tracker.track(
        new LineBasicMaterial({ color: axis.color, transparent: true, opacity: 0.9 }),
      );
      g.add(new LineSegments(lineGeom, lineMat));

      const coneGeom = this.tracker.track(new ConeGeometry(ARROW_RADIUS, ARROW_LENGTH, 12));
      const coneMat = this.tracker.track(new MeshBasicMaterial({ color: axis.color }));
      const cone = new Mesh(coneGeom, coneMat);
      // ConeGeometry points along +Y, so rotate it onto the axis, then move it to the tip.
      cone.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), d);
      cone.position.copy(d.clone().multiplyScalar(L + ARROW_LENGTH / 2));
      g.add(cone);

      g.add(this.buildLabel(axis.label, axis.color, d.clone().multiplyScalar(L + ARROW_LENGTH + 6)));
    }
    return g;
  }

  private buildLabel(text: string, color: number, position: Vector3): Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.font = '600 44px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = `#${color.toString(16).padStart(6, '0')}`;
      ctx.fillText(text, 32, 34);
    }
    const texture = this.tracker.track(new CanvasTexture(canvas));
    const material = this.tracker.track(
      new SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false }),
    );
    const sprite = new Sprite(material);
    sprite.position.copy(position);
    sprite.scale.setScalar(7);
    sprite.renderOrder = 5;
    return sprite;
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

/** Places a plane so that its drawn square spans the two axes it names. */
function orientPlane(mesh: Mesh, id: Exclude<ReferenceId, 'origin'>): void {
  if (id === 'plane-xz') mesh.rotation.x = Math.PI / 2;
  if (id === 'plane-yz') mesh.rotation.y = Math.PI / 2;
}
