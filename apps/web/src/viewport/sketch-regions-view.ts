// Draws the finished sketches in the 3D view and takes region picks from clicks (P3-08). Rebuilt when the sketches,
// their visibility or the pick change; the hover and the pick only repaint. Nothing here runs per frame.

import { BufferGeometry, DoubleSide, Float32BufferAttribute, Group, LineBasicMaterial, LineSegments, Matrix4, Mesh, MeshBasicMaterial, Path, Shape, ShapeGeometry, Vector2, Vector3 } from 'three';
import type { SceneViewport } from './scene-viewport';
import { pickRegion, type DisplaySketch } from '../sketch-regions/finished-sketch';
import { pickPathTarget, type HelixPolyline } from '../sketch-regions/curve-pick';
import type { RegionsStore } from '../sketch-regions/regions-store';
import type { Id } from '../sketch/model/types';

const LINE_COLOUR = 0x9fb4d0;
const FILL_COLOUR = 0x6f8fb8;
const PICK_COLOUR = 0x3d8bfd;
const FILL_OPACITY = 0.14;
const HOVER_OPACITY = 0.3;
const PICK_OPACITY = 0.42;

interface RegionMesh {
  readonly mesh: Mesh<ShapeGeometry, MeshBasicMaterial>;
  readonly sketchId: Id;
  readonly key: string;
}

/** The sketches on show: finished, not used by a feature, and not hidden. */
export function visibleSketches(regions: RegionsStore): DisplaySketch[] {
  const s = regions.getState();
  return s.sketches.filter((d) => !s.used.has(d.sketchId) && !s.hidden.has(d.sketchId));
}

function disposeGroup(group: Group): void {
  group.traverse((o) => {
    if (o instanceof Mesh || o instanceof LineSegments) {
      o.geometry.dispose();
      (o.material as { dispose(): void }).dispose();
    }
  });
  group.clear();
}

/** Attaches the view to a viewport. Returns a disposer that removes the overlay and the listeners. */
/**
 * `helicesOf` gives the helices a path pick can hit (their points in model millimetres); it is read on each click.
 */
export function attachRegionView(viewport: SceneViewport, canvas: HTMLCanvasElement, regions: RegionsStore, helicesOf: () => readonly HelixPolyline[] = () => []): () => void {
  const group = new Group();
  group.name = 'finished-sketches';
  const regionMeshes: RegionMesh[] = [];
  let built: readonly DisplaySketch[] | null = null;
  let builtVisible: readonly Id[] = [];

  const build = () => {
    disposeGroup(group);
    regionMeshes.length = 0;
    const shown = visibleSketches(regions);
    for (const sk of shown) {
      const sg = new Group();
      sg.name = `sketch ${sk.sketchId}`;
      const f = sk.frame;
      // The sketch's local plane (x, y, normal) placed at its origin, so the local geometry needs no per-point maths.
      sg.matrixAutoUpdate = false;
      sg.matrix.copy(new Matrix4().makeBasis(new Vector3(...f.x), new Vector3(...f.y), new Vector3(...f.normal)));
      sg.matrix.setPosition(new Vector3(...f.origin));
      const positions: number[] = [];
      for (const poly of sk.curves) {
        for (let i = 0; i + 1 < poly.length; i++) {
          positions.push(poly[i]!.x, poly[i]!.y, 0, poly[i + 1]!.x, poly[i + 1]!.y, 0);
        }
      }
      if (positions.length > 0) {
        const g = new BufferGeometry();
        g.setAttribute('position', new Float32BufferAttribute(positions, 3));
        sg.add(new LineSegments(g, new LineBasicMaterial({ color: LINE_COLOUR, transparent: true, opacity: 0.9, depthWrite: false })));
      }
      for (const r of sk.regions) {
        if (r.outer.length < 3) continue;
        const shape = new Shape(r.outer.map((p) => new Vector2(p.x, p.y)));
        for (const h of r.holes) if (h.length >= 3) shape.holes.push(new Path(h.map((p) => new Vector2(p.x, p.y))));
        const mat = new MeshBasicMaterial({ color: FILL_COLOUR, transparent: true, opacity: FILL_OPACITY, side: DoubleSide, depthWrite: false });
        const mesh = new Mesh(new ShapeGeometry(shape), mat);
        mesh.userData = { sketchId: sk.sketchId, key: r.key };
        regionMeshes.push({ mesh, sketchId: sk.sketchId, key: r.key });
        sg.add(mesh);
      }
      group.add(sg);
    }
    built = shown;
    builtVisible = shown.map((d) => d.sketchId);
    paint();
    // The viewport draws only when asked: a rebuilt list must be drawn at once, or the last frame stays on screen.
    viewport.invalidateFrame();
  };

  /** Colours regions for hover and pick. Cheap: no geometry is rebuilt. */
  const paint = () => {
    const s = regions.getState();
    const hover = s.hover;
    for (const rm of regionMeshes) {
      const chosen = s.pick.chosen.some((c) => c.sketchId === rm.sketchId && c.key === rm.key);
      const hovered = (hover !== null && hover.sketchId === rm.sketchId && (hover.key === null || hover.key === rm.key)) || s.selectedSketch === rm.sketchId;
      const mat = rm.mesh.material;
      if (chosen) {
        mat.color.setHex(PICK_COLOUR);
        mat.opacity = PICK_OPACITY;
      } else {
        mat.color.setHex(FILL_COLOUR);
        mat.opacity = hovered ? HOVER_OPACITY : FILL_OPACITY;
      }
    }
    viewport.invalidateFrame();
  };

  const sameList = (shown: readonly DisplaySketch[]) => {
    if (!built) return false;
    if (shown.length !== builtVisible.length) return false;
    return shown.every((d, i) => d.sketchId === builtVisible[i] && built![i] === d);
  };

  let lastState = regions.getState();
  const offRegions = regions.subscribe((s) => {
    const sketchesChanged = s.sketches !== lastState.sketches || s.used !== lastState.used || s.hidden !== lastState.hidden;
    const pickChanged = s.pick !== lastState.pick || s.hover !== lastState.hover || s.selectedSketch !== lastState.selectedSketch;
    lastState = s;
    if (sketchesChanged && !sameList(visibleSketches(regions))) build();
    else if (pickChanged) paint();
  });
  build();

  if (import.meta.env.DEV) {
    (window as unknown as { __finishedSketchGroup?: { children(): number } }).__finishedSketchGroup = { children: () => group.children.length };
  }
  const removeOverlay = viewport.addOverlay({
    object: group,
    dispose: () => disposeGroup(group),
  });

  // Hover: the pointer over a region highlights it. Off the canvas or over nothing, the highlight clears.
  const onMove = (e: PointerEvent) => {
    const s = regions.getState();
    if (s.pick.active && e.buttons !== 0) return;
    const hit = pick(e);
    const next = hit ? { sketchId: hit.sketch.sketchId, key: hit.region.key } : null;
    regions.getState().setHover(next);
  };
  const onLeave = () => regions.getState().setHover(null);

  // A region pick: while a dialog takes regions, a click on a region toggles it through the dialog's own function.
  const pick = (e: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    const ray = viewport.rayAt(e.clientX - rect.left, e.clientY - rect.top);
    // Every finished sketch that is not hidden can be picked, even one a feature already uses: a dialog may reuse it.
    const st = regions.getState();
    return pickRegion(st.sketches.filter((d) => !st.hidden.has(d.sketchId)), [ray.origin[0], ray.origin[1], ray.origin[2]], [ray.direction[0], ray.direction[1], ray.direction[2]]);
  };
  const onDown = (e: PointerEvent) => {
    const s = regions.getState();
    // A path pick (P7-02b) takes a curve or a helix first, so a click on a curve is not a region click. A click that hits
    // nothing falls through to the region pick.
    if (e.button === 0 && s.curvePick.active && s.curvePick.toggle && !viewport.hasViewportPick()) {
      const rect = canvas.getBoundingClientRect();
      const ray = viewport.rayAt(e.clientX - rect.left, e.clientY - rect.top);
      const hit = pickPathTarget(s.sketches.filter((d) => !s.hidden.has(d.sketchId)), helicesOf(), ray.origin, ray.direction);
      if (hit) {
        s.curvePick.toggle(hit);
        e.stopImmediatePropagation();
        return;
      }
    }
    if (!s.pick.active || e.button !== 0 || !s.pick.toggle || viewport.hasViewportPick()) return;
    const hit = pick(e);
    if (!hit) return;
    s.pick.toggle(hit.sketch.sketchId, hit.region.key);
    // Stop the press here: it picks a region, it does not orbit the view.
    e.stopImmediatePropagation();
  };
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerleave', onLeave);
  canvas.addEventListener('pointerdown', onDown, true);

  return () => {
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerleave', onLeave);
    canvas.removeEventListener('pointerdown', onDown, true);
    offRegions();
    removeOverlay();
    disposeGroup(group);
  };
}
