// Draws the helix line of each drawn thread (P7-03) in the 3D view: a thin line along the cylinder, from the thread's start to
// its end. The lines come from the modelling state (the committed run, or the preview while the Thread dialog previews a
// drawn thread). They are rebuilt when the threads or the theme change; nothing here runs per frame. A drawn thread leaves
// the solid as it is, so the line is the only thing a drawn thread adds to the view.

import { BufferGeometry, Float32BufferAttribute, Group, Line, LineBasicMaterial } from 'three';
import type { StoreApi } from 'zustand/vanilla';
import type { SceneViewport } from './scene-viewport';
import { VIEWPORT_PALETTES } from './viewport-palette';
import type { ModellingState } from '../modelling/modelling-controller';
import type { WorkspaceState } from '../state/workspace-store';

const LINE_OPACITY = 0.9;

function disposeGroup(group: Group): void {
  group.traverse((o) => {
    if (o instanceof Line) {
      o.geometry.dispose();
      (o.material as LineBasicMaterial).dispose();
    }
  });
  group.clear();
}

/** The group of the attached view, for the debug report below. One viewport is attached at a time. */
let attachedGroup: Group | null = null;

/**
 * What the view draws, for the end-to-end checks: each drawn thread's line, its point count, and whether the line is in the
 * scene (the group is attached to the viewport's scene). Empty when no view is attached.
 */
export function drawnThreadLines(): { name: string; points: number; inScene: boolean }[] {
  if (!attachedGroup) return [];
  const inScene = attachedGroup.parent !== null;
  return attachedGroup.children.map((o) => {
    const geom = (o as Line).geometry;
    return { name: o.name, points: geom.getAttribute('position').count, inScene };
  });
}

/** Attaches the thread lines to the viewport. Returns the detach function. */
export function attachThreadView(viewport: SceneViewport, modelling: StoreApi<ModellingState>, workspace: StoreApi<WorkspaceState>): () => void {
  const group = new Group();
  group.name = 'drawn threads';
  let lastThreads: ModellingState['threads'] | null = null;
  let lastTheme: WorkspaceState['theme'] | null = null;

  const build = () => {
    disposeGroup(group);
    const s = modelling.getState();
    const threads = s.preview ? s.preview.threads : s.threads;
    const tint = VIEWPORT_PALETTES[workspace.getState().theme].planeTop;
    for (const [id, line] of threads) {
      const flat = new Float32BufferAttribute(line.points.flatMap((p) => [p[0], p[1], p[2]]), 3);
      const geom = new BufferGeometry();
      geom.setAttribute('position', flat);
      const mat = new LineBasicMaterial({ color: tint, transparent: true, opacity: LINE_OPACITY, depthWrite: false });
      const obj = new Line(geom, mat);
      obj.name = `thread ${id}`;
      group.add(obj);
    }
    lastThreads = threads;
    lastTheme = workspace.getState().theme;
  };

  const offModelling = modelling.subscribe((s) => {
    const threads = s.preview ? s.preview.threads : s.threads;
    if (threads === lastThreads) return;
    build();
  });
  const offTheme = workspace.subscribe((w) => {
    if (w.theme === lastTheme) return;
    build();
  });
  const removeOverlay = viewport.addOverlay({ object: group, dispose: () => disposeGroup(group) });
  build();
  attachedGroup = group;

  return () => {
    if (attachedGroup === group) attachedGroup = null;
    offModelling();
    offTheme();
    removeOverlay();
    disposeGroup(group);
  };
}
