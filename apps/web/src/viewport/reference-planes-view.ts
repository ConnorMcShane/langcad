// Draws the offset planes in the 3D view (P5-01): a translucent square with an edge, in the plane's own frame, for each
// plane that is built and not hidden. The planes of a preview are drawn while the dialog previews them. Rebuilt when the
// planes or their visibility change; nothing here runs per frame.

import { DoubleSide, EdgesGeometry, Group, LineBasicMaterial, LineSegments, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, Vector3 } from 'three';
import type { StoreApi } from 'zustand/vanilla';
import type { SceneViewport } from './scene-viewport';
import type { ModellingState } from '../modelling/modelling-controller';
import type { PlaneVisibility } from '../modelling/plane-visibility';
import { ORIGIN_PLANE_SIZE } from '../model/reference-geometry';

const FILL_COLOUR = 0x4f9dde;
const EDGE_COLOUR = 0x8cc2f0;
const FILL_OPACITY = 0.12;

function disposeGroup(group: Group): void {
  group.traverse((o) => {
    if (o instanceof Mesh || o instanceof LineSegments) {
      o.geometry.dispose();
      (o.material as { dispose(): void }).dispose();
    }
  });
  group.clear();
}

/** Attaches the offset-plane drawing to a viewport. Returns the function that detaches it. */
export function attachPlaneView(viewport: SceneViewport, modelling: StoreApi<ModellingState>, visibility: StoreApi<PlaneVisibility>): () => void {
  const group = new Group();
  group.name = 'offset-planes';
  let lastPlanes: unknown = null;
  let lastDoc: unknown = null;
  let lastHidden: unknown = null;

  const build = () => {
    disposeGroup(group);
    const s = modelling.getState();
    const planes = s.preview ? s.preview.planes : s.planes;
    const doc = s.preview ? s.preview.document : s.document;
    const hidden = visibility.getState().hidden;
    for (const feature of doc.features) {
      if (feature.kind !== 'referencePlane') continue;
      const frame = planes.get(feature.id);
      if (!frame || hidden.has(feature.id)) continue;
      const n = frame.normal;
      const x = frame.xDir;
      // y completes the right-handed frame: normal x x, as the sketch frame of a reference plane does.
      const y: [number, number, number] = [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]];
      const geom = new PlaneGeometry(ORIGIN_PLANE_SIZE, ORIGIN_PLANE_SIZE);
      const fill = new Mesh(geom, new MeshBasicMaterial({ color: FILL_COLOUR, transparent: true, opacity: FILL_OPACITY, side: DoubleSide, depthWrite: false }));
      const edges = new LineSegments(new EdgesGeometry(geom), new LineBasicMaterial({ color: EDGE_COLOUR, transparent: true, opacity: 0.7, depthWrite: false }));
      const pg = new Group();
      pg.name = `plane ${feature.id}`;
      pg.matrixAutoUpdate = false;
      pg.matrix.copy(new Matrix4().makeBasis(new Vector3(...x), new Vector3(...y), new Vector3(...n)));
      pg.matrix.setPosition(new Vector3(...frame.origin));
      pg.add(fill, edges);
      group.add(pg);
    }
    viewport.invalidateFrame();
  };

  const offModelling = modelling.subscribe((s) => {
    const planes = s.preview ? s.preview.planes : s.planes;
    const doc = s.preview ? s.preview.document : s.document;
    if (planes === lastPlanes && doc === lastDoc) return;
    lastPlanes = planes;
    lastDoc = doc;
    build();
  });
  const offVisibility = visibility.subscribe((v) => {
    if (v.hidden === lastHidden) return;
    lastHidden = v.hidden;
    build();
  });
  build();
  lastPlanes = modelling.getState().preview ? modelling.getState().preview!.planes : modelling.getState().planes;
  lastDoc = modelling.getState().preview ? modelling.getState().preview!.document : modelling.getState().document;
  lastHidden = visibility.getState().hidden;

  const removeOverlay = viewport.addOverlay({ object: group, dispose: () => disposeGroup(group) });
  return () => {
    offModelling();
    offVisibility();
    removeOverlay();
    disposeGroup(group);
  };
}

