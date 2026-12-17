// Draws the helices of the model in the 3D view (P7-02): each helix that built, as a line through its points. A helix makes no
// body, so this is where it is seen, and the path a sweep follows is the same curve. A dialog's preview draws its own helices
// while it is open. Rebuilt when the helices or the theme change; nothing here runs per frame.
// Limit: a helix is not picked in the view yet. A sweep takes its helix from the feature list.

import { BufferGeometry, Float32BufferAttribute, Group, Line, LineBasicMaterial } from 'three';
import { helixPoints } from '@cad/document';
import type { StoreApi } from 'zustand/vanilla';
import type { SceneViewport } from './scene-viewport';
import { VIEWPORT_PALETTES } from './viewport-palette';
import type { ModellingState } from '../modelling/modelling-controller';
import type { WorkspaceState } from '../state/workspace-store';

function disposeLines(group: Group): void {
  group.traverse((o) => {
    if (o instanceof Line) {
      o.geometry.dispose();
      (o.material as LineBasicMaterial).dispose();
    }
  });
  group.clear();
}

/** Attaches the helix lines to the viewport's overlays. Returns the detach function. */
export function attachHelixView(viewport: SceneViewport, modelling: StoreApi<ModellingState>, workspace: StoreApi<WorkspaceState>): () => void {
  const group = new Group();
  group.name = 'helices';
  let lastHelices: unknown = null;
  let lastTheme: unknown = null;

  const build = () => {
    disposeLines(group);
    const s = modelling.getState();
    const helices = s.preview ? s.preview.helices : s.helices;
    const colour = VIEWPORT_PALETTES[workspace.getState().theme].edge;
    for (const [id, curve] of helices) {
      const points = helixPoints(curve);
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new Float32BufferAttribute(points.flat(), 3));
      const line = new Line(geometry, new LineBasicMaterial({ color: colour }));
      line.name = `helix ${id}`;
      group.add(line);
    }
    lastHelices = helices;
    lastTheme = workspace.getState().theme;
    viewport.invalidateFrame();
  };

  const offModelling = modelling.subscribe((s) => {
    const helices = s.preview ? s.preview.helices : s.helices;
    if (helices !== lastHelices) build();
  });
  const offTheme = workspace.subscribe((w) => {
    if (w.theme !== lastTheme) build();
  });
  const removeOverlay = viewport.addOverlay({ object: group, dispose: () => disposeLines(group) });
  build();

  return () => {
    offModelling();
    offTheme();
    removeOverlay();
    disposeLines(group);
  };
}
