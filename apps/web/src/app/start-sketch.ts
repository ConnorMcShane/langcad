// The one entry point for starting a sketch. The Sketch button and the Shift+S shortcut both reach the sketch manager
// through here. A selected plane starts the sketch at once; otherwise the viewport or the feature list picks a plane.
import { workspaceStore } from '../state/workspace-store';
import { sketchMode } from '../sketch-mode';

export function startSketch(): 'started' | 'picking' | 'refused' {
  const result = sketchMode.startSketch();
  if (result === 'refused') workspaceStore.getState().showNotice('The sketch could not start with the current selection.');
  return result;
}
