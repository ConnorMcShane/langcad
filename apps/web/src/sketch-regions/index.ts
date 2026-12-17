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
    (window as unknown as { __finishedSketches: { count(): number; shown(): string[]; selected(): string | null } }).__finishedSketches = {
      count: () => visibleSketchesOf(regionsStore).length,
      selected: () => regionsStore.getState().selectedSketch,
      shown: () => visibleSketchesOf(regionsStore).map((d) => d.sketchId),
    };
  }
  const offMode = workspaceStore.subscribe((s, prev) => {
    if (s.mode !== prev.mode) refreshRegions(regionsStore);
  });
  // A selected sketch row highlights its sketch in the view, as a hovered row does.
  regionsStore.getState().setSelectedSketch(workspaceStore.getState().featureSelection);
  const offSelection = workspaceStore.subscribe((s, prev) => {
    if (s.featureSelection !== prev.featureSelection) regionsStore.getState().setSelectedSketch(s.featureSelection);
  });
  return () => {
    offSelection();
    offMode();
    stopFollowing();
  };
}

/** Dialog hooks. A region list registers its choice while it is open, so the viewport can toggle regions for it. */
export { useRegionPick, useRegionsHover, useCurvePick } from './react';
export type { CurveTarget, HelixPolyline } from './curve-pick';

/** Sets the hover from a dialog row: the region is highlighted in the view. Null clears it. */
export function workspaceHover(sketchId: string | null, key: string | null): void {
  regionsStore.getState().setHover(sketchId === null ? null : { sketchId, key });
}
