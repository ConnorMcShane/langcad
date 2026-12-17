// Draws the points of the finished sketches in the 3D view while a hole dialog takes them, and picks them by a click (P4-02).
// Nothing is drawn or picked otherwise. The points are rebuilt when the sketches or the chosen set change; hover moves one
// marker in place. Clicks are matched to the nearest point on screen within a few pixels.

import { BufferGeometry, Float32BufferAttribute, Group, Points, PointsMaterial } from 'three';
import type { SceneViewport } from './scene-viewport';
import { planeToWorld, type DisplaySketch } from '../sketch-regions/finished-sketch';
import type { RegionsStore } from '../sketch-regions/regions-store';
import { isChosen, nearestPoint, type PointPickStore, type PointRef } from '../sketch-points/point-pick';

// Mid blue-grey: it reads on the dark background and on the light one.
const PLAIN_COLOUR = 0x5b6b82;
const CHOSEN_COLOUR = 0x3d8bfd;
const HOVER_COLOUR = 0xffffff;
const PLAIN_SIZE = 8;
const CHOSEN_SIZE = 9;
const HOVER_SIZE = 15;
const PICK_RADIUS_PX = 10;

interface Candidate {
  readonly ref: PointRef;
  readonly position: readonly [number, number, number];
}

function disposePoints(group: Group): void {
  group.traverse((o) => {
    if (o instanceof Points) {
      o.geometry.dispose();
      (o.material as PointsMaterial).dispose();
    }
  });
  group.clear();
}

/** Every point of the sketches on show, in the world, with its reference. Hidden sketches are left out. */
function candidatesOf(sketches: readonly DisplaySketch[], hidden: ReadonlySet<string>): Candidate[] {
  const out: Candidate[] = [];
  for (const sk of sketches) {
    if (hidden.has(sk.sketchId)) continue;
    for (const p of sk.points) {
      const w = planeToWorld(sk.frame, p);
      out.push({ ref: { sketchId: sk.sketchId, pointId: p.id }, position: w });
    }
  }
  return out;
}

function pointsObject(list: readonly Candidate[], colour: number, size: number): Points {
  const positions: number[] = [];
  for (const c of list) positions.push(c.position[0], c.position[1], c.position[2]);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  const material = new PointsMaterial({ color: colour, size, sizeAttenuation: false, depthTest: false, transparent: true, opacity: 1 });
  const obj = new Points(geometry, material);
  obj.renderOrder = 10;
  return obj;
}

/** Attaches the point overlay to a viewport. Returns a disposer that removes it and its listeners. */
export function attachPointView(viewport: SceneViewport, canvas: HTMLCanvasElement, points: PointPickStore, regions: RegionsStore): () => void {
  const group = new Group();
  group.name = 'sketch-points';
  group.visible = false;
  let candidates: Candidate[] = [];
  // The hover marker is one point, moved in place.
  const hoverGeometry = new BufferGeometry();
  hoverGeometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0], 3));
  const hoverMarker = new Points(hoverGeometry, new PointsMaterial({ color: HOVER_COLOUR, size: HOVER_SIZE, sizeAttenuation: false, depthTest: false, transparent: true, opacity: 0.55 }));
  hoverMarker.renderOrder = 11;
  hoverMarker.visible = false;
  group.add(hoverMarker);

  const build = () => {
    const pk = points.getState().pick;
    // Remove the marker groups but keep the hover marker.
    for (const child of [...group.children]) {
      if (child === hoverMarker) continue;
      group.remove(child);
      if (child instanceof Points) {
        child.geometry.dispose();
        (child.material as PointsMaterial).dispose();
      }
    }
    candidates = pk.active ? candidatesOf(regions.getState().sketches, regions.getState().hidden) : [];
    group.visible = pk.active;
    if (!pk.active) {
      hoverMarker.visible = false;
      viewport.invalidateFrame();
      return;
    }
    const plain = candidates.filter((c) => !isChosen(pk.chosen, c.ref));
    const chosen = candidates.filter((c) => isChosen(pk.chosen, c.ref));
    if (plain.length > 0) group.add(pointsObject(plain, PLAIN_COLOUR, PLAIN_SIZE));
    if (chosen.length > 0) group.add(pointsObject(chosen, CHOSEN_COLOUR, CHOSEN_SIZE));
    paintHover();
    viewport.invalidateFrame();
  };

  const paintHover = () => {
    const h = points.getState().hover;
    const pk = points.getState().pick;
    const c = h && pk.active ? candidates.find((x) => x.ref.sketchId === h.sketchId && x.ref.pointId === h.pointId) : undefined;
    if (!c) {
      hoverMarker.visible = false;
      return;
    }
    const attr = hoverGeometry.getAttribute('position') as Float32BufferAttribute;
    attr.setXYZ(0, c.position[0], c.position[1], c.position[2]);
    attr.needsUpdate = true;
    hoverMarker.visible = true;
  };

  let lastPick = points.getState().pick;
  let lastSketches = regions.getState().sketches;
  let lastHidden = regions.getState().hidden;
  const offPoints = points.subscribe((s) => {
    if (s.pick !== lastPick) {
      lastPick = s.pick;
      build();
    } else {
      paintHover();
      viewport.invalidateFrame();
    }
  });
  const offRegions = regions.subscribe((s) => {
    if (s.sketches !== lastSketches || s.hidden !== lastHidden) {
      lastSketches = s.sketches;
      lastHidden = s.hidden;
      build();
    }
  });
  build();

  const removeOverlay = viewport.addOverlay({
    object: group,
    dispose: () => {
      disposePoints(group);
      hoverGeometry.dispose();
      (hoverMarker.material as PointsMaterial).dispose();
    },
  });

  const screenOf = (e: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const hitAt = (e: PointerEvent): PointRef | null => {
    const at = screenOf(e);
    const projected = candidates.map((c) => {
      const p = viewport.projectToCanvas([c.position[0], c.position[1], c.position[2]]);
      return { ref: c.ref, x: p.x, y: p.y };
    });
    return nearestPoint(projected, at.x, at.y, PICK_RADIUS_PX);
  };

  const onMove = (e: PointerEvent) => {
    const s = points.getState();
    if (!s.pick.active || e.buttons !== 0) return;
    s.setHover(hitAt(e));
  };
  const onLeave = () => points.getState().setHover(null);
  const onDown = (e: PointerEvent) => {
    const s = points.getState();
    if (!s.pick.active || e.button !== 0 || !s.pick.toggle || viewport.hasViewportPick()) return;
    const hit = hitAt(e);
    if (!hit) return;
    s.pick.toggle(hit.sketchId, hit.pointId);
    // The press picks a point here; it does not orbit the view.
    e.stopImmediatePropagation();
  };
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerleave', onLeave);
  canvas.addEventListener('pointerdown', onDown, true);

  return () => {
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerleave', onLeave);
    canvas.removeEventListener('pointerdown', onDown, true);
    offPoints();
    offRegions();
    removeOverlay();
  };
}
