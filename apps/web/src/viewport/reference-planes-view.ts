// Draws the offset planes in the 3D view (P5-01): a translucent square with an edge and its name on both faces, in the
// plane's own frame, for each plane that is built and not hidden. The name takes the theme's plane tint, as the origin
// plane names do. The pointer over a plane highlights it, and an origin plane behind it is not picked (see
// SceneViewport.setOffsetPlanePick). A preview's planes are drawn while the dialog previews them. Rebuilt when the planes,
// their visibility or the theme change; the hover only repaints. Nothing here runs per frame.

import { CanvasTexture, DoubleSide, FrontSide, EdgesGeometry, Group, LineBasicMaterial, LineSegments, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, Vector3 } from 'three';
import type { StoreApi } from 'zustand/vanilla';
import type { SceneViewport } from './scene-viewport';
import { VIEWPORT_PALETTES } from './viewport-palette';
import type { ModellingState } from '../modelling/modelling-controller';
import { hiddenPlanes, type PlaneVisibility } from '../modelling/plane-visibility';
import type { WorkspaceState } from '../state/workspace-store';
import { ORIGIN_PLANE_SIZE } from '../model/reference-geometry';

const FILL_OPACITY = 0.05;
const HOVER_OPACITY = 0.18;
const EDGE_OPACITY = 0.5;
const NAME_HEIGHT = 3.8;
const NAME_INSET = 4;
const NAME_GAP = 1.5;
const HALF = ORIGIN_PLANE_SIZE / 2;

interface DrawnPlane {
  readonly id: string;
  readonly origin: Vector3;
  readonly x: Vector3;
  readonly y: Vector3;
  readonly normal: Vector3;
  readonly fill: MeshBasicMaterial;
  readonly edge: LineBasicMaterial;
}

/**
 * Where an offset plane's name sits on its square, so names of planes that stack in the top view do not draw over each
 * other or over the origin names (top-left). Slots go round three corners; each further round stacks one name-height in.
 */
const NAME_CORNERS = [
  { left: false, top: false },
  { left: true, top: false },
  { left: false, top: true },
] as const;

function slotCorner(slot: number): { left: boolean; top: boolean; row: number } {
  const corner = NAME_CORNERS[slot % NAME_CORNERS.length]!;
  return { ...corner, row: Math.floor(slot / NAME_CORNERS.length) };
}

/** A name as a flat label: text on a canvas, sized to its text so the letters are not stretched. */
function nameLabel(text: string, colour: number, slot: number): Mesh {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const font = '700 44px system-ui, sans-serif';
  ctx.font = font;
  const pad = 12;
  canvas.width = Math.ceil(ctx.measureText(text).width) + pad * 2;
  canvas.height = 56;
  ctx.font = font;
  ctx.fillStyle = `#${colour.toString(16).padStart(6, '0')}`;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, pad, canvas.height / 2 + 2);
  const texture = new CanvasTexture(canvas);
  const aspect = canvas.width / canvas.height;
  const geom = new PlaneGeometry(NAME_HEIGHT * aspect, NAME_HEIGHT);
  // FrontSide: each name is drawn only from its own face, so the mirrored back copy does not show over the front one.
  const mesh = new Mesh(geom, new MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, side: FrontSide }));
  mesh.renderOrder = 6;
  const c = slotCorner(slot);
  const stack = c.row * (NAME_HEIGHT + NAME_GAP);
  const x = c.left ? -HALF + NAME_INSET + (NAME_HEIGHT * aspect) / 2 : HALF - NAME_INSET - (NAME_HEIGHT * aspect) / 2;
  const y = c.top ? HALF - NAME_INSET - NAME_HEIGHT / 2 - stack : -HALF + NAME_INSET + NAME_HEIGHT / 2 + stack;
  mesh.position.set(x, y, 0.02);
  return mesh;
}

function disposeGroup(group: Group): void {
  group.traverse((o) => {
    if (o instanceof Mesh || o instanceof LineSegments) {
      o.geometry.dispose();
      const m = o.material as { map?: { dispose(): void } | null; dispose(): void };
      m.map?.dispose();
      m.dispose();
    }
  });
  group.clear();
}

/** Where a ray meets a plane's square: the distance along the ray, or null when it misses the square or points away. */
export function rayHitsPlaneSquare(origin: readonly number[], dir: readonly number[], p: { origin: Vector3; x: Vector3; y: Vector3; normal: Vector3 }): number | null {
  const denom = dir[0]! * p.normal.x + dir[1]! * p.normal.y + dir[2]! * p.normal.z;
  if (Math.abs(denom) < 1e-9) return null;
  const dx = p.origin.x - origin[0]!;
  const dy = p.origin.y - origin[1]!;
  const dz = p.origin.z - origin[2]!;
  const t = (dx * p.normal.x + dy * p.normal.y + dz * p.normal.z) / denom;
  if (t <= 0) return null;
  const hx = origin[0]! + dir[0]! * t - p.origin.x;
  const hy = origin[1]! + dir[1]! * t - p.origin.y;
  const hz = origin[2]! + dir[2]! * t - p.origin.z;
  const u = hx * p.x.x + hy * p.x.y + hz * p.x.z;
  const v = hx * p.y.x + hy * p.y.y + hz * p.y.z;
  return Math.abs(u) <= HALF && Math.abs(v) <= HALF ? t : null;
}

/**
 * Attaches the offset-plane drawing to a viewport. Returns the function that detaches it.
 * The canvas receives the pointer for the hover; the workspace store supplies the theme for the name colour.
 */
export function attachPlaneView(
  viewport: SceneViewport,
  canvas: HTMLCanvasElement,
  modelling: StoreApi<ModellingState>,
  visibility: StoreApi<PlaneVisibility>,
  workspace: StoreApi<WorkspaceState>,
): () => void {
  const group = new Group();
  group.name = 'offset-planes';
  let drawn: DrawnPlane[] = [];
  let hover: string | null = null;
  let lastPlanes: unknown = null;
  let lastDoc: unknown = null;
  let lastSaid: unknown = null;
  let lastTheme: unknown = null;

  /** The nearest drawn plane along a ray, or null. */
  const nearest = (o: readonly number[], d: readonly number[]): { id: string; t: number } | null => {
    let best: { id: string; t: number } | null = null;
    for (const p of drawn) {
      const t = rayHitsPlaneSquare(o, d, p);
      if (t !== null && (best === null || t < best.t)) best = { id: p.id, t };
    }
    return best;
  };

  const paintHover = () => {
    for (const p of drawn) {
      const on = p.id === hover;
      p.fill.opacity = on ? HOVER_OPACITY : FILL_OPACITY;
      p.edge.opacity = on ? 1 : EDGE_OPACITY;
    }
    viewport.invalidateFrame();
  };

  const build = () => {
    disposeGroup(group);
    drawn = [];
    const s = modelling.getState();
    const planes = s.preview ? s.preview.planes : s.planes;
    const doc = s.preview ? s.preview.document : s.document;
    const hidden = hiddenPlanes(doc, visibility.getState().said);
    const tint = VIEWPORT_PALETTES[workspace.getState().theme].planeTop;
    let slot = 0;
    for (const feature of doc.features) {
      if (feature.kind !== 'referencePlane') continue;
      const frame = planes.get(feature.id);
      if (!frame || hidden.has(feature.id)) continue;
      const mySlot = slot++;
      const n = frame.normal;
      const x = frame.xDir;
      // y completes the right-handed frame: normal x x.
      const y: [number, number, number] = [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]];
      const geom = new PlaneGeometry(ORIGIN_PLANE_SIZE, ORIGIN_PLANE_SIZE);
      const fillMat = new MeshBasicMaterial({ color: tint, transparent: true, opacity: FILL_OPACITY, side: DoubleSide, depthWrite: false });
      const edgeMat = new LineBasicMaterial({ color: tint, transparent: true, opacity: EDGE_OPACITY, depthWrite: false });
      const pg = new Group();
      pg.name = `plane ${feature.id}`;
      pg.matrixAutoUpdate = false;
      pg.matrix.copy(new Matrix4().makeBasis(new Vector3(...x), new Vector3(...y), new Vector3(...n)));
      pg.matrix.setPosition(new Vector3(...frame.origin));
      pg.matrixWorldNeedsUpdate = true;
      const fill = new Mesh(geom, fillMat);
      const edges = new LineSegments(new EdgesGeometry(geom), edgeMat);
      // The name lies in the plane, once on each face, so it reads from both sides.
      const front = nameLabel(feature.name, tint, mySlot);
      const back = nameLabel(feature.name, tint, mySlot);
      back.rotation.y = Math.PI;
      back.position.z = -0.02;
      pg.add(fill, edges, front, back);
      group.add(pg);
      drawn.push({ id: feature.id, origin: new Vector3(...frame.origin), x: new Vector3(...x), y: new Vector3(...y), normal: new Vector3(...n), fill: fillMat, edge: edgeMat });
    }
    hover = null;
    paintHover();
  };

  const onMove = (e: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    const ray = viewport.rayAt(e.clientX - rect.left, e.clientY - rect.top);
    const next = nearest(ray.origin, ray.direction)?.id ?? null;
    if (next !== hover) {
      hover = next;
      paintHover();
    }
  };
  const onLeave = () => {
    if (hover !== null) {
      hover = null;
      paintHover();
    }
  };

  const rememberSources = () => {
    const s = modelling.getState();
    lastPlanes = s.preview ? s.preview.planes : s.planes;
    lastDoc = s.preview ? s.preview.document : s.document;
    lastSaid = visibility.getState().said;
    lastTheme = workspace.getState().theme;
  };

  const offModelling = modelling.subscribe((s) => {
    const planes = s.preview ? s.preview.planes : s.planes;
    const doc = s.preview ? s.preview.document : s.document;
    if (planes === lastPlanes && doc === lastDoc) return;
    build();
    rememberSources();
  });
  const offVisibility = visibility.subscribe((v) => {
    if (v.said === lastSaid) return;
    build();
    rememberSources();
  });
  const offTheme = workspace.subscribe((w) => {
    if (w.theme === lastTheme) return;
    build();
    rememberSources();
  });
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerleave', onLeave);
  viewport.setOffsetPlanePick((o, d) => {
    const hit = nearest(o, d);
    return hit ? { featureId: hit.id, distance: hit.t } : null;
  });
  const removeOverlay = viewport.addOverlay({ object: group, dispose: () => disposeGroup(group) });
  build();
  rememberSources();

  return () => {
    offModelling();
    offVisibility();
    offTheme();
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerleave', onLeave);
    viewport.setOffsetPlanePick(null);
    removeOverlay();
    disposeGroup(group);
  };
}
