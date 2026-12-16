// The finished-sketch view's store for the app (P3-08). It follows the document, and leaves out the sketch being edited,
// which the sketch layer draws itself.
import { modelling } from '../modelling/runtime';
import { workspaceStore } from '../state/workspace-store';
import { createRegionsStore, followModelling, refreshRegions } from './regions-store';
import { visibleSketches as visibleSketchesOf } from '../viewport/sketch-regions-view';

export const regionsStore = createRegionsStore();

/** The sketch being edited, or null. Read by the follower, so the sketch is left out of the list while it is open. */
function editingSketch(): string | null {
  const mode = workspaceStore.getState().mode;
  return mode.kind === 'sketch' ? mode.sketchId : null;
}

/** Starts following the document and the workspace mode. Returns a disposer. */
export function startFinishedSketches(): () => void {
  const stopFollowing = followModelling(regionsStore, modelling, editingSketch);
  if (import.meta.env.DEV) {
    (window as unknown as { __finishedSketches: { count(): number; shown(): string[] } }).__finishedSketches = {
      count: () => visibleSketchesOf(regionsStore).length,
      shown: () => visibleSketchesOf(regionsStore).map((d) => d.sketchId),
    };
  }
  const offMode = workspaceStore.subscribe((s, prev) => {
    if (s.mode !== prev.mode) refreshRegions(regionsStore);
  });
  return () => {
    offMode();
    stopFollowing();
  };
}

/** Dialog hooks. A region list registers its choice while it is open, so the viewport can toggle regions for it. */
export { useRegionPick, useRegionsHover } from './react';

/** Sets the hover from a dialog row: the region is highlighted in the view. Null clears it. */
export function workspaceHover(sketchId: string | null, key: string | null): void {
  regionsStore.getState().setHover(sketchId === null ? null : { sketchId, key });
}
